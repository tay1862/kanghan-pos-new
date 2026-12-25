import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adminPage, adminAck, adminReceipt } from '../../../../packages/contracts/src/admin.ts';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const path = await mkdtemp(join(tmpdir(), 'kanghan-owner-'));
const priorWorker = process.argv[2];
const tables = [
  'tickets','order_batches','order_items','order_item_catalog','production_units',
  'bills','bill_allocations','payment_entries','command_receipts','audit_logs','outbox_events',
  'notifications','organizations','business_locations','memberships','user_roles','station_assignments',
  'products','categories','stations','routing_rules',
];
const snapshot = async (db, names = tables) =>
  (await db.batch(names.map((name) => db.prepare(`SELECT * FROM ${name} ORDER BY rowid`)))).map((row) => row.results);
let prior, api;
try {
  prior = await localApi({ bundle: priorWorker, state: path });
  const fixture = await notificationFixture(prior, priorWorker ? '0016_payment_ledger.sql' : '9999');
  const first = await fixture.expect(fixture.submit(), 201);
  const ticketPath = '/tickets/' + fixture.ticket.id;
  const checkout = await fixture.expect(prior.post(ticketPath + '/checkout', fixture.owner, {
    expectedVersion: first.ticketVersion,
  }));
  await fixture.expect(prior.post(ticketPath + '/payments', fixture.owner, {
    billId: checkout.bills[0].billId, expectedVersion: checkout.version,
    tenders: [{ method: 'CASH', tenderedLak: 10000 }],
  }));
  const orderTables = ['order_items', 'order_item_catalog', 'production_units', 'bill_allocations', 'payment_entries'];
  const oldOrder = await snapshot(prior.db, orderTables);
  const before = await snapshot(prior.db);
  await prior.dispose();
  prior = undefined;
  api = await localApi({ state: path });
  if(priorWorker) for(const migration of api.migrations.filter(m=>m>'0016_payment_ledger.sql')) await api.applyMigration(migration);
  assert.deepEqual(await snapshot(api.db), before);
  console.log(`PASS: ${priorWorker ? 'T23 → T24' : 'T24'} migration preserved all rows in ${tables.length} populated operational and catalog tables`);

  const signIn = (body) => api.send('/api/v1/auth/sign-in/username', { method: 'POST', body });
  const login = async (credentials) => {
    const response = await signIn(credentials);
    assert.equal(response.status, 200);
    return response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
  };
  const [owner, staff] = await Promise.all(fixture.accounts.slice(0, 2).map(login));
  const { db } = api;
  const request = (p, { cookie = owner, loc, key, body, role, origin } = {}) =>
    api.dispatch('http://localhost/api/v1' + p, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: cookie, 'X-Location-Id': loc ?? 'restaurant', Origin: origin ?? 'http://localhost',
        'Content-Type': 'application/json', ...(role ? { 'X-Kanghan-Role': role } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const check = async (p, status = 200, code, args) => api.check(await request(p, args), status, code);
  const review = async (body, status = 200, code, args = {}) => check('/admin/changes', status, code, {
    key: randomUUID(), ...args, body,
  });
  const list = async (kind, query = '', args) => adminPage.parse(await check('/admin/entries?kind=' + kind + query, 200, undefined, args));
  const version = async () => (await list('station')).catalogVersion;
  const catalog = async (data) => ({ reason: 'Synthetic owner review', expectedCatalogVersion: await version(), ...data });
  const change = async (data) => adminAck.parse(await review(await catalog(data)));
  const receipt = async (key) => adminReceipt.parse(await check('/admin/commands/' + key));
  const sql = (stmt, ...args) => args.length ? db.prepare(stmt).bind(...args) : db.prepare(stmt);

  await check('/admin/entries?kind=staff', 403, 'FORBIDDEN', { cookie: staff });
  await review({ action: 'staff.reset' }, 403, 'FORBIDDEN', { cookie: staff });
  await check('/admin/entries?kind=station', 403, 'FORBIDDEN', { role: 'STAFF' });
  await check('/admin/entries?kind=staff', 403, 'FORBIDDEN', { loc: 'other' });
  await review({ action: 'staff.update' }, 403, 'FORBIDDEN', { origin: 'http://example.invalid' });
  assert.deepEqual((await list('staff')).entries, []);
  const firstPage = await list('station', '&limit=1');
  const secondPage = await list('station', '&limit=1&after=' + firstPage.nextCursor);
  assert(firstPage.entries[0].id < secondPage.entries[0].id);
  console.log('PASS: Owner-only reads and writes, role narrowing, location separation, origin checks and cursor pages');

  const prepBody = await catalog({ action: 'station.save', id: null, code: 'prep', name: 'ຈຸດກະກຽມ', active: true });
  const key = randomUUID();
  const prep = await review(prepBody, 200, undefined, { key });
  assert.deepEqual(await review(prepBody, 200, undefined, { key }), prep);
  assert.deepEqual((await receipt(key)).result, prep);
  await check('/commands/' + key, 404, 'NOT_FOUND');
  const pair = await Promise.all([
    request('/admin/changes', { key: randomUUID(), body: {
      ...prepBody, id: prep.id, expectedCatalogVersion: prep.version, name: 'Prep A',
    } }),
    request('/admin/changes', { key: randomUUID(), body: {
      ...prepBody, id: prep.id, expectedCatalogVersion: prep.version, name: 'Prep B',
    } }),
  ]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
  const group = await change({ action: 'category.save', id: null, name: 'ອາຫານແຊບ', defaultStationId: prep.id, sortOrder: 20 });
  await review(await catalog({ action: 'station.save', id: 'kitchen', name: 'Kitchen', code: 'K', active: false }), 422, 'STATION_HAS_WORK');
  console.log('PASS: station create and exact replay, one winner in a stale catalog race, and safe pause with unfinished work');

  const drink = (await list('product', '&search=ຊາ')).entries.find((row) => row.id === 'drink');
  assert.equal(drink.priceLak, 15000);
  const newDish = {
    action: 'product.save', id: null, name: 'ແກງໄກ່', names: { th: 'แกงไก่', en: 'Chicken soup' },
    categoryId: group.id, primaryStationId: null, fallbackStationIds: ['bar', 'cafe'], priceLak: 38000, available: true,
  };
  await review(await catalog({ ...newDish, priceLak: 38000.5 }), 400, 'INVALID_INPUT');
  await review(await catalog({ ...newDish, fallbackStationIds: [prep.id] }), 422, 'ROUTE_UNAVAILABLE');
  const dish = await change(newDish);
  const archive = await catalog({ action: 'category.archive', id: group.id });
  await review(archive, 422, 'CATEGORY_IN_USE');
  const localized = await list('product', '&search=chicken');
  assert.equal(localized.entries[0].id, dish.id);
  assert.deepEqual(localized.entries[0].fallbackStationIds, ['bar','cafe']);
  await change({ action: 'station.save', id: prep.id, code: 'prep', name: 'Prep', active: false });
  const menu = await check('/products', 200, undefined, { cookie: staff });
  assert.equal(menu.products.find((p) => p.id === dish.id).destinationStationId, 'bar');
  assert.equal(menu.products.find((p) => p.id === dish.id).priceLak, 38000);
  await change({ ...newDish, id: dish.id, fallbackStationIds: ['cafe', 'bar'], priceLak: 39000 });
  const reordered = (await check('/products', 200, undefined, { cookie: staff })).products.find((p) => p.id === dish.id);
  assert.equal(reordered.destinationStationId, 'cafe');
  assert.equal(reordered.priceLak, 39000);
  await change({ action: 'product.archive', id: dish.id });
  assert(!(await check('/products', 200, undefined, { cookie: staff })).products.some((p) => p.id === dish.id));
  await change({ action: 'category.archive', id: group.id });
  await change({ action: 'station.save', id: prep.id, code: 'prep', name: 'Prep', active: true });
  await change({ action: 'category.save', id: group.id, name: 'ອາຫານແຊບ', defaultStationId: prep.id, sortOrder: 22 });
  await change({ ...newDish, id: dish.id, available: false });
  const paused = (await check('/products', 200, undefined, { cookie: staff })).products.find((row) => row.id === dish.id);
  assert.equal(paused.available, 0);
  assert.deepEqual(await snapshot(db, orderTables), oldOrder);
  assert.equal(first.totalLak, 25000);
  console.log('PASS: localized menu, whole kip, category protection, ordered fallback, archive and restore. Original ticket snapshots preserved');

  const username = 'review.' + randomUUID().slice(0, 8);
  const password = randomUUID() + randomUUID();
  const newer = randomUUID() + randomUUID();
  const create = { action: 'staff.create', username, name: 'ມາລີ', roles: ['STAFF','PRODUCTION'], stationIds: [prep.id], password };
  await review({ ...create, roles: ['OWNER'], stationIds: [] }, 400, 'INVALID_INPUT');
  const staffKey = randomUUID();
  const employee = await review(create, 200, undefined, { key: staffKey });
  await review({ ...create, password: newer }, 409, 'RECEIPT_REQUIRED', { key: staffKey });
  assert.deepEqual((await receipt(staffKey)).result, employee);
  await check('/commands/' + staffKey, 404, 'NOT_FOUND');
  await check('/admin/commands/' + staffKey, 403, 'FORBIDDEN', { role: 'STAFF' });
  await review(create, 409, 'STAFF_CONFLICT');
  assert.deepEqual((await list('staff', '&search=' + username)).entries.map((row) => row.id), [employee.id]);
  const operative = await login({ username, password });
  const stationList = await check('/production/stations', 200, undefined, { cookie: operative });
  assert.deepEqual(stationList.map((station) => station.id), [prep.id]);
  await db.batch([sql('INSERT INTO memberships(location_id,user_id) VALUES(?,?)', 'other', fixture.ownerId),
    sql("INSERT INTO user_roles(location_id,user_id,role) VALUES('other',?,'OWNER')", fixture.ownerId)]);
  assert.equal((await list('staff', '', { loc: 'other' })).entries.length, 0);
  await check('/admin/commands/' + staffKey, 404, 'NOT_FOUND', { loc: 'other' });
  const update = { action: 'staff.update', id: employee.id, expectedVersion: 1, name: 'ມາລີ',
    active: false, roles: ['PRODUCTION'], stationIds: [prep.id] };
  await review(update, 404, 'NOT_FOUND', { loc: 'other' });
  await change({ action: 'station.save', id: prep.id, code: 'prep', name: 'Prep', active: false });
  const disabled = await review(update);
  await check('/me', 401, 'UNAUTHENTICATED', { cookie: operative });
  await review({ ...update, expectedVersion: disabled.version, active: true }, 422, 'STAFF_STATION_UNAVAILABLE');
  await review(update, 409, 'STAFF_CONFLICT');
  const resumed = await review({ ...update, expectedVersion: disabled.version, active: true, stationIds: ['bar'] });
  const operativeAgain = await login({ username, password });
  const resetKey = randomUUID();
  const reset = await review({ action: 'staff.reset', id: employee.id, expectedVersion: resumed.version, password: newer },
    200, undefined, { key: resetKey });
  await check('/me', 401, 'UNAUTHENTICATED', { cookie: operativeAgain });
  assert.equal((await signIn({ username, password })).status, 401);
  const resetLogin = await login({ username, password: newer });
  assert.deepEqual((await check('/production/stations', 200, undefined, { cookie: resetLogin })).map((row) => row.id), ['bar']);
  await check('/admin/entries?kind=staff', 403, 'FORBIDDEN', { cookie: resetLogin });
  assert.deepEqual((await receipt(resetKey)).result, reset);
  const credentialRecords = JSON.stringify(await snapshot(db, ['command_receipts','audit_logs','outbox_events']));
  assert(!credentialRecords.includes(password) && !credentialRecords.includes(newer));
  assert(!credentialRecords.includes('"password":'));
  console.log('PASS: scoped staff provisioning, role and station editing, disabling on a paused station, password reset and session revocation');
  console.log('PASS: credential recovery is receipt-only and the pending key, audit and event expose no credential payload');

  const failBody = await catalog({ ...newDish, id: dish.id, priceLak: 51000 });
  const affected = ['products','routing_rules','product_availability','command_receipts','audit_logs','outbox_events','business_locations'];
  const faultBefore = await snapshot(db, affected);
  await sql(`CREATE TRIGGER t24_skip_event BEFORE INSERT ON outbox_events WHEN NEW.entity_id='${dish.id}'
    BEGIN SELECT RAISE(IGNORE); END;`).run();
  const rollbackKey = randomUUID();
  await review(failBody, 409, 'CATALOG_CONFLICT', { key: rollbackKey });
  assert.deepEqual(await snapshot(db, affected), faultBefore);
  await sql('DROP TRIGGER t24_skip_event').run();
  const reused = await review(failBody, 200, undefined, { key: rollbackKey });
  assert.equal(reused.id, dish.id);
  assert.equal((await sql('PRAGMA foreign_key_check').all()).results.length, 0);
  console.log('PASS: skipped outbox insert rolled back catalog, version, audit and receipt, and the original key remained reusable');
} finally {
  await prior?.dispose();
  await api?.dispose();
  await rm(path, { recursive: true, force: true });
}
