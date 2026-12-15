import { expect, test } from 'bun:test';
import { notificationSync } from './notification-sync';

const scope = { userId: 'recipient', locationId: 'restaurant' };
const empty = { unreadCount: 0, notifications: [], nextCursor: null };
const snapshot = { tickets: [], units: [], ticketsTruncated: false, unitsTruncated: false, unreadCount: 0, watermark: 5 };
const event = { eventId: crypto.randomUUID(), locationId: 'restaurant', type: 'production.ready', sequence: 7,
  schemaVersion: 1, occurredAt: '2026-12-15T00:00:00.000Z' };
const grant = { grant: '1'.repeat(64), protocol: 'kanghan.realtime.v1', expiresAt: Date.now() + 30000 };
const end = { events: [], nextCursor: 7, watermark: 7, hasMore: false, resyncRequired: false };
type Adapter = Parameters<typeof notificationSync>[1];
type View = Parameters<Adapter['publish']>[0];

function fixture(reply: (path: string) => Promise<unknown>) {
  const views: View[] = [];
  const paths: string[] = [];
  let revoked = 0;
  let closed = 0;
  const ws: ReturnType<Adapter['open']> = { onopen: null, onerror: null, onmessage: null, onclose: null, close: () => { closed++; } };
  const sync = notificationSync(scope, {
    async request(account, path) {
      expect(account).toEqual(scope);
      paths.push(path);
      if (path === '/realtime/grant') return grant;
      return reply(path);
    },
    open(protocols) {
      expect(protocols).toEqual([grant.protocol, `grant.${grant.grant}`]);
      return ws;
    },
    publish: data => { views.push(data); },
    revoked: () => { revoked++; },
  });
  return { sync, views, paths, ws, revoked: () => revoked, closed: () => closed };
}

test('foreground startup, a hidden page and duplicate refresh hints yield one ordered update', async () => {
  const f = fixture(async path => {
    if (path === '/sync/snapshot') return snapshot;
    if (path === '/notifications') return empty;
    if (path.includes('after=5&')) return { ...end, hasMore: true, nextCursor: 6 };
    if (path.includes('after=6&')) return { ...end, events: [event] };
    return end;
  });
  try {
    f.sync.foreground(true);
    await Promise.all([f.sync.refresh(), f.sync.refresh()]);
    expect(f.views.flatMap(v => v.events.map(e => e.eventId))).toEqual([event.eventId]);
    expect(f.views.at(-1)?.cursor).toBe(7);
    f.sync.foreground(false);
    const calls = f.paths.length;
    await f.sync.refresh();
    expect(f.paths.length).toBe(calls);
    f.sync.foreground(true);
    await f.sync.refresh();
    expect(f.paths.some(path => path.includes('after=7&'))).toBe(true);
    expect(f.views.flatMap(v => v.events)).toHaveLength(1);
    expect(f.closed()).toBe(1);
  } finally { f.sync.dispose(); }
});

test('a failed inbox fetch leaves the prior cursor intact and a history gap resets the snapshot', async () => {
  let reads = 0;
  const f = fixture(async path => {
    if (path === '/sync/snapshot') return { ...snapshot, watermark: reads >= 3 ? 10 : 5 };
    if (path === '/notifications') {
      if (++reads === 2) throw new Error('offline');
      return empty;
    }
    return reads >= 3 ? { ...end, resyncRequired: true } : { ...end, events: [event] };
  });
  try {
    f.sync.foreground(true);
    await f.sync.refresh();
    expect(f.views.at(-1)?.cursor).toBe(5);
    await f.sync.refresh();
    expect(f.views.at(-1)?.cursor).toBe(7);
    expect(f.paths.filter(path => path.includes('after=5&'))).toHaveLength(2);
    await f.sync.refresh();
    expect(f.views.at(-1)?.snapshot?.watermark).toBe(10);
  } finally { f.sync.dispose(); }
});

test('malformed, out-of-scope and regressive changes never reach the app', async () => {
  for (const bad of [
    { ...end, events: [{ ...event, locationId: 'other' }] },
    { ...end, nextCursor: 4 },
    { ...end, events: [event, event] },
    { ...end, events: [{ ...event, payload: { note: 'private' } }] },
    { ...end, hasMore: true, nextCursor: 5 },
  ]) {
    const f = fixture(async path => path === '/sync/snapshot' ? snapshot : path === '/notifications' ? empty : bad);
    try {
      f.sync.foreground(true);
      await f.sync.refresh();
      expect(f.views).toHaveLength(1);
      expect(f.views[0].cursor).toBe(5);
    } finally { f.sync.dispose(); }
  }
});

test('disposal drops late data and an authorization error stops further work', async () => {
  let finish: ((value: unknown) => void) | undefined;
  const held = fixture(async () => new Promise(resolve => { finish = resolve; }));
  held.sync.foreground(true);
  const done = held.sync.refresh();
  held.sync.dispose();
  finish?.(snapshot);
  await done;
  expect(held.views).toHaveLength(0);
  const denied = fixture(async () => { throw { status: 403 }; });
  try {
    denied.sync.foreground(true);
    await denied.sync.refresh();
    const count = denied.paths.length;
    await denied.sync.refresh();
    expect(denied.paths.length).toBe(count);
    expect(denied.revoked()).toBe(1);
    expect(denied.views).toHaveLength(0);
  } finally { denied.sync.dispose(); }
});
