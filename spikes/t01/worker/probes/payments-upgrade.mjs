// Seed with the actual T15 Worker, then apply only the new payment migration.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const bundle = process.argv[2];
assert.ok(bundle, 'Pass the path to the T15 fixture Worker');
const state = await mkdtemp(join(tmpdir(), 'kanghan-payments-upgrade-'));
const through = '0015_bill_splits.sql';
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
  'bill_split_parts',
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
    const meal = await f.expect(
      f.submit([
        { productId: 'rice', quantity: 3 },
        { productId: 'drink', quantity: 1 },
      ]),
      201,
    );
    const ids = meal.items.flatMap((x) => x.unitIds);
    await f.expect(f.batch('START', ids.slice(0, 1), 1));
    await f.expect(f.batch('READY', ids.slice(0, 1), 2));
    const base = `/tickets/${f.ticket.id}`;
    const original = await f.expect(f.get(`${base}/bills`, f.owner));
    const key = randomUUID();
    const split = {
      expectedVersion: 2,
      billId: original.bills[0].billId,
      groups: [ids.slice(0, 2), ids.slice(2)],
    };
    const bills = await f.expect(api.post(`${base}/split`, f.owner, split, key));
    const spare = await f.create('ສວນ 8');
    await f.expect(f.submit(undefined, randomUUID(), spare.id), 201);
    const lockKey = randomUUID();
    const lockPath = `/tickets/${spare.id}/checkout`;
    const locked = await f.expect(api.post(lockPath, f.owner, { expectedVersion: 2 }, lockKey));
    return {
      before: await capture(api.db),
      accounts: f.accounts,
      ids,
      base,
      bills,
      key,
      split,
      lockPath,
      lockKey,
      locked,
      inbox: await f.inbox(f.owner),
    };
  } finally {
    await api.dispose();
  }
}

async function upgrade(f) {
  const api = await localApi({ state });
  try {
    for (const name of api.migrations.filter((m) => m > through)) await api.applyMigration(name);
    const owner = await api.login(f.accounts[0]);
    const write = (path, body, key) => api.post(path, owner, body, key).then((r) => api.check(r, 200));
    const get = (path) => api.send(`/api/v1${path}`, { cookie: owner }).then((r) => api.check(r, 200));
    assert.deepEqual(await write(`${f.base}/split`, f.split, f.key), f.bills);
    assert.deepEqual(await write(f.lockPath, { expectedVersion: 2 }, f.lockKey), f.locked);
    assert.deepEqual(await get('/notifications'), f.inbox);
    assert.deepEqual(await capture(api.db), f.before);
    assert.equal((await api.db.prepare('SELECT COUNT(*) n FROM payment_entries').first()).n, 0);
    const settlement = () => get(`${f.base}/settlement`);
    const before = await settlement();
    assert.deepEqual(
      before.bills.map((b) => b.billId),
      f.bills.bills.map((b) => b.billId),
    );
    assert.deepEqual(
      before.bills.map((b) => b.dueLak),
      [50000, 40000],
    );
    const [a, b] = before.bills;
    await write(`${f.base}/payments`, {
      billId: a.billId,
      expectedVersion: 3,
      tenders: [{ method: 'CASH', tenderedLak: 60000 }],
    });
    const paid = await write(`${f.base}/payments`, {
      billId: b.billId,
      expectedVersion: 4,
      tenders: [{ method: 'TRANSFER', verifiedByOwner: true, reference: 'UPGRADE-TEST-1', amountLak: 40000 }],
    });
    const warn = await api.post(`${f.base}/close`, owner, { expectedVersion: paid.version });
    assert.equal(warn.status, 409);
    const { pendingCount, pendingConfirmation } = (await warn.json()).error.details;
    assert.equal(pendingCount, 3);
    await write(`${f.base}/close`, { expectedVersion: 5, pendingConfirmation });
    await write(`${f.base}/refunds`, {
      paymentId: paid.entryId,
      expectedVersion: 6,
      method: 'TRANSFER',
      amountLak: 5000,
      reference: 'UPGRADE-TEST-2',
      verifiedByOwner: true,
      reason: 'ທົດສອບ',
    });
    const after = await settlement();
    assert.deepEqual([after.version, after.status, after.netLak, after.dueLak], [7, 'CLOSED', 85000, 0]);
    assert.deepEqual(await get('/notifications'), f.inbox);
    const detail = await get(f.base);
    assert.equal(detail.readyCount, 1);
    assert.deepEqual(detail.portions.map((p) => p.unitId).sort(), f.ids.slice().sort());
    const end = await capture(api.db);
    for (const table of [
      'order_batches',
      'order_items',
      'order_item_catalog',
      'production_units',
      'production_events',
      'bill_allocations',
      'bill_split_parts',
    ]) {
      const i = tables.indexOf(table);
      assert.deepEqual(end[i], f.before[i]);
    }
    assert.equal((await api.db.prepare('PRAGMA foreign_key_check').all()).results.length, 0);
    console.log(
      'PASS: T15 upgrade preserves 18 tables, two receipts and inbox. Original split 50000 + 40000 LAK, close with three pending, refund 5000, net 85000, four original units',
    );
  } finally {
    await api.dispose();
  }
}
try {
  await upgrade(await seed());
} finally {
  await rm(state, { force: true, recursive: true });
}
