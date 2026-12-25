import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  paymentHistory,
  paymentQuote,
  paymentRecorded,
  refundRecorded,
  settlement,
  ticketClosed,
} from '../../../../packages/contracts/src/payments.ts';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const api = await localApi();
const { db, send, post, check } = api;
const tables = [
  'tickets',
  'bills',
  'bill_split_parts',
  'bill_allocations',
  'order_batches',
  'order_items',
  'production_units',
  'production_events',
  'payment_entries',
  'full_bill_refunds',
  'command_receipts',
  'audit_logs',
  'outbox_events',
  'notifications',
  'push_delivery_jobs',
  'sqlite_sequence',
];
const capture = async () =>
  (await db.batch(tables.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`)))).map((r) => r.results);
const cash = (tenderedLak) => ({ method: 'CASH', tenderedLak });
const transfer = (amountLak, reference) => ({
  method: 'TRANSFER',
  amountLak,
  reference,
  verifiedByOwner: true,
});
const request = (billId, expectedVersion, ...tenders) => ({ expectedVersion, billId, tenders });
const reversed = (billId, expectedVersion, ref) => ({
  billId, expectedVersion, reason: 'ລູກຄ້າຂໍຄືນເງິນ',
  ...(ref ? { reference:ref,verifiedByOwner:true } : {}),
});
const path = (id, action) => `/tickets/${id}/${action}`;
const ok = (label) => console.log(`PASS: ${label}`);
const evidence = (key, value) => console.log(`EVIDENCE ${key} ${JSON.stringify(value)}`);
try {
  const f = await notificationFixture(api);
  const { get, owner, staff, kitchen, sql, expect, create, submit, ownerId } = f;
  const write = (id, action, data, key) => post(path(id, action), owner, data, key);
  const pay = (id, data, key) => write(id, 'payments', data, key);
  const refund = (id, data, key) => write(id, 'refunds', data, key);
  const read = async (id) => settlement.parse(await expect(get(path(id, 'settlement'), owner)));
  const entries = async (id, query = '') =>
    paymentHistory.parse(await expect(get(path(id, 'payments') + query, owner)));
  const close = (id, expectedVersion, pendingConfirmation, key) =>
    write(id, 'close', { expectedVersion, pendingConfirmation }, key);
  const challenge = async (id, version) => {
    const response = await close(id, version);
    assert.equal(response.status, 409);
    const { error } = await response.json();
    assert.equal(error.code, 'CONFIRM_PENDING_PRODUCTION');
    assert.match(error.details.pendingConfirmation, /^[a-f0-9]{64}$/);
    return error.details;
  };
  const make = async (split = false, count = 4) => {
    const { id } = await create();
    const order = await expect(submit([{ productId: 'rice', quantity: count }], randomUUID(), id), 201);
    const ids = order.items[0].unitIds;
    const original = await expect(get(path(id, 'bills'), owner));
    const billId = original.bills[0].billId;
    const groups = [ids.slice(0, 2), ids.slice(2)];
    const data = split ? { expectedVersion: 2, billId, groups } : { expectedVersion: 2 };
    const result = await expect(write(id, split ? 'split' : 'checkout', data));
    assert.equal(result.version, 3);
    return { id, ids, bill: result.bills[0].billId, other: result.bills[1]?.billId, root: billId, groups };
  };
  const { id, ids, bill, other, root, groups } = await make(true);
  const key = randomUUID();
  const partial = request(bill, 3, cash(20000));
  const original = await read(id);
  assert.deepEqual(
    original.bills.map((b) => b.dueLak),
    [50000, 50000],
  );
  const frozen = await capture();
  for (const user of [staff, kitchen]) {
    for (const route of ['settlement', 'payments']) await expect(get(path(id, route), user), 403);
    for (const route of ['payments/preview', 'payments', 'refunds', 'close'])
      await expect(post(path(id, route), user, partial), 403);
  }
  await expect(get(path(id, 'settlement')), 401);
  await expect(get(path(id, 'payments'), owner, 'other'), 403);
  await expect(get(path(randomUUID(), 'payments'), owner), 404);
  await expect(get(path(id, 'payments?limit=51'), owner), 400);
  await expect(get(path(f.ticket.id, 'settlement'), owner), 409, 'NOT_IN_CHECKOUT');
  await expect(
    send(`/api/v1${path(id, 'payments')}`, { method: 'POST', cookie: owner, body: partial }),
    400,
    'IDEMPOTENCY_KEY_REQUIRED',
  );
  await expect(post(path(id, 'payments'), owner, partial, key, { origin: 'https://venue.invalid' }), 403);
  await expect(pay(id, { ...partial, changeLak: 50 }), 400);
  await expect(pay(id, request(root, 3, cash(1))), 409, 'BILL_CONFLICT');
  await expect(pay(id, request(bill, 3, cash(0.5))), 400);
  await expect(pay(id, request(bill, 3, cash(1000), cash(3000))), 422, 'INVALID_TENDER');
  await expect(pay(id, request(bill, 3, { ...transfer(10000, 'A'), verifiedByOwner: false })), 400);
  await expect(pay(id, request(bill, 3, transfer(50001, 'B'))), 422, 'TRANSFER_EXCEEDS_DUE');
  await expect(close(id, 3), 409, 'NOT_FULLY_SETTLED');
  const preview = paymentQuote.parse(
    await expect(
      send(`/api/v1${path(id, 'payments/preview')}`, { method: 'POST', cookie: owner, body: partial }),
    ),
  );
  assert.equal(preview.remainingLak, 30000);
  assert.deepEqual(await capture(), frozen);
  ok('Owner scope, session, origin, keys, ticket, bill, transfer checks, read-only preview and no early close');

  const cursor = (await f.snapshot(owner)).watermark;
  const twice = await Promise.all([pay(id, partial, key), pay(id, partial, key)]);
  const first = paymentRecorded.parse(await expect(twice[0]));
  assert.deepEqual(await expect(twice[1]), first);
  assert.deepEqual(first, { ...preview, version: 4, entryId: first.entryId });
  const now = await read(id);
  assert.equal(now.dueLak, 80000);
  assert.equal(now.paidLak, 20000);
  await assert.rejects(sql("UPDATE bills SET status='PAID' WHERE id=?", bill).run(), /settlement_locked/);
  const after = await capture();
  for (const name of ['payment_entries', 'audit_logs', 'command_receipts', 'outbox_events']) {
    const index = tables.indexOf(name);
    assert.equal(after[index].length, frozen[index].length + 1);
  }
  await expect(pay(id, request(bill, 4, cash(20001)), key), 409, 'IDEMPOTENCY_MISMATCH');
  await expect(pay(id, partial), 409, 'TICKET_CONFLICT');
  await expect(write(id, 'reopen', { expectedVersion: 4 }), 409, 'BILL_PROTECTED');
  await expect(write(id, 'split', { expectedVersion: 4, billId: root, groups }), 409, 'BILL_PROTECTED');
  await expect(submit(undefined, randomUUID(), id), 409);
  await expect(get(path(id, 'bills'), owner), 409, 'BILL_PROTECTED');
  assert.equal((await f.page(staff, cursor)).events.length, 0);
  assert.equal((await f.page(kitchen, cursor)).events.length, 0);
  const feed = await f.page(owner, cursor);
  assert.deepEqual(
    feed.events.map((x) => x.type),
    ['payment.recorded'],
  );
  assert.ok(!JSON.stringify(feed).includes(first.entryId));
  await expect(get(`/commands/${key}`, staff), 404);
  assert.deepEqual(await capture(), after);
  ok(
    'two simultaneous identical requests commit once, scoped sync, receipt and partial split lock are enforced',
  );

  const mixed = request(bill, 4, transfer(17501, '  TEST-Transfer.A  '), cash(20000));
  const second = paymentRecorded.parse(await expect(pay(id, mixed)));
  assert.deepEqual(
    [second.appliedCashLak, second.transferLak, second.changeLak, second.remainingLak, second.ticketDueLak],
    [12499, 17501, 7501, 0, 50000],
  );
  await expect(pay(id, request(bill, 5, cash(1))), 409, 'BILL_SETTLED');
  await expect(
    pay(id, request(other, 5, transfer(50000, 'test-transfer.a'))),
    409,
    'TRANSFER_ALREADY_RECORDED',
  );
  await expect(close(id, 5), 409, 'NOT_FULLY_SETTLED');
  const third = await expect(pay(id, request(other, 5, cash(100000))));
  assert.equal(third.changeLak, 50000);
  assert.equal(third.ticketDueLak, 0);
  const paid = await read(id);
  assert.equal(paid.netLak, 100000);
  assert.deepEqual(
    paid.bills.map((b) => b.dueLak),
    [0, 0],
  );
  const warning = await challenge(id, 6);
  assert.equal(warning.pendingCount, 4);
  await expect(close(id, 6, 'a'.repeat(64)), 409, 'PRODUCTION_CHANGED');
  await expect(f.batch('START', [ids[0]], 1));
  await expect(close(id, 6, warning.pendingConfirmation), 409, 'PRODUCTION_CHANGED');
  const updated = await challenge(id, 6);
  assert.notEqual(updated.pendingConfirmation, warning.pendingConfirmation);
  const closeKey = randomUUID();
  const closed = ticketClosed.parse(await expect(close(id, 6, updated.pendingConfirmation, closeKey)));
  assert.equal(closed.acknowledgedPending, 4);
  assert.deepEqual(await expect(close(id, 6, updated.pendingConfirmation, closeKey)), closed);
  assert.equal((await read(id)).status, 'CLOSED');
  await expect(f.batch('READY', [ids[0]], 2));
  assert.equal((await read(id)).pendingCount, 3);
  const detail = await expect(get(`/tickets/${id}`, staff));
  assert.equal(detail.readyCount, 1);
  assert.equal(detail.status, 'CLOSED');
  assert.equal(detail.itemSubtotalLak, 100000);
  assert.ok(!JSON.stringify(detail).includes(second.entryId));
  assert.equal(
    (await sql("SELECT COUNT(*) AS n FROM bills WHERE ticket_id=? AND status='PAID'", id).first()).n,
    2,
  );
  await expect(pay(id, request(other, 7, cash(1))), 409, 'TICKET_CLOSED');
  assert.deepEqual(await expect(pay(id, partial, key)), first);
  assert.deepEqual((await expect(get(`/commands/${key}`, owner))).result, first);
  ok(
    'mixed tender settles one child, exact change, unique reference, refreshed warning, closure replay and kitchen Ready after close',
  );

  const refundKey = randomUUID();
  const reverse = reversed(bill,7,'reverse-transfer.B');
  const originalLedger = (await sql('SELECT * FROM payment_entries WHERE ticket_id=? ORDER BY rowid',id).all()).results;
  const originalOther = (await read(id)).bills.find(b=>b.billId===other);
  const beforeRefund = await capture();
  await expect(refund(id,{...reverse,reason:' '}),400);
  await expect(refund(id,{...reverse,amountLak:1}),400);
  await expect(refund(id,{...reverse,method:'CASH'}),400);
  await expect(refund(id,reversed(randomUUID(),7)),409,'BILL_CONFLICT');
  await expect(refund(id,reversed(bill,7)),422,'VERIFY');
  await expect(refund(id,reversed(bill,7,'TEST-transfer.A')),409,'TRANSFER_ALREADY_RECORDED');
  assert.deepEqual(await capture(),beforeRefund);
  const returned = refundRecorded.parse(await expect(refund(id, reverse, refundKey)));
  assert.deepEqual(await expect(refund(id,reverse,refundKey)),returned);
  assert.deepEqual([returned.cashLak,returned.transferLak,returned.amountLak],[32499,17501,50000]);
  assert.equal(returned.postingBusinessDayId,f.day.id);
  await expect(refund(id,reversed(bill,8,'new-ref')),409,'REFUND_ALREADY_RECORDED');
  assert.deepEqual((await sql('SELECT * FROM payment_entries WHERE ticket_id=? ORDER BY rowid',id).all()).results,originalLedger);
  const final = await read(id);
  assert.deepEqual([final.status,final.version,final.refundedLak,final.netLak,final.dueLak],['CLOSED',8,50000,50000,0]);
  assert.deepEqual(final.bills.find(b=>b.billId===other),originalOther);
  const page=await entries(id,'?limit=2');
  const tail=await entries(id,`?beforeVersion=${page.nextBeforeVersion}`);
  const rows=page.entries.concat(tail.entries);
  assert.deepEqual(rows.map(p=>p.version),[8,6,5,4]);
  assert.equal(tail.nextBeforeVersion,null);
  assert.deepEqual(rows.map(p=>p.changeLak),[0,50000,7501,0]);
  assert.deepEqual([rows[2].refundableCashLak,rows[2].refundableTransferLak],[0,0]);
  assert.equal(rows[0].reason,reverse.reason);
  await assert.rejects(sql('UPDATE full_bill_refunds SET cash_lak=1 WHERE id=?',returned.entryId).run(),/immutable_full_refund/);
  await assert.rejects(sql('DELETE FROM full_bill_refunds WHERE id=?',returned.entryId).run(),/immutable_full_refund/);
  await assert.rejects(sql('INSERT OR REPLACE INTO full_bill_refunds SELECT * FROM full_bill_refunds WHERE id=?',returned.entryId).run(),/invalid_full_refund/);
  const audit = await sql('SELECT actor_id,reason FROM audit_logs WHERE command_id=?', refundKey).first();
  assert.equal(audit.actor_id, ownerId);
  assert.equal(audit.reason, reverse.reason);
  assert.doesNotMatch(JSON.stringify(await capture()), /test-transfer\.a|reverse-transfer\.b/i);
  await assert.rejects(
    sql('UPDATE payment_entries SET cash_lak=1 WHERE id=?', first.entryId).run(),
    /immutable_payment/,
  );
  await assert.rejects(sql('DELETE FROM payment_entries WHERE id=?', first.entryId).run(), /immutable_payment/);
  await assert.rejects(
    sql('INSERT OR REPLACE INTO payment_entries SELECT * FROM payment_entries WHERE id=?', first.entryId).run(),
    /invalid_payment_entry/,
  );
  await assert.rejects(
    sql('UPDATE bill_allocations SET active=0 WHERE bill_id=?', other).run(),
    /settlement_locked/,
  );
  await assert.rejects(sql("UPDATE tickets SET status='OPEN' WHERE id=?", id).run(), /settlement_locked/);
  await assert.rejects(sql("UPDATE bills SET status='CANCELLED' WHERE id=?", bill).run(), /settlement_locked/);
  evidence('PAYMENTS', {
    subtotal: original.itemSubtotalLak,
    partial: first.appliedLak,
    transfer: second.transferLak,
    cash: second.appliedCashLak,
    change: second.changeLak,
    other: third.appliedLak,
    paid: paid.paidLak,
    refunded: final.refundedLak,
    net: final.netLak,
    due: final.dueLak,
    acknowledged: closed.acknowledgedPending,
    pendingAfterReady: final.pendingCount,
    versions: rows.map((r) => r.version),
  });
  ok(
    'one full original-tender refund excludes change, leaves another split bill unchanged, and preserves closed status and original payments',
  );
  const test = await make();
  await expect(pay(test.id, request(test.bill, 3, transfer(33000, 'TEST-prepay'))));
  await expect(refund(test.id,reversed(test.bill,4,'TEST-reverse')),409,'REFUND_REQUIRES_CLOSED');
  assert.equal((await read(test.id)).netLak,33000);
  await expect(write(test.id,'reopen',{expectedVersion:4}),409,'BILL_PROTECTED');
  await expect(pay(test.id,request(test.bill,4,cash(67000))));
  await expect(f.batch('START',test.ids,1));
  await expect(f.batch('READY',test.ids,2));
  const ready=await expect(close(test.id,5));
  assert.equal(ready.acknowledgedPending,0);
  assert.equal((await read(test.id)).netLak,100000);
  await sql("UPDATE products SET price_lak=0 WHERE id='rice'").run();
  const free = await make(true);
  assert.equal((await read(free.id)).dueLak, 0);
  await expect(pay(free.id, request(free.bill, 3, cash(1))), 409, 'BILL_SETTLED');
  await expect(close(free.id, 3, (await challenge(free.id, 3)).pendingConfirmation));
  assert.equal((await read(free.id)).netLak, 0);
  assert.equal((await entries(free.id)).entries.length, 0);
  await sql("UPDATE products SET price_lak=25000 WHERE id='rice'").run();
  ok(
    'pre-close refund rejected, ready and zero-priced tickets close without fictitious cash',
  );

  const fault = await make();
  const retry = randomUUID();
  const full = request(fault.bill, 3, cash(100000));
  const trigger = async (sqlText, attempt) => {
    const before = await capture();
    await sql(`CREATE TRIGGER injected ${sqlText}`).run();
    try {
      await expect(attempt(), 503, 'DEPENDENCY_UNAVAILABLE');
      assert.deepEqual(await capture(), before);
    } finally {
      await sql('DROP TRIGGER injected').run();
    }
  };
  const failures = [
    'BEFORE UPDATE ON tickets BEGIN SELECT RAISE(IGNORE); END',
    'BEFORE INSERT ON command_receipts BEGIN SELECT RAISE(IGNORE); END',
    'BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(IGNORE); END',
    "BEFORE INSERT ON outbox_events BEGIN SELECT RAISE(ABORT,'injected'); END",
    'BEFORE INSERT ON payment_entries BEGIN SELECT RAISE(IGNORE); END',
    "AFTER UPDATE ON tickets BEGIN UPDATE bill_allocations SET base_lak=0 WHERE active=1 AND bill_id='" +
      fault.bill +
      "'; END",
  ];
  for (const sqlText of failures) await trigger(sqlText, () => pay(fault.id, full, retry));
  await expect(pay(fault.id, full, retry));
  const closing = (await challenge(fault.id, 4)).pendingConfirmation;
  await trigger("BEFORE UPDATE ON bills WHEN NEW.status='PAID' BEGIN SELECT RAISE(IGNORE); END", () =>
    close(fault.id, 4, closing),
  );
  await trigger(
    "BEFORE INSERT ON audit_logs WHEN NEW.action='billing.close' BEGIN SELECT RAISE(IGNORE); END",
    () => close(fault.id, 4, closing),
  );
  await expect(close(fault.id,4,closing));
  const undoKey=randomUUID(),refundBody=reversed(fault.bill,5);
  await trigger("BEFORE INSERT ON full_bill_refunds BEGIN SELECT RAISE(IGNORE); END",() => refund(fault.id,refundBody,undoKey));
  assert.equal((await expect(refund(fault.id,refundBody,undoKey))).ticketDueLak,0);
  ok('nine injected failures leave all fifteen tables unchanged, retry payment and refund with the same key');

  const race = await make();
  const compete = async (pair, codes = [200, 409]) => {
    const result = await Promise.all(pair);
    const statuses = result.map((r) => r.status).sort();
    assert.deepEqual(statuses, codes);
    const response = await check(
      result.find((r) => r.status === 200),
      200,
    );
    return { response, statuses };
  };
  const charge = request(race.bill, 3, cash(60000));
  const payments = await compete([pay(race.id, charge), pay(race.id, charge)]);
  assert.equal((await read(race.id)).dueLak, 40000);
  await expect(pay(race.id,request(race.bill,4,cash(40000))));
  await expect(close(race.id,5,(await challenge(race.id,5)).pendingConfirmation));
  const give = reversed(race.bill,6);
  const refunds = await compete([refund(race.id,give),refund(race.id,give)]);
  assert.equal((await read(race.id)).netLak,0);
  await expect(refund(race.id,reversed(race.bill,7)),409,'REFUND_ALREADY_RECORDED');
  const single = await make();
  const alternate = await make();
  const transferRace = await compete([
    pay(single.id, request(single.bill, 3, transfer(100000, 'SIMULTANEOUS'))),
    pay(alternate.id, request(alternate.bill, 3, transfer(100000, 'simultaneous'))),
  ]);
  assert.equal((await read(single.id)).netLak + (await read(alternate.id)).netLak, 100000);
  const splitRace = await make(true);
  const openRace = await compete([
    pay(splitRace.id, request(splitRace.bill, 3, cash(1))),
    write(splitRace.id, 'reopen', { expectedVersion: 3 }),
  ]);
  const charged = 'entryId' in openRace.response;
  assert.equal((await entries(splitRace.id)).entries.length, charged ? 1 : 0);
  const fullBill = await make(false, 1);
  await expect(pay(fullBill.id, request(fullBill.bill, 3, cash(25000))));
  const token = (await challenge(fullBill.id, 4)).pendingConfirmation;
  const closeRace = await compete([
    close(fullBill.id, 4, token),
    refund(fullBill.id, reversed(fullBill.bill,4)),
  ]);
  const raced = await read(fullBill.id);
  assert.equal(raced.netLak,25000);
  assert.equal(raced.status,'CLOSED');
  assert.equal(raced.version, 5);
  evidence('PAYMENT_RACES', {
    payments: payments.statuses,
    refunds: refunds.statuses,
    transferReference: transferRace.statuses,
    paymentVsReopen: openRace.statuses,
    closeVsRefund: closeRace.statuses,
    partialDue: 40000,
    netAfterRefund: 0,
    rollbackCases: failures.length + 3,
    tables: tables.length,
  });
  ok(
    'one winner for competing payments, refunds, same transfer across two tickets, payment versus reopen and close versus refund',
  );

  const held = await make();
  const before = await capture();
  await sql("UPDATE business_days SET status='CLOSED' WHERE id=?", f.day.id).run();
  await expect(pay(held.id, request(held.bill, 3, cash(1))), 409, 'DAY_CLOSED');
  await expect(refund(id,reversed(other,8)),409,'DAY_CLOSED');
  assert.deepEqual(await read(id), final);
  await sql("UPDATE business_days SET status='OPEN' WHERE id=?", f.day.id).run();
  await sql(
    "DELETE FROM user_roles WHERE location_id='restaurant' AND user_id=? AND role='OWNER'",
    ownerId,
  ).run();
  await expect(pay(id, partial, key), 403);
  await expect(get(`/commands/${key}`, owner), 404);
  await expect(get(`/commands/${refundKey}`, owner), 404);
  await expect(get(`/commands/${closeKey}`, owner), 404);
  await expect(get(path(id, 'payments'), owner), 403);
  assert.deepEqual(await capture(), before);
  assert.equal((await sql('PRAGMA foreign_key_check').all()).results.length, 0);
  assert.equal((await sql('SELECT COUNT(*) n FROM command_guard').first()).n, 0);
  assert.equal(
    (await sql('SELECT COUNT(*) n FROM payment_credit WHERE cash_credit<0 OR transfer_credit<0').first()).n,
    0,
  );
  assert.equal(
    (await sql('SELECT COUNT(*) n FROM bill_balances WHERE paid-refunded NOT BETWEEN 0 AND subtotal').first())
      .n,
    0,
  );
  assert.equal(
    (
      await sql(`SELECT COUNT(*) n FROM payment_ledger p
   LEFT JOIN audit_logs a ON p.command_id=a.command_id AND p.actor_id=a.actor_id AND p.location_id=a.location_id
   LEFT JOIN outbox_events e ON p.command_id=e.correlation_id AND p.actor_id=e.command_actor_id AND p.location_id=e.location_id
   WHERE a.id IS NULL OR e.id IS NULL OR json_extract(a.after_json,'$.entryId')<>p.id`).first()
    ).n,
    0,
  );
  ok(
    'closed days block writes, demoted Owner cannot recover receipts, all ledger rows reconcile with balances, audit and outbox',
  );
} finally {
  await api.dispose();
}
