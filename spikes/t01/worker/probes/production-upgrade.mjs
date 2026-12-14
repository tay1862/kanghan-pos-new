// Populate an isolated D1 through the previous Worker and apply only later migrations.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unitHistory, voidedUnits } from '../../../../packages/contracts/src/production.ts';
import { localApi } from './local-api.mjs';

const bundle = process.argv[2];
assert.ok(bundle, 'Pass the T12 local-test-worker.js bundle');
const state = await mkdtemp(join(tmpdir(), 'kanghan-production-upgrade-'));
const base = '0011_ticket_transfers.sql';
const tables = ['tickets', 'ticket_location_history', 'ticket_merges', 'order_batches', 'order_items', 'order_item_catalog',
  'production_units', 'production_events', 'bills', 'bill_allocations', 'command_receipts', 'audit_logs', 'outbox_events', 'sqlite_sequence'];
async function snapshot(db) {
  // Compare only the columns that existed when the T12 events were created.
  const rows = await db.batch(tables.map(name => db.prepare('SELECT ' + (name === 'production_events'
    ? 'location_id,unit_id,version,actor_id,prior_status,next_status,created_at,reason' : '*') + ' FROM ' + name + ' ORDER BY rowid')));
  return rows.map(result => result.results);
}

async function seed() {
  const { db, migrations, applyMigration, send, check, login, post, dispose } = await localApi({ bundle, state });
  try {
    for (const name of migrations.filter(name => name <= base)) await applyMigration(name);
    const [owner, staff] = await (await send('/test-fixtures', { method: 'POST' })).json();
    const manager = await login(owner);
    const user = await login(staff);
    await check(await post('/business-days/open', manager, { openingFloatLak: 0 }), 201);
    await db.batch([
      db.prepare("INSERT INTO stations(location_id,id,code,name) VALUES('restaurant','kitchen','K','ຄົວ'),('restaurant','bar','B','ບາ')"),
      db.prepare("INSERT INTO categories(location_id,id,name,default_station_id) VALUES('restaurant','food','Food','kitchen')"),
      db.prepare("INSERT INTO products(location_id,id,category_id,name,price_lak) VALUES('restaurant','rice','food','ເຂົ້າ',25000)"),
      db.prepare("INSERT INTO routing_rules(location_id,product_id,station_id,priority) VALUES('restaurant','rice','bar',1)"),
    ]);
    const { id } = await check(await post('/tickets', user, { position: 'ສວນ 6', clientTicketId: randomUUID() }), 201);
    const { catalogVersion } = await check(await send('/api/v1/products', { cookie: user }), 200);
    const { items: [item] } = await check(await post('/tickets/' + id + '/orders', user,
      { catalogVersion, items: [{ productId: 'rice', quantity: 5 }] }), 201);
    const [a, b, c, d] = item.unitIds;
    const saved = [];
    async function capture(isOwner, path, data) {
      const key = randomUUID();
      const result = await check(await post(path, isOwner ? manager : user, data, key), 200);
      saved.push({ isOwner, path, data, key, result });
    }
    await capture(true, '/production/units/' + a + '/start', { expectedVersion: 1 });
    await capture(true, '/production/units/' + a + '/ready', { expectedVersion: 2 });
    await capture(true, '/production/units/bulk', { action: 'START', units: [b, c].map(id => ({ id, expectedVersion: 1 })) });
    await capture(false, '/order-items/' + item.id + '/void', { units: [{ id: d, expectedVersion: 1 }], reason: 'ຍົກເລີກ' });
    return { owner, staff, id, item, saved, before: await snapshot(db) };
  } finally {
    await dispose();
  }
}

async function upgrade({ owner, staff, id, item, saved, before }) {
  const { db, migrations, applyMigration, send, check, login, post, dispose } = await localApi({ state });
  try {
    for (const name of migrations.filter(name => name > base)) await applyMigration(name);
    const manager = await login(owner);
    const user = await login(staff);
    for (const { isOwner, path, data, key, result } of saved) {
      assert.deepEqual(await check(await post(path, isOwner ? manager : user, data, key), 200), result);
    }
    assert.deepEqual(await snapshot(db), before);
    const [a, b, , d, e] = item.unitIds;
    const get = async path => check(await send('/api/v1' + path, { cookie: manager }), 200);
    const events = async id => unitHistory.parse(await get('/production/units/' + id + '/history')).events;
    assert.equal((await events(d))[0].reason, 'ຍົກເລີກ');
    assert.equal((await events(a))[1].fromStationId, null);
    await check(await post('/production/units/' + b + '/ready', manager, { expectedVersion: 2 }), 200);
    assert.deepEqual((await events(b)).map(row => row.kind), [null, 'READY']);
    await check(await post('/production/units/' + e + '/reroute', manager,
      { targetStation: 'bar', expectedVersion: 1, reason: 'ສົ່ງຕໍ່' }), 200);
    const result = voidedUnits.parse(await check(await post('/order-items/' + item.id + '/owner-void', manager, {
      ticketId: id, expectedTicketVersion: 3, reason: 'ຍົກເລີກຫຼັງເຮັດ', units: [{ id: a, expectedVersion: 3 }],
    }), 200));
    assert.equal(result.itemSubtotalLak, 75000);
    const ticket = await get('/tickets/' + id);
    assert.deepEqual(ticket.portions.map(row => row.unitId), item.unitIds);
    assert.equal(ticket.portions[4].stationId, 'bar');
    assert.equal(ticket.portions[4].destinationStationId, 'kitchen');
    assert.equal(ticket.itemSubtotalLak, 75000);
    assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length, 0);
    console.log('PASS: T12 upgrade preserves 14 tables, four exact receipts and five old events, new Ready, reroute and Owner void keep five IDs and 75000 LAK');
  } finally {
    await dispose();
  }
}

try {
  await upgrade(await seed());
} finally {
  await rm(state, { recursive: true, force: true });
}
