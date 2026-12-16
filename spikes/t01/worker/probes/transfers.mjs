import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ticketDetail, ticketMoved, ticketsMerged } from '../../../../packages/contracts/src/tickets.ts';
import { localApi } from './local-api.mjs';
import { settleTicket } from './settled-ticket.mjs';

const spec = JSON.parse(await readFile(new URL('../../../../apps/api/dist/local/tickets.openapi.json', import.meta.url), 'utf8'));
const example = path => spec.paths[path].post.requestBody.content['application/json'].example;
const { db, migrations, applyMigration, send, check, login, post, dispose } = await localApi();
const sql = (query, ...args) => args.length ? db.prepare(query).bind(...args) : db.prepare(query);
const expect = async (response, status = 200, code) => check(await response, status, code);
const get = (path, cookie) => expect(send('/api/v1' + path, { cookie }));
const read = async (id, cookie) => ticketDetail.parse(await get('/tickets/' + id, cookie));
const move = (id, user, data, key) => post('/tickets/' + id + '/move', user, data, key);
const pair = (source, target) => ({
  sourceId: source.id, targetId: target.id, sourceVersion: source.version, targetVersion: target.version,
});
const merge = (user, input, key) => post('/tickets/merge', user, input, key);
const rice = { productId: 'rice', quantity: 1 };

async function snapshot() {
  const tables = ['tickets', 'ticket_location_history', 'ticket_merges', 'order_batches', 'order_items',
    'order_item_catalog', 'production_units', 'production_events', 'bills', 'bill_allocations', 'command_receipts',
    'audit_logs', 'outbox_events', 'sqlite_sequence'];
  const rows = await db.batch(tables.map(table => sql('SELECT * FROM ' + table + ' ORDER BY rowid')));
  return Object.fromEntries(tables.map((table, i) => [table, rows[i].results]));
}

// Only synthetic positions and aggregate values are included in the report.
function summarize(state, ticketId) {
  const ticket = state.tickets.find(row => row.id === ticketId);
  const bills = state.bills.filter(row => row.ticket_id === ticketId);
  const charges = state.bill_allocations.filter(row => bills.some(bill => bill.id === row.bill_id) && row.active);
  return {
    position: ticket.position, status: ticket.status, version: ticket.version,
    batches: state.order_batches.filter(row => row.ticket_id === ticketId).length,
    activeAllocations: charges.length, subtotalLak: charges.reduce((sum, row) => sum + row.base_lak, 0),
    bills: bills.map(bill => bill.status), moves: state.ticket_location_history.filter(row => row.ticket_id === ticketId).length,
  };
}

function assertOneCommand(state, key, actor, event, expected) {
  const receipts = state.command_receipts.filter(row => row.actor_id === actor && row.command_id === key);
  assert.equal(receipts.length, 1);
  assert.deepEqual(JSON.parse(receipts[0].result_json), expected);
  const audit = state.audit_logs.filter(row => row.actor_id === actor && row.command_id === key);
  const outbox = state.outbox_events.filter(row => row.command_actor_id === actor && row.correlation_id === key);
  assert.equal(audit.length, 1);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].event_type, event);
  assert.equal(audit[0].entity_id, outbox[0].entity_id);
  assert.deepEqual(JSON.parse(audit[0].after_json), JSON.parse(outbox[0].payload_json));
  return audit[0];
}

async function conflict(request, code, target) {
  const response = await request;
  assert.equal(response.status, 409);
  const { error } = await response.json();
  assert.equal(error.code, code);
  assert.deepEqual(error.details, { ticketId: target.id, ticketNo: target.ticketNo });
}

async function setup() {
  for (const name of migrations) await applyMigration(name);
  const accounts = await (await send('/test-fixtures', { method: 'POST' })).json();
  const [ownerAccount, first, kitchen, second] = accounts;
  await db.batch([
    sql("INSERT INTO memberships(location_id,user_id) VALUES('restaurant',?)", second.id),
    sql("INSERT INTO user_roles(location_id,user_id,role) VALUES('restaurant',?,'STAFF')", second.id),
    sql("INSERT INTO stations(location_id,id,code,name) VALUES('restaurant','kitchen','K','ຄົວ')"),
    sql("INSERT INTO station_assignments VALUES('restaurant','kitchen',?)", kitchen.id),
    sql("INSERT INTO categories(location_id,id,name,default_station_id) VALUES('restaurant','food','Food','kitchen')"),
    sql(`INSERT INTO products(location_id,id,category_id,name,price_lak) VALUES
      ('restaurant','fish','food','ປາ',95000),('restaurant','rice','food','ເຂົ້າ',25000),
      ('restaurant','limit','food','Limit',9007199254740991)`),
  ]);
  const [owner, staffA, cook, staffB] = await Promise.all(accounts.map(login));
  const day = await expect(post('/business-days/open', owner, { openingFloatLak: 0 }), 201);
  const { catalogVersion } = await get('/products', staffA);
  const create = (position = randomUUID()) => expect(post('/tickets', staffA, {
    clientTicketId: randomUUID(), position, businessDayId: day.id,
  }), 201);
  const submit = (id, cookie = staffA, items = [rice], key) =>
    post('/tickets/' + id + '/orders', cookie, { catalogVersion, items }, key);
  const ordered = async (position, items) => {
    const ticket = await create(position);
    await expect(submit(ticket.id, staffA, items), 201);
    return read(ticket.id, staffA);
  };
  return { owner, ownerAccount, staffA, first, staffB, second, cook, create, submit, ordered };
}

try {
  const { owner, ownerAccount, staffA, first, staffB, second, cook, create, submit, ordered } = await setup();
  const start = await ordered('ສວນ 5');
  await expect(post('/tickets/' + start.id + '/request-bill', staffA, { expectedVersion: start.version }));
  const beforeMove = await snapshot();
  const moveData = { ...example('/tickets/{id}/move'), expectedVersion: 3 };
  const moveKey = randomUUID();
  const moved = ticketMoved.parse(await expect(move(start.id, staffA, moveData, moveKey)));
  assert.deepEqual(moved, { id: start.id, position: 'ສາລາ 7', version: 4, status: 'BILL_REQUESTED' });
  assert.deepEqual(await expect(move(start.id, staffA, { ...moveData, position: '  ສາລາ 7 ' }, moveKey)), moved);
  const afterMove = await snapshot();
  for (const table of ['order_batches', 'order_items', 'production_units', 'production_events', 'bills', 'bill_allocations']) {
    assert.deepEqual(afterMove[table], beforeMove[table]);
  }
  const audit = assertOneCommand(afterMove, moveKey, first.id, 'ticket.moved', moved);
  assert.equal(JSON.parse(audit.before_json).position, start.position);
  const updated = await read(start.id, staffB);
  assert.equal(updated.ticketNo, start.ticketNo);
  assert.equal(updated.itemSubtotalLak, 25000);
  assert.equal(updated.moveHistory.length, 1);
  assert.deepEqual(updated.moveHistory[0], { from: start.position, to: moved.position, actorId: first.id, movedAt: audit.created_at });
  const kitchen = () => get('/stations/kitchen/tasks', cook);
  const movedUnit = (await kitchen()).units.find(row => row.id === start.portions[0].unitId);
  assert.equal(movedUnit.position, moved.position);
  assert.equal(movedUnit.ticketId, start.id);
  await expect(move(start.id, staffA, { ...moveData, position: 'changed' }, moveKey), 409, 'IDEMPOTENCY_MISMATCH');
  await expect(move(start.id, staffA, moveData), 409, 'TICKET_CONFLICT');
  await expect(move(start.id, staffA, { ...moveData, expectedVersion: 4 }), 422, 'POSITION_UNCHANGED');
  assert.deepEqual(await snapshot(), afterMove);
  console.log('EVIDENCE U07', JSON.stringify({ before: summarize(beforeMove, start.id), after: summarize(afterMove, start.id) }));
  console.log('PASS U07: Lao position changed once, history, bill request and kitchen correct, ticket number, units, allocations and subtotal preserved');

  const occupied = await create('Deck 2');
  const overlapping = { expectedVersion: 4, position: 'deck 2' };
  const beforeDuplicate = await snapshot();
  await conflict(move(start.id, staffB, overlapping), 'DUPLICATE_POSITION', occupied);
  assert.deepEqual(await snapshot(), beforeDuplicate);
  await expect(move(start.id, staffB, { ...overlapping, confirmDuplicate: true }));
  const separate = await read(start.id, staffA);
  assert.equal(separate.samePositionCount, 2);
  assert.deepEqual(separate.moveHistory.map(entry => [entry.from, entry.to, entry.actorId]), [
    [start.position, moved.position, first.id], [moved.position, overlapping.position, second.id],
  ]);
  assert.equal((await read(occupied.id, staffA)).itemSubtotalLak, 0);
  assert.deepEqual(await expect(move(start.id, staffA, moveData, moveKey)), moved);
  console.log('PASS: duplicate position warns with the matching ticket, confirmation keeps separate groups, two moves retain history and replay');

  const source = await ordered('Source', [{ productId: 'fish', quantity: 1 }, { ...rice, quantity: 2 }]);
  const target = await ordered('Target');
  const fish = source.portions.find(p => p.productId === 'fish');
  const [preparing, cancelled] = source.portions.filter(p => p.productId === 'rice');
  const transition = (unit, action, version) => expect(post('/production/units/' + unit.unitId + '/' + action, cook, { expectedVersion: version }));
  await transition(fish, 'start', 1);
  await transition(fish, 'ready', 2);
  await transition(preparing, 'start', 1);
  await expect(post('/order-items/' + cancelled.itemId + '/void', staffA, {
    units: [{ id: cancelled.unitId, expectedVersion: 1 }], reason: 'QA',
  }));
  const mergeInput = { ...example('/tickets/merge'), sourceId: source.id, targetId: target.id };
  const mergeKey = randomUUID();
  const before = await snapshot();
  const result = ticketsMerged.parse(await expect(merge(owner, mergeInput, mergeKey)));
  assert.deepEqual(result, { sourceId: source.id, targetId: target.id, sourceVersion: 4, targetVersion: 3,
    targetTicketNo: target.ticketNo, portionCount: 3, itemSubtotalLak: 145000 });
  const after = await snapshot();
  assertOneCommand(after, mergeKey, ownerAccount.id, 'ticket.merged', result);
  assert.equal(after.ticket_merges.length, 1);
  for (const table of ['order_items', 'order_item_catalog', 'production_units', 'production_events']) {
    assert.deepEqual(after[table], before[table], table);
  }
  assert.deepEqual(after.order_batches, before.order_batches.map(row =>
    row.ticket_id === source.id ? { ...row, ticket_id: target.id } : row));
  const sourceBill = before.bills.find(b => b.ticket_id === source.id);
  const targetBill = before.bills.find(b => b.ticket_id === target.id);
  assert.deepEqual(after.bills, before.bills.map(row => row.id === sourceBill.id ? { ...row, status: 'SUPERSEDED' } : row));
  assert.deepEqual(after.bill_allocations, before.bill_allocations.map(row =>
    row.bill_id === sourceBill.id && row.active === 1 ? { ...row, bill_id: targetBill.id } : row));
  const archived = await read(source.id, staffA);
  const combined = await read(target.id, staffA);
  assert.equal(archived.status, 'MERGED');
  assert.equal(archived.mergedInto, target.id);
  assert.equal(archived.itemSubtotalLak, 0);
  assert.deepEqual(archived.portions, []);
  assert.equal(combined.itemSubtotalLak, 145000);
  assert.equal(combined.portionCount, 3);
  assert.equal(combined.readyCount, 1);
  assert.equal(combined.portions.filter(p => p.originalTicketId === source.id).length, 3);
  assert.equal(combined.portions.find(p => p.unitId === cancelled.unitId).status, 'CANCELLED');
  const task = (await kitchen()).units.find(u => u.id === preparing.unitId);
  assert.equal(task.ticketId, target.id);
  assert.equal(task.position, target.position);
  assert.equal(task.status, 'PREPARING');
  assert.deepEqual(await expect(merge(owner, mergeInput, mergeKey)), result);
  assert.deepEqual(await snapshot(), after);
  const balances = state => ({ source: summarize(state, source.id), target: summarize(state, target.id) });
  console.log('EVIDENCE U08', JSON.stringify({ before: balances(before), after: balances(after) }));
  console.log('PASS U08: 120000 + 25000 = 145000 LAK, three active and one cancelled, production rows and void history byte-for-byte unchanged');

  const last = await create('Final');
  const nextPair = pair(combined, last);
  const sameKey = randomUUID();
  const duplicate = await Promise.all([0, 1].map(() => expect(merge(staffB, nextPair, sameKey))));
  assert.deepEqual(duplicate[0], duplicate[1]);
  assert.equal(duplicate[0].itemSubtotalLak, 145000);
  assert.equal((await read(last.id, staffA)).portions.length, 4);
  const current = await read(source.id, staffB);
  assert.deepEqual(current.mergeTarget, { ticketId: last.id, ticketNo: last.ticketNo, position: last.position });
  assert.equal(current.mergedInto, last.id);
  assert.equal((await read(target.id, staffB)).mergedInto, last.id);
  const movedAgain = await snapshot();
  assert.equal(movedAgain.ticket_merges.length, 2);
  assert.equal(movedAgain.ticket_merges[0].target_id, target.id);
  assert.equal(movedAgain.ticket_merges[1].target_id, last.id);
  assertOneCommand(movedAgain, sameKey, second.id, 'ticket.merged', duplicate[0]);
  await conflict(submit(source.id), 'TICKET_MERGED', last);
  await conflict(move(source.id, staffA, { position: 'X', expectedVersion: archived.version }), 'TICKET_MERGED', last);
  await conflict(post('/tickets/' + source.id + '/request-bill', staffB, { expectedVersion: archived.version }), 'TICKET_MERGED', last);
  await conflict(merge(staffA, pair(archived, last)), 'TICKET_MERGED', last);
  await expect(merge(staffB, { ...nextPair, targetId: occupied.id }, sameKey), 409, 'IDEMPOTENCY_MISMATCH');
  assert.deepEqual(await expect(merge(owner, mergeInput, mergeKey)), result);
  assert.deepEqual(await snapshot(), movedAgain);
  console.log('PASS: A to B to C keeps both edges, old sources point to C without automatic writes, simultaneous identical merge replays once');

  await assert.rejects(sql('UPDATE ticket_merges SET target_id=? WHERE source_id=?', last.id, source.id).run(), /immutable_ticket_merge/);
  await assert.rejects(sql('DELETE FROM ticket_merges WHERE source_id=?', target.id).run(), /immutable_ticket_merge/);
  await assert.rejects(sql('INSERT OR REPLACE INTO ticket_merges SELECT * FROM ticket_merges WHERE source_id=?',
    target.id).run(), /invalid_ticket_merge/);
  await assert.rejects(sql('UPDATE ticket_location_history SET new_position=? WHERE ticket_id=?', 'X', start.id).run(), /immutable_ticket_move/);
  await assert.rejects(sql('DELETE FROM ticket_location_history WHERE ticket_id=?', start.id).run(), /immutable_ticket_move/);
  await assert.rejects(sql('INSERT OR REPLACE INTO ticket_location_history SELECT * FROM ticket_location_history WHERE ticket_id=?',
    start.id).run(), /immutable_ticket_move/);
  await assert.rejects(sql("UPDATE tickets SET status='OPEN' WHERE id=?", source.id).run(), /merged_ticket_terminal/);
  await assert.rejects(sql('UPDATE order_batches SET original_ticket_id=? WHERE ticket_id=?', last.id, last.id).run(), /immutable_batch_origin/);
  assert.deepEqual(await snapshot(), movedAgain);
  console.log('PASS: DB rejects edits, deletes and replacements of history, reopening merged tickets and rewriting original ticket IDs');

  const left = await ordered('Left');
  const right = await ordered('Right');
  const clean = await snapshot();
  const input = pair(left, right);
  const moveInput = { expectedVersion: left.version, position: 'New' };
  await expect(merge(cook, input), 403, 'FORBIDDEN');
  await expect(move(left.id, cook, moveInput), 403, 'FORBIDDEN');
  await expect(merge(undefined, input), 401, 'UNAUTHENTICATED');
  await expect(post('/tickets/merge', staffB, input, randomUUID(), { loc: 'other' }), 404, 'NOT_FOUND');
  await expect(post('/tickets/' + left.id + '/move', staffB, moveInput, randomUUID(), { loc: 'other' }), 404, 'NOT_FOUND');
  await expect(merge(staffA, { ...input, targetId: randomUUID() }), 404, 'NOT_FOUND');
  for (const fields of [{ targetId: left.id }, { targetVersion: 0 }, { sourceVersion: 1.5 }, { totalLak: 0 }]) {
    await expect(merge(staffA, { ...input, ...fields }), 400, 'INVALID_INPUT');
  }
  for (const position of ['  ', 'A\nB', 'ກ'.repeat(81)]) {
    await expect(move(left.id, staffA, { ...moveInput, position }), 400, 'INVALID_INPUT');
  }
  await expect(merge(owner, { ...input, sourceVersion: 1 }), 409, 'TICKET_CONFLICT');
  await expect(merge(owner, { ...input, targetVersion: 1 }), 409, 'TICKET_CONFLICT');
  assert.deepEqual(await snapshot(), clean);
  console.log('PASS: session, role, location, missing ticket, invalid position, self-merge, forged amount and both stale versions rejected without writes');

  const retryMoveKey = randomUUID();
  const retryMergeKey = randomUUID();
  const failures = [
    ['move', 'BEFORE INSERT ON ticket_location_history BEGIN SELECT RAISE(IGNORE); END'],
    ['merge', 'BEFORE UPDATE OF bill_id ON bill_allocations BEGIN SELECT RAISE(IGNORE); END'],
    ['merge', 'BEFORE UPDATE OF ticket_id ON order_batches BEGIN SELECT RAISE(IGNORE); END'],
    ['merge', 'BEFORE INSERT ON ticket_merges BEGIN SELECT RAISE(IGNORE); END'],
    ['merge', 'AFTER UPDATE OF bill_id ON bill_allocations BEGIN UPDATE bill_allocations SET base_lak=1 WHERE unit_id=NEW.unit_id; END'],
    ['merge', 'BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(IGNORE); END'],
    ['move', "BEFORE INSERT ON outbox_events BEGIN SELECT RAISE(ABORT,'qa_fault'); END"],
    ['merge', "BEFORE INSERT ON outbox_events BEGIN SELECT RAISE(ABORT,'qa_fault'); END"],
  ];
  for (const [action, trigger] of failures) {
    await sql('CREATE TRIGGER qa_transfer_fault ' + trigger).run();
    try {
      const isMove = action === 'move';
      await expect(isMove ? move(left.id, staffA, moveInput, retryMoveKey) : merge(staffA, input, retryMergeKey),
        503, 'DEPENDENCY_UNAVAILABLE');
      await expect(send('/api/v1/commands/' + (isMove ? retryMoveKey : retryMergeKey), { cookie: staffA }), 404, 'NOT_FOUND');
      assert.deepEqual(await snapshot(), clean, trigger);
    } finally {
      await sql('DROP TRIGGER qa_transfer_fault').run();
    }
  }
  const mergedAfterFault = await expect(merge(staffA, input, retryMergeKey));
  assert.equal(mergedAfterFault.itemSubtotalLak, 50000);
  const movedAfterFault = await expect(move(right.id, staffA, { ...moveInput, expectedVersion: mergedAfterFault.targetVersion }, retryMoveKey));
  assert.equal((await read(left.id, staffA)).mergeTarget.position, movedAfterFault.position);
  console.log('PASS: eight write faults, including silent row skips and a wrong amount, restore all 14 tables and leave keys reusable');

  const raceSource = await ordered('Race source');
  const destinations = [await ordered('Race A'), await ordered('Race B')];
  const beforeRace = await snapshot();
  const competitors = await Promise.all(destinations.map((ticket, i) =>
    merge(i ? staffB : staffA, pair(raceSource, ticket))));
  assert.deepEqual(competitors.map(res => res.status).sort(), [200, 409]);
  const winnerIndex = competitors.findIndex(res => res.ok);
  const winner = destinations[winnerIndex];
  const loser = destinations[1 - winnerIndex];
  await conflict(competitors[1 - winnerIndex], 'TICKET_MERGED', winner);
  assert.equal((await expect(competitors[winnerIndex])).targetId, winner.id);
  const afterRace = await snapshot();
  for (const table of ['ticket_merges', 'audit_logs', 'outbox_events', 'command_receipts']) {
    assert.equal(afterRace[table].length, beforeRace[table].length + 1, table);
  }
  assert.deepEqual(afterRace.production_units, beforeRace.production_units);
  assert.equal(afterRace.bill_allocations.length, beforeRace.bill_allocations.length);
  assert.equal((await read(winner.id, staffB)).itemSubtotalLak, 50000);
  assert.deepEqual(await read(loser.id, staffB), loser);
  console.log('PASS: two Staff sessions choose different destinations, one commits and the loser receives the actual redirect, no duplicated work or charges');

  const a = await create('Opposite A');
  const b = await create('Opposite B');
  const reverse = await Promise.all([merge(staffA, pair(a, b)), merge(staffB, pair(b, a))]);
  assert.deepEqual(reverse.map(res => res.status).sort(), [200, 409]);
  const reversed = await expect(reverse.find(res => res.ok));
  assert.equal((await read(reversed.sourceId, staffB)).mergedInto, reversed.targetId);
  assert.equal((await read(reversed.targetId, staffA)).mergedInto, null);
  assert.equal((await snapshot()).bills.filter(row => [a.id, b.id].includes(row.ticket_id)).length, 0);
  console.log('PASS: opposite simultaneous merges cannot create cycles, two empty tickets create no phantom bill');

  const shared = await ordered('Shared');
  const alternate = await ordered('Alternate');
  const choose = await Promise.all([
    move(shared.id, staffA, { position: 'Next', expectedVersion: shared.version }),
    merge(staffB, pair(shared, alternate)),
  ]);
  assert.deepEqual(choose.map(res => res.status).sort(), [200, 409]);
  const changed = await read(shared.id, staffA);
  const alternateNow = await read(alternate.id, staffB);
  assert.equal(changed.version, shared.version + 1);
  assert.equal(changed.itemSubtotalLak + alternateNow.itemSubtotalLak, 50000);
  assert.equal(changed.moveHistory?.length ?? 0, Number(choose[0].ok));
  assert.equal(changed.mergedInto, choose[1].ok ? alternate.id : null);
  console.log('PASS: simultaneous move and merge of one version commit one action only and conserve the two subtotals');

  const pending = await ordered('Pending');
  const receiver = await ordered('Receiver');
  const [addition, transfer] = await Promise.all([submit(pending.id, staffA), merge(staffB, pair(pending, receiver))]);
  assert.deepEqual([addition.status, transfer.status].sort(), addition.ok ? [201, 409] : [200, 409]);
  assert.notEqual(addition.ok, transfer.ok);
  const from = await read(pending.id, staffA);
  const to = await read(receiver.id, staffB);
  if (addition.ok) {
    await expect(transfer, 409, 'TICKET_CONFLICT');
    assert.equal(from.itemSubtotalLak, 50000);
    assert.equal(to.itemSubtotalLak, 25000);
  } else {
    await conflict(addition, 'TICKET_MERGED', receiver);
    assert.equal(from.itemSubtotalLak, 0);
    assert.equal(to.itemSubtotalLak, 50000);
  }
  assert.equal(new Set([...from.portions, ...to.portions].map(p => p.unitId)).size, addition.ok ? 3 : 2);
  console.log('PASS: racing append to source either advances its version or sees the committed redirect, no lost or duplicated order');

  const normal = await ordered('Unprotected');
  for (const [state, code] of [
    ['CHECKOUT', 'TICKET_LOCKED'], ['PAID', 'BILL_PROTECTED'], ['SPLIT', 'BILL_PROTECTED'],
    ['CLOSED', 'TICKET_CONFLICT'], ['CANCELLED', 'TICKET_CONFLICT'],
  ]) {
    const held = await ordered('Held ' + state);
    if (state === 'CLOSED') {
      held.version = (await settleTicket({ send, post, check }, owner, held.id)).version;
    } else if (state === 'PAID') {
      await sql("UPDATE bills SET status='PAID' WHERE ticket_id=?", held.id).run();
    } else if (state === 'SPLIT') {
      // Represent an earlier split by a superseded parent alongside the current open bill.
      await sql("INSERT INTO bills(location_id,id,ticket_id,status) VALUES('restaurant',?,?,'SUPERSEDED')",
        randomUUID(), held.id).run();
    } else {
      await sql('UPDATE tickets SET status=? WHERE id=?', state, held.id).run();
    }
    const restricted = await snapshot();
    await expect(merge(staffA, pair(held, normal)), 409, code);
    await expect(merge(owner, pair(normal, held)), 409, code);
    await expect(move(held.id, owner, { position: 'Blocked', expectedVersion: held.version }), 409, code);
    assert.deepEqual(await snapshot(), restricted);
  }
  console.log('PASS: checkout, paid, superseded split parent, closed and cancelled fixtures block moving and merging from either side, including Owner');

  const malformed = await ordered('Unbalanced');
  const billId = (await snapshot()).bills.find(row => row.ticket_id === malformed.id).id;
  await sql('UPDATE bill_allocations SET base_lak=1 WHERE bill_id=?', billId).run();
  const inconsistent = await snapshot();
  await expect(merge(staffA, pair(malformed, normal)), 409, 'ALLOCATION_CONFLICT');
  assert.deepEqual(await snapshot(), inconsistent);
  await sql('UPDATE bill_allocations SET base_lak=25000 WHERE bill_id=?', billId).run();
  const huge = await ordered('Limit', [{ productId: 'limit', quantity: 1 }]);
  const atLimit = await snapshot();
  await expect(merge(staffA, pair(normal, huge)), 422, 'INVALID_TOTAL');
  assert.deepEqual(await snapshot(), atLimit);
  console.log('PASS: mismatched unit price and unsafe combined LAK total each reject the full transaction');

  const older = await create('Another business day');
  const oldDay = randomUUID();
  await db.batch([
    sql(`INSERT INTO business_days(location_id,id,business_date,opened_at,opened_by,opening_float_lak,status)
      VALUES('restaurant',?,'2000-01-01','2000-01-01T01:00:00Z',?,0,'CLOSED')`, oldDay, ownerAccount.id),
    sql('UPDATE tickets SET business_day_id=? WHERE id=?', oldDay, older.id),
  ]);
  const differentDay = await snapshot();
  await expect(merge(owner, pair(older, normal)), 409, 'TICKET_CONFLICT');
  await expect(move(older.id, staffA, { expectedVersion: older.version, position: 'Not today' }), 409, 'DAY_CLOSED');
  assert.deepEqual(await snapshot(), differentDay);
  const active = await create('Today');
  await sql("UPDATE business_days SET status='CLOSED' WHERE location_id='restaurant'").run();
  const closed = await snapshot();
  await expect(merge(owner, pair(active, normal)), 409, 'DAY_CLOSED');
  await expect(move(active.id, staffB, { expectedVersion: active.version, position: 'Denied' }), 409, 'DAY_CLOSED');
  assert.deepEqual(await expect(merge(owner, mergeInput, mergeKey)), result);
  assert.deepEqual(await expect(move(start.id, staffA, moveData, moveKey)), moved);
  assert.deepEqual(await snapshot(), closed);
  assert.deepEqual((await sql('PRAGMA foreign_key_check').all()).results, []);
  assert.equal(await sql('SELECT COUNT(*) AS n FROM command_guard').first('n'), 0);
  console.log('PASS: different days and closed day blocked, exact prior receipts preserved, foreign keys and guards clean');
} finally {
  await dispose();
}
