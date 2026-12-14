// Pass a compiled local fixture Worker from the T05 checkout. Both runtimes use a private temporary D1.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localApi } from './local-api.mjs';

const bundle = process.argv[2];
assert.ok(bundle, 'A T05 local-test-worker.js bundle is required');
const state = await mkdtemp(join(tmpdir(), 'kanghan-order-upgrade-'));
const orderKey = randomUUID();
const id = randomUUID();
const input = { catalogVersion: 4, items: [{ productId: 'rice', quantity: 2, note: 'ບໍ່ເຜັດ' }] };
const path = '/tickets/' + id + '/orders';

async function seed() {
  const api = await localApi({ bundle, state });
  const { migrations, applyMigration, send, login, check, post, db } = api;
  try {
    for (const name of migrations.filter(file => file <= '0005_merge.sql')) await applyMigration(name);
    const [owner, staff] = await (await send('/test-fixtures', { method: 'POST' })).json();
    const cookie = await login(staff);
    await check(await post('/business-days/open', await login(owner), { openingFloatLak: 0 }), 201);
    await check(await post('/tickets', cookie, { clientTicketId: id, position: 'Legacy' }), 201);
    await db.batch([
      db.prepare("INSERT INTO stations(location_id,id,code,name) VALUES('restaurant','kitchen','K','Original kitchen')"),
      db.prepare("INSERT INTO categories(location_id,id,name,default_station_id) VALUES('restaurant','food','Food','kitchen')"),
      db.prepare("INSERT INTO products(location_id,id,category_id,name,price_lak) VALUES('restaurant','rice','food','ເຂົ້າ',25000)"),
    ]);
    const menu = await check(await send('/api/v1/products', { cookie }), 200);
    assert.equal(menu.catalogVersion, input.catalogVersion);
    const receipt = await check(await post(path, cookie, input, orderKey), 201);
    assert.equal(receipt.totalLak, 50000);
    return { staff, receipt };
  } finally {
    await api.dispose();
  }
}

async function upgrade({ staff, receipt }) {
  const api = await localApi({ state });
  const { migrations, applyMigration, send, login, check, post, db } = api;
  const rows = async query => (await db.prepare(query).all()).results;
  try {
    const original = await rows('SELECT * FROM command_receipts ORDER BY rowid');
    assert.equal(original.length, 3);
    for (const name of migrations.filter(file => file > '0005_merge.sql')) await applyMigration(name);
    const cookie = await login(staff);
    assert.deepEqual(await check(await post(path, cookie, input, orderKey), 201), receipt);
    assert.deepEqual(await rows('SELECT * FROM command_receipts ORDER BY rowid'), original);
    assert.equal((await rows('SELECT * FROM outbox_events WHERE command_actor_id IS NULL')).length, 3);
    assert.equal((await rows('SELECT * FROM order_item_catalog')).length, 0);
    const order = { catalogVersion: input.catalogVersion, expectedVersion: receipt.ticketVersion, items: [{ productId: 'rice', quantity: 1 }] };
    const added = await check(await post(path, cookie, order), 201);
    assert.equal(added.totalLak, 25000);
    const history = await check(await send('/api/v1/tickets/' + id, { cookie }), 200);
    assert.equal(history.itemSubtotalLak, 75000);
    assert.equal(history.portions.length, 3);
    assert.deepEqual(history.portions.filter(p => p.categoryId === null).map(p => p.unitId), receipt.items[0].unitIds);
    assert.equal(history.portions.find(p => p.itemId === added.items[0].id).categoryName, 'Food');
    assert.equal((await rows('SELECT * FROM bills')).length, 1);
    assert.deepEqual(await rows('PRAGMA foreign_key_check'), []);
    console.log('PASS: actual T05 Worker order survives upgrade, 3 old receipts unchanged, two old portions plus one new portion, 75000 LAK on one bill');
  } finally {
    await api.dispose();
  }
}

try {
  await upgrade(await seed());
} finally {
  await rm(state, { recursive: true, force: true });
}
