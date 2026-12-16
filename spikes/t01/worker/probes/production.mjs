import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  bulkTransitioned, reroutedUnit, routeOptions, stationQueue, transitionedUnit, unitHistory, voidedUnits,
} from '../../../../packages/contracts/src/production.ts';
import { ticketDetail } from '../../../../packages/contracts/src/tickets.ts';
import { localApi } from './local-api.mjs';
import { settleTicket } from './settled-ticket.mjs';

const { db, migrations, applyMigration, send, check, login, post, dispose } = await localApi();
const sql = (text, ...args) => args.length ? db.prepare(text).bind(...args) : db.prepare(text);
const expect = async (response, status = 200, code) => check(await response, status, code);
const get = (path, cookie, loc) => send('/api/v1' + path, { cookie, loc });
const unit = (id, expectedVersion = 1) => ({ id, expectedVersion });
const path = id => '/production/units/' + id;
const voidPath = (id, owner = false) => '/order-items/' + id + (owner ? '/owner-void' : '/void');
const reason = 'ລູກຄ້າຂໍຍົກເລີກ';
const transfer = { expectedVersion: 1, targetStation: 'bar', reason: 'ຍ້າຍໄປບາ' };
const tables = ['tickets', 'ticket_location_history', 'ticket_merges', 'order_batches', 'order_items', 'order_item_catalog',
  'production_units', 'production_events', 'bills', 'bill_allocations', 'command_receipts', 'audit_logs', 'outbox_events', 'sqlite_sequence'];
async function snapshot() {
  const results = await db.batch(tables.map(t => sql('SELECT * FROM ' + t + ' ORDER BY rowid')));
  return Object.fromEntries(tables.map((t, i) => [t, results[i].results]));
}
async function unchanged(actions) {
  const before = await snapshot();
  await actions();
  assert.deepEqual(await snapshot(), before);
}
function summary(ticket) {
  return {
    version: ticket.version, subtotalLak: ticket.itemSubtotalLak, active: ticket.portionCount, ready: ticket.readyCount,
    portions: ticket.portions.map(row => ({ ordinal: row.ordinal, station: row.stationId, status: row.status, version: row.version })),
  };
}

try {
  for (const name of migrations) await applyMigration(name);
  const accounts = await (await send('/test-fixtures', { method: 'POST' })).json();
  const [owner, staff, cook, other] = await Promise.all(accounts.map(login));
  const ownerId = accounts[0].id;
  const cookId = accounts[2].id;
  const day = await expect(post('/business-days/open', owner, { openingFloatLak: 0 }), 201);
  await db.batch([
    sql(`INSERT INTO stations(location_id,id,code,name,active) VALUES
      ('restaurant','kitchen','K','ຄົວ',1),('restaurant','bar','B','ບາ',1),('restaurant','cafe','C','ຄາເຟ່',1),
      ('restaurant','back','D','Back',0),('restaurant','old','O','Old',1),('other','annex','A','Annex',1)`),
    sql("UPDATE stations SET archived_at='2026-01-01' WHERE id='old'"),
    sql("INSERT INTO station_assignments(location_id,station_id,user_id) VALUES('restaurant','kitchen',?)", cookId),
    sql("INSERT INTO categories(location_id,id,name,default_station_id) VALUES('restaurant','food','Food','kitchen')"),
    sql(`INSERT INTO products(location_id,id,category_id,name,price_lak,primary_station_id) VALUES
      ('restaurant','rice','food','ເຂົ້າ',25000,NULL),('restaurant','coffee','food','ກາເຟ',30000,'cafe')`),
    sql(`INSERT INTO routing_rules(location_id,product_id,station_id,priority) VALUES
      ('restaurant','rice','bar',1),('restaurant','rice','back',2),('restaurant','rice','old',3)`),
  ]);
  const read = async id => ticketDetail.parse(await expect(get('/tickets/' + id, staff)));
  const queue = async (id, actor = cook, query = '') => stationQueue.parse(await expect(get('/stations/' + id + '/tasks' + query, actor)));
  const history = async id => unitHistory.parse(await expect(get(path(id) + '/history', owner)));
  const options = async id => routeOptions.parse(await expect(get(path(id) + '/reroute-options', owner)));
  const single = (id, action = 'start', expectedVersion = 1, actor = cook, key) =>
    post(path(id) + '/' + action, actor, { expectedVersion }, key);
  const bulk = (action, units, actor = cook, key) => post('/production/units/bulk', actor, { action, units }, key);
  const reroute = (id, data = transfer, key) => post(path(id) + '/reroute', owner, data, key);
  const cancel = (itemId, units, actor = staff, key) => post(voidPath(itemId), actor, { units, reason }, key);
  const late = (order, units, key, patch = {}) => post(voidPath(order.itemId, true), owner, {
    units, reason, ticketId: order.ticketId, expectedTicketVersion: order.ticketVersion, ...patch,
  }, key);
  async function order(quantity = 1, position = randomUUID(), productId = 'rice') {
    const { id } = await expect(post('/tickets', staff, { clientTicketId: randomUUID(), position }), 201);
    const { catalogVersion } = await expect(get('/products', staff));
    const data = await expect(post('/tickets/' + id + '/orders', staff,
      { catalogVersion, items: [{ productId, quantity, note: 'ບໍ່ເຜັດ' }] }), 201);
    const item = data.items[0];
    return { ticketId: id, ticketVersion: data.ticketVersion, itemId: item.id, ids: item.unitIds };
  }

  const first = await order(4, 'ສວນ 1');
  const [a, b, c, d] = first.ids;
  const coffee = await order(1, 'ສາລາ 2', 'coffee');
  const initial = await read(first.ticketId);
  const list = await queue('kitchen');
  assert.deepEqual(list.counts, { pending: 4, preparing: 0 });
  assert.deepEqual(list.units.map(u => u.id).sort(), [...first.ids].sort());
  assert.equal(list.units[0].note, 'ບໍ່ເຜັດ');
  assert.ok(list.units.every(u => u.startedAt === null && u.finishedAt === null));
  assert.equal((await queue('cafe', owner)).units[0].id, coffee.ids[0]);
  assert.deepEqual((await queue('bar', owner)).units, []);
  await unchanged(async () => {
    await expect(get('/stations/bar/tasks', cook), 403, 'FORBIDDEN');
    await expect(get('/stations/kitchen/tasks', staff), 403, 'FORBIDDEN');
    await expect(get('/stations/kitchen/tasks', undefined), 401, 'UNAUTHENTICATED');
    await expect(get('/stations/kitchen/tasks?status=SERVED', owner), 400, 'INVALID_INPUT');
    await expect(get('/stations/kitchen/tasks?after=oops', cook), 400, 'INVALID_INPUT');
    await expect(get('/stations/kitchen/tasks?window=24h', cook), 400, 'INVALID_INPUT');
    await expect(single(a, 'ready'), 409, 'STATE_CONFLICT');
    await expect(single(a, 'served'), 404, 'NOT_FOUND');
    await expect(single(a, 'start', 1, staff), 403, 'FORBIDDEN');
    await expect(single(coffee.ids[0]), 403, 'FORBIDDEN');
    await expect(post(path(a) + '/start', other, { expectedVersion: 1 }, randomUUID(), { loc: 'other' }), 403);
    await expect(bulk('START', [unit(a), unit(coffee.ids[0])]), 404, 'NOT_FOUND');
    await expect(bulk('START', [unit(a), unit(a)]), 400, 'INVALID_INPUT');
    await expect(bulk('START', [unit(a), unit(b, 2)]), 409, 'STATE_CONFLICT');
  });
  console.log('PASS: three station queues, Lao notes, no prices, role and scope checks, no Served or skipped states');

  const filter = '?limit=2&search=' + encodeURIComponent('#' + initial.ticketNo);
  const p1 = await queue('kitchen', cook, filter);
  const p2 = await queue('kitchen', cook, filter + '&after=' + encodeURIComponent(p1.nextCursor));
  assert.equal(p2.nextCursor, null);
  assert.deepEqual([...p1.units, ...p2.units], list.units);
  assert.deepEqual((await queue('kitchen', cook, '?after=' + p1.units[1].id)).units, p2.units);
  assert.equal((await queue('kitchen', cook, '?search=' + encodeURIComponent('ສວນ'))).units.length, 4);
  console.log('PASS: equal-time page boundary, legacy cursor, position and ticket number search');

  const key = randomUUID();
  const starts = await Promise.all([single(a, 'start', 1, cook, key), single(a, 'start', 1, cook, key)]);
  const started = transitionedUnit.parse(await expect(starts[0]));
  assert.deepEqual(await expect(starts[1]), started);
  assert.equal(started.status, 'PREPARING');
  await expect(single(a, 'ready', 2, cook, key), 409, 'IDEMPOTENCY_MISMATCH');
  const batch = bulkTransitioned.parse(await expect(bulk('START', [unit(b), unit(c)])));
  assert.ok(batch.units.every(row => row.status === 'PREPARING' && row.version === 2));
  await unchanged(async () => {
    await expect(bulk('READY', [unit(b, 2), unit(c)]), 409, 'STATE_CONFLICT');
    await expect(cancel(first.itemId, [unit(a, 2), unit(d)]), 409, 'STATE_CONFLICT');
    await expect(cancel(first.itemId, [unit(a, 2)], owner), 409, 'STATE_CONFLICT');
    await expect(cancel(first.itemId, [unit(d)], cook), 403, 'FORBIDDEN');
    await expect(cancel(first.itemId, [unit(coffee.ids[0])]), 404, 'NOT_FOUND');
  });
  const made = bulkTransitioned.parse(await expect(bulk('READY', [unit(a, 2), unit(b, 2)])));
  assert.ok(made.units.every(row => row.status === 'READY' && row.version === 3));
  const readyQueue = await queue('kitchen', cook, '?status=READY&window=24h&limit=1');
  const nextReady = await queue('kitchen', cook, '?status=READY&window=24h&limit=1&after=' + encodeURIComponent(readyQueue.nextCursor));
  assert.deepEqual([readyQueue.units[0].id, nextReady.units[0].id].sort(), [a, b].sort());
  assert.ok(readyQueue.units[0].startedAt && readyQueue.units[0].finishedAt);
  assert.deepEqual(readyQueue.counts, { pending: 1, preparing: 1 });
  assert.deepEqual((await history(a)).events.map(e => e.kind), ['START', 'READY']);
  assert.deepEqual(await expect(single(a, 'start', 1, cook, key)), started);
  assert.equal((await read(first.ticketId)).readyCount, 2);
  console.log('PASS: single and bulk Start/Ready, exact result after retry, no partial bulk, queue counts and Ready history');

  const partial = voidedUnits.parse(await expect(cancel(first.itemId, [unit(d)])));
  assert.equal(partial.voidedLak, 25000);
  assert.equal(partial.itemSubtotalLak, 75000);
  const beforeOwner = await read(first.ticketId);
  const selected = [unit(a, 3), unit(c, 2)];
  const current = { ...first, ticketVersion: beforeOwner.version };
  const ownerPath = voidPath(first.itemId, true);
  await unchanged(async () => {
    await expect(late(first, selected), 409, 'TICKET_CONFLICT');
    await expect(late(current, selected, undefined, { ticketId: coffee.ticketId }), 409, 'TICKET_CONFLICT');
    await expect(late(current, selected, undefined, { reason: '  ' }), 400, 'INVALID_INPUT');
    await expect(late(current, [unit(a, 3), unit(d, 2)]), 409, 'STATE_CONFLICT');
    await expect(late(current, [unit(a, 2)]), 409, 'STATE_CONFLICT');
    await expect(post(ownerPath, staff, { units: selected, reason, ticketId: first.ticketId, expectedTicketVersion: current.ticketVersion }), 403);
    await expect(post(voidPath(first.itemId), staff, { units: selected, reason, ownerOverride: true }), 400);
    await expect(post(ownerPath, cook, { units: selected, reason }), 403);
    await expect(get(path(a) + '/history', cook), 403);
    await expect(get(path(a) + '/history', staff), 403);
  });
  const ownerKey = randomUUID();
  const removed = voidedUnits.parse(await expect(late(current, selected, ownerKey)));
  assert.equal(removed.ticketVersion, 4);
  assert.equal(removed.voidedLak, 50000);
  assert.equal(removed.itemSubtotalLak, 25000);
  assert.deepEqual(await expect(late(current, selected, ownerKey)), removed);
  await expect(late(current, selected, ownerKey, { reason: 'different reason' }), 409, 'IDEMPOTENCY_MISMATCH');
  const afterOwner = await read(first.ticketId);
  assert.equal(afterOwner.itemSubtotalLak, 25000);
  assert.equal(afterOwner.readyCount, 1);
  assert.equal(afterOwner.portionCount, 1);
  assert.deepEqual(afterOwner.portions.map(p => p.unitId), initial.portions.map(p => p.unitId));
  const voidEvents = (await history(a)).events;
  assert.deepEqual(voidEvents.map(e => e.kind), ['START', 'READY', 'OWNER_VOID']);
  assert.equal(voidEvents[2].priorStatus, 'READY');
  assert.equal(voidEvents[2].reason, reason);
  assert.equal(voidEvents[2].actorId, ownerId);
  assert.equal((await history(c)).events.at(-1).priorStatus, 'PREPARING');
  assert.equal((await history(d)).events[0].kind, 'VOID');
  const log = await sql("SELECT * FROM audit_logs WHERE action='order.owner_void' AND command_id=?", ownerKey).first();
  assert.equal(log.reason, reason);
  assert.deepEqual(JSON.parse(log.before_json).units.map(u => u.status), ['READY', 'PREPARING']);
  const notice = await sql('SELECT * FROM outbox_events WHERE correlation_id=?', ownerKey).first();
  assert.equal(notice.event_type, 'order.item_voided');
  assert.equal(notice.payload_json.includes(reason), false);
  assert.equal(notice.payload_json.includes('Lak'), false);
  assert.equal((await queue('kitchen', cook, '?status=CANCELLED&window=7d')).units.length, 3);
  console.log('EVIDENCE VOID', JSON.stringify({ initial: summary(initial), afterStaff: summary(beforeOwner), afterOwner: summary(afterOwner) }));
  console.log('PASS: pending Staff cancellation and explicit Owner cancellation of Ready and Preparing, 100000 to 75000 to 25000 LAK with reason and audit');

  const pending = await order(2, 'ສາລາ 9');
  const [x, y] = pending.ids;
  const prior = await read(pending.ticketId);
  assert.deepEqual((await options(x)).stations, [{ id: 'bar', name: 'ບາ' }]);
  await unchanged(async () => {
    for (const actor of [staff, cook]) {
      await expect(get(path(x) + '/reroute-options', actor), 403, 'FORBIDDEN');
      await expect(post(path(x) + '/reroute', actor, transfer), 403, 'FORBIDDEN');
    }
    for (const targetStation of ['kitchen', 'cafe', 'back', 'old', 'annex', 'unknown']) {
      await expect(reroute(x, { ...transfer, targetStation }), 409, 'ROUTE_UNAVAILABLE');
    }
    await expect(reroute(x, { ...transfer, reason: ' ' }), 400, 'INVALID_INPUT');
    await expect(reroute(x, { ...transfer, expectedVersion: 2 }), 409, 'STATE_CONFLICT');
    await expect(reroute(b, { ...transfer, expectedVersion: 3 }), 409, 'STATE_CONFLICT');
    await expect(reroute(c, { ...transfer, expectedVersion: 3 }), 409, 'STATE_CONFLICT');
    await expect(late(pending, [unit(x)]), 409, 'STATE_CONFLICT');
    await expect(get(path(x) + '/history', owner, 'other'), 403);
  });
  const barKey = randomUUID();
  const duplicate = await Promise.all([reroute(x, transfer, barKey), reroute(x, transfer, barKey)]);
  const moved = reroutedUnit.parse(await expect(duplicate[0]));
  assert.deepEqual(await expect(duplicate[1]), moved);
  assert.deepEqual(moved, { id: x, stationId: 'bar', fromStationId: 'kitchen', status: 'PENDING', version: 2 });
  await expect(reroute(x, { ...transfer, reason: 'other' }, barKey), 409, 'IDEMPOTENCY_MISMATCH');
  const now = await read(pending.ticketId);
  assert.equal(now.itemSubtotalLak, prior.itemSubtotalLak);
  assert.equal(now.version, prior.version);
  assert.equal(now.portions[0].stationId, 'bar');
  assert.equal(now.portions[0].destinationStationId, 'kitchen');
  assert.equal(now.portions[1].stationId, 'kitchen');
  assert.deepEqual((await queue('kitchen')).units.map(u => u.id), [y]);
  assert.deepEqual((await queue('bar', owner)).units.map(u => u.id), [x]);
  assert.equal((await options(x)).stations[0].id, 'kitchen');
  await expect(single(x, 'start', 2), 403, 'FORBIDDEN');
  assert.equal((await history(x)).events[0].reason, transfer.reason);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM production_events WHERE command_id=?', barKey).first()).n, 1);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM outbox_events WHERE correlation_id=?', barKey).first()).n, 1);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM bill_allocations WHERE unit_id=? AND active=1', x).first()).n, 1);
  console.log('EVIDENCE REROUTE', JSON.stringify({ before: summary(prior), after: summary(now) }));
  console.log('PASS: scoped configured alternatives only, duplicate Owner reroute moves one portion once and preserves price, charge and original station');

  // Even an authorized Owner at the other location cannot use a known ID here.
  await sql("INSERT INTO user_roles(location_id,user_id,role) VALUES('other',?,'OWNER')", accounts[3].id).run();
  await unchanged(async () => {
    await expect(get(path(y) + '/history', other, 'other'), 404, 'NOT_FOUND');
    await expect(get(path(y) + '/reroute-options', other, 'other'), 404, 'NOT_FOUND');
    await expect(post(path(y) + '/reroute', other, transfer, randomUUID(), { loc: 'other' }), 404, 'NOT_FOUND');
    await expect(post(path(y) + '/start', other, { expectedVersion: 1 }, randomUUID(), { loc: 'other' }), 404);
    await expect(post(voidPath(pending.itemId), other, { units: [unit(y)], reason }, randomUUID(), { loc: 'other' }), 404);
    await expect(get('/commands/' + barKey, other, 'other'), 404);
  });
  console.log('PASS: Owner in a different location cannot read or change a known unit, its history, routes, receipts or charges');

  await sql("UPDATE stations SET active=0 WHERE id='kitchen'").run();
  await expect(get('/stations/kitchen/tasks', cook), 403);
  await expect(single(y), 403);
  await expect(single(y, 'start', 1, owner), 409, 'ROUTE_UNAVAILABLE');
  assert.equal((await options(y)).stations[0].id, 'bar');
  await expect(reroute(y));
  await sql("UPDATE stations SET active=1 WHERE id='kitchen'").run();
  await expect(reroute(y, { ...transfer, expectedVersion: 2, targetStation: 'kitchen' }));
  assert.deepEqual((await history(y)).events.map(e => [e.fromStationId, e.toStationId]), [['kitchen','bar'], ['bar','kitchen']]);
  await sql("DELETE FROM routing_rules WHERE station_id='bar'").run();
  assert.deepEqual((await options(y)).stations, []);
  await expect(reroute(y, { ...transfer, expectedVersion: 3 }), 409, 'ROUTE_UNAVAILABLE');
  await sql("INSERT INTO routing_rules(location_id,product_id,station_id,priority) VALUES('restaurant','rice','bar',1)").run();
  await sql("DELETE FROM station_assignments WHERE user_id=?", cookId).run();
  await expect(get('/stations/kitchen/tasks', cook), 403);
  await expect(single(y, 'start', 3), 403);
  await sql("INSERT INTO station_assignments(location_id,station_id,user_id) VALUES('restaurant','kitchen',?)", cookId).run();
  await expect(single(y, 'start', 3));
  assert.deepEqual((await options(y)).stations, []);
  await expect(reroute(y, { ...transfer, expectedVersion: 4 }), 409, 'STATE_CONFLICT');
  console.log('PASS: disabled source rescue, route removal, revoked assignment, move back and immutable station chain');

  const race = await order();
  const r = race.ids[0];
  const rush = await Promise.all([single(r, 'start', 1, owner), reroute(r)]);
  assert.deepEqual(rush.map(v => v.status).sort(), [200, 409]);
  assert.equal((await history(r)).events.length, 1);
  assert.equal((await read(race.ticketId)).itemSubtotalLak, 25000);
  const two = await order(2);
  const [i, j] = two.ids;
  const contested = await Promise.all([bulk('START', [unit(i), unit(j)]), cancel(two.itemId, [unit(j)])]);
  assert.deepEqual(contested.map(v => v.status).sort(), [200, 409]);
  const contestedTicket = await read(two.ticketId);
  assert.equal(contestedTicket.itemSubtotalLak, contested[0].ok ? 50000 : 25000);
  assert.deepEqual(contestedTicket.portions.map(p => p.status), contested[0].ok ? ['PREPARING','PREPARING'] : ['PENDING','CANCELLED']);
  const race2 = await order();
  const z = race2.ids[0];
  await expect(single(z));
  const close = await Promise.all([single(z, 'ready', 2), late(race2, [unit(z, 2)])]);
  assert.deepEqual(close.map(v => v.status).sort(), [200,409]);
  assert.equal((await history(z)).events.length, 2);
  assert.equal((await read(race2.ticketId)).itemSubtotalLak, close[0].ok ? 25000 : 0);
  console.log('PASS: one winner each for Start vs reroute, bulk Start vs Staff void and Ready vs Owner void, no partial batch');

  const max = await order(25);
  const maxTargets = max.ids.map(id => unit(id));
  const bulkKey = randomUUID();
  const both = await Promise.all([bulk('START', maxTargets, cook, bulkKey), bulk('START', maxTargets, cook, bulkKey)]);
  const allStarted = bulkTransitioned.parse(await expect(both[0]));
  assert.deepEqual(await expect(both[1]), allStarted);
  assert.equal(allStarted.units.length, 25);
  await expect(bulk('READY', max.ids.map(id => unit(id, 2))));
  assert.equal((await read(max.ticketId)).readyCount, 25);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM production_events WHERE command_id=?', bulkKey).first()).n, 25);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM outbox_events WHERE correlation_id=?', bulkKey).first()).n, 1);
  console.log('PASS: maximum 25-portion Start and Ready, parallel same-key replay and one durable event for the batch');

  const lock = await order(2);
  const [l, m] = lock.ids;
  await expect(single(l));
  async function blocked(code) {
    await unchanged(async () => {
      await expect(late(lock, [unit(l, 2)]), 409, code);
      await expect(cancel(lock.itemId, [unit(m)]), 409, code);
    });
  }
  const setTicket = status => sql('UPDATE tickets SET status=? WHERE id=?', status, lock.ticketId).run();
  const setBill = status => sql('UPDATE bills SET status=? WHERE ticket_id=?', status, lock.ticketId).run();
  await setTicket('CHECKOUT');
  await blocked('TICKET_LOCKED');
  await assert.rejects(setTicket('CLOSED'), /settlement_incomplete/);
  await setTicket('OPEN');
  await setBill('PAID');
  await blocked('BILL_PROTECTED');
  await setBill('OPEN');
  const parent = randomUUID();
  await sql("INSERT INTO bills(location_id,id,ticket_id,status) VALUES('restaurant',?,?,'SUPERSEDED')", parent, lock.ticketId).run();
  await blocked('BILL_PROTECTED');
  await sql('DELETE FROM bills WHERE id=?', parent).run();
  await sql('UPDATE bill_allocations SET base_lak=1 WHERE unit_id=?', l).run();
  await blocked('ALLOCATION_CONFLICT');
  await sql('UPDATE bill_allocations SET base_lak=25000 WHERE unit_id=?', l).run();
  await settleTicket({ send, post, check }, owner, lock.ticketId);
  await blocked('TICKET_CONFLICT');
  console.log('PASS: checkout, closed, paid, split-parent fixtures and price mismatch prevent both cancellation paths');

  const original = await order(2);
  const [left, right] = original.ids;
  await expect(single(left));
  const combined = await order();
  const merged = await expect(post('/tickets/merge', staff, {
    sourceId: original.ticketId, targetId: combined.ticketId,
    sourceVersion: original.ticketVersion, targetVersion: combined.ticketVersion,
  }));
  await expect(late(original, [unit(left, 2)]), 409, 'TICKET_CONFLICT');
  const currentTicket = { ...original, ticketId: combined.ticketId, ticketVersion: merged.targetVersion };
  await expect(late(currentTicket, [unit(left, 2)]));
  const afterMerge = await read(combined.ticketId);
  assert.equal(afterMerge.itemSubtotalLak, 50000);
  assert.equal((await read(original.ticketId)).itemSubtotalLak, 0);
  assert.equal(afterMerge.portions.find(p => p.unitId === left).originalTicketId, original.ticketId);
  assert.equal((await queue('kitchen')).units.find(u => u.id === right).ticketId, combined.ticketId);
  console.log('PASS: stale Owner confirmation rejected after T12 merge, void reduces only the reviewed destination bill');

  const rollback = await order(2);
  const [v, w] = rollback.ids;
  const originalVersion = [unit(v), unit(w)];
  const fault = async (spec, action) => {
    await sql('CREATE TRIGGER qa_production ' + spec).run();
    try {
      await unchanged(() => expect(action(), 503, 'DEPENDENCY_UNAVAILABLE'));
    } finally {
      await sql('DROP TRIGGER qa_production').run();
    }
  };
  const startKey = randomUUID();
  const startBoth = () => bulk('START', originalVersion, cook, startKey);
  await fault(`BEFORE INSERT ON production_events WHEN NEW.unit_id='${w}' BEGIN SELECT RAISE(IGNORE); END`, startBoth);
  await fault(`BEFORE UPDATE ON production_units WHEN OLD.id='${w}' BEGIN SELECT RAISE(IGNORE); END`, startBoth);
  await fault("BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(IGNORE); END", startBoth);
  await fault("BEFORE INSERT ON outbox_events BEGIN SELECT RAISE(IGNORE); END", startBoth);
  await fault("BEFORE INSERT ON command_receipts BEGIN SELECT RAISE(IGNORE); END", startBoth);
  await expect(startBoth());
  const reverseKey = randomUUID();
  const reverse = () => late(rollback, [unit(v, 2), unit(w, 2)], reverseKey);
  await fault(`BEFORE UPDATE ON bill_allocations WHEN OLD.unit_id='${v}' BEGIN SELECT RAISE(IGNORE); END`, reverse);
  await fault("BEFORE UPDATE ON tickets BEGIN SELECT RAISE(IGNORE); END", reverse);
  await fault("BEFORE INSERT ON outbox_events BEGIN SELECT RAISE(ABORT,'qa_storage_fault'); END", reverse);
  const otherKey = randomUUID();
  await fault("BEFORE INSERT ON outbox_events BEGIN SELECT RAISE(IGNORE); END", () => reroute(m, transfer, otherKey));
  assert.equal((await expect(reverse())).itemSubtotalLak, 0);
  assert.equal((await expect(reroute(m, transfer, otherKey))).stationId, 'bar');
  console.log('PASS: nine injected faults across bulk, Owner void and reroute roll back 14 tables including sequence, keys remain reusable');

  await unchanged(async () => {
    await assert.rejects(sql("UPDATE production_events SET reason='edit' WHERE unit_id=?", v).run(), /immutable_production_event/);
    await assert.rejects(sql('DELETE FROM production_events WHERE unit_id=?', v).run(), /immutable_production_event/);
    await assert.rejects(sql('INSERT OR REPLACE INTO production_events SELECT * FROM production_events WHERE unit_id=?', v).run());
    await assert.rejects(sql("UPDATE production_units SET status='PENDING',version=version+1 WHERE id=?", v).run(), /production_event_required/);
    await assert.rejects(sql("UPDATE production_units SET station_id='cafe' WHERE id=?", right).run(), /production_event_required/);
    await assert.rejects(sql("DELETE FROM production_units WHERE id=?", v).run(), /immutable_unit_identity/);
    await assert.rejects(sql(`INSERT INTO production_events(location_id,unit_id,version,actor_id,prior_status,next_status,
      created_at,reason,event_kind,from_station_id,to_station_id,command_id)
      VALUES('restaurant',?,2,?,'PENDING','PENDING',?,'test','REROUTE','kitchen','cafe',?)`,
      right, ownerId, new Date().toISOString(), randomUUID()).run(), /invalid_production_event/);
    await assert.rejects(sql(`INSERT INTO production_events(location_id,unit_id,version,actor_id,prior_status,next_status,
      created_at,reason,event_kind,from_station_id,to_station_id,command_id)
      VALUES('restaurant',?,3,?,'PREPARING','CANCELLED',?,'test','OWNER_VOID','kitchen','kitchen',?)`,
      l, accounts[1].id, new Date().toISOString(), randomUUID()).run(), /invalid_production_event/);
  });
  console.log('PASS: DB rejects direct unit edits, deletion, history tampering, unconfigured routes and unauthorized late cancellation');

  await sql("UPDATE business_days SET status='CLOSED' WHERE id=?", day.id).run();
  await unchanged(async () => {
    assert.deepEqual((await queue('kitchen')).counts, { pending: 0, preparing: 0 });
    assert.deepEqual((await queue('kitchen')).units, []);
    assert.ok((await queue('kitchen', cook, '?status=READY')).units.length > 0);
    assert.deepEqual((await options(right)).stations, []);
    await expect(single(right), 409, 'DAY_CLOSED');
    await expect(single(l, 'ready', 2), 409, 'DAY_CLOSED');
    await expect(bulk('START', [unit(right)]), 409, 'DAY_CLOSED');
    await expect(reroute(right), 409, 'DAY_CLOSED');
    await expect(late(lock, [unit(l, 2)]), 409, 'DAY_CLOSED');
    await expect(cancel(original.itemId, [unit(right)]), 409, 'DAY_CLOSED');
    assert.deepEqual(await expect(reroute(x, transfer, barKey)), moved);
    assert.deepEqual((await expect(get('/commands/' + ownerKey, owner))).result, removed);
    await expect(get('/commands/' + ownerKey, staff), 404, 'NOT_FOUND');
  });
  assert.equal((await sql('PRAGMA foreign_key_check').all()).results.length, 0);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM command_guard').first()).n, 0);
  // T12 editability requires an OPEN bill. Exactly one real closure is now expected.
  assert.deepEqual((await sql('SELECT id,status FROM ticket_transfer_state WHERE NOT units_balanced').all()).results,
    [{id:lock.ticketId,status:'CLOSED'}]);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM ticket_settlement WHERE NOT prices_match OR live_count<>allocation_count').first()).n, 0);
  assert.equal((await sql("SELECT COUNT(*) AS n FROM bill_balances WHERE ticket_id=? AND status='PAID' AND paid-refunded=subtotal",
    lock.ticketId).first()).n, 1);
  assert.equal((await sql(`SELECT COUNT(*) AS n FROM production_events e WHERE NOT EXISTS (
    SELECT 1 FROM command_receipts r WHERE r.location_id=e.location_id AND r.actor_id=e.actor_id AND r.command_id=e.command_id)`).first()).n, 0);
  console.log('PASS: closed day blocks new work, previous receipts and history remain readable, foreign keys, receipt links and active charges reconcile');

} finally {
  await dispose();
}
