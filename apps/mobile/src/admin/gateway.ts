import {
  type AdminAck,
  type AdminChange,
  type AdminKind,
  type AdminPage,
  adminAck,
  adminPage,
  adminReceipt,
  type Assignment,
  adminAction,
} from '@kanghan/contracts';
import { z } from 'zod';
import { ClientError } from '../api';
import type { Storage } from '../offline/storage';
import { OrderIssue } from '../orders/gateway';

type Request = (path: string, body?: object, key?: string) => Promise<unknown>;
type ListQuery = { after?: string; search?: string; limit?: number };
export type AdminApi = {
  list(kind: AdminKind, query?: ListQuery): Promise<AdminPage>;
  change(data: AdminChange, key: string): Promise<AdminAck>;
  lookup(key: string): Promise<AdminAck | null>;
};
const checked = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success) throw new ClientError('protocol');
  return result.data;
};
export function adminApi(request: Request): AdminApi {
  return {
    async list(kind, query = {}) {
      const params = new URLSearchParams({ kind });
      if (kind === 'product') params.set('images', '1');
      if (query.after) params.set('after', query.after);
      if (query.search) params.set('search', query.search);
      if (query.limit) params.set('limit', String(query.limit));
      const page = checked(adminPage, await request(`/admin/entries?${params.toString()}`));
      if (
        page.kind !== kind ||
        page.entries.some((row) => row.kind !== kind) ||
        (page.nextCursor && page.nextCursor !== page.entries.at(-1)?.id)
      )
        throw new ClientError('protocol');
      return page;
    },
    async change(data, key) {
      return checked(adminAck, await request('/admin/changes', data, key));
    },
    async lookup(key) {
      try {
        return checked(adminReceipt, await request(`/admin/commands/${encodeURIComponent(key)}`)).result;
      } catch (error) {
        if (error instanceof OrderIssue && error.code === 'NOT_FOUND') return null;
        throw error;
      }
    },
  };
}

const pendingSchema = z.strictObject({
  key: z.uuid(),
  action: adminAction,
  id: z.string().min(1).max(80).nullable(),
  previousVersion: z.number().int().nonnegative(),
});
export type PendingChange = z.infer<typeof pendingSchema>;
export function adminReceipts(storage: Storage) {
  return (origin: string, user: string, location: string) => {
    const scope = JSON.stringify([origin, user, location, 'OWNER', 'administration']);
    const name = 'pending';
    return {
      async read() {
        const rows = await storage.get(scope, 'draft', name);
        if (!rows.length) return null;
        const pending = pendingSchema.parse(JSON.parse(rows[0].value));
        if (rows.length !== 1 || rows[0].lock !== pending.key) throw new ClientError('storage');
        return pending;
      },
      async start(pending: PendingChange) {
        await storage.write(
          scope,
          'draft',
          {
            name,
            value: JSON.stringify(pendingSchema.parse(pending)),
            saved: Date.now(),
            lock: pending.key,
          },
          '',
        );
      },
      clear: (key: string) => storage.remove(scope, name, key),
    };
  };
}
export type AdminReceipts = ReturnType<ReturnType<typeof adminReceipts>>;
export type AdminFactory = (
  token: string,
  scope: Assignment,
  userId: string,
) => {
  api: AdminApi;
  receipts: AdminReceipts;
};
export type AdminAccess = ReturnType<AdminFactory> & {
  uuid(): string;
  live(): boolean;
  denied(code: 'expired' | 'denied'): void;
};
const rejected = new Set([
  'INVALID_INPUT',
  'NOT_FOUND',
  'CATALOG_CONFLICT',
  'STAFF_CONFLICT',
  'STAFF_STATION_UNAVAILABLE',
  'STATION_HAS_WORK',
  'CATEGORY_IN_USE',
  'ROUTE_UNAVAILABLE',
]);

function matches(pending: PendingChange, ack: AdminAck) {
  return (
    ack.action === pending.action &&
    (pending.id ? ack.id === pending.id : z.uuid().safeParse(ack.id).success) &&
    (pending.action.startsWith('staff.')
      ? ack.version === pending.previousVersion + 1
      : ack.version > pending.previousVersion)
  );
}
export async function commitAdmin(access: AdminAccess, change: AdminChange) {
  const pending: PendingChange = {
    key: access.uuid(),
    action: change.action,
    id: 'id' in change ? change.id : null,
    previousVersion:
      'expectedCatalogVersion' in change
        ? change.expectedCatalogVersion
        : 'expectedVersion' in change
          ? change.expectedVersion
          : 0,
  };
  await access.receipts.start(pending).catch(() => {
    throw new ClientError('storage');
  });
  if (!access.live()) {
    await access.receipts.clear(pending.key);
    return;
  }
  let result: AdminAck;
  try {
    result = await access.api.change(change, pending.key);
  } catch (error) {
    if (error instanceof OrderIssue && rejected.has(error.code)) await access.receipts.clear(pending.key);
    throw error;
  }
  if (!matches(pending, result)) throw new ClientError('protocol');
  await access.receipts.clear(pending.key);
  return result;
}

export async function checkAdmin(access: AdminAccess, pending: PendingChange) {
  const result = await access.api.lookup(pending.key);
  if (!result) return null;
  if (!matches(pending, result)) throw new ClientError('protocol');
  await access.receipts.clear(pending.key);
  return result;
}
