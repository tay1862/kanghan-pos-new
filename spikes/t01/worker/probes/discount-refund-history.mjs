import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const api=await localApi();
try {
  const f=await notificationFixture(api);
  const {expect,owner,staff,ticket,day,sql,get}=f;
  const post=(path,body,key=randomUUID())=>api.post(path,owner,body,key);
  const path='/tickets/'+ticket.id;
  const settle=()=>expect(get(path+'/settlement?portions=1',owner));
  // 92,000 LAK, with two independently settled split bills.
  await sql("UPDATE business_days SET business_date=date(business_date,'-1 day') WHERE id=?",day.id).run();
  await sql("UPDATE products SET price_lak=27000 WHERE location_id='restaurant' AND id='coffee'").run();
  const order=await expect(f.submit([{productId:'rice',quantity:2},{productId:'drink',quantity:1},{productId:'coffee',quantity:1}]),201);
  const units=order.items.flatMap(i=>i.unitIds);
  const till=await expect(post(path+'/checkout',{expectedVersion:order.ticketVersion}));
  const discounted=await expect(post(path+'/discount',{expectedVersion:till.version,mode:'PERCENT',basisPoints:1250,reason:'QA 12.5%'}));
  assert.equal(discounted.itemSubtotalLak,92000);
  assert.equal(discounted.discountLak,11500);
  const split=await expect(post(path+'/split',{expectedVersion:discounted.version,billId:discounted.bills[0].billId,groups:[units.slice(0,2),units.slice(2)]}));
  assert.deepEqual(split.bills.map(b=>b.subtotalLak),[43750,36750]);
  const [first,second]=split.bills;
  const p1=await expect(post(path+'/payments',{expectedVersion:split.version,billId:first.billId,tenders:[{method:'CASH',tenderedLak:20000}]}));
  const p2=await expect(post(path+'/payments',{expectedVersion:p1.version,billId:first.billId,tenders:[
    {method:'CASH',tenderedLak:15000},{method:'TRANSFER',amountLak:10000,reference:'QA-PAID-A',verifiedByOwner:true},
  ]}));
  assert.deepEqual([p2.appliedCashLak,p2.changeLak],[13750,1250]);
  const p3=await expect(post(path+'/payments',{expectedVersion:p2.version,billId:second.billId,tenders:[{method:'CASH',tenderedLak:36750}]}));
  assert.equal(p3.ticketDueLak,0);
  const pending=await post(path+'/close',{expectedVersion:p3.version});
  assert.equal(pending.status,409);
  const warning=(await pending.json()).error.details.pendingConfirmation;
  const closed=await expect(post(path+'/close',{expectedVersion:p3.version,pendingConfirmation:warning}));
  assert.equal(closed.totalLak,80500);
  const before=await settle();
  assert.deepEqual([before.itemSubtotalLak,before.discountLak,before.paidLak,before.dueLak],[92000,11500,80500,0]);
  assert.deepEqual(before.bills.map(b=>[b.subtotalLak,b.originalCashLak,b.originalTransferLak]),[[43750,33750,10000],[36750,36750,0]]);
  for(const item of order.items){
    await expect(f.batch('START',item.unitIds,1));
    await expect(f.batch('READY',item.unitIds,2));
  }
  const saleReview=(await expect(get('/business-days/closing',owner))).current;
  const oldClose=await expect(post('/business-days/close',{id:day.id,expectedRevision:saleReview.revision,countedCashLak:saleReview.expectedCashLak,queuesReconciled:true}));
  const originalLedger=(await sql('SELECT * FROM payment_entries ORDER BY rowid').all()).results;
  const originalClosure=(await sql('SELECT * FROM business_day_closures').all()).results;
  const originalSnapshot=(await sql("SELECT * FROM sale_receipts WHERE ticket_id=?",ticket.id).all()).results;
  assert.equal(originalSnapshot.length,1,"Expected one issued immutable sale receipt");
  const posting=await expect(post('/business-days/open',{openingFloatLak:50000}),201);
  const refund={expectedVersion:closed.version,billId:first.billId,reason:'QA full bill reversal',reference:'QA-REFUNDED-A',verifiedByOwner:true};
  await expect(post(path+'/refunds',{...refund,amountLak:1000}),400);
  const key=randomUUID();
  const reversed=await expect(post(path+'/refunds',refund,key));
  assert.deepEqual([reversed.cashLak,reversed.transferLak,reversed.amountLak,reversed.postingBusinessDayId],[33750,10000,43750,posting.id]);
  assert.deepEqual(await expect(post(path+'/refunds',refund,key)),reversed);
  const after=await settle();
  assert.deepEqual([after.refundedLak,after.netLak,after.dueLak,after.discountLak,after.itemSubtotalLak],[43750,36750,0,11500,92000]);
  assert.deepEqual(after.bills[1],before.bills[1]);
  assert.equal(after.status,'CLOSED');
  assert.deepEqual((await sql('SELECT * FROM payment_entries ORDER BY rowid').all()).results,originalLedger);
  assert.deepEqual((await sql('SELECT * FROM business_day_closures').all()).results,originalClosure);
  assert.deepEqual((await sql("SELECT * FROM sale_receipts WHERE ticket_id=?",ticket.id).all()).results,originalSnapshot);
  const report=await expect(get('/business-days/closing',owner));
  assert.deepEqual([report.current.cashRefundedLak,report.current.transferRefundedLak,report.current.expectedCashLak],[33750,10000,16250]);
  assert.deepEqual(report.recent.find(d=>d.id===oldClose.id),oldClose);
  assert.deepEqual((await sql('PRAGMA foreign_key_check').all()).results,[]);
  console.log('PASS integrated discount/refund/receipt:  92,000 less 12.5%=80,500, child 43,750 fully reversed (33,750 cash + 10,000 transfer), other 36,750 unchanged; immutable sale ledger and day A close, posting B cash and transfer reconciled.');
} finally { await api.dispose(); }
