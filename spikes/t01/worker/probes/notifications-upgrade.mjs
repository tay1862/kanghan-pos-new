import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inboxPage, replayFrame, syncSnapshot } from '../../../../packages/contracts/src/notifications.ts';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const bundle = process.argv[2];
assert.ok(bundle, 'Pass the path to the T13 fixture Worker');
const state = await mkdtemp(join(tmpdir(), 'kanghan-inbox-upgrade-'));
const through = '0012_production_history.sql';
const tables = ['tickets','ticket_location_history','ticket_merges','order_batches','order_items','order_item_catalog',
  'production_units','production_events','bills','bill_allocations','command_receipts','audit_logs','outbox_events','sqlite_sequence'];
const capture = async db => (await db.batch(tables.map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid'))))
  .map(rows => rows.results);

async function seed() {
  const api = await localApi({ bundle, state });
  try {
    const { accounts, submit, expect, ticket, batch, bill, sql } = await notificationFixture(api, through);
    const order = await expect(submit([{ productId: 'rice', quantity: 2 }]), 201);
    const [a] = order.items[0].unitIds;
    await expect(batch('START', [a], 1));
    const readyKey = randomUUID();
    const ready = await expect(batch('READY', [a], 2, readyKey));
    const billKey = randomUUID();
    const requested = await expect(bill(2, billKey));
    const before = await capture(api.db);
    const { cursor } = await sql('SELECT MAX(sequence) AS cursor FROM outbox_events').first();
    return { before, accounts, order, ticket, ready, readyKey, requested, billKey, cursor };
  } finally { await api.dispose(); }
}

async function upgrade({ before, accounts, order, ticket, ready, readyKey, requested, billKey, cursor }) {
  const { db, applyMigration, migrations, send, check, login, post, dispose } = await localApi({ state });
  try {
    for (const name of migrations.filter(file => file > through)) await applyMigration(name);
    const [owner, staff, cook] = await Promise.all(accounts.slice(0, 3).map(login));
    const get = async (path, cookie = staff) => check(await send('/api/v1' + path, { cookie }), 200);
    const [a, b] = order.items[0].unitIds;
    assert.deepEqual(await check(await post('/production/units/bulk', owner,
      { action: 'READY', units: [{ id: a, expectedVersion: 2 }] }, readyKey), 200), ready);
    assert.deepEqual(await check(await post('/tickets/' + ticket.id + '/request-bill', staff,
      { expectedVersion: 2 }, billKey), 200), requested);
    assert.deepEqual(await capture(db), before);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM notifications').first()).n, 0);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM push_delivery_jobs').first()).n, 0);
    assert.equal(replayFrame.parse(await get('/sync/events?after=0')).resyncRequired, true);
    const snapshot = syncSnapshot.parse(await get('/sync/snapshot', cook));
    assert.equal(snapshot.watermark, cursor);
    assert.deepEqual(snapshot.units.map(u => u.id), [b]);
    await check(await post('/production/units/' + b + '/start', cook, { expectedVersion: 1 }), 200);
    await check(await post('/production/units/' + b + '/ready', cook, { expectedVersion: 2 }), 200);
    const events = replayFrame.parse(await get('/sync/events?after=' + cursor));
    assert.deepEqual(events.events.map(e => e.type), ['production.started','production.ready']);
    const inbox = inboxPage.parse(await get('/notifications'));
    assert.equal(inbox.unreadCount, 1);
    assert.equal(inbox.notifications[0].id, events.events[1].eventId);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM notifications').first()).n, 4);
    assert.equal((await get('/tickets/' + ticket.id)).itemSubtotalLak, 50000);
    assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()).results, []);
    console.log('PASS: T13 upgrade preserves 14 tables and two exact receipts, no historical notices, one new Ready for four accounts with 50000 LAK unchanged');
  } finally { await dispose(); }
}

try {
  await upgrade(await seed());
} finally {
  await rm(state, { recursive: true, force: true });
}
