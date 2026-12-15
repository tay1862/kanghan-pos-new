import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { billSummary, splitPreview } from '../../../../packages/contracts/src/billing.ts';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const api = await localApi();
const { db, post, send, check } = api;
const tables = [
  'tickets',
  'order_batches',
  'order_items',
  'production_units',
  'production_events',
  'bills',
  'bill_split_parts',
  'bill_allocations',
  'command_receipts',
  'audit_logs',
  'outbox_events',
  'notifications',
  'push_delivery_jobs',
];
const capture = async () =>
  (await db.batch(tables.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`)))).map((r) => r.results);
const amounts = (result) => (result.groups ?? result.bills).map((b) => b.subtotalLak);
const path = (id, action) => `/tickets/${id}/${action}`;
const ok = (label) => console.log(`PASS: ${label}`);
try {
  const f = await notificationFixture(api);
  const { owner, ownerId, staff, kitchen, ticket, sql, get, expect, submit, create, batch, page, snapshot } = f;
  const read = async (id) => billSummary.parse(await expect(get(path(id, 'bills'), owner)));
  const make = async (count = 4) => {
    const t = await create();
    const order = await expect(submit([{ productId: 'rice', quantity: count }], randomUUID(), t.id), 201);
    const state = await read(t.id);
    const { unitIds, id: item } = order.items[0];
    return {
      id: t.id,
      item,
      unitIds,
      body: {
        expectedVersion: state.version,
        billId: state.bills[0].billId,
        groups: [unitIds.slice(0, 1), unitIds.slice(1)],
      },
    };
  };
  const write = (id, action, data, key) => post(path(id, action), owner, data, key);
  const split = (s, key) => write(s.id, 'split', s.body, key);
  const reopen = (id, expectedVersion, key) => write(id, 'reopen', { expectedVersion }, key);
  const lock = (id, expectedVersion, key) => write(id, 'checkout', { expectedVersion }, key);
  const cancel = (s, unit) =>
    post(`/order-items/${s.item}/void`, staff, {
      units: [{ id: unit, expectedVersion: 1 }],
      reason: 'ລູກຄ້າປ່ຽນລາຍການ',
    });
  await expect(lock(ticket.id, 1), 409, 'EMPTY_BILL');
  const first = await make();
  const [a, b, c, d] = first.unitIds;
  first.body.groups = [
    [b, d],
    [c, a],
  ];
  const base = await read(first.id);
  const initial = await capture();
  for (const actor of [staff, kitchen]) {
    await expect(get(path(first.id, 'bills'), actor), 403, 'FORBIDDEN');
    for (const route of ['checkout', 'reopen', 'split', 'split/preview']) {
      await expect(post(path(first.id, route), actor, first.body), 403, 'FORBIDDEN');
    }
  }
  await expect(get(path(first.id, 'bills')), 401, 'UNAUTHENTICATED');
  await expect(get(path(first.id, 'bills'), owner, 'other'), 403);
  await expect(write(randomUUID(), 'split', first.body), 404);
  await expect(
    post(path(first.id, 'split'), owner, first.body, randomUUID(), { origin: 'https://not-a-venue.invalid' }),
    403,
  );
  await expect(
    send(`/api/v1${path(first.id, 'split')}`, { method: 'POST', cookie: owner, body: first.body }),
    400,
    'IDEMPOTENCY_KEY_REQUIRED',
  );
  await expect(write(first.id, 'split', { ...first.body, taxLak: 100 }), 400, 'INVALID_INPUT');
  await expect(write(first.id, 'split', { ...first.body, billId: randomUUID() }), 409, 'BILL_CONFLICT');
  for (const groups of [
    [[a], [b, c]],
    [
      [a, b],
      [c, d, d],
    ],
    [
      [a, b],
      [a, c, d],
    ],
    [
      [a, b],
      [c, randomUUID()],
    ],
  ]) {
    await expect(write(first.id, 'split', { ...first.body, groups }), 422, 'INVALID_SPLIT');
  }
  const preview = splitPreview.parse(
    await expect(
      send(`/api/v1${path(first.id, 'split/preview')}`, { method: 'POST', cookie: owner, body: first.body }),
    ),
  );
  assert.deepEqual(amounts(preview), [50000, 50000]);
  assert.deepEqual(await capture(), initial);
  ok('Owner only, session, location, origin, keys, unknown bills, invalid partitions and read-only preview');
  const cursor = (await snapshot(owner)).watermark;
  const key = randomUUID();
  const results = await Promise.all([split(first, key), split(first, key)]);
  const committed = billSummary.parse(await expect(results[0]));
  assert.deepEqual(await expect(results[1]), committed);
  assert.deepEqual(await read(first.id), committed);
  assert.deepEqual(amounts(committed), amounts(preview));
  assert.equal(committed.status, 'CHECKOUT');
  assert.equal(committed.version, 3);
  assert.equal(committed.parentBillId, base.bills[0].billId);
  assert.deepEqual(
    committed.bills.map((g) => g.unitIds),
    first.body.groups.map((ids) => ids.slice().sort()),
  );
  const after = await capture();
  assert.deepEqual(after.slice(1, 5), initial.slice(1, 5));
  assert.equal(after[6].length, 2);
  for (const i of [8, 9, 10]) assert.equal(after[i].length, initial[i].length + 1);
  assert.deepEqual(after[11], initial[11]);
  const log = await sql('SELECT * FROM audit_logs WHERE command_id=?', key).first();
  assert.equal(log.actor_id, ownerId);
  assert.deepEqual(JSON.parse(log.before_json), base);
  assert.deepEqual(JSON.parse(log.after_json), committed);
  const hint = await page(staff, cursor);
  assert.deepEqual(
    hint.events.map((e) => e.type),
    ['bill.split'],
  );
  assert.equal(JSON.stringify(hint).includes(first.body.billId), false);
  assert.equal((await page(kitchen, cursor)).events.length, 0);
  assert.deepEqual((await expect(get(`/commands/${key}`, owner))).result, committed);
  await expect(get(`/commands/${key}`, staff), 404);
  await expect(
    write(first.id, 'split', { ...first.body, groups: first.body.groups.slice().reverse() }, key),
    409,
    'IDEMPOTENCY_MISMATCH',
  );
  await expect(split(first), 409, 'TICKET_CONFLICT');
  await expect(write(first.id, 'split', { ...first.body, expectedVersion: 3 }), 409, 'BILL_PROTECTED');
  await expect(submit(undefined, randomUUID(), first.id), 409);
  await expect(
    post(path(first.id, 'move'), staff, { expectedVersion: 3, position: 'ສວນ 7' }),
    409,
    'TICKET_LOCKED',
  );
  await expect(
    post('/tickets/merge', staff, {
      sourceId: first.id,
      sourceVersion: 3,
      targetId: ticket.id,
      targetVersion: 1,
    }),
    409,
    'TICKET_LOCKED',
  );
  await expect(cancel(first, a), 409, 'TICKET_LOCKED');
  assert.deepEqual(await capture(), after);
  ok(
    'two of four identical portions, exact concurrent duplicate, stable audit and receipt, sync isolation, edits locked',
  );
  await expect(batch('START', [a], 1));
  await expect(batch('READY', [a], 2));
  assert.deepEqual(await read(first.id), committed);
  const reopenKey = randomUUID();
  const reopened = billSummary.parse(await expect(reopen(first.id, 3, reopenKey)));
  assert.deepEqual(reopened, { ...base, version: 4 });
  assert.deepEqual(await expect(reopen(first.id, 3, reopenKey)), reopened);
  assert.deepEqual(await expect(split(first, key)), committed);
  assert.deepEqual(await read(first.id), reopened);
  assert.equal(
    (await sql("SELECT COUNT(*) AS n FROM bills WHERE ticket_id=? AND status='CANCELLED'", first.id).first()).n,
    2,
  );
  assert.equal((await sql('SELECT status FROM production_units WHERE id=?', a).first()).status, 'READY');
  console.log(
    `EVIDENCE SPLIT ${JSON.stringify({
      original: amounts(base),
      preview: amounts(preview),
      confirmed: amounts(committed),
      reopened: amounts(reopened),
      portions: first.unitIds.length,
      unique: new Set(committed.bills.flatMap((g) => g.unitIds)).size,
      versions: [base.version, committed.version, reopened.version],
    })}`,
  );
  await expect(cancel(first, b));
  await expect(post(path(first.id, 'move'), staff, { expectedVersion: 5, position: 'ສວນ 7' }));
  const more = await expect(submit([{ productId: 'drink', quantity: 1 }], randomUUID(), first.id), 201);
  const e = more.items[0].unitIds[0];
  const again = await read(first.id);
  assert.equal(again.itemSubtotalLak, 90000);
  const request = await expect(post(path(first.id, 'request-bill'), staff, { expectedVersion: again.version }));
  const locked = await expect(lock(first.id, request.version));
  await expect(lock(first.id, locked.version), 409, 'TICKET_LOCKED');
  await expect(
    write(first.id, 'split', { ...first.body, expectedVersion: locked.version }),
    422,
    'INVALID_SPLIT',
  );
  const revised = await expect(
    write(first.id, 'split', { ...first.body, expectedVersion: locked.version, groups: [[a], [c, d], [e]] }),
  );
  assert.deepEqual(amounts(revised), [25000, 50000, 15000]);
  const changed = await expect(reopen(first.id, revised.version));
  assert.deepEqual(changed.bills[0].unitIds, [a, c, d, e].sort());
  assert.equal(
    (await sql('SELECT COUNT(*) n FROM bill_allocations WHERE unit_id=? AND active=1', b).first()).n,
    0,
  );
  assert.equal((await sql('SELECT COUNT(*) n FROM bill_split_parts WHERE ticket_id=?', first.id).first()).n, 5);
  await assert.rejects(
    sql('UPDATE bill_split_parts SET position=9 WHERE ticket_id=?', first.id).run(),
    /immutable_split_part/,
  );
  await assert.rejects(
    sql('DELETE FROM bill_split_parts WHERE ticket_id=?', first.id).run(),
    /immutable_split_part/,
  );
  await assert.rejects(
    sql('UPDATE bill_allocations SET base_lak=1 WHERE bill_id=?', revised.bills[0].billId).run(),
    /immutable_split_amount/,
  );
  await assert.rejects(
    sql("INSERT INTO bills(location_id,id,ticket_id) VALUES('restaurant',?,?)", randomUUID(), first.id).run(),
    /invalid_open_bill/,
  );
  ok(
    'production continues, reopen restores original, edits and fresh split work, void stays inactive and history is protected',
  );

  const broken = await make();
  const retryKey = randomUUID();
  const frozen = await capture();
  const failures = [
    'BEFORE INSERT ON bill_split_parts WHEN NEW.position=2 BEGIN SELECT RAISE(IGNORE); END',
    `BEFORE INSERT ON bill_allocations WHEN NEW.bill_id<>'${broken.body.billId}' BEGIN SELECT RAISE(IGNORE); END`,
    "BEFORE INSERT ON audit_logs WHEN NEW.action='billing.split' BEGIN SELECT RAISE(IGNORE); END",
    "BEFORE INSERT ON outbox_events WHEN NEW.event_type='bill.split' BEGIN SELECT RAISE(ABORT,'injected'); END",
    "AFTER UPDATE ON tickets WHEN NEW.status='CHECKOUT' BEGIN UPDATE bill_allocations SET base_lak=base_lak+1 WHERE bill_id='" +
      broken.body.billId +
      "'; END",
  ];
  for (const fault of failures) {
    await sql(`CREATE TRIGGER drop_for_test ${fault}`).run();
    await expect(split(broken, retryKey), 503, 'DEPENDENCY_UNAVAILABLE');
    assert.deepEqual(await capture(), frozen);
    await sql('DROP TRIGGER drop_for_test').run();
  }
  const recovered = await expect(split(broken, retryKey));
  const splitState = await capture();
  await sql(
    'CREATE TRIGGER fail_reopen BEFORE UPDATE ON bill_allocations WHEN NEW.active=1 BEGIN SELECT RAISE(IGNORE); END',
  ).run();
  await expect(reopen(broken.id, 3), 503);
  assert.deepEqual(await capture(), splitState);
  await sql('DROP TRIGGER fail_reopen').run();
  await sql("UPDATE bills SET status='PAID' WHERE id=?", recovered.bills[0].billId).run();
  const paid = await capture();
  await expect(reopen(broken.id, 3), 409, 'BILL_PROTECTED');
  await expect(write(broken.id, 'split', { ...broken.body, expectedVersion: 3 }), 409, 'BILL_PROTECTED');
  assert.deepEqual(await capture(), paid);
  // A stale OPEN ticket must not accept new charges against a paid root.
  const stale = await make(2);
  await sql("UPDATE bills SET status='PAID' WHERE id=?", stale.body.billId).run();
  const protectedState = await capture();
  await expect(submit(undefined, randomUUID(), stale.id), 409, 'BILL_PROTECTED');
  await expect(split(stale), 409, 'BILL_PROTECTED');
  assert.deepEqual(await capture(), protectedState);
  ok(
    'five injected split faults and a failed reopen roll back across 13 tables, same key retries and paid root or child blocks changes',
  );

  const race = await make();
  const alt = { ...race, body: { ...race.body, groups: [race.unitIds.slice(1), race.unitIds.slice(0, 1)] } };
  const contenders = await Promise.all([split(race), split(alt)]);
  assert.deepEqual(contenders.map((r) => r.status).sort(), [200, 409]);
  const winner = await check(
    contenders.find((r) => r.status === 200),
    200,
  );
  await check(
    contenders.find((r) => r.status === 409),
    409,
    'TICKET_CONFLICT',
  );
  assert.deepEqual(await read(race.id), winner);
  assert.equal((await sql('SELECT COUNT(*) n FROM bill_split_parts WHERE ticket_id=?', race.id).first()).n, 2);
  const pending = await make();
  const [s, append] = await Promise.all([split(pending), submit(undefined, randomUUID(), pending.id)]);
  assert.ok((s.status === 200 && append.status === 409) || (s.status === 409 && append.status === 201));
  const final = await read(pending.id);
  assert.equal(final.version, 3);
  assert.equal(final.itemSubtotalLak, s.status === 200 ? 100000 : 125000);
  assert.equal(final.bills.flatMap((b) => b.unitIds).length, s.status === 200 ? 4 : 5);
  const frozenTicket = await make();
  await expect(lock(frozenTicket.id, 2));
  const overlap = await Promise.all([
    reopen(frozenTicket.id, 3),
    write(frozenTicket.id, 'split', { ...frozenTicket.body, expectedVersion: 3 }),
  ]);
  assert.deepEqual(overlap.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await read(frozenTicket.id)).itemSubtotalLak, 100000);
  console.log(
    `EVIDENCE RACES ${JSON.stringify({
      splitVsSplit: contenders.map((r) => r.status).sort(),
      splitVsAppend: { split: s.status, append: append.status, subtotalLak: final.itemSubtotalLak },
      splitVsReopen: overlap.map((r) => r.status).sort(),
      rollbackCases: failures.length + 1,
      tables: tables.length,
    })}`,
  );
  ok('competing splits, append versus split and reopen versus split each have one winner');

  const damaged = await make(2);
  const [x, y] = damaged.unitIds;
  await db.batch([
    sql('UPDATE bill_allocations SET base_lak=24999 WHERE unit_id=?', x),
    sql('UPDATE bill_allocations SET base_lak=25001 WHERE unit_id=?', y),
  ]);
  await expect(split(damaged), 409, 'BILL_INCONSISTENT');
  await sql('UPDATE bill_allocations SET base_lak=25000 WHERE bill_id=?', damaged.body.billId).run();
  await sql("UPDATE products SET price_lak=25001 WHERE id='rice'").run();
  const odd = await make(3);
  assert.deepEqual(amounts(await expect(split(odd))), [25001, 50002]);
  assert.deepEqual(amounts(await expect(split(damaged))), [25000, 25000]);
  await sql("UPDATE products SET price_lak=0 WHERE id='rice'").run();
  const zero = await make(2);
  const noCharge = await expect(split(zero));
  assert.deepEqual(amounts(noCharge), [0, 0]);
  await expect(reopen(zero.id, 3));
  ok(
    'same-total price corruption rejected, later menu prices ignored, odd kip and zero-price portions conserved',
  );

  const held = await make(2);
  await sql("UPDATE business_days SET status='CLOSED' WHERE id=?", f.day.id).run();
  await expect(split(held), 409, 'DAY_CLOSED');
  await expect(reopen(race.id, 3), 409, 'DAY_CLOSED');
  await sql("UPDATE business_days SET status='OPEN' WHERE id=?", f.day.id).run();
  await sql(
    "DELETE FROM user_roles WHERE location_id='restaurant' AND user_id=? AND role='OWNER'",
    ownerId,
  ).run();
  await expect(get(`/commands/${key}`, owner), 404);
  await expect(split(first, key), 403);
  await expect(get(path(first.id, 'bills'), owner), 403);
  assert.equal((await sql('PRAGMA foreign_key_check').all()).results.length, 0);
  assert.equal((await sql('SELECT COUNT(*) n FROM command_guard').first()).n, 0);
  assert.equal(
    (await sql('SELECT COUNT(*) n FROM ticket_transfer_state WHERE live_count<>allocation_count').first()).n,
    0,
  );
  // The T12 editability check requires all active allocations to be OPEN.
  // Only the two deliberately paid fixtures must fail that part of the check.
  assert.deepEqual(
    (await sql('SELECT id FROM ticket_transfer_state WHERE NOT units_balanced ORDER BY id').all()).results.map(
      (row) => row.id,
    ),
    [broken.id, stale.id].sort(),
  );
  assert.equal(
    (
      await sql(`SELECT COUNT(*) n FROM bill_allocations a
    JOIN production_units u ON u.location_id=a.location_id AND u.id=a.unit_id
    JOIN order_items i ON i.location_id=u.location_id AND i.id=u.item_id
    WHERE a.active=1 AND (u.status='CANCELLED' OR a.base_lak<>i.unit_price_lak)`).first()
    ).n,
    0,
  );
  ok(
    'closed day, demoted Owner and old command lookup denied, foreign keys and active portions remain balanced',
  );
} finally {
  await api.dispose();
}
