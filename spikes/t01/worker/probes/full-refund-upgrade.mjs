// Invoke with a previously built, unmodified 0.4.0 Worker bundle (0019).
// All data is synthetic; the test proves legacy partial rows survive migration.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const priorBundle=process.argv[2];
assert(priorBundle,'Pass the original 0019 Worker bundle path');
const dir=await mkdtemp(join(tmpdir(),'full-refund-upgrade-'));
let previous,current;
try {
  previous=await localApi({bundle:priorBundle,state:dir});
  const f=await notificationFixture(previous,'0019_business_day_closures.sql');
  const { owner,ticket,day,expect,sql }=f;
  const path='/tickets/'+ticket.id;
  // Make chronological A→B possible without manipulating the application clock.
  await sql("UPDATE business_days SET business_date=date(business_date,'-1 day') WHERE id=?",day.id).run();
  const ordered=await expect(f.submit([{productId:'rice',quantity:2}]),201);
  const units=ordered.items[0].unitIds;
  await expect(f.batch('START',units,1));
  await expect(f.batch('READY',units,2));
  const original=await expect(f.get(path+'/bills',owner));
  const split=await expect(previous.post(path+'/split',owner,{
    expectedVersion:ordered.ticketVersion,billId:original.bills[0].billId,groups:[[units[0]],[units[1]]],
  }));
  const [legacy,eligible]=split.bills;
  const paid=await expect(previous.post(path+'/payments',owner,{
    expectedVersion:split.version,billId:legacy.billId,tenders:[{method:'CASH',tenderedLak:25000}],
  }));
  const paidOther=await expect(previous.post(path+'/payments',owner,{
    expectedVersion:paid.version,billId:eligible.billId,tenders:[
      {method:'CASH',tenderedLak:10000},
      {method:'TRANSFER',amountLak:15000,reference:'OLD-TRANSFER',verifiedByOwner:true},
    ],
  }));
  const closed=await expect(previous.post(path+'/close',owner,{expectedVersion:paidOther.version}));
  const oldRefund=await expect(previous.post(path+'/refunds',owner,{
    expectedVersion:closed.version,paymentId:paid.entryId,method:'CASH',amountLak:1000,reason:'Legacy partial',
  }));
  const review=(await expect(f.get('/business-days/closing',owner))).current;
  const a=await expect(previous.post('/business-days/close',owner,{
    id:day.id,expectedRevision:review.revision,countedCashLak:review.expectedCashLak,
  }));
  assert.equal(a.cashRefundedLak,1000);
  const rows=async (api)=>(await api.db.prepare('SELECT * FROM payment_entries ORDER BY rowid').all()).results;
  const closureRows=async (api)=>(await api.db.prepare('SELECT * FROM business_day_closures ORDER BY rowid').all()).results;
  const initial=await rows(previous),initialClosures=await closureRows(previous);
  const credentials=f.accounts[0];
  await previous.dispose();previous=undefined;

  current=await localApi({state:dir});
  for(const migration of current.migrations.filter(name=>name>'0019_business_day_closures.sql')) await current.applyMigration(migration);
  assert.deepEqual(await rows(current),initial);
  assert.deepEqual(await closureRows(current),initialClosures);
  const auth=await current.login(credentials);
  const post=(suffix,data,key=randomUUID())=>current.post(path+suffix,auth,data,key);
  const get=async suffix=>current.check(await current.send('/api/v1'+suffix,{cookie:auth}),200);
  const attempt={expectedVersion:oldRefund.version,billId:eligible.billId,reason:'Current-day full refund',reference:'NEW-RETURN',verifiedByOwner:true};
  await current.check(await post('/refunds',attempt),409,'DAY_CLOSED');
  const b=await current.check(await current.post('/business-days/open',auth,{openingFloatLak:50000}),201);
  assert.notEqual(b.id,day.id);
  await current.check(await post('/refunds',{expectedVersion:oldRefund.version,billId:legacy.billId,reason:'Over-refund attempt'}),409,'REFUND_ALREADY_RECORDED');
  const before=await get(path+'/settlement');
  const key=randomUUID();
  const reversal=await current.check(await post('/refunds',attempt,key),200);
  assert.deepEqual(await current.check(await post('/refunds',attempt,key),200),reversal);
  assert.deepEqual([reversal.cashLak,reversal.transferLak,reversal.amountLak,reversal.postingBusinessDayId],[10000,15000,25000,b.id]);
  const after=await get(path+'/settlement');
  assert.equal(after.netLak,before.netLak-25000);
  assert.equal(after.bills.find(x=>x.billId===legacy.billId).netLak,24000);
  assert.equal(after.bills.find(x=>x.billId===eligible.billId).netLak,0);
  assert.equal(after.status,'CLOSED');
  const dayBook=await get('/business-days/closing');
  assert.equal(dayBook.current.id,b.id);
  assert.deepEqual([dayBook.current.cashRefundedLak,dayBook.current.transferRefundedLak,dayBook.current.expectedCashLak],[10000,15000,40000]);
  assert.deepEqual(dayBook.recent.find(x=>x.id===a.id),a);
  assert.deepEqual(await rows(current),initial);
  assert.deepEqual(await closureRows(current),initialClosures);
  assert.deepEqual((await current.db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  console.log('PASS: old 0019 partial reversal retained, subsequent refund blocked, untouched sibling fully reversed on posting day B, original day A closure and payment bytes unchanged');
} finally {
  await previous?.dispose();await current?.dispose();await rm(dir,{recursive:true,force:true});
}
