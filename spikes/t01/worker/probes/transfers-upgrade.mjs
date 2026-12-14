// Seed a temporary D1 using the T11 fixture Worker and switch to the current Worker on the same database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ticketDetail, ticketsMerged } from '../../../../packages/contracts/src/tickets.ts';
import { localApi } from './local-api.mjs';

const bundle = process.argv[2];
assert.ok(bundle, 'Pass the T11 local-test-worker.js bundle');
const state = await mkdtemp(join(tmpdir(), 'kanghan-transfer-upgrade-'));
const sourceId = randomUUID();
const targetId = randomUUID();
const moveKey = randomUUID();
const mergeKey = randomUUID();
const movePath = '/tickets/' + sourceId + '/move';
const moveData = { position: 'ສາລາ 5', expectedVersion: 2 };
const mergeData = { sourceId, targetId, sourceVersion: 3, targetVersion: 1 };
const tables = ['tickets', 'ticket_location_history', 'ticket_merges', 'order_batches', 'order_items', 'order_item_catalog',
  'production_units', 'bills', 'bill_allocations', 'command_receipts', 'audit_logs', 'outbox_events', 'sqlite_sequence'];
const snapshot = async db => (await db.batch(tables.map(t => db.prepare('SELECT * FROM ' + t + ' ORDER BY rowid'))))
  .map(row => row.results);

async function seed() {
  const { db, migrations, applyMigration, send, login, check, post, dispose } = await localApi({ bundle, state });
  try {
    for (const migration of migrations.filter(file => file <= '0010_order_integrity.sql')) await applyMigration(migration);
    const [owner, staff] = await (await send('/test-fixtures', { method: 'POST' })).json();
    const cookie = await login(staff);
    await check(await post('/business-days/open', await login(owner), { openingFloatLak: 0 }), 201);
    for (const [clientTicketId, position] of [[sourceId, 'ເດີ່ນ'], [targetId, 'ສາລາ 6']]) {
      await check(await post('/tickets', cookie, { clientTicketId, position }), 201);
    }
    await db.batch([
      db.prepare("INSERT INTO stations(location_id,id,code,name) VALUES('restaurant','kitchen','K','Kitchen')"),
      db.prepare("INSERT INTO categories(location_id,id,name,default_station_id) VALUES('restaurant','food','Food','kitchen')"),
      db.prepare("INSERT INTO products(location_id,id,category_id,name,price_lak) VALUES('restaurant','rice','food','ເຂົ້າ',25000)"),
    ]);
    const { catalogVersion } = await check(await send('/api/v1/products', { cookie }), 200);
    const order = await check(await post('/tickets/' + sourceId + '/orders', cookie,
      { catalogVersion, items: [{ productId: 'rice', quantity: 2 }] }), 201);
    const moved = await check(await post(movePath, cookie, moveData, moveKey), 200);
    const merged = await check(await post('/tickets/merge', cookie, mergeData, mergeKey), 200);
    assert.deepEqual(merged, { sourceId, targetId, targetVersion: 2 });
    return { staff, order, moved, merged, before: await snapshot(db) };
  } finally {
    await dispose();
  }
}

async function upgrade({ staff, order, moved, merged, before }) {
  const { db, migrations, applyMigration, send, login, check, post, dispose } = await localApi({ state });
  try {
    for (const migration of migrations.filter(file => file > '0010_order_integrity.sql')) await applyMigration(migration);
    const cookie = await login(staff);
    const read = async id => ticketDetail.parse(await check(await send('/api/v1/tickets/' + id, { cookie }), 200));
    assert.deepEqual(await check(await post(movePath, cookie, moveData, moveKey), 200), moved);
    assert.deepEqual(ticketsMerged.parse(await check(await post('/tickets/merge', cookie, mergeData, mergeKey), 200)), merged);
    assert.deepEqual(await snapshot(db), before);
    const original = await read(sourceId);
    assert.equal(original.moveHistory[0].to, moveData.position);
    assert.equal(original.mergedInto, targetId);
    const target = await read(targetId);
    assert.equal(target.itemSubtotalLak, 50000);
    assert.deepEqual(target.portions.map(p => p.unitId), order.items[0].unitIds);
    assert.ok(target.portions.every(p => p.originalTicketId === sourceId));
    const last = await check(await post('/tickets', cookie, { clientTicketId: randomUUID(), position: 'Final' }), 201);
    await check(await post('/tickets/merge', cookie, {
      sourceId: targetId, sourceVersion: target.version, targetId: last.id, targetVersion: last.version,
    }), 200);
    assert.equal((await read(sourceId)).mergedInto, last.id);
    assert.equal((await read(last.id)).itemSubtotalLak, 50000);
    assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()).results, []);
    console.log('PASS: T11 Worker upgrade preserves all 13 snapshots, original move and merge receipts, Lao history, two unit IDs and 50000 LAK through a further merge');
  } finally {
    await dispose();
  }
}

try {
  await upgrade(await seed());
} finally {
  await rm(state, { recursive: true, force: true });
}
