import { inboxPage, type ReplayEvent, replayFrame, socketGrant, syncSnapshot } from '@kanghan/contracts';

type Scope = Readonly<{ userId: string; locationId: string }>;
export type Feed = {
  scope: Scope;
  snapshot?: ReturnType<typeof syncSnapshot.parse>;
  inbox: ReturnType<typeof inboxPage.parse>;
  events: ReplayEvent[];
  cursor: number;
};
export type Client = {
  request(scope: Scope, path: string, method: 'GET' | 'POST'): Promise<unknown>;
  open(protocols: string[]): Pick<WebSocket, 'onclose' | 'onmessage' | 'onerror' | 'onopen' | 'close'>;
  publish(feed: Feed): void | Promise<void>;
  restore?(): Promise<number | undefined>;
  save?(cursor: number): Promise<void>;
  connected?(live: boolean): void;
  failed?(): void;
  storageFailed?(): void;
  revoked(): void;
};

export function authorizationLost(error: unknown) {
    return typeof error === 'object' && error !== null &&
      (('status' in error && (error.status === 401 || error.status === 403)) ||
      ('code' in error && (error.code === 'expired' || error.code === 'denied')));
}

// One instance belongs to one signed-in account at one location. Dispose it on a scope change.
export function notificationSync(identity: Scope, client: Client) {
  const scope = Object.freeze({ ...identity });
  let cursor: number | undefined;
  let stored: number | undefined;
  let active = false;
  let disposed = false;
  let generation = 0;
  let delay = 1000;
  let pending = false;
  let work: Promise<void> | undefined;
  let socket: ReturnType<Client['open']> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling: ReturnType<typeof setInterval> | undefined;
  const current = (epoch: number) => active && !disposed && generation === epoch;

  function detach() {
    clearTimeout(timer);
    if (!socket) return;
    socket.onclose = socket.onopen = socket.onerror = socket.onmessage = null;
    socket.close();
    socket = undefined;
  }

  function pause() {
    active = false;
    generation++;
    pending = false;
    clearInterval(polling);
    detach();
  }

  function dispose() {
    disposed = true;
    pause();
  }

  function revoked() {
    if (disposed) return;
    dispose();
    client.revoked();
  }

  async function receive(epoch: number) {
    const events: ReplayEvent[] = [];
    let next = cursor;
    if (next === undefined && client.restore) {
      try {
        const saved = await client.restore();
        if (!current(epoch)) return;
        if (saved !== undefined && Number.isSafeInteger(saved) && saved >= 0) next = stored = saved;
      } catch {
        if (!current(epoch)) return;
        client.storageFailed?.();
      }
    }
    let snapshot: Feed['snapshot'];
    // Bound a very long backlog. A fresh snapshot and inbox recover authoritative state.
    for (let pages = 0; current(epoch) && next !== undefined; pages++) {
      if (pages === 20) { next = undefined; break; }
      const frame = replayFrame.parse(await client.request(scope, `/sync/events?after=${next}&limit=100`, 'GET'));
      if (!current(epoch)) return;
      if (frame.resyncRequired) { next = undefined; break; }
      if (frame.nextCursor < next || frame.nextCursor > frame.watermark
        || (frame.hasMore && frame.nextCursor === next) || (!frame.hasMore && frame.nextCursor !== frame.watermark)) {
        throw new Error('Invalid replay cursor');
      }
      let previous = next;
      for (const event of frame.events) {
        if (event.locationId !== scope.locationId || event.sequence <= previous || event.sequence > frame.nextCursor) {
          throw new Error('Invalid replay scope or sequence');
        }
        previous = event.sequence;
        events.push(event);
      }
      next = frame.nextCursor;
      if (!frame.hasMore) break;
    }
    if (!current(epoch)) return;
    if (next === undefined) {
      snapshot = syncSnapshot.parse(await client.request(scope, '/sync/snapshot', 'GET'));
      next = snapshot.watermark;
      events.length = 0;
    }
    if (!current(epoch)) return;
    const inbox = inboxPage.parse(await client.request(scope, '/notifications', 'GET'));
    if (!current(epoch)) return;
    // Advance only after a successful update, including read acknowledgements with no new event.
    await client.publish({ scope, snapshot, inbox, events, cursor: next });
    if (!current(epoch)) return;
    cursor = next;
    if (client.save && stored !== next) {
      try {
        await client.save(next);
        if (current(epoch)) stored = next;
      } catch {
        if (current(epoch)) client.storageFailed?.();
      }
    }
  }

  async function refresh() {
    if (!active || disposed) return;
    pending = true;
    if (work) return work;
    work = (async () => {
      while (active && pending) {
        pending = false;
        const epoch = generation;
        try { await receive(epoch); }
        catch (error) {
          if (!current(epoch)) continue;
          if (authorizationLost(error)) revoked();
          else client.failed?.();
          // The next foreground poll or hint retries the last committed cursor.
        }
      }
    })();
    try { await work; } finally { work = undefined; }
  }

  async function connect(epoch: number) {
    function retry() {
      if (!current(epoch)) return;
      detach();
      client.connected?.(false);
      timer = setTimeout(() => { if (current(epoch)) void connect(epoch); }, delay + Math.floor(Math.random() * 250));
      delay = Math.min(delay * 2, 60000);
    }
    try {
      const grant = socketGrant.parse(await client.request(scope, '/realtime/grant', 'POST'));
      if (!current(epoch)) return;
      const ws = client.open([grant.protocol, `grant.${grant.grant}`]);
      socket = ws;
      timer = setTimeout(retry, 12000);
      ws.onopen = () => {
        if (!current(epoch) || socket !== ws) return;
        clearTimeout(timer);
        delay = 1000;
        client.connected?.(true);
        void refresh();
      };
      ws.onmessage = event => {
        if (!current(epoch) || socket !== ws) return;
        if (event.data === '{"type":"revoked"}') revoked();
        else if (event.data === '{"type":"refresh"}') void refresh();
      };
      ws.onclose = event => {
        if (current(epoch) && socket === ws) event.code === 4003 ? revoked() : retry();
      };
      ws.onerror = () => { if (socket === ws) retry(); };
    } catch (error) {
      if (!current(epoch)) return;
      if (authorizationLost(error)) revoked();
      else retry();
    }
  }

  return {
    foreground(value: boolean) {
      if (disposed || active === value) return;
      if (!value) return pause();
      active = true;
      delay = 1000;
      polling = setInterval(() => { void refresh(); }, 15000);
      void connect(++generation);
      void refresh();
    },
    refresh,
    dispose,
  };
}
