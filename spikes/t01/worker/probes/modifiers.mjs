import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';
import { menuPage } from '../../../../packages/contracts/src/catalog.ts';
import { ticketDetail } from '../../../../packages/contracts/src/tickets.ts';
import { stationQueue } from '../../../../packages/contracts/src/production.ts';
import { adminPage } from '../../../../packages/contracts/src/admin.ts';

const api = await localApi();
try {
  // Populate the previous schema first; adding the modifier columns must preserve existing items.
  const f = await notificationFixture(api, '0019_business_day_closures.sql');
  const before = (await f.sql("SELECT id,name,price_lak FROM products WHERE location_id='restaurant' ORDER BY id").all()).results;
  for (const migration of api.migrations.filter(name => name > '0019_business_day_closures.sql')) await api.applyMigration(migration);
  assert.deepEqual((await f.sql("SELECT id,name,price_lak FROM products WHERE location_id='restaurant' ORDER BY id").all()).results, before);
  const { owner, staff, kitchen, bar } = f;
  const products = async () => menuPage.parse(await f.expect(f.get('/products',staff)));
  const catalogue = async () => adminPage.parse(await f.expect(f.get('/admin/entries?kind=product',owner)));
  const dish = (await catalogue()).entries.find(row => row.id === 'rice');
  const groups = [
    {id:'spice',name:'ລົດຊາດ',minSelections:1,maxSelections:1,options:[{id:'mild',name:'ບໍ່ເຜັດ',priceLak:0},{id:'hot',name:'ເຜັດ',priceLak:0}]},
    {id:'extras',name:'ເພີ່ມ',minSelections:0,maxSelections:2,options:[{id:'egg',name:'ໄຂ່',priceLak:5000},{id:'sauce',name:'ແຈ່ວ',priceLak:1000}]},
  ];
  const base = {
    action:'product.save',id:'rice',name:dish.name,names:{},categoryId:dish.categoryId,
    priceLak:dish.priceLak,primaryStationId:dish.primaryStationId,fallbackStationIds:dish.fallbackStationIds,
    available:dish.available,reason:'Synthetic modifier setup',
  };
  const save = async (fields, cookie = owner, status=200, code) => f.expect(api.post('/admin/changes',cookie,{
    ...base,expectedCatalogVersion:(await products()).catalogVersion,...fields
  }),status,code);
  await save({modifierGroups:groups},staff,403,'FORBIDDEN');
  await save({modifierGroups:[{...groups[0],maxSelections:3}]},owner,400,'INVALID_INPUT');
  await save({modifierGroups:groups,priceLak:Number.MAX_SAFE_INTEGER},owner,400,'INVALID_INPUT');
  const initial = await products();
  const ack=await save({modifierGroups:groups});
  assert.equal(ack.version,initial.catalogVersion+1);
  assert.deepEqual((await products()).products.find(row=>row.id==='rice').modifierGroups,groups);
  const p = (await products()).products.find(row=>row.id==='rice');
  await f.expect(api.send('/api/v1/products/rice',{method:'PATCH',cookie:owner,key:randomUUID(),body:{expectedVersion:p.version,priceLak:Number.MAX_SAFE_INTEGER}}),400,'INVALID_INPUT');
  await save({name:'Rice QA'});
  assert.deepEqual((await catalogue()).entries.find(row=>row.id==='rice').modifierGroups,groups,'legacy admin edits preserve modifiers');
  const current = await products();
  const itemRows = (await f.sql("SELECT COUNT(*) n FROM order_items").first()).n;
  const submit = (items,key = randomUUID(),catalogVersion=current.catalogVersion)=>api.post('/tickets/'+f.ticket.id+'/orders',staff,{catalogVersion,items},key);
  const rice=(modifiers)=>({productId:'rice',quantity:1,...(modifiers===undefined?{}:{modifiers})});
  const mild={groupId:'spice',optionId:'mild'};
  const hot={groupId:'spice',optionId:'hot'};
  const egg={groupId:'extras',optionId:'egg'};
  const sauce={groupId:'extras',optionId:'sauce'};
  for (const line of [rice(),rice([mild,hot]),rice([mild,egg,egg]),rice([mild,{groupId:'other',optionId:'egg'}]),rice([mild,{...egg,priceLak:0}]),{productId:'drink',quantity:1,modifiers:[mild]}]) {
    await f.expect(submit([line]),400,'INVALID_INPUT');
  }
  assert.equal((await f.sql("SELECT COUNT(*) n FROM order_items").first()).n,itemRows);
  const key=randomUUID();
  const body=[{...rice([mild,egg,sauce]),quantity:2,note:'QA ແຍກແຈ່ວ'},rice([hot]),{productId:'drink',quantity:1}];
  const result=await f.expect(submit(body,key),201);
  assert.equal(result.totalLak,102000); // 31k × 2 + 25k + 15k
  assert.deepEqual(await f.expect(submit(body,key),201),result);
  const read=async()=>ticketDetail.parse(await f.expect(f.get('/tickets/'+f.ticket.id,staff)));
  const ticket=await read();
  assert.equal(ticket.itemSubtotalLak,102000);
  assert.equal(ticket.portions.length,4);
  const selected=ticket.portions.filter(p=>p.itemId===result.items[0].id);
  assert.equal(selected.length,2);
  assert.deepEqual(selected.map(p=>[p.unitPriceLak,p.note]),[[31000,'QA ແຍກແຈ່ວ'],[31000,'QA ແຍກແຈ່ວ']]);
  assert.deepEqual(selected[0].modifiers?.map(o=>o.optionId),['mild','egg','sauce']);
  const kitchenQueue=stationQueue.parse(await f.expect(f.get('/stations/kitchen/tasks',kitchen)));
  assert.equal(kitchenQueue.units.length,3);
  assert.deepEqual(kitchenQueue.units.find(u=>u.itemId===selected[0].itemId)?.modifierLabels,
    ['ລົດຊາດ: ບໍ່ເຜັດ','ເພີ່ມ: ໄຂ່','ເພີ່ມ: ແຈ່ວ']);
  assert(!JSON.stringify(kitchenQueue).includes('5000'),'KDS omits addon prices');
  assert.equal(stationQueue.parse(await f.expect(f.get('/stations/bar/tasks',bar))).units.length,1);
  const updated=[groups[0],{...groups[1],options:[{...groups[1].options[0],name:'Egg updated',priceLak:7000}]}];
  await save({modifierGroups:[updated[0],{...updated[1],maxSelections:1}]});
  await f.expect(submit(body,randomUUID()),409,'PRICE_CHANGED');
  assert.deepEqual(await f.expect(submit(body,key),201),result,'retry returns exact original');
  const again=await read();
  assert.deepEqual(again.portions,ticket.portions,'historical options and prices survive edit');
  assert.ok(!(await f.sql("SELECT 1 FROM bill_allocations WHERE base_lak NOT IN (31000,25000,15000)").first()));
  await assert.rejects(f.sql("UPDATE order_items SET modifier_snapshot='[]' WHERE id=?",selected[0].itemId).run(),/immutable_order_item/);
  // Integration: modifier-inclusive gross prices, discount, closed receipt, later catalog change.
  const path='/tickets/'+f.ticket.id;
  const checkout=await f.expect(api.post(path+'/checkout',owner,{expectedVersion:again.version}));
  const discounted=await f.expect(api.post(path+'/discount',owner,{expectedVersion:checkout.version,mode:'FIXED',amountLak:2000,reason:'QA selected addons discount'}));
  const paid=await f.expect(api.post(path+'/payments',owner,{expectedVersion:discounted.version,billId:discounted.bills[0].billId,tenders:[{method:'CASH',tenderedLak:100000}]}));
  assert.equal(paid.ticketDueLak,0);
  const warning=await api.post(path+'/close',owner,{expectedVersion:paid.version});
  assert.equal(warning.status,409);
  const {error}=await warning.json();
  await f.expect(api.post(path+'/close',owner,{expectedVersion:paid.version,pendingConfirmation:error.details.pendingConfirmation}));
  const receipt=ticketDetail.parse(await f.expect(f.get(path,owner))).originalReceipt;
  assert.deepEqual([receipt.grossLak,receipt.discountLak,receipt.totalLak,receipt.cashLak],[102000,2000,100000,100000]);
  const receiptLine=receipt.lines.find(row=>row.modifiers.some(o=>o.optionId==='egg'));
  assert.equal(receiptLine.quantity,2);
  assert.equal(receiptLine.unitPriceLak,31000);
  assert.equal(receiptLine.modifiers.find(o=>o.optionId==='egg').optionName,'ໄຂ່');
  assert.equal(receiptLine.modifiers.find(o=>o.optionId==='egg').priceLak,5000);
  assert.ok(!JSON.stringify(receipt).includes('QA ແຍກແຈ່ວ'));
  await save({modifierGroups:[]});
  assert.deepEqual(ticketDetail.parse(await f.expect(f.get(path,owner))).originalReceipt,receipt);
  console.log('PASS modifier inclusive gross 102000, discounted 100000, immutable receipt options/labels and original 5000 addon after catalogue changes.');
  console.log('PASS modifier migration; owner-only config; stale and invalid choices atomic; 4 portions 102000 LAK; isolated kitchen labels; immutable receipt snapshot and idempotency.');
} finally { await api.dispose(); }
