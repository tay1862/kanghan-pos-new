import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const api = await localApi();
const { db, post } = api;
try {
  const { sql, expect, get, patch, owner, staff, kitchen, bar, staffId, kitchenId, barId, ticket, submit,
    inbox, detail, read, page, snapshot, batch, bill } = await notificationFixture(api);
  const users = [owner, staff, kitchen, bar];
  const counts = () => Promise.all(users.map(async user => (await inbox(user)).unreadCount));
  const initial = await snapshot(kitchen);
  assert.deepEqual(initial.tickets, []);
  assert.deepEqual((await snapshot(staff)).tickets.map(t => t.id), [ticket.id]);
  assert.deepEqual(await counts(), [0,0,0,0]);
  await expect(get('/notifications', undefined), 401, 'UNAUTHENTICATED');
  await expect(get('/notifications', staff, 'other'), 403, 'FORBIDDEN');
  await expect(get('/notifications?unread=1&actor=other', kitchen), 400);
  await expect(get('/sync/events?after=-1', owner), 400);
  await expect(get('/sync/events?limit=101', staff), 400);
  await expect(get('/sync/events?after=9007199254740992', staff), 400);
  console.log('PASS: authorized location snapshot, scope denial and bounded cursors');

  const key = randomUUID();
  const draft = [{ productId: 'rice', quantity: 2, note: 'private kitchen note' },
    { productId: 'drink', quantity: 1 }, { productId: 'coffee', quantity: 1 }];
  const orders = await Promise.all([submit(draft, key), submit(draft, key)]);
  const order = await expect(orders[0], 201);
  assert.deepEqual(await expect(orders[1], 201), order);
  await expect(submit([draft[0]], key), 409, 'IDEMPOTENCY_MISMATCH');
  const [a, b] = order.items[0].unitIds;
  const c = order.items[1].unitIds[0];
  const first = await counts();
  assert.deepEqual(first, [0,0,1,1]);
  const notice = (await inbox(kitchen)).notifications[0];
  assert.equal(notice.type, 'order.submitted');
  assert.equal((await inbox(bar)).notifications[0].id, notice.id);
  assert.deepEqual((await detail(kitchen, notice.id)).tickets, [
    { ticketId: null, ticketNo: ticket.ticketNo, position: ticket.position, stationNames: ['ຄົວ'] },
  ]);
  assert.deepEqual((await detail(bar, notice.id)).tickets[0].stationNames.sort(), ['ບາ','ຄາເຟ່'].sort());
  await expect(get('/notifications/' + notice.id, staff), 404, 'NOT_FOUND');
  await expect(patch('/notifications/' + notice.id + '/read', owner), 404, 'NOT_FOUND');
  assert.equal((await snapshot(kitchen)).units.length, 2);
  assert.equal((await snapshot(bar)).units.length, 2);
  assert.equal((await snapshot(owner)).units.length, 4);
  assert.equal((await snapshot(staff)).units.length, 0);
  assert.deepEqual((await inbox(bar, '', 'other')).notifications, []);
  assert.deepEqual((await page(bar, 0, 20, 'other')).events, []);
  console.log('PASS: three stations, one notice per assigned recipient, same-key order replay and private station context');

  const current = (await snapshot(owner)).watermark;
  await expect(batch('START', [a, c], 1));
  const readyKey = randomUUID();
  const ready = await Promise.all([batch('READY', [a, c], 2, readyKey), batch('READY', [a, c], 2, readyKey)]);
  assert.deepEqual(await expect(ready[0]), await expect(ready[1]));
  const second = await counts();
  assert.deepEqual(second, [1,1,2,2]);
  const broadcast = (await inbox(staff)).notifications[0];
  assert.equal(broadcast.type, 'production.ready');
  assert.equal((await detail(owner, broadcast.id)).tickets[0].ticketId, ticket.id);
  assert.deepEqual((await detail(bar, broadcast.id)).tickets[0].stationNames, ['ບາ']);
  assert.deepEqual((await detail(kitchen, broadcast.id)).tickets[0].stationNames, ['ຄົວ']);
  const replay = await page(kitchen, current);
  assert.deepEqual(replay.events.map(e => e.type), ['production.started','production.ready']);
  assert.equal(replay.events[1].eventId, broadcast.id);
  for (const data of [replay, await snapshot(owner), await detail(staff, broadcast.id), await inbox(kitchen)]) {
    const json = JSON.stringify(data);
    for (const secret of ['private', 'price', 'actorId', 'reason', 'correlationId', readyKey, key, 'payload']) {
      assert.equal(json.includes(secret), false);
    }
  }
  console.log('PASS: one bulk Ready notice for every active account including a dual-role Owner, filtered drill-down, no payload leakage');

  const mark = await Promise.all([read(staff, broadcast.id), read(staff, broadcast.id)]);
  assert.deepEqual(mark[0], mark[1]);
  assert.equal((await detail(owner, broadcast.id)).readAt, null);
  assert.equal((await inbox(staff, '?unread=1')).notifications.length, 0);
  assert.equal((await inbox(staff, '?unread=0')).notifications[0].readAt, mark[0].readAt);
  await assert.rejects(sql('UPDATE notifications SET read_at=NULL WHERE recipient_id=? AND event_id=?', staffId, broadcast.id).run());
  await assert.rejects(sql('DELETE FROM notifications WHERE event_id=?', broadcast.id).run());
  const p1 = await inbox(kitchen, '?limit=1');
  const p2 = await inbox(kitchen, '?limit=1&before=' + p1.nextCursor);
  assert.equal(p1.notifications[0].id, broadcast.id);
  assert.equal(p2.notifications[0].id, notice.id);
  assert.equal(p2.nextCursor, null);
  assert.equal(p2.unreadCount, 2);
  console.log('PASS: idempotent first-read timestamp, account isolation, unread filter and stable newest-first paging');

  const preBill = (await snapshot(bar)).watermark;
  const invoiceKey = randomUUID();
  await expect(bill(2, invoiceKey));
  await expect(bill(2, invoiceKey));
  const third = await counts();
  assert.deepEqual(third, [2,0,2,2]);
  const invoice = (await inbox(owner)).notifications[0];
  assert.equal(invoice.type, 'ticket.bill_requested');
  assert.equal((await detail(owner, invoice.id)).tickets[0].ticketId, ticket.id);
  await expect(get('/notifications/' + invoice.id, kitchen), 404);
  const route = { expectedVersion: 1, targetStation: 'bar', reason: 'private route reason' };
  await expect(post('/production/units/' + b + '/reroute', owner, route));
  const fourth = await counts();
  assert.deepEqual(fourth, [3,0,3,3]);
  const emptyPage = await page(kitchen, preBill, 1);
  assert.equal(emptyPage.hasMore, true);
  assert.deepEqual(emptyPage.events, []);
  assert.equal(emptyPage.nextCursor, invoice.sequence);
  const lastPage = await page(kitchen, emptyPage.nextCursor, 1);
  assert.equal(lastPage.hasMore, false);
  assert.deepEqual(lastPage.events.map(e => e.type), ['production.rerouted']);
  assert.equal((await page(kitchen, lastPage.nextCursor)).events.length, 0);
  assert.equal((await page(kitchen, lastPage.nextCursor + 1)).resyncRequired, true);
  assert.deepEqual((await detail(kitchen, lastPage.events[0].eventId)).tickets[0].stationNames, ['ຄົວ']);
  assert.deepEqual((await detail(bar, lastPage.events[0].eventId)).tickets[0].stationNames, ['ບາ']);
  console.log('EVIDENCE INBOX', JSON.stringify({ recipients: ['owner','staff','kitchen','bar+cafe'],
    order: first, ready: second, afterStaffReadAndBillRequest: third, afterReroute: fourth }));
  console.log('PASS: Owner-only bill, reroute to both stations and Owner, cursor crosses a hidden page and detects an invalid future cursor');

  await sql('DELETE FROM station_assignments WHERE user_id=?', kitchenId).run();
  assert.deepEqual((await inbox(kitchen)).notifications.map(row => row.type), ['production.ready']);
  assert.deepEqual((await detail(kitchen, broadcast.id)).tickets, []);
  await expect(get('/notifications/' + notice.id, kitchen), 404);
  await expect(patch('/notifications/' + notice.id + '/read', kitchen), 404);
  await sql("UPDATE memberships SET active=0 WHERE user_id=? AND location_id='restaurant'", barId).run();
  await expect(get('/sync/events', bar), 403, 'FORBIDDEN');
  await expect(get('/notifications', bar), 403, 'FORBIDDEN');
  const nextOrder = await expect(submit([{ productId: 'rice', quantity: 1 }]), 201);
  const id = nextOrder.items[0].unitIds[0];
  await expect(post('/production/units/' + id + '/start', owner, { expectedVersion: 1 }));
  await expect(post('/production/units/' + id + '/ready', owner, { expectedVersion: 2 }));
  await sql("UPDATE memberships SET active=1 WHERE user_id=? AND location_id='restaurant'", barId).run();
  await sql("INSERT INTO station_assignments(location_id,user_id,station_id) VALUES('restaurant',?,'kitchen')", kitchenId).run();
  assert.equal((await inbox(bar)).unreadCount, 3);
  assert.equal((await inbox(kitchen)).unreadCount, 4);
  assert.deepEqual((await page(bar, lastPage.nextCursor)).events, []);
  console.log('PASS: revoked station access, disabled users excluded at commit and no historical recipient expansion');

  const tables = ['tickets','order_batches','order_items','order_item_catalog','production_units','bill_allocations',
    'command_receipts','audit_logs','outbox_events','notifications','push_delivery_jobs','sqlite_sequence'];
  const state = async () => (await db.batch(tables.map(t => sql('SELECT * FROM ' + t + ' ORDER BY rowid')))).map(r => r.results);
  const before = await state();
  const faultKey = randomUUID();
  await sql(`CREATE TRIGGER qa_skip_notify BEFORE INSERT ON notifications WHEN NEW.recipient_id='${barId}'
    BEGIN SELECT RAISE(IGNORE); END`).run();
  await expect(submit(draft, faultKey), 503, 'DEPENDENCY_UNAVAILABLE');
  assert.deepEqual(await state(), before);
  await sql('DROP TRIGGER qa_skip_notify').run();
  await expect(submit(draft, faultKey), 201);
  assert.equal((await sql('SELECT COUNT(*) n FROM notification_guard').first()).n, 0);
  assert.deepEqual((await sql('PRAGMA foreign_key_check').all()).results, []);
  console.log('PASS: omitted recipient rolls the entire order back across 12 tables and allows a safe retry');

  for (const times of [30, 25]) await expect(submit([{ productId: 'rice', quantity: times }]), 201);
  const busy = await snapshot(kitchen);
  assert.equal(busy.units.length, 50);
  assert.equal(busy.unitsTruncated, true);
  assert.equal(busy.unreadCount, (await inbox(kitchen)).unreadCount);
  const gap = await sql("SELECT sequence FROM outbox_events WHERE event_type='production.started' ORDER BY sequence DESC LIMIT 1").first();
  await sql('DELETE FROM outbox_events WHERE sequence=?', gap.sequence).run();
  const resync = await page(kitchen, gap.sequence - 1);
  assert.equal(resync.resyncRequired, true);
  assert.deepEqual(resync.events, []);
  assert.equal((await page(kitchen, busy.watermark)).resyncRequired, false);
  console.log('PASS: bounded 50-unit snapshot and explicit resync after an event history gap');
} finally {
  await api.dispose();
}
