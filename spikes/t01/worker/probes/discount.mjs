// Actual Hono requests against a disposable D1 Worker. No hosted data or real payments.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const api=await localApi();
try {
  const f=await notificationFixture(api);
  const { expect, owner, staff, kitchen, get, sql, ticket, submit, create }=f;
  const path='/tickets/'+ticket.id;
  // 4 immutable portions: 25k + 25k + 15k + 27k = 92,000 gross.
  await sql("UPDATE products SET price_lak=27000 WHERE location_id='restaurant' AND id='coffee'").run();
  const order=await expect(submit([{productId:'rice',quantity:2},{productId:'drink',quantity:1},{productId:'coffee',quantity:1}]),201);
  const units=order.items.flatMap(i=>i.unitIds);
  const post=(suffix,user,body,key=randomUUID())=>api.post(path+suffix,user,body,key);
  const settle=()=>expect(get(path+'/settlement?portions=1',owner));
  let checkout=await expect(post('/checkout',owner,{expectedVersion:order.ticketVersion}));
  assert.equal(checkout.itemSubtotalLak,92000);
  const initial={expectedVersion:checkout.version,mode:'PERCENT',basisPoints:1250,reason:'QA percentage'};
  for(const user of [staff,kitchen])await expect(post('/discount',user,initial),403);
  await expect(post('/discount',owner,{...initial,reason:''}),400,'INVALID_INPUT');
  await expect(post('/discount',owner,{...initial,basisPoints:10001}),400,'INVALID_INPUT');
  await expect(post('/discount',owner,{expectedVersion:checkout.version,mode:'FIXED',amountLak:92001,reason:'Too large'}),422,'INVALID_DISCOUNT');
  const key=randomUUID();
  const attempts=await Promise.all([post('/discount',owner,initial,key),post('/discount',owner,initial,key)]);
  checkout=await expect(attempts[0]); assert.deepEqual(checkout,await expect(attempts[1]));
  assert.equal(checkout.discountLak,11500);
  assert.equal(checkout.bills[0].subtotalLak,80500);
  await expect(post('/discount',owner,{...initial,basisPoints:1200},key),409,'IDEMPOTENCY_MISMATCH');
  await expect(post('/discount',owner,initial),409,'TICKET_CONFLICT');
  assert.equal((await settle()).dueLak,80500);
  assert.equal(await sql('SELECT COUNT(*) n FROM ticket_discounts').first('n'),1);
  assert.equal(await sql("SELECT COUNT(*) n FROM audit_logs WHERE action='billing.discount' AND reason='QA percentage'").first('n'),1);
  const groups=[units.slice(0,2),units.slice(2)];
  const body={billId:checkout.bills[0].billId,expectedVersion:checkout.version,groups};
  const quote=await expect(post('/split/preview',owner,body));
  assert.equal(quote.itemSubtotalLak,92000); assert.equal(quote.discountLak,11500);
  assert.equal(quote.groups.reduce((n,g)=>n+g.subtotalLak,0),80500);
  const split=await expect(post('/split',owner,body));
  assert.equal(split.discountLak,11500); assert.deepEqual(split.bills.map(x=>x.subtotalLak),quote.groups.map(x=>x.subtotalLak));
  // Changing the unpaid split discount keeps groups and recomputes a single ticket snapshot.
  const fixed=await expect(post('/discount',owner,{expectedVersion:split.version,mode:'FIXED',amountLak:10001,reason:'QA fixed'}));
  assert.equal(fixed.bills.reduce((n,g)=>n+g.subtotalLak,0),81999);
  assert.deepEqual(fixed.bills.map(b=>b.unitIds),split.bills.map(b=>b.unitIds));
  assert.equal(await sql('SELECT SUM(discount_lak) n FROM active_discount_units').first('n'),10001);
  const splitAccount=await settle();
  assert.equal(splitAccount.dueLak,81999);
  assert.deepEqual(splitAccount.bills.map(b=>b.subtotalLak),fixed.bills.map(b=>b.subtotalLak));
  await assert.rejects(sql('UPDATE ticket_discount_units SET discount_lak=0').run(),/immutable_discount_unit/);
  // Reopen retires the split and clears active discount but preserves its history.
  const reopened=await expect(post('/reopen',owner,{expectedVersion:fixed.version}));
  assert.equal(reopened.bills[0].subtotalLak,92000); assert.equal(reopened.discountLak,undefined);
  assert.equal(await sql('SELECT COUNT(*) n FROM active_ticket_discount').first('n'),0);
  checkout=await expect(post('/checkout',owner,{expectedVersion:reopened.version}));
  assert.equal((await settle()).dueLak,92000);
  // Fault after audit insert must not leave a receipt, ticket version or discount row.
  const brokenKey=randomUUID();
  const broken={expectedVersion:checkout.version,mode:'FIXED',amountLak:11500,reason:'QA rollback'};
  await sql("CREATE TRIGGER qa_discount_failure BEFORE INSERT ON ticket_discount_units BEGIN SELECT RAISE(ABORT,'qa failure'); END").run();
  const failed=await post('/discount',owner,broken,brokenKey); assert.ok(!failed.ok);
  assert.equal((await settle()).version,checkout.version);
  assert.equal(await sql('SELECT COUNT(*) n FROM command_receipts WHERE command_id=?',brokenKey).first('n'),0);
  await sql('DROP TRIGGER qa_discount_failure').run();
  checkout=await expect(post('/discount',owner,broken,brokenKey));
  assert.equal(checkout.discountLak,11500);
  const payBody={expectedVersion:checkout.version,billId:checkout.bills[0].billId,tenders:[{method:'CASH',tenderedLak:40000}]};
  const payment=await expect(post('/payments',owner,payBody));
  assert.equal(payment.ticketDueLak,40500);
  await expect(post('/discount',owner,{...broken,expectedVersion:payment.version}),409,'BILL_PROTECTED');
  const rest=await expect(post('/payments',owner,{expectedVersion:payment.version,billId:payBody.billId,tenders:[{method:'TRANSFER',amountLak:10000,reference:'QA-DISCOUNT-TRANSFER',verifiedByOwner:true},{method:'CASH',tenderedLak:31000}]}));
  assert.equal(rest.changeLak,500); assert.equal(rest.ticketDueLak,0);
  const warning=await post('/close',owner,{expectedVersion:rest.version});
  assert.equal(warning.status,409); const {error}=await warning.json();
  const closed=await expect(post('/close',owner,{expectedVersion:rest.version,pendingConfirmation:error.details.pendingConfirmation}));
  assert.equal(closed.totalLak,80500);
  const final=await settle();
  assert.equal(final.itemSubtotalLak,92000); assert.equal(final.discountLak,11500); assert.equal(final.paidLak,80500); assert.equal(final.dueLak,0);
  // Catalog changes do not rewrite existing prices or discount history.
  await sql("UPDATE products SET price_lak=99999 WHERE location_id='restaurant' AND id='rice'").run();
  assert.deepEqual(await settle(),final);
  assert.equal(await sql('SELECT COUNT(*) n FROM ticket_discounts WHERE ticket_id=?',ticket.id).first('n'),3);
  // Integration: full-bill refund reverses the discounted paid amount, not
  // gross or tendered cash, with both original payment methods preserved.
  const refundBody={expectedVersion:closed.version,billId:payBody.billId,reason:'QA full discounted return',reference:'QA-DISCOUNT-RETURN',verifiedByOwner:true};
  await expect(post('/refunds',owner,{...refundBody,amountLak:1000}),400,'INVALID_INPUT');
  const refundKey=randomUUID();
  const refunded=await expect(post('/refunds',owner,refundBody,refundKey));
  assert.equal(refunded.amountLak,80500);
  assert.equal(refunded.cashLak,70500);
  assert.equal(refunded.transferLak,10000);
  assert.deepEqual(await expect(post('/refunds',owner,refundBody,refundKey)),refunded);
  const reversed=await settle();
  assert.equal(reversed.itemSubtotalLak,92000);
  assert.equal(reversed.discountLak,11500);
  assert.equal(reversed.paidLak,80500);
  assert.equal(reversed.netLak,0);
  assert.equal(reversed.dueLak,0);
  await expect(post('/refunds',owner,{...refundBody,expectedVersion:reversed.version}),409,'REFUND_ALREADY_RECORDED');
  console.log('PASS integrated discounted 80,500 full refund: cash 70,500, transfer 10,000, original 92,000 gross and 11,500 discount immutable; replay once.');

  // A zero discount explicitly removes the discount before payment and 100% is an exact zero bill.
  const spare=await create('QA zero');
  const second=await expect(submit([{productId:'drink',quantity:1}],undefined,spare.id),201);
  const target='/tickets/'+spare.id;
  let state=await expect(api.post(target+'/checkout',owner,{expectedVersion:second.ticketVersion}));
  state=await expect(api.post(target+'/discount',owner,{expectedVersion:state.version,mode:'FIXED',amountLak:1,reason:'QA one'}));
  state=await expect(api.post(target+'/discount',owner,{expectedVersion:state.version,mode:'PERCENT',basisPoints:0,reason:'Remove'}));
  assert.equal(state.bills[0].subtotalLak,15000);
  state=await expect(api.post(target+'/discount',owner,{expectedVersion:state.version,mode:'PERCENT',basisPoints:10000,reason:'QA full'}));
  assert.equal(state.bills[0].subtotalLak,0);
  const zeroWarning=await api.post(target+'/close',owner,{expectedVersion:state.version});
  assert.equal(zeroWarning.status,409);
  const zero=await zeroWarning.json();
  const zeroClose=await expect(api.post(target+'/close',owner,{expectedVersion:state.version,pendingConfirmation:zero.error.details.pendingConfirmation}));
  assert.equal(zeroClose.totalLak,0);
  // A stale discount cannot race a payment into a new price, regardless of which wins.
  const raceTicket=await create('QA competing finance');
  const raceOrder=await expect(submit([{productId:'drink',quantity:2}],undefined,raceTicket.id),201);
  const racePath='/tickets/'+raceTicket.id;
  const locked=await expect(api.post(racePath+'/checkout',owner,{expectedVersion:raceOrder.ticketVersion}));
  const raced=await Promise.all([
    api.post(racePath+'/discount',owner,{expectedVersion:locked.version,mode:'FIXED',amountLak:1000,reason:'Race'}),
    api.post(racePath+'/payments',owner,{expectedVersion:locked.version,billId:locked.bills[0].billId,tenders:[{method:'CASH',tenderedLak:30000}]}),
  ]);
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,409]);
  const racedAccount=await expect(get(racePath+'/settlement',owner));
  assert.ok((racedAccount.discountLak===1000 && racedAccount.dueLak===29000 && racedAccount.paidLak===0) ||
    (racedAccount.discountLak===undefined && racedAccount.dueLak===0 && racedAccount.paidLak===30000));
  console.log('PASS discount: staff denied, strict inputs, 92,000 × 12.5% -> 80,500, fixed integer split, replacement/reopen, stable replay, atomic fault rollback, payments lock, exact change, close, immutable catalog history, explicit zero removal and fully discounted sale');
} finally { await api.dispose(); }
