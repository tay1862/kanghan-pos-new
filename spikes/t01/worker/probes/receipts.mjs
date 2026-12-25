// Independent receipt regression with a disposable Worker and fresh D1.
// Existing payment rows and closed-day totals are never rewritten on reprint.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { originalSaleReceipt, receiptCopyRecorded, ticketDetail, ticketList } from '../../../../packages/contracts/src/tickets.ts';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

async function settle(api, f, injectFailure = false) {
  const { owner, ticket, submit, expect, batch, sql } = f;
  const path = '/tickets/' + ticket.id;
  const sale = await expect(submit([{ productId: 'rice', quantity: 2, note: 'private guest order note' }]), 201);
  await expect(batch('START', sale.items[0].unitIds, 1));
  await expect(batch('READY', sale.items[0].unitIds, 2));
  const checkout = await expect(api.post(path + '/checkout', owner, { expectedVersion: sale.ticketVersion }));
  const payment = await expect(api.post(path + '/payments', owner, {
    expectedVersion: checkout.version, billId: checkout.bills[0].billId,
    tenders: [{ method: 'CASH', tenderedLak: 35000 }, { method: 'TRANSFER', amountLak: 20000,
      verifiedByOwner: true, reference: 'RECEIPT-TEST' }],
  }));
  const data = { expectedVersion: payment.version };
  const key = randomUUID();
  if (injectFailure) {
    await sql("CREATE TRIGGER suppress_receipt BEFORE INSERT ON sale_receipts BEGIN SELECT RAISE(IGNORE); END").run();
    assert.ok(!(await api.post(path + '/close', owner, data, key)).ok);
    assert.equal((await sql('SELECT status FROM tickets WHERE id=?', ticket.id).first()).status, 'CHECKOUT');
    assert.equal(await sql('SELECT COUNT(*) AS n FROM command_receipts WHERE command_id=?', key).first('n'), 0);
    await sql('DROP TRIGGER suppress_receipt').run();
  }
  const closed = await expect(api.post(path + '/close', owner, data, key));
  assert.deepEqual(await expect(api.post(path + '/close', owner, data, key)), closed);
  return { path, payment, closed };
}

const api = await localApi();
try {
  const f = await notificationFixture(api);
  const { owner, staff, get, expect, ticket, day, sql } = f;
  const { path } = await settle(api, f, true);
  const receipt = originalSaleReceipt.parse((await expect(get(path, owner))).originalReceipt);
  assert.equal(receipt.ticketId, ticket.id);
  assert.deepEqual([receipt.totalLak, receipt.cashLak, receipt.transferLak, receipt.tenderedLak, receipt.changeLak],
    [50000, 30000, 20000, 35000, 5000]);
  assert.equal(receipt.lines[0].quantity, 2);
  assert.equal(receipt.lines[0].unitPriceLak, 25000);
  assert.ok(!JSON.stringify(receipt).includes('private guest'));
  assert.equal(ticketDetail.parse(await expect(get(path, staff))).originalReceipt, undefined);
  assert.equal(await sql('SELECT COUNT(*) AS n FROM sale_receipts').first('n'), 1);
  await assert.rejects(sql("UPDATE sale_receipts SET snapshot_json='{}' WHERE ticket_id=?", ticket.id).run(), /immutable_sale_receipt/);
  await assert.rejects(sql('DELETE FROM sale_receipts WHERE ticket_id=?', ticket.id).run(), /immutable_sale_receipt/);
  await sql("UPDATE products SET price_lak=60000,name='Other food' WHERE location_id='restaurant' AND id='rice'").run();
  await sql("UPDATE business_locations SET name='New location name' WHERE id='restaurant'").run();
  assert.deepEqual((await expect(get(path, owner))).originalReceipt, receipt);
  console.log('PASS receipt issued atomically, replay once, immutable original price and branch name, tender/change reconcile, staff redacted');

  const closing = (await expect(get('/business-days/closing', owner))).current;
  await expect(api.post('/business-days/close', owner, {
    id: closing.id, expectedRevision: closing.revision, countedCashLak: closing.expectedCashLak, queuesReconciled: true,
  }));
  assert.equal(ticketList.parse(await expect(get('/tickets', owner))).tickets.length, 0);
  const history = ticketList.parse(await expect(get('/tickets?status=CLOSED&date=' + day.date, owner)));
  assert.equal(history.businessDay, null);
  assert.equal(history.tickets[0].id, ticket.id);
  assert.equal(history.tickets[0].businessDate, day.date);
  assert.equal(ticketList.parse(await expect(get('/tickets?status=CLOSED&search=' + receipt.receiptId, owner))).tickets[0].id, ticket.id);
  assert.equal(ticketList.parse(await expect(get('/tickets?status=CLOSED&date=2000-01-01', owner))).tickets.length, 0);
  await expect(get('/tickets?status=CLOSED', staff), 403);
  await expect(get('/tickets?date=' + day.date, owner), 400);
  await expect(get('/tickets?status=CLOSED', owner, 'other'), 403);
  console.log('PASS historical search by business date and receipt after closing day; owner/location scope enforced');

  const before = (await sql('SELECT * FROM payment_entries WHERE ticket_id=? ORDER BY id',ticket.id).all()).results;
  const payload = { receiptId: receipt.receiptId };
  const key = randomUUID();
  const print = (actor = owner, body = payload, command = key) => api.post(path + '/receipt-copy', actor, body, command);
  await expect(print(staff), 403);
  await expect(print(owner, { receiptId: randomUUID() }, randomUUID()), 404);
  const [first, second] = await Promise.all([expect(print()), expect(print())]);
  const copied = receiptCopyRecorded.parse(first);
  assert.deepEqual(second, copied);
  assert.equal(copied.outcome, 'UNKNOWN');
  assert.equal(copied.jobId, key);
  assert.equal(await sql('SELECT COUNT(*) AS n FROM receipt_print_attempts').first('n'), 1);
  assert.equal(await sql("SELECT COUNT(*) AS n FROM audit_logs WHERE action='billing.receipt.copy' AND command_id=?",key).first('n'), 1);
  assert.deepEqual((await sql('SELECT * FROM payment_entries WHERE ticket_id=? ORDER BY id', ticket.id).all()).results, before);
  assert.deepEqual((await expect(get(path, owner))).originalReceipt, receipt);
  console.log('PASS same-key COPY print request logged once on a closed day, outcome UNKNOWN, original finances unchanged');
} finally {
  await api.dispose();
}

// Verify legacy backfill by exercising the pre-receipt migrations first.
const legacy = await localApi();
try {
  const f = await notificationFixture(legacy, '0019_business_day_closures.sql', ['0020_full_refund.sql','0021_discount.sql','0024_modifiers.sql']);
  const { sql, owner, get, expect } = f;
  const { path } = await settle(legacy, f);
  await legacy.applyMigration('0022_receipts.sql');
  await legacy.applyMigration('0025_receipt_modifiers.sql');
  await legacy.applyMigration('0026_bill_receipts.sql');
  const original = originalSaleReceipt.parse((await expect(get(path, owner))).originalReceipt);
  assert.equal(original.totalLak, 50000);
  assert.equal(await sql('SELECT COUNT(*) AS n FROM sale_receipts').first('n'), 1);
  console.log('PASS migration backfills already-issued legacy settled receipts from immutable close audit and previous ledger');
} finally {
  await legacy.dispose();
}
