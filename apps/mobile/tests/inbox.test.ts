import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Assignment } from '@kanghan/contracts';
import { notificationSync, type Client } from '../notification-sync';
import { ClientError } from '../src/api';
import { testSession } from './fixtures/session';
import { checkpoints } from '../src/inbox/cursor';
import { type Hooks, type InboxApi, type Notice, type Page, notificationApi } from '../src/inbox/gateway';
import { Inbox } from '../src/inbox/inbox';
import { day, dateLabel } from '../src/inbox/labels';

const origin = 'https://sample.test';
const active: Assignment = { role: 'STAFF', locationName: 'ສວນ', locationId: 'a' };
const at = '2026-12-19T17:01:00.000Z';
const scope = { userId: 'one', locationId: active.locationId };
const row: Notice = {
  id: crypto.randomUUID(),
  sequence: 9,
  type: 'production.ready',
  occurredAt: at,
  readAt: null,
};
const other = { ...row, id: crypto.randomUUID(), sequence: 5 };
const page: Page = { notifications: [row, other], nextCursor: null, unreadCount: 2 };
const tick = () => new Promise<void>((ok) => setTimeout(ok, 0));

test('real SQLite survives close, resets a cursor and isolates origin, user, role and branch', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'inbox-'));
  const path = join(folder, 'local.db');
  const adapter = (db: Database) =>
    checkpoints(async () => ({
      async execAsync(query) {
        db.exec(query);
      },
      async getFirstAsync<T>(query: string, ...values: string[]) {
        return db.query(query).get(...values) as T | null;
      },
      async runAsync(query, ...values) {
        return db.query(query).run(...values);
      },
    }));
  let db = new Database(path);
  try {
    const first = adapter(db).scoped(origin, 'one', active);
    expect(await first.restore()).toBeUndefined();
    await first.save(84);
    db.close();
    db = new Database(path);
    const again = adapter(db);
    const restored = again.scoped(origin, 'one', active);
    expect(await restored.restore()).toBe(84);
    expect(await again.scoped(origin, 'two', active).restore()).toBeUndefined();
    expect(await again.scoped(origin, 'one', { ...active, role: 'OWNER' }).restore()).toBeUndefined();
    expect(await again.scoped(origin, 'one', { ...active, locationId: 'b' }).restore()).toBeUndefined();
    expect(await again.scoped('https://other.test', 'one', active).restore()).toBeUndefined();
    await restored.save(2);
    expect(await restored.restore()).toBe(2);
    await expect(restored.save(-1)).rejects.toThrow();
    expect(db.query('SELECT * FROM notification_cursors').all()).toEqual([
      { account: 'one', location: 'a', role: 'STAFF', origin, sequence: 2 },
    ]);
  } finally {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('gateway rejects duplicate, misordered and mislabeled rows or cross-station ticket ids', async () => {
  const api = (result: unknown) =>
    notificationApi(async () => result, origin, { ...active, role: 'PRODUCTION' }, 'one');
  for (const bad of [
    { ...page, notifications: [row, row] },
    { ...page, notifications: [other, row] },
    { ...page, nextCursor: 1 },
    { ...page, unreadCount: 1 },
    { ...page, notifications: [{ ...row, readAt: at }] },
  ])
    await expect(api(bad).page(true)).rejects.toThrow();
  await expect(api(page).page(false, 9)).rejects.toThrow();
  await expect(api({ ...other, tickets: [] }).detail(row)).rejects.toThrow();
  await expect(
    api({
      ...row,
      tickets: [{ ticketId: crypto.randomUUID(), position: 'A', ticketNo: 1, stationNames: [] }],
    }).detail(row),
  ).rejects.toThrow();
  await expect(api({ id: other.id, readAt: at }).read(row)).rejects.toThrow();
  await expect(api({}).detail({ ...row, id: '../' })).rejects.toThrow();
});

function fixture(custom: Partial<InboxApi> = {}) {
  let hooks: Hooks;
  let disposed = 0,
    revoked = 0;
  const counts: number[] = [];
  let data = page;
  const publish = async () => {
    await hooks.publish({ scope, events: [], inbox: data, cursor: 9 });
  };
  const api: InboxApi = {
    page: async () => data,
    detail: async (n) => ({ ...n, tickets: [] }),
    read: async (n) => ({ id: n.id, readAt: at }),
    watch: (h) => {
      hooks = h;
      return {
        dispose() {
          disposed++;
        },
        refresh: publish,
      };
    },
    ...custom,
  };
  const box = new Inbox(
    api,
    (count) => counts.push(count),
    () => revoked++,
  );
  box.start();
  return {
    box,
    counts,
    publish,
    disposed: () => disposed,
    revoked: () => revoked,
    update: (next: Page) => {
      data = next;
    },
  };
}

test('reading waits for a server acknowledgement and repeated taps issue one write', async () => {
  let calls = 0;
  const wait = Promise.withResolvers<{ id: string; readAt: string }>();
  const f = fixture({
    async read() {
      calls++;
      return wait.promise;
    },
  });
  await f.publish();
  await f.box.select(row);
  expect(f.box.snapshot().detail?.readAt).toBeNull();
  const pending = f.box.acknowledge();
  await f.box.acknowledge();
  expect(calls).toBe(1);
  expect(f.box.snapshot().page?.unreadCount).toBe(2);
  f.update({ ...page, notifications: [{ ...row, readAt: at }, other], unreadCount: 1 });
  wait.resolve({ id: row.id, readAt: at });
  await pending;
  expect(f.box.snapshot().page?.unreadCount).toBe(1);
  expect(f.counts.at(-1)).toBe(1);
  await f.box.acknowledge();
  expect(calls).toBe(1);
  f.box.dispose();
});

test('lost acknowledgement reconciles against server truth, failed one stays unread', async () => {
  const f = fixture({
    async read() {
      throw new Error('offline');
    },
  });
  await f.publish();
  await f.box.select(row);
  await f.box.acknowledge();
  expect(f.box.snapshot().error).toBe('read');
  expect(f.counts.at(-1)).toBe(2);
  f.update({ ...page, notifications: [{ ...row, readAt: at }, other], unreadCount: 1 });
  await f.publish();
  expect(f.box.snapshot().error).toBeUndefined();
  expect(f.box.snapshot().page?.unreadCount).toBe(1);
  f.box.dispose();
});

test('out-of-order context, navigation, retry and disappearing station context', async () => {
  let fail = true;
  const slow = Promise.withResolvers<Notice>();
  const f = fixture({
    async page(unread, before) {
      expect(unread).toBe(true);
      expect(before).toBe(9);
      if (fail) throw new Error('offline');
      return { ...page, notifications: [other] };
    },
    async detail(n) {
      if (n === row) await slow.promise;
      return { ...n, tickets: [] };
    },
  });
  await f.publish();
  const first = f.box.select(row);
  await f.box.select(other);
  slow.resolve(row);
  await first;
  expect(f.box.snapshot().detail?.id).toBe(other.id);
  await f.box.list(true, [9]);
  expect(f.box.snapshot().error).toBe('page');
  expect(f.box.snapshot().unreadOnly).toBe(false);
  fail = false;
  await f.box.refresh();
  expect(f.box.snapshot()).toMatchObject({ unreadOnly: true, history: [9], page: { notifications: [other] } });
  f.box.dispose();
  await f.publish();
  expect(f.box.snapshot().page).toBeUndefined();
  expect(f.disposed()).toBe(1);
});

test('recheck visible context after a hint and clear it when a grant goes away', async () => {
  let allowed = true;
  const f = fixture({
    async detail(n) {
      return {
        ...n,
        tickets: allowed ? [{ ticketId: null, ticketNo: 4, position: 'ສວນ', stationNames: ['ຄົວ'] }] : [],
      };
    },
  });
  await f.publish();
  await f.box.select(row);
  expect(f.box.snapshot().detail?.tickets).toHaveLength(1);
  allowed = false;
  await f.publish();
  expect(f.box.snapshot().detail?.tickets).toHaveLength(0);
  f.update({ ...page, notifications: [] });
  await f.publish();
  expect(f.box.snapshot().detail).toBeUndefined();
  f.box.dispose();
});

test('a denied detail clears the view and late results cannot revive it', async () => {
  const f = fixture({
    detail: async () => {
      throw new ClientError('denied');
    },
  });
  await f.publish();
  await f.box.select(row);
  await f.publish();
  expect(f.box.snapshot().page).toBeUndefined();
  expect(f.revoked()).toBe(1);
  expect(f.disposed()).toBe(1);
});

test('app suspension, role change and sign-out dispose the previous account feed', async () => {
  const session = testSession();
  await session.start();
  await session.login('owner.test', '');
  const initial = session.inbox;
  await initial?.refresh();
  expect(initial?.snapshot().page?.unreadCount).toBe(2);
  session.openInbox();
  session.foreground(false);
  expect(initial?.snapshot().page).toBeUndefined();
  expect(session.inbox).toBeUndefined();
  session.foreground(true);
  await tick();
  const restored = session.inbox;
  expect(restored).toBeDefined();
  expect(restored).not.toBe(initial);
  const home = session.snapshot();
  if (home.page !== 'home') throw new Error('Missing home');
  await session.refresh(home.identity.roles[1]);
  expect(restored?.snapshot().page).toBeUndefined();
  const staff = session.inbox;
  await staff?.refresh();
  expect(staff?.snapshot().page?.unreadCount).toBe(1);
  await session.logout();
  expect(staff?.snapshot().page).toBeUndefined();
  expect(session.inbox).toBeUndefined();
});

test('commit after publication, retry same checkpoint on bad inbox, and stop on expired client', async () => {
  const log: string[] = [];
  let reject = true,
    revoked = 0,
    expired = false;
  const sync = notificationSync(scope, {
    async restore() {
      return 6;
    },
    async save(n) {
      log.push(`save-${n}`);
    },
    async request(_, path) {
      if (path === '/realtime/grant') throw new Error('no websocket');
      log.push(path);
      if (expired) throw new ClientError('expired');
      if (path === '/notifications') return page;
      return { events: [], watermark: 9, nextCursor: 9, hasMore: false, resyncRequired: false };
    },
    open() {
      throw new Error('no socket');
    },
    async publish() {
      if (reject) throw new Error('fail');
      log.push('applied');
    },
    revoked() {
      revoked++;
    },
  });
  try {
    sync.foreground(true);
    await sync.refresh();
    expect(log).not.toContain('save-9');
    reject = false;
    await sync.refresh();
    expect(log.at(-3)).toBe('/notifications');
    expect(log.at(-2)).toBe('applied');
    expect(log.at(-1)).toBe('save-9');
    expect(log.filter((x) => x.startsWith('/sync/events?after=6'))).toHaveLength(3);
    expired = true;
    await sync.refresh();
    expect(revoked).toBe(1);
    const before = log.length;
    await sync.refresh();
    expect(log).toHaveLength(before);
  } finally {
    sync.dispose();
  }
});

test('SQLite failure still permits authoritative snapshots and in-memory replay', async () => {
  let storageErrors = 0,
    updates = 0;
  const client: Client = {
    async restore() {
      throw new Error('storage');
    },
    async save() {
      throw new Error('storage');
    },
    storageFailed() {
      storageErrors++;
    },
    revoked() {
      throw new Error('unexpected');
    },
    open() {
      throw new Error('no socket');
    },
    async request(_, path) {
      if (path === '/realtime/grant') throw new Error('offline');
      if (path === '/sync/snapshot')
        return {
          watermark: 9,
          tickets: [],
          units: [],
          ticketsTruncated: false,
          unitsTruncated: false,
          unreadCount: 2,
        };
      if (path === '/notifications') return page;
      expect(path).toBe('/sync/events?after=9&limit=100');
      return { events: [], watermark: 9, nextCursor: 9, hasMore: false, resyncRequired: false };
    },
    publish() {
      updates++;
    },
  };
  const sync = notificationSync(scope, client);
  try {
    sync.foreground(true);
    await sync.refresh();
    expect(updates).toBe(2);
    expect(storageErrors).toBe(3);
  } finally {
    sync.dispose();
  }
});

test('notification dates use the Lao business day around UTC midnight', () => {
  const now = Date.parse(at);
  expect(day(now)).toBe('2026-12-20');
  expect(dateLabel(day(now), 'lo', now)).toBe('ມື້ນີ້');
  expect(dateLabel(day(now - 120000), 'en', now)).toBe('Yesterday');
  expect(dateLabel('2026-12-15', 'th', now)).toBe('15/12/2026');
});
