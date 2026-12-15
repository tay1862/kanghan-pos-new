// Seed with the actual T14 Worker, then apply only the new billing migration.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const bundle = process.argv[2];
assert.ok(bundle, 'Pass the path to the T14 fixture Worker');
const state = await mkdtemp(join(tmpdir(), 'kanghan-billing-upgrade-'));
const through = '0014_notification_transport.sql';
const tables = [
  'tickets',
  'ticket_location_history',
  'ticket_merges',
  'order_batches',
  'order_items',
  'order_item_catalog',
  'production_units',
  'production_events',
  'bills',
  'bill_allocations',
  'command_receipts',
  'audit_logs',
  'outbox_events',
  'notifications',
  'sync_floors',
  'push_delivery_jobs',
  'sqlite_sequence',
];
const capture = async (db) =>
  (await db.batch(tables.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`)))).map(
    (rows) => rows.results,
  );

async function seed() {
  const api = await localApi({ bundle, state });
  try {
    const f = await notificationFixture(api, through);
    const source = await f.create('ສວນ 8');
    const order = await f.expect(f.submit([{ productId: 'rice', quantity: 3 }], randomUUID(), source.id), 201);
    const drink = await f.expect(f.submit([{ productId: 'drink', quantity: 1 }]), 201);
    const ids = order.items[0].unitIds;
    await f.expect(f.batch('START', [ids[0]], 1));
    await f.expect(f.batch('READY', [ids[0]], 2));
    const merge = { sourceId: source.id, targetId: f.ticket.id, sourceVersion: 2, targetVersion: 2 };
    const key = randomUUID();
    const merged = await f.expect(api.post('/tickets/merge', f.staff, merge, key));
    const billKey = randomUUID();
    const requested = await f.expect(f.bill(merged.targetVersion, billKey));
    const inbox = await f.inbox(f.owner);
    return {
      before: await capture(api.db),
      accounts: f.accounts,
      key,
      merged,
      merge,
      billKey,
      requested,
      inbox,
      ids: [...ids, drink.items[0].unitIds[0]],
    };
  } finally {
    await api.dispose();
  }
}
async function upgrade(f) {
  const api = await localApi({ state });
  try {
    const { db, applyMigration, migrations, post, login, send, check } = api;
    for (const file of migrations.filter((name) => name > through)) await applyMigration(file);
    const [owner, staff] = await Promise.all(f.accounts.slice(0, 2).map(login));
    const get = async (path) => check(await send(`/api/v1${path}`, { cookie: owner }), 200);
    const base = `/tickets/${f.merge.targetId}`;
    assert.deepEqual(await check(await post('/tickets/merge', staff, f.merge, f.key), 200), f.merged);
    assert.deepEqual(
      await check(
        await post(`${base}/request-bill`, staff, { expectedVersion: f.merged.targetVersion }, f.billKey),
        200,
      ),
      f.requested,
    );
    assert.deepEqual(await capture(db), f.before);
    assert.deepEqual(await get('/notifications'), f.inbox);
    const original = await get(`${base}/bills`);
    assert.equal(original.itemSubtotalLak, 90000);
    assert.equal(original.status, 'BILL_REQUESTED');
    await check(
      await post(`/tickets/${f.merge.sourceId}/checkout`, owner, { expectedVersion: 3 }),
      409,
      'TICKET_MERGED',
    );
    const data = {
      expectedVersion: original.version,
      billId: original.bills[0].billId,
      groups: [f.ids.slice(0, 2), f.ids.slice(2)],
    };
    const result = await check(await post(`${base}/split`, owner, data), 200);
    assert.deepEqual(
      result.bills.map((b) => b.subtotalLak),
      [50000, 40000],
    );
    assert.deepEqual(await get(`${base}/bills`), result);
    assert.deepEqual(await get('/notifications'), f.inbox);
    const detail = await get(base);
    assert.equal(detail.itemSubtotalLak, 90000);
    assert.equal(detail.readyCount, 1);
    assert.deepEqual(detail.portions.map((r) => r.unitId).sort(), f.ids.slice().sort());
    assert.equal(detail.portions.filter((row) => row.originalTicketId === f.merge.sourceId).length, 3);
    assert.deepEqual((await capture(db)).slice(1, 8), f.before.slice(1, 8));
    const reopened = await check(await post(`${base}/reopen`, owner, { expectedVersion: result.version }), 200);
    assert.deepEqual(reopened.bills, original.bills);
    assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length, 0);
    console.log(
      'PASS: T14 upgrade preserves 17 tables, two receipts and inbox, splits a merged ticket into 50000 + 40000 LAK and reopens with four original portions',
    );
  } finally {
    await api.dispose();
  }
}
try {
  await upgrade(await seed());
} finally {
  await rm(state, { recursive: true, force: true });
}
