// Disposable D1: one discounted mixed-tender split bill is refunded on day B.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { originalBillReceipt, refundCreditReceipt } from '../../../../packages/contracts/src/tickets.ts';
import { notificationFixture } from './notification-fixture.mjs';
import { localApi } from './local-api.mjs';
const api = await localApi();
try {
  const f = await notificationFixture(api);
  const { expect, owner, staff, ticket, get, sql, day, submit, batch } = f;
  // Simulate days without relying on wall-clock changes.
  await sql("UPDATE business_days SET business_date=date(business_date,'-1 day') WHERE id=?",day.id).run();
  const dayA = (await expect(get('/business-days/closing',owner))).current;
  const path = '/tickets/'+ticket.id;
  const send = (suffix, body, key=randomUUID(), actor=owner) => api.post(path+suffix,actor,body,key);
  const order = await expect(submit([{productId:'rice',quantity:2}]),201);
  const units = order.items[0].unitIds;
  await expect(batch('START',units,1));
  await expect(batch('READY',units,2));
  const lock = await expect(send('/checkout',{expectedVersion: order.ticketVersion}));
  const discount = await expect(send('/discount',{expectedVersion:lock.version,mode:'PERCENT',basisPoints:1000,reason:'QA discount'}));
  const split = await expect(send('/split',{expectedVersion:discount.version,billId:discount.bills[0].billId,groups:[[units[0]],[units[1]]]}));
  const [first,second] = split.bills;
  assert.equal(first.subtotalLak,22500); assert.equal(second.subtotalLak,22500);
  const payment1 = await expect(send('/payments',{expectedVersion:split.version,billId:first.billId,
    tenders:[{method:'CASH',tenderedLak:15000},{method:'TRANSFER',amountLak:10000,reference:'BILL-SALE',verifiedByOwner:true}]}));
  const payment2 = await expect(send('/payments',{expectedVersion:payment1.version,billId:second.billId,
    tenders:[{method:'CASH',tenderedLak:23000}]}));
  const closingKey=randomUUID();
  // If writing a child receipt fails, no paid closure or original aggregate can commit.
  await sql("CREATE TRIGGER qa_bill_issue_fail BEFORE INSERT ON bill_receipts BEGIN SELECT RAISE(IGNORE); END").run();
  assert.ok(!(await send('/close',{expectedVersion:payment2.version},closingKey)).ok);
  assert.equal(await sql('SELECT COUNT(*) n FROM sale_receipts').first('n'),0);
  await sql('DROP TRIGGER qa_bill_issue_fail').run();
  const closed=await expect(send('/close',{expectedVersion:payment2.version},closingKey));
  assert.deepEqual(await expect(send('/close',{expectedVersion:payment2.version},closingKey)),closed);
  const original=await expect(get(path,owner));
  const children=original.billReceipts.map(r => originalBillReceipt.parse(r));
  assert.equal(children.length,2);
  assert.deepEqual(children.map(r=>[r.billId,r.grossLak,r.discountLak,r.totalLak,r.cashLak,r.transferLak,r.changeLak]),
    [[first.billId,25000,2500,22500,12500,10000,2500],[second.billId,25000,2500,22500,22500,0,500]]);
  assert.equal(children.reduce((n,r)=>n+r.totalLak,0),original.originalReceipt.totalLak);
  assert.equal(children[0].lines.length,1); assert.equal(children[0].lines[0].quantity,1);
  assert.equal((await expect(get(path,staff))).billReceipts,undefined);
  await assert.rejects(sql('DELETE FROM bill_receipts').run(),/immutable_bill_receipt/);
  console.log('PASS discounted split issues two immutable child receipts with exact tender/change; rollback is atomic on missing child');

  const review=(await expect(get('/business-days/closing',owner))).current;
  const savedDay=await expect(api.post('/business-days/close',owner,{id:day.id,expectedRevision:review.revision,countedCashLak:review.expectedCashLak,queuesReconciled:true}));
  const dayB=await expect(api.post('/business-days/open',owner,{openingFloatLak:50000}),201);
  const body={expectedVersion:closed.version,billId:first.billId,reason:'QA full refund on B',reference:'BILL-RETURN',verifiedByOwner:true};
  const refundKey=randomUUID();
  await sql("CREATE TRIGGER qa_credit_issue_fail BEFORE INSERT ON refund_credit_receipts BEGIN SELECT RAISE(IGNORE); END").run();
  assert.ok(!(await send('/refunds',body,refundKey)).ok);
  assert.equal(await sql('SELECT COUNT(*) n FROM full_bill_refunds').first('n'),0);
  await sql('DROP TRIGGER qa_credit_issue_fail').run();
  const refund=await expect(send('/refunds',body,refundKey));
  assert.deepEqual(await expect(send('/refunds',body,refundKey)),refund);
  const after=await expect(get(path,owner));
  assert.deepEqual(after.originalReceipt,original.originalReceipt);
  assert.deepEqual(after.billReceipts,children);
  const note=refundCreditReceipt.parse(after.creditReceipts[0]);
  assert.deepEqual([note.billId,note.originalReceiptId,note.receiptId,note.cashLak,note.transferLak,note.totalLak,note.originalBusinessDate,note.businessDate],
    [first.billId,children[0].receiptId,refund.entryId,12500,10000,22500,dayA.date,dayB.date]);
  assert.equal(note.reason,body.reason);
  assert.equal((await expect(get(path,staff))).creditReceipts,undefined);
  assert.equal(await sql('SELECT COUNT(*) n FROM refund_credit_receipts').first('n'),1);
  await assert.rejects(sql('UPDATE refund_credit_receipts SET snapshot_json=snapshot_json').run(),/immutable_refund_credit/);
  assert.deepEqual((await expect(get('/business-days/closing',owner))).recent.find(x=>x.id===day.id),savedDay);
  console.log('PASS day-B full refund emits one distinct linked credit note; sale receipts/day-A close immutable, failure atomic');

  // All document IDs can be searched, and printing a COPY is independently logged.
  for (const receiptId of [children[0].receiptId,note.receiptId]) {
    assert.equal((await expect(get('/tickets?status=CLOSED&search='+receiptId,owner))).tickets[0].id,ticket.id);
    const key=randomUUID();
    await expect(send('/receipt-copy',{receiptId},key,staff),403);
    const copy=await expect(send('/receipt-copy',{receiptId},key));
    assert.deepEqual(await expect(send('/receipt-copy',{receiptId},key)),copy);
    assert.equal(copy.outcome,'UNKNOWN');
  }
  assert.equal(await sql('SELECT COUNT(*) n FROM financial_document_print_attempts').first('n'),2);
  assert.deepEqual((await expect(get(path,owner))).billReceipts,children);
  assert.equal(await sql('SELECT COUNT(*) n FROM payment_entries').first('n'),2);
  console.log('PASS bill/credit COPY attempts authorized, searchable across days, idempotent; no fictitious printing/payment');
} finally { await api.dispose(); }
