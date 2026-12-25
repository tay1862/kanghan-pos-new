// Independent HTTP/D1 report fixture: active split portions count exactly once,
// distinct location totals, outstanding balances and authorized-only aggregation.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { salesReport } from '../../../../packages/contracts/src/business-day.ts';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const api=await localApi();
try {
  const f=await notificationFixture(api);
  const {owner,staff,kitchen,ownerId,ticket,day,sql,expect,submit,get}=f;
  const post=(path,body,location='restaurant')=>expect(api.post(path,owner,body,randomUUID(),{loc:location}));
  const sale=await expect(submit([{productId:'rice',quantity:2}]),201);
  const unitIds=sale.items[0].unitIds;
  await expect(f.batch('START',unitIds,1));
  await expect(f.batch('READY',unitIds,2));
  const path='/tickets/'+ticket.id;
  const locked=await post(path+'/checkout',{expectedVersion:sale.ticketVersion});
  const split=await post(path+'/split',{
    expectedVersion:locked.version,billId:locked.bills[0].billId,groups:unitIds.map(id=>[id]),
  });
  const first=await post(path+'/payments',{expectedVersion:split.version,billId:split.bills[0].billId,
    tenders:[{method:'CASH',tenderedLak:30000}]});
  assert.equal(first.changeLak,5000);
  const last=await post(path+'/payments',{expectedVersion:first.version,billId:split.bills[1].billId,
    tenders:[{method:'TRANSFER',amountLak:25000,reference:'QA-REPORT-SPLIT',verifiedByOwner:true}]});
  await post(path+'/close',{expectedVersion:last.version});
  const unpaid=await f.create('Open outstanding bill');
  await expect(submit(undefined,randomUUID(),unpaid.id),201);
  const org=(await sql("SELECT organization_id AS id FROM business_locations WHERE id='restaurant'").first()).id;
  await api.db.batch([
    sql("INSERT INTO organizations(id,name) VALUES('qa-report-unrelated-org','QA outside organization')"),
    sql("INSERT INTO business_locations(id,organization_id,name) VALUES('qa-resort',?,'QA Resort'),('qa-staff',?,'QA Staff only'),('qa-outside','qa-report-unrelated-org','QA outside org')",org,org),
    sql("INSERT INTO memberships(location_id,user_id) VALUES('qa-resort',?),('qa-staff',?),('qa-outside',?)",ownerId,ownerId,ownerId),
    sql("INSERT INTO user_roles(location_id,user_id,role) VALUES('qa-resort',?,'OWNER'),('qa-staff',?,'STAFF'),('qa-outside',?,'OWNER')",ownerId,ownerId,ownerId),
    sql("INSERT INTO stations(location_id,id,code,name) VALUES('qa-resort','cafe','C','ຄາເຟ່')"),
    sql("INSERT INTO categories(location_id,id,name,default_station_id) VALUES('qa-resort','coffee','Coffee','cafe')"),
    sql("INSERT INTO products(location_id,id,category_id,name,price_lak,primary_station_id) VALUES('qa-resort','coffee','coffee','ກາເຟ',40000,'cafe')"),
  ]);
  await expect(api.post('/business-days/open',owner,{openingFloatLak:5000},randomUUID(),{loc:'qa-resort'}),201);
  const table=await expect(api.post('/tickets',owner,{position:'QA Resort Sale',clientTicketId:randomUUID()},randomUUID(),{loc:'qa-resort'}),201);
  const cat=await expect(get('/products',owner,'qa-resort'));
  const order=await expect(api.post('/tickets/'+table.id+'/orders',owner,{
    catalogVersion:cat.catalogVersion,items:[{productId:'coffee',quantity:1}],
  },randomUUID(),{loc:'qa-resort'}),201);
  const units=order.items[0].unitIds.map(id=>({id,expectedVersion:1}));
  await post('/production/units/bulk',{action:'START',units},'qa-resort');
  await post('/production/units/bulk',{action:'READY',units:units.map(u=>({...u,expectedVersion:2}))},'qa-resort');
  const rp='/tickets/'+table.id;
  const rq=await post(rp+'/checkout',{expectedVersion:order.ticketVersion},'qa-resort');
  const discounted=await post(rp+'/discount',{
    expectedVersion:rq.version,mode:'FIXED',amountLak:5000,reason:'QA reporting discount allocation',
  },'qa-resort');
  const receive=await post(rp+'/payments',{expectedVersion:discounted.version,billId:discounted.bills[0].billId,
    tenders:[{method:'CASH',tenderedLak:35000}]},'qa-resort');
  await post(rp+'/close',{expectedVersion:receive.version},'qa-resort');

  const qp='/reports/sales?from='+day.date+'&to='+day.date;
  const report=async (where='restaurant',extra='')=>salesReport.parse(await expect(get(qp+extra,owner,where)));
  const restaurant=await report();
  assert.deepEqual(restaurant.totals,{
    grossSalesLak:50000,discountLak:0,netSalesLak:50000,cashPaidLak:25000,cashRefundedLak:0,
    transferPaidLak:25000,transferRefundedLak:0,closedTickets:1,settledBills:2,paymentEntries:2,refundEntries:0,
    outstandingLak:25000,
  });
  assert.equal(restaurant.breakdown[0].quantity,2);
  assert.equal(restaurant.breakdown[0].grossSalesLak,50000);
  assert.equal(restaurant.breakdown[0].discountLak,0);
  assert.equal(restaurant.breakdown[0].netSalesLak,50000);
  const resort=await report('qa-resort');
  assert.equal(resort.totals.grossSalesLak,40000);
  assert.equal(resort.totals.cashPaidLak,35000);
  assert.equal(resort.totals.discountLak,5000);
  assert.equal(resort.totals.netSalesLak,35000);
  assert.deepEqual([resort.breakdown[0].grossSalesLak,resort.breakdown[0].discountLak,resort.breakdown[0].netSalesLak],[40000,5000,35000]);
  assert.equal(resort.totals.closedTickets,1);
  const aggregate=await report('restaurant','&scope=AUTHORIZED&dimension=STATION');
  assert.deepEqual(aggregate.locations.map(l=>l.locationId),['qa-resort','restaurant']);
  assert.equal(aggregate.totals.grossSalesLak,90000);
  assert.equal(aggregate.totals.cashPaidLak,60000);
  assert.equal(aggregate.totals.discountLak,5000);
  assert.equal(aggregate.totals.netSalesLak,85000);
  assert.equal(aggregate.totals.transferPaidLak,25000);
  assert.equal(aggregate.totals.closedTickets,2);
  assert.equal(aggregate.totals.settledBills,3);
  assert.equal(aggregate.totals.outstandingLak,25000);
  assert.deepEqual(aggregate.breakdown.map(row=>[row.locationId,row.key,row.quantity,row.grossSalesLak,row.discountLak,row.netSalesLak]),
    [['restaurant','kitchen',2,50000,0,50000],['qa-resort','cafe',1,40000,5000,35000]]);
  assert.equal(aggregate.taxStatus,'NOT_CONFIGURED');
  const cats=await report('qa-resort','&dimension=CATEGORY');
  assert.equal(cats.breakdown[0].label,'Coffee');
  assert.equal(cats.breakdown[0].discountLak,5000);
  await expect(get(qp,staff),403);
  await expect(get(qp,kitchen),403);
  await expect(get(qp,owner,'qa-staff'),403);
  await expect(get(qp+'&dimension=BAD',owner),400);
  await expect(get(qp+'&scope=AUTHORIZED&locationId=qa-staff',owner),400);
  await expect(get('/reports/sales?from=2026-01-01&to=2026-12-31',owner),400);
  const narrowed=await api.dispatch('http://localhost/api/v1'+qp+'&scope=AUTHORIZED',{
    headers:{cookie:owner,'X-Location-Id':'restaurant','X-Kanghan-Role':'STAFF'},
  });
  await expect(narrowed,403);
  // Revoked access excludes that location on the next aggregate read.
  await sql("UPDATE memberships SET active=0 WHERE location_id='qa-resort' AND user_id=?",ownerId).run();
  const revoked=await report('restaurant','&scope=AUTHORIZED');
  assert.deepEqual(revoked.locations.map(l=>l.locationId),['restaurant']);
  assert.equal(revoked.totals.grossSalesLak,50000);
  assert.deepEqual((await sql('PRAGMA foreign_key_check').all()).results,[]);
  console.log('PASS: Owner report scoped to authorized same-organization branches; split settled once; discounted net/gross and legacy zero per station/product/category; unpaid balance; revoked branch excluded');
} finally {
  await api.dispose();
}
