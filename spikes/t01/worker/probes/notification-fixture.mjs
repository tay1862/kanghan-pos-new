import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { inboxPage, noticeDetail, noticeRead, replayFrame, syncSnapshot } from '../../../../packages/contracts/src/notifications.ts';

export async function notificationFixture(api, through = '9999', extraMigrations = []) {
  const { db, migrations, applyMigration, send, check, login, post } = api;
  const sql = (query, ...args) => args.length ? db.prepare(query).bind(...args) : db.prepare(query);
  const expect = async (pending, status = 200, code) => check(await pending, status, code);
  const get = (path, cookie, loc) => send('/api/v1' + path, { cookie, loc });
  const patch = (path, cookie) => send('/api/v1' + path, { cookie, method: 'PATCH' });
  for (const name of migrations.filter(name => name <= through || extraMigrations.includes(name))) await applyMigration(name);
  const fixture = await send('/test-fixtures', { method: 'POST' });
  assert.equal(fixture.status, 200);
  const accounts = await fixture.json();
  const [owner, staff, kitchen, bar] = await Promise.all(accounts.map(login));
  const [ownerId, staffId, kitchenId, barId] = accounts.map(row => row.id);
  await db.batch([
    sql("INSERT INTO memberships(location_id,user_id) VALUES('restaurant',?)", barId),
    sql("INSERT INTO user_roles(location_id,user_id,role) VALUES('restaurant',?,'PRODUCTION'),('restaurant',?,'STAFF')", barId, ownerId),
    sql(`INSERT INTO stations(location_id,id,code,name) VALUES
      ('restaurant','kitchen','K','ຄົວ'),('restaurant','bar','B','ບາ'),('restaurant','cafe','C','ຄາເຟ່')`),
    sql(`INSERT INTO station_assignments(location_id,station_id,user_id) VALUES
      ('restaurant','kitchen',?),('restaurant','bar',?),('restaurant','cafe',?)`, kitchenId, barId, barId),
    sql("INSERT INTO categories(location_id,id,name,default_station_id) VALUES('restaurant','food','Food','kitchen')"),
    sql(`INSERT INTO products(location_id,id,category_id,name,price_lak,primary_station_id) VALUES
      ('restaurant','rice','food','ເຂົ້າ',25000,NULL),('restaurant','drink','food','ຊາ',15000,'bar'),
      ('restaurant','coffee','food','ກາເຟ',30000,'cafe')`),
    sql("INSERT INTO routing_rules(location_id,product_id,station_id,priority) VALUES('restaurant','rice','bar',1)"),
  ]);
  const day = await expect(post('/business-days/open', owner, { openingFloatLak: 0 }), 201);
  const create = async (position = randomUUID()) => expect(post('/tickets', staff,
    { position, clientTicketId: randomUUID(), guestName: 'private guest', note: 'private note' }), 201);
  const ticket = await create('ສວນ 5');
  const submit = async (items = [{ productId: 'rice', quantity: 1 }], key, id = ticket.id) => {
    const { catalogVersion } = await expect(get('/products', staff));
    return post('/tickets/' + id + '/orders', staff, { catalogVersion, items }, key);
  };
  const inbox = async (user, query = '', loc) => inboxPage.parse(await expect(get('/notifications' + query, user, loc)));
  const detail = async (user, id) => noticeDetail.parse(await expect(get('/notifications/' + id, user)));
  const read = async (user, id) => noticeRead.parse(await expect(patch('/notifications/' + id + '/read', user)));
  const page = async (user, after, limit = 50, loc) =>
    replayFrame.parse(await expect(get('/sync/events?after=' + after + '&limit=' + limit, user, loc)));
  const snapshot = async (user, loc) => syncSnapshot.parse(await expect(get('/sync/snapshot', user, loc)));
  const batch = (action, ids, expectedVersion, key) => post('/production/units/bulk', owner,
    { action, units: ids.map(id => ({ id, expectedVersion })) }, key);
  const bill = (version, key) => post('/tickets/' + ticket.id + '/request-bill', staff, { expectedVersion: version }, key);
  return { sql, expect, get, patch, accounts, owner, staff, kitchen, bar, ownerId, staffId, kitchenId, barId,
    day, ticket, create, submit, inbox, detail, read, page, snapshot, batch, bill };
}
