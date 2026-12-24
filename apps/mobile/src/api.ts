import type { Archive, LocalFactory } from './offline/archive';
import { adminApi, type AdminFactory, type adminReceipts } from './admin/gateway';
import { checkoutApi, type CheckoutFactory, PendingWork } from './checkout/gateway';
import type { Checkpoints } from './inbox/cursor';
import { notificationApi, type InboxFactory } from './inbox/gateway';
import { stationApi, type StationFactory } from './kitchen/gateway';
import {
  type Assignment,
  browserSessionId,
  browserSignIn,
  type MobileIdentity,
  mobileAck,
  mobileIdentity,
  mobileSignIn,
  signedSession,
  syncSnapshot,
} from '@kanghan/contracts';

import { endpoint, OrderIssue, type OrdersFactory } from './orders/gateway';

export type Overview = ReturnType<typeof syncSnapshot.parse>;
export interface SessionApi {
  validSession?(token: string): boolean;
  admin?: AdminFactory;
  localOrders?: LocalFactory;
  checkout?: CheckoutFactory;
  inbox?: InboxFactory;
  orders?: OrdersFactory;
  kitchen?: StationFactory;
  login(username: string, password: string): Promise<string>;
  me(token: string): Promise<MobileIdentity>;
  snapshot(token: string, assignment: Assignment): Promise<Overview>;
  logout(token: string): Promise<void>;
}
export type Transport = (
  url: string,
  init: RequestInit,
) => Promise<Pick<Response, 'headers' | 'status' | 'json' | 'redirected' | 'url'>>;
export type Problem =
  | 'invalid'
  | 'offline'
  | 'expired'
  | 'denied'
  | 'limited'
  | 'protocol'
  | 'storage'
  | 'unconfirmed';

export class ClientError extends Error {
  constructor(readonly code: Problem) {
    super(code);
  }
}

export function httpsOrigin(value: string) {
  if (!/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?\/?$/i.test(value)) throw new Error('Invalid API origin');
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.port === '0')
    throw new Error('Invalid API origin');
  return parsed.origin;
}

// SecureStore accepts a limited key alphabet. Encode the complete, canonical origin without collisions.
export function storeKey(origin: string) {
  return `kanghan.session.v1.${Array.from(httpsOrigin(origin), (letter) => letter.charCodeAt(0).toString(16).padStart(2, '0')).join('')}`;
}

function decode<T>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ClientError('protocol');
  return parsed.data;
}

export function createApi(
  base: string,
  transport: Transport,
  timeoutMs = 12000,
  storage?: Checkpoints,
  local?: Archive,
  ownerReceipts?: ReturnType<typeof adminReceipts>,
  client: 'mobile' | 'web' = 'mobile',
): SessionApi & {
  orders: OrdersFactory;
  kitchen: StationFactory;
  inbox: InboxFactory;
  checkout: CheckoutFactory;
} {
  const origin = httpsOrigin(base);
  const web = client === 'web';
  async function request<T>(
    path: string,
    read: (value: unknown, headers: Headers) => T,
    token?: string,
    body?: object,
    assignment?: Assignment,
    key?: string,
    method: 'POST' | 'PATCH' = 'POST',
  ) {
    const url = `${origin}/api/v1${path}`;
    const headers: Record<string, string> = { 'X-Kanghan-Client': client, Accept: 'application/json' };
    if (token !== undefined) {
      if (web) headers['X-Kanghan-Session'] = decode(browserSessionId, token);
      else headers.Authorization = `Bearer ${decode(signedSession, token)}`;
    }
    if (assignment) {
      headers['X-Location-Id'] = assignment.locationId;
      headers['X-Kanghan-Role'] = assignment.role;
    }
    if (key) headers['Idempotency-Key'] = key;
    if (body) {
      if (!web) headers.Origin = origin;
      headers['Content-Type'] = 'application/json';
    }
    const cancel = new AbortController();
    const timer = setTimeout(() => cancel.abort(), timeoutMs);
    try {
      const result = await transport(url, {
        headers,
        method: body ? method : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        credentials: web ? 'same-origin' : 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: cancel.signal,
      });
      if (result.redirected || (result.url && result.url !== url)) throw new ClientError('protocol');
      if (result.status === 429) throw new ClientError('limited');
      if (result.status === 401) throw new ClientError(token ? 'expired' : 'invalid');
      if (result.status === 403) throw new ClientError('denied');
      if (result.status >= 500) throw new ClientError('offline');
      if (result.status !== 200 && !((key || path === '/realtime/grant') && result.status === 201)) {
        if (assignment && [400, 404, 409, 413, 422].includes(result.status)) {
          const payload = await result.json().catch(() => null);
          const code = payload?.error?.code,
            ticketNo = payload?.error?.details?.ticketNo;
          if (code === 'CONFIRM_PENDING_PRODUCTION' && result.status === 409 && path.endsWith('/close')) {
            const { pendingCount, pendingConfirmation } = payload.error.details ?? {};
            if (
              Number.isSafeInteger(pendingCount) &&
              pendingCount > 0 &&
              typeof pendingConfirmation === 'string' &&
              /^[a-f0-9]{64}$/.test(pendingConfirmation)
            )
              throw new PendingWork(pendingCount, pendingConfirmation);
            throw new ClientError('protocol');
          }
          if (typeof code === 'string' && /^[A-Z_]{1,48}$/.test(code))
            throw new OrderIssue(code, Number.isSafeInteger(ticketNo) ? ticketNo : undefined);
        }
        throw new ClientError('protocol');
      }
      const envelope = await result.json().catch(() => null);
      if (cancel.signal.aborted) throw new ClientError('offline');
      return read(envelope?.data, result.headers);
    } catch (error) {
      throw error instanceof ClientError || error instanceof OrderIssue || error instanceof PendingWork
        ? error
        : new ClientError('offline');
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    validSession: web ? (value) => browserSessionId.safeParse(value).success : undefined,
    admin: ownerReceipts ? (token, scope, userId) => {
      if (scope.role !== 'OWNER') throw new ClientError('denied');
      return {
        api: adminApi((path, body, key) => request(path, (data) => data, token, body, scope, key)),
        receipts: ownerReceipts(origin, userId, scope.locationId),
      };
    } : undefined,
    localOrders: local ? (user, role) => local.scope(origin, user, role) : undefined,
    checkout: (token, scope, id) =>
      checkoutApi(id, async (path, body, key) => {
        if (scope.role !== 'OWNER') throw new ClientError('denied');
        return request(path, (data) => data, token, body, scope, key);
      }),
    inbox: (token, scope, userId) =>
      notificationApi(
        (path, method) =>
          request(
            path,
            (data) => data,
            token,
            method === 'GET' ? undefined : {},
            scope,
            undefined,
            method === 'PATCH' ? 'PATCH' : 'POST',
          ),
        origin,
        scope,
        userId,
        storage,
      ),
    kitchen: (token, scope) =>
      stationApi(async (path, body, key, method) => {
        if (scope.role === 'STAFF') throw new ClientError('denied');
        return request(path, (data) => data, token, body, scope, key, method);
      }),
    orders: (token, scope) =>
      endpoint((path, body, key) => {
        if (scope.role === 'PRODUCTION' || (path.startsWith('/business-days/') && scope.role !== 'OWNER'))
          throw new ClientError('denied');
        return request(path, (data) => data, token, body, scope, key);
      }),
    async login(username, password) {
      const parsed = mobileSignIn.safeParse({ username, password });
      if (!parsed.success) throw new ClientError('invalid');
      return request(
        '/auth/sign-in/username',
        (data, headers) => {
          if (web) return decode(browserSignIn, data).sessionId;
          decode(mobileAck, data);
          return decode(signedSession, headers.get('set-auth-token'));
        },
        undefined,
        parsed.data,
      );
    },
    me: (token) => request('/me', (data) => decode(mobileIdentity, data), token),
    snapshot: (token, assignment) =>
      request('/sync/snapshot', (data) => decode(syncSnapshot, data), token, undefined, assignment),
    logout: (token) =>
      request(
        '/auth/sign-out',
        (data) => {
          decode(mobileAck, data);
        },
        token,
        {},
      ),
  };
}
