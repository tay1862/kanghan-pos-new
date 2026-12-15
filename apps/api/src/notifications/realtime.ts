import type { Hono } from 'hono';
import type { Bindings, Db } from '../auth/config';
import { ApiError, statement } from '../commands';
import { json } from '../http';
import type { Env } from '../http';

type Scope = { locationId: string; actorId: string; sessionId: string };
type Attachment = Scope & { watermark: string };
type Stub = { fetch(request: Request): Promise<Response> };
export type RealtimeNamespace = { idFromName(name: string): unknown; get(id: unknown): Stub };
type Socket = WebSocket & { serializeAttachment(value: Attachment): void; deserializeAttachment(): unknown };
type RuntimeState = {
  storage: {
    getAlarm(): Promise<number | null>;
    setAlarm(time: number): Promise<void>;
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: number): Promise<void>;
  };
  acceptWebSocket(socket: Socket): void;
  getWebSockets(): Socket[];
};
declare const WebSocketPair: new () => { 0: Socket; 1: Socket };

const PROTOCOL = 'kanghan.realtime.v1';
const scanInterval = 8000;
const grantLifetime = 30000;
const internalOrigin = 'https://realtime.internal';
const membership = (location: string, actor: string, session: string, now: number) =>
  [location, actor, session, now] as const;
const live = `EXISTS (SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
  WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4)`;
const ident = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 80;
function validScope(x: unknown): x is Scope {
  if (!x || typeof x !== 'object') return false;
  const s = x as Partial<Scope>;
  return ident(s.locationId) && ident(s.actorId) && ident(s.sessionId);
}
async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const stub = (ns: RealtimeNamespace, loc: string) => ns.get(ns.idFromName(`location:${loc}`));

export function registerRealtimeUpgrade(app: Hono<Env>) {
  // The public socket endpoint accepts only a one-time grant; internal DO routes are never forwarded.
  app.get('/api/v1/realtime', async (c) => {
    const { DB: db, REALTIME: ns, BETTER_AUTH_URL: base } = c.env;
    if (!db || !ns || !base) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
    const origin = c.req.header('Origin');
    const url = new URL(c.req.url);
    if (url.search || c.req.header('Upgrade')?.toLowerCase() !== 'websocket')
      throw new ApiError('INVALID_INPUT', 400);
    if (origin && origin !== new URL(base).origin) throw new ApiError('FORBIDDEN', 403);
    const offered = c.req
      .header('Sec-WebSocket-Protocol')
      ?.split(',')
      .map((x) => x.trim());
    const grant = offered?.find((x) => /^grant\.[a-f0-9]{64}$/.test(x));
    if (offered?.length !== 2 || !offered.includes(PROTOCOL) || !grant) throw new ApiError('UNAUTHENTICATED', 401);
    const now = Date.now();
    const scope = await statement(
      db,
      `DELETE FROM realtime_grants AS g WHERE digest=? AND expires_at>?
      AND EXISTS (SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
        WHERE r.location_id=g.location_id AND r.user_id=g.actor_id AND s.id=g.session_id AND s.expires_at>?)
      RETURNING location_id AS locationId,actor_id AS actorId,session_id AS sessionId`,
      await digest(grant.slice(6)),
      now,
      now,
    ).first<Scope>();
    if (!validScope(scope)) throw new ApiError('UNAUTHENTICATED', 401);
    // Drop every incoming header, including grant, cookie and caller-supplied scope.
    return stub(ns, scope.locationId).fetch(
      new Request(`${internalOrigin}/connect`, {
        headers: {
          Upgrade: 'websocket',
          'X-Internal-Scope': encodeURIComponent(JSON.stringify(scope)),
        },
      }),
    );
  });
}

export function registerRealtimeGrant(app: Hono<Env>) {
  app.post('/api/v1/realtime/grant', async (c) => {
    if (!c.env.REALTIME) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
    const db = c.get('db'),
      loc = c.get('location'),
      actor = c.get('actor'),
      session = c.get('session');
    const now = Date.now();
    const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
      x.toString(16).padStart(2, '0'),
    ).join('');
    // Bound retained entries: at most one outstanding grant per signed-in session and location.
    await statement(db, 'DELETE FROM realtime_grants WHERE expires_at<=?', now).first();
    const inserted = await statement(
      db,
      `INSERT INTO realtime_grants(digest,location_id,actor_id,session_id,expires_at)
      SELECT ?5,?1,?2,?3,?6 WHERE ${live}
      ON CONFLICT(location_id,session_id) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at
      RETURNING expires_at AS expiresAt`,
      ...membership(loc, actor, session, now),
      await digest(secret),
      now + grantLifetime,
    ).first<{ expiresAt: number }>();
    if (!inserted) throw new ApiError('UNAUTHENTICATED', 401);
    return json(c, { protocol: PROTOCOL, grant: secret, expiresAt: inserted.expiresAt }, 201);
  });
}
export async function wakeRealtime(ns: RealtimeNamespace, loc: string) {
  await stub(ns, loc).fetch(new Request(`${internalOrigin}/wake`, { method: 'POST' }));
}
function watermark(db: Db, s: Scope) {
  return statement(
    db,
    `SELECT json_array(
    COALESCE((SELECT MAX(sequence) FROM outbox_events WHERE location_id=?1),0),
    (SELECT COUNT(*) FROM notifications WHERE location_id=?1 AND recipient_id=?2 AND read_at IS NULL),
    (SELECT json_group_array(role ORDER BY role) FROM active_roles WHERE location_id=?1 AND user_id=?2),
    (SELECT json_group_array(station_id ORDER BY station_id) FROM active_station_users WHERE location_id=?1 AND user_id=?2)
  ) AS watermark
    WHERE ${live}`,
    ...membership(s.locationId, s.actorId, s.sessionId, Date.now()),
  ).first<{ watermark: string }>();
}

export class LocationRealtime {
  private scanning = false;
  private pendingScan = false;
  constructor(
    private readonly state: RuntimeState,
    private readonly env: Bindings,
  ) {}
  async fetch(request: Request) {
    const url = new URL(request.url);
    if (url.origin !== internalOrigin || !this.env.DB) return new Response(null, { status: 404 });
    if (url.pathname === '/wake' && request.method === 'POST') {
      await this.scan();
      return new Response(null, { status: 204 });
    }
    if (url.pathname !== '/connect' || request.headers.get('Upgrade') !== 'websocket')
      return new Response(null, { status: 404 });
    let scope: unknown;
    try {
      scope = JSON.parse(decodeURIComponent(request.headers.get('X-Internal-Scope') ?? ''));
    } catch {
      return new Response(null, { status: 400 });
    }
    if (!validScope(scope)) return new Response(null, { status: 400 });
    if (!(await watermark(this.env.DB, scope))) return new Response(null, { status: 401 });
    const sockets = this.state.getWebSockets();
    const sessionId = scope.sessionId;
    if (
      sockets.length >= 40 ||
      sockets.filter((s) => (s.deserializeAttachment() as Attachment | null)?.sessionId === sessionId).length >= 4
    )
      return new Response(null, { status: 429 });
    const pair = new WebSocketPair();
    this.state.acceptWebSocket(pair[1]);
    // An empty watermark guarantees a catch-up hint even if the latest event committed before the upgrade.
    pair[1].serializeAttachment({ ...scope, watermark: '' });
    await this.ensureAlarm(250, true);
    return new Response(null, {
      status: 101,
      headers: { 'Sec-WebSocket-Protocol': PROTOCOL },
      webSocket: pair[0],
    } as ResponseInit);
  }
  private sockets() {
    return this.state.getWebSockets().filter((s) => s.readyState === 1);
  }
  private async ensureAlarm(delay: number, replace = false) {
    if (!this.sockets().length) return;
    if (replace || (await this.state.storage.getAlarm()) === null)
      await this.state.storage.setAlarm(Date.now() + delay);
  }
  private async scan(fromAlarm = false) {
    if (!this.env.DB) return;
    if (this.scanning) {
      this.pendingScan = true;
      if (fromAlarm) await this.ensureAlarm(scanInterval, true);
      return;
    }

    this.scanning = true;
    let delay = scanInterval;
    try {
      const db = this.env.DB;
      if (!this.sockets().length) return;
      await Promise.all(
        this.sockets().map(async (ws) => {
          const scope = ws.deserializeAttachment() as Attachment | null;
          if (!validScope(scope)) {
            ws.close(4003);
            return;
          }
          const result = await watermark(db, scope);
          if (!result) {
            try {
              ws.send('{"type":"revoked"}');
            } finally {
              ws.close(4003);
            }
            return;
          }
          if (result.watermark === scope.watermark) return;
          // REST replay performs the role-specific projection. No cursor or entity leaves this socket.
          try {
            ws.send('{"type":"refresh"}');
            ws.serializeAttachment({ ...scope, watermark: result.watermark });
          } catch {
            try {
              ws.close(1011);
            } catch {
              /* already disconnected */
            }
          }
        }),
      );
      if ((await this.state.storage.get<number>('retry')) !== 0) await this.state.storage.put('retry', 0);
    } catch {
      const retries = Math.min(5, 1 + ((await this.state.storage.get<number>('retry')) ?? 0));
      await this.state.storage.put('retry', retries);
      delay = Math.min(60000, scanInterval * 2 ** retries);
    } finally {
      this.scanning = false;
      const again = this.pendingScan;
      this.pendingScan = false;
      await this.ensureAlarm(again ? 50 : delay, fromAlarm || again);
    }
  }
  async alarm() {
    await this.scan(true);
  }
  webSocketMessage(socket: Socket) {
    socket.close(1008);
  }
  webSocketClose(socket: Socket) {
    try {
      socket.close();
    } catch {
      /* already closed */
    }
  }
  webSocketError(socket: Socket) {
    try {
      socket.close(1011);
    } catch {
      /* already closed */
    }
  }
}
