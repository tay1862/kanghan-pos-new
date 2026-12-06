import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp,readdir,readFile,rm } from 'node:fs/promises';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
const app = new URL('../../../../apps/api/',import.meta.url);
const {createClient,command,runCommand,openQueue,openOutbox,drainOne,openStaffReceipts,recoverCredential,submitCredential}=await import(new URL('dist/mobile-contract/mobile-contract.js',app).href);
const mf=new Miniflare(await convertV4MiniflareOptions({
  modules:true,script:await readFile(new URL('dist/local/local-test-worker.js',app),'utf8'),
  compatibilityDate:'2026-12-06',compatibilityFlags:['nodejs_compat'],
  d1Databases:{DB:'kanghan-synthetic-api'},durableObjects:{REALTIME:{className:'LocationRealtime',useSQLite:true}},bindings:{BETTER_AUTH_SECRET:randomUUID()+randomUUID(),BETTER_AUTH_URL:'http://localhost',PUSH_TOKEN_KEY:(randomUUID()+randomUUID()).replaceAll('-','')},
}));
try {
  const db=await mf.getD1Database('DB');
  const files=await readdir(new URL('migrations/',app));
  for(const name of files.filter(x=>x.endsWith('.sql')).sort()){
    const sql=await readFile(new URL('migrations/'+name,app),'utf8');
    const statements=sql.split('\n').reduce((a,l)=>{
      if(!l.trim()||l.trim().startsWith('--')) return a;
      a.current+=(a.current?'\n':'')+l;
      if(l.trim().endsWith(';') && (!a.current.startsWith('CREATE TRIGGER') || /\bEND;$/.test(l.trim()))) {a.done.push(a.current);a.current='';}
      return a;
    },{current:'',done:[]});
    assert.equal(statements.current,'');
    await db.batch(statements.done.map(x=>db.prepare(x)));
  }
  const send=(path,{method='GET',cookie,bearer,key,body,loc='restaurant',origin='http://localhost'}={})=>mf.dispatchFetch('http://localhost'+path,{
    method,headers:{origin,'X-Location-Id':loc,'CF-Connecting-IP':'192.0.2.1',...(cookie?{cookie}:{}),...(bearer?{authorization:`Bearer ${bearer}`}:{}),...(key?{'Idempotency-Key':key}:{}),
      ...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})
  });
  const check=async(res,status,code)=>{
    const body=await res.json();
    assert.equal(res.status,status,JSON.stringify(body));
    if(code) assert.equal(body.error.code,code);
    return body.data;
  };
  const identities=await (await send('/test-fixtures',{method:'POST'})).json();
  const login=async user=>{
    const response=await send('/api/v1/auth/sign-in/username',{method:'POST',body:{username:user.username,password:user.password}});
    assert.equal(response.status,200,await response.clone().text());
    return response.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  };
  const [owner,staff,kds,other]=await Promise.all(identities.map(login));
  const post=(path,cookie,body,key=randomUUID(),extra={})=>send('/api/v1'+path,{method:'POST',cookie,body,key,...extra});
  await check(await post('/auth/sign-up/email',undefined,{}),404,'NOT_FOUND');
  await check(await send('/api/v1/me'),401,'UNAUTHENTICATED');
  assert.equal((await check(await send('/api/v1/me',{cookie:staff}),200)).roles[0].role,'STAFF');
  await check(await post('/business-days/open',staff,{openingFloatLak:0}),403,'FORBIDDEN');
  await check(await post('/business-days/open',owner,{openingFloatLak:0},randomUUID(),{origin:'https://example.test'}),403,'FORBIDDEN');
  const order={clientTicketId:randomUUID(),position:'ໂຕະ 07'};
  await check(await post('/tickets',staff,order),409,'DAY_CLOSED');
  const dayKey=randomUUID();
  const day=await check(await post('/business-days/open',owner,{openingFloatLak:100000},dayKey),201);
  assert.deepEqual(await check(await post('/business-days/open',owner,{openingFloatLak:100000},dayKey),201),day);
  await check(await post('/business-days/open',owner,{openingFloatLak:100001},dayKey),409,'IDEMPOTENCY_MISMATCH');
  const key=randomUUID();
  const [a,b]=await Promise.all([post('/tickets',staff,order,key),post('/tickets',staff,order,key)].map(async r=>check(await r,201)));
  assert.deepEqual(a,b);
  await check(await post('/tickets',staff,{...order,position:'12'},key),409,'IDEMPOTENCY_MISMATCH');
  await check(await post('/tickets',staff,{...order,clientTicketId:randomUUID()}),409,'DUPLICATE_POSITION');
  const create=async position=>check(await post('/tickets',staff,{...order,clientTicketId:randomUUID(),position,confirmDuplicate:true}),201);
  const parallel=await Promise.all([create('ໂຕະ 07'),create('18'),create('19'),create('20')]);
  assert.equal(new Set([a,...parallel].map(r=>r.ticketNo)).size,5);
  const ticketSearch=encodeURIComponent('ໂຕະ 07');
  const oneTicket=await check(await send('/api/v1/tickets?limit=1&search='+ticketSearch,{cookie:staff}),200);
  const twoTicket=await check(await send('/api/v1/tickets?limit=1&search='+ticketSearch+'&after='+oneTicket.nextCursor,{cookie:staff}),200);
  assert.deepEqual([oneTicket.tickets[0].id,twoTicket.tickets[0].id],[a.id,parallel[0].id]);
  assert.equal(twoTicket.nextCursor,null);
  assert.equal((await check(await send('/api/v1/tickets?search=%23'+a.ticketNo,{cookie:staff}),200)).tickets[0].id,a.id);
  await check(await send('/api/v1/tickets',{cookie:kds}),403,'FORBIDDEN');
  await check(await send('/api/v1/tickets',{cookie:staff,loc:'other'}),403,'FORBIDDEN');
  await check(await send('/api/v1/tickets/'+a.id,{cookie:other,loc:'other'}),404,'NOT_FOUND');
  await check(await send('/api/v1/commands/'+key,{cookie:owner}),404,'NOT_FOUND');
  assert.deepEqual((await check(await send('/api/v1/commands/'+key,{cookie:staff}),200)).result,a);
  const moved=await check(await post('/tickets/'+a.id+'/move',staff,{expectedVersion:1,position:'ໂຕະ 12'}),200);
  assert.equal(moved.id,a.id);
  assert.equal(moved.version,2);
  await check(await post('/tickets/'+a.id+'/move',staff,{expectedVersion:1,position:'99'}),409,'TICKET_CONFLICT');
  const bill=await check(await post('/tickets/'+a.id+'/request-bill',staff,{expectedVersion:2}),200);
  assert.equal(bill.status,'BILL_REQUESTED');
  const requestedList=await check(await send('/api/v1/tickets?view=BILL_REQUESTED',{cookie:staff}),200);
  assert.deepEqual(requestedList.tickets.map(x=>x.id),[a.id]);
  assert.equal(requestedList.tickets[0].itemSubtotalLak,0);
  assert.ok(Date.parse(requestedList.tickets[0].createdAt)>0);
  assert.ok(!('note' in requestedList.tickets[0])&&!('amountDueLak' in requestedList.tickets[0]));
  await check(await send('/api/v1/tickets?view=unknown',{cookie:staff}),400,'INVALID_INPUT');
  await check(await send('/api/v1/tickets?view=ALL',{cookie:staff,loc:'other'}),403,'FORBIDDEN');
  const ticketCounts=await db.prepare('SELECT count(*) AS n FROM tickets').first();
  assert.equal(ticketCounts.n,5);
  for(const table of ['command_receipts','audit_logs','outbox_events']){
    const row=await db.prepare('SELECT count(*) AS n FROM '+table).first(); assert.equal(row.n,8,table);
  }
  await assert.rejects(db.prepare("UPDATE audit_logs SET action='wrong'").run(),/immutable_audit/);
  await assert.rejects(db.prepare("DELETE FROM audit_logs WHERE location_id='restaurant'").run(),/immutable_audit/);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE location_id='restaurant'").first()).n,8);
  await db.batch([
    db.prepare("INSERT INTO stations(location_id,id,code,name) VALUES('restaurant','kitchen','K','Kitchen'),('restaurant','bar','B','Bar')"),
    db.prepare("INSERT INTO station_assignments VALUES('restaurant','kitchen',?)").bind(identities[2].id),
    db.prepare("INSERT INTO categories(location_id,id,name,default_station_id) VALUES('restaurant','food','Food','kitchen'),('restaurant','drinks','Drinks','bar')"),
    db.prepare("INSERT INTO products(location_id,id,category_id,name,price_lak) VALUES('restaurant','rice','food','ເຂົ້າຜັດ',25000),('restaurant','water','drinks','ນ້ຳ',5000)"),
  ]);
  const catalog=await check(await send('/api/v1/products',{cookie:staff}),200);
  assert.equal(catalog.products.length,2);
  assert.deepEqual(catalog.products.map(p=>[p.id,p.stationName]),[['rice','Kitchen'],['water','Bar']]);
  const p1=await check(await send('/api/v1/products?limit=1',{cookie:staff}),200);
  const p2=await check(await send('/api/v1/products?limit=1&after='+p1.nextCursor,{cookie:staff}),200);
  assert.deepEqual([p1.products[0].id,p2.products[0].id],['rice','water']);
  assert.equal(p2.nextCursor,null);
  assert.equal(p2.catalogVersion,p1.catalogVersion);
  const localized=await check(await send('/api/v1/products?search='+encodeURIComponent('ຜັດ'),{cookie:staff}),200);
  assert.deepEqual(localized.products.map(p=>p.id),['rice']);
  await check(await send('/api/v1/products?limit=0',{cookie:staff}),400,'INVALID_INPUT');
  console.log('PASS: Lao ticket and catalog search, exact ticket number, stable scoped pagination');
  const orderPath='/tickets/'+a.id+'/orders';
  const payload={catalogVersion:catalog.catalogVersion,items:[{productId:'rice',quantity:2,note:'ບໍ່ເຜັດ'},{productId:'water',quantity:1}]};
  await check(await post(orderPath,staff,{...payload,items:[...payload.items,{productId:'missing',quantity:1}]}),422,'PRODUCT_UNAVAILABLE');
  await check(await post(orderPath,staff,{...payload,catalogVersion:1}),409,'PRICE_CHANGED');
  const orderKey=randomUUID();
  const [o1,o2]=await Promise.all([post(orderPath,staff,payload,orderKey),post(orderPath,owner,payload)].map(async r=>check(await r,201)));
  assert.equal(o1.totalLak,55000);
  assert.equal(o2.totalLak,55000);
  assert.notEqual(o1.batchId,o2.batchId);
  assert.deepEqual(await check(await post(orderPath,staff,payload,orderKey),201),o1);
  const kQueue=await check(await send('/api/v1/stations/kitchen/tasks',{cookie:kds}),200);
  assert.equal(kQueue.units.length,4);
  assert.equal(kQueue.units[0].position,'ໂຕະ 12');
  assert.equal(kQueue.units[0].note,'ບໍ່ເຜັດ');
  assert.equal('priceLak' in kQueue.units[0],false);
  assert.deepEqual(kQueue.counts,{pending:4,preparing:0});
  assert.equal(new Set(kQueue.units.map(x=>x.batchId)).size,2);
  assert.equal(new Set(kQueue.units.map(x=>x.itemId)).size,2);
  assert.ok(kQueue.units.every(x=>x.ticketNo===a.ticketNo&&x.startedAt===null&&x.finishedAt===null));
  const queuePath='/api/v1/stations/kitchen/tasks';
  const pageByNo=await check(await send(queuePath+'?limit=2&search='+encodeURIComponent('#'+a.ticketNo),{cookie:kds}),200);
  assert.equal(pageByNo.units.length,2);
  assert.ok(pageByNo.nextCursor);
  const nextByLabel=await check(await send(queuePath+'?limit=2&search='+encodeURIComponent('ໂຕະ 12')+
    '&after='+encodeURIComponent(pageByNo.nextCursor),{cookie:kds}),200);
  assert.equal(nextByLabel.nextCursor,null);
  assert.deepEqual([...pageByNo.units,...nextByLabel.units].map(x=>x.id),kQueue.units.map(x=>x.id));
  await check(await send(queuePath+'?after=invalid',{cookie:kds}),400,'INVALID_INPUT');
  await check(await send(queuePath+'?window=24h',{cookie:kds}),400,'INVALID_INPUT');
  await check(await send('/api/v1/stations/bar/tasks',{cookie:kds}),403,'FORBIDDEN');
  const u=o1.items[0].unitIds[0];
  const base='/production/units/';
  await check(await post(base+o1.items[1].unitIds[0]+'/start',kds,{expectedVersion:1}),403,'FORBIDDEN');
  await check(await post(base+u+'/ready',kds,{expectedVersion:1}),409,'STATE_CONFLICT');
  const races=await Promise.all([post(base+u+'/start',kds,{expectedVersion:1}),post(base+u+'/start',kds,{expectedVersion:1})]);
  assert.deepEqual(races.map(r=>r.status).sort(),[200,409]);
  const cooking=await check(await send(queuePath+'?status=PREPARING',{cookie:kds}),200);
  assert.deepEqual(cooking.counts,{pending:3,preparing:1});
  assert.equal(cooking.units[0].id,u);
  assert.ok(cooking.units[0].startedAt>=cooking.units[0].submittedAt);
  assert.equal(cooking.units[0].finishedAt,null);
  assert.equal((await check(await post(base+u+'/ready',kds,{expectedVersion:2}),200)).status,'READY');
  const readyTickets=await check(await send('/api/v1/tickets?view=READY&search='+encodeURIComponent('ໂຕະ 12'),{cookie:staff}),200);
  assert.deepEqual(readyTickets.tickets.map(x=>x.id),[a.id]);
  assert.equal(readyTickets.tickets[0].readyCount,1);
  assert.equal(readyTickets.tickets[0].itemSubtotalLak,110000);
  assert.equal((await check(await send('/api/v1/tickets?view=BILL_REQUESTED',{cookie:staff}),200)).tickets.length,0);
  const state=await db.prepare('SELECT status FROM production_units WHERE id=?').bind(o1.items[0].unitIds[1]).first();
  assert.equal(state.status,'PENDING');
  await db.prepare("CREATE TRIGGER qa_abort_order BEFORE INSERT ON outbox_events WHEN new.event_type='order.submitted' BEGIN SELECT RAISE(ABORT,'qa_injected'); END").run();
  const failedKey=randomUUID();
  assert.ok(!(await post(orderPath,staff,payload,failedKey)).ok);
  await db.prepare('DROP TRIGGER qa_abort_order').run();
  for(const [table,count] of Object.entries({order_batches:2,order_items:4,production_units:6,bill_allocations:6,command_receipts:12,audit_logs:12,outbox_events:12})){
    const row=await db.prepare('SELECT count(*) AS n FROM '+table).first(); assert.equal(row.n,count,table);
  }
  assert.equal((await db.prepare('SELECT SUM(base_lak) AS value FROM bill_allocations').first()).value,110000);
  const afterOrder=await check(await send('/api/v1/tickets/'+a.id,{cookie:staff}),200);
  assert.equal(afterOrder.status,'OPEN');
  assert.equal(afterOrder.version,5);
  console.log('PASS: server catalog pricing and routing; concurrent append and replay; six portions and allocations; atomic rollback after injected outbox failure; KDS scope and state race');
  assert.equal(afterOrder.itemSubtotalLak,110000);
  assert.equal(afterOrder.portions.length,6);
  const bulk='/production/units/bulk';
  const voidPath='/order-items/'+o1.items[0].id+'/void';
  const first=o1.items[0].unitIds[1], second=o2.items[0].unitIds[0];
  const bulkBody={action:'START',units:[{id:first,expectedVersion:1},{id:second,expectedVersion:2}]};
  await check(await post(bulk,kds,bulkBody),409,'STATE_CONFLICT');
  assert.equal((await db.prepare('SELECT status FROM production_units WHERE id=?').bind(first).first()).status,'PENDING');
  const [startResult,voidResult]=await Promise.all([
    post(base+first+'/start',kds,{expectedVersion:1}),
    post(voidPath,staff,{units:[{id:first,expectedVersion:1}],reason:'QA cancel'}),
  ]);
  assert.deepEqual([startResult.status,voidResult.status].sort(),[200,409]);
  const bulkUnits=o2.items[0].unitIds.map(id=>({id,expectedVersion:1}));
  const started=await check(await post(bulk,kds,{action:'START',units:bulkUnits}),200);
  assert.equal(started.units.length,2);
  await check(await post('/order-items/'+o2.items[0].id+'/void',staff,{units:[{id:second,expectedVersion:2}],reason:'too late'}),409,'STATE_CONFLICT');
  const bar=o1.items[1];
  await check(await post('/order-items/'+bar.id+'/void',staff,{units:[{id:bar.unitIds[0],expectedVersion:1}],reason:'QA no drink'}),200);
  const final=await check(await send('/api/v1/tickets/'+a.id,{cookie:staff}),200);
  assert.equal(final.itemSubtotalLak,voidResult.ok?80000:105000);
  assert.equal(final.portions.length,6);
  assert.equal((await db.prepare("SELECT reason FROM audit_logs WHERE action='order.void' AND entity_id=?").bind(bar.id).first()).reason,'QA no drink');
  const cancelled=await check(await send('/api/v1/stations/bar/tasks?status=CANCELLED',{cookie:owner}),200);
  assert.ok(cancelled.units.some(x=>x.id===bar.unitIds[0] && x.status==='CANCELLED' && !Number.isNaN(Date.parse(x.submittedAt))));
  const ready=await check(await send('/api/v1/stations/kitchen/tasks?status=READY',{cookie:kds}),200);
  assert.ok(ready.units.some(x=>x.id===u && x.status==='READY'&&x.finishedAt>=x.startedAt));
  const recent=await check(await send(queuePath+'?status=READY&window=24h&search='+a.ticketNo,{cookie:kds}),200);
  assert.deepEqual(recent.units.map(x=>x.id),[u]);
  assert.ok(cancelled.units.every(x=>typeof x.finishedAt==='string'));
  console.log('PASS: kitchen ticket/date search, chronological pagination, exact counts and wait/Start/Ready/cancel times');
  console.log('PASS: bulk failure has no partial updates; successful bulk, start-vs-cancel one winner; late cancellation denied; subtotal and history conserved');
  const destination=parallel.find(t=>t.position==='18');
  const otherBatch=await check(await post('/tickets/'+destination.id+'/orders',owner,{...payload,items:[payload.items[1]]}),201);
  const merge={sourceId:a.id,targetId:destination.id,sourceVersion:final.version,targetVersion:otherBatch.ticketVersion};
  await check(await post('/tickets/merge',staff,{...merge,targetVersion:1}),409,'TICKET_CONFLICT');
  const mergeKey=randomUUID();
  const merged=await check(await post('/tickets/merge',staff,merge,mergeKey),200);
  assert.deepEqual(await check(await post('/tickets/merge',staff,merge,mergeKey),200),merged);
  await check(await post(orderPath,staff,payload),409,'TICKET_MERGED');
  const archived=await check(await send('/api/v1/tickets/'+a.id,{cookie:staff}),200);
  const combined=await check(await send('/api/v1/tickets/'+destination.id,{cookie:staff}),200);
  assert.equal(archived.status,'MERGED');
  assert.equal(archived.mergedInto,destination.id);
  assert.equal(archived.itemSubtotalLak,0);
  assert.equal(combined.itemSubtotalLak,final.itemSubtotalLak+5000);
  assert.equal(combined.portions.length,7);
  assert.equal((await db.prepare('SELECT original_ticket_id FROM order_batches WHERE id=?').bind(o1.batchId).first()).original_ticket_id,a.id);
  console.log('PASS: same-day unpaid merge, stale conflict and replay; amounts, production IDs and original origin preserved');
  const newUsername='worker'+randomUUID().slice(0,8);
  const newPassword=randomUUID()+randomUUID();
  const nextPassword=randomUUID()+randomUUID();
  const assignment={roles:['STAFF','PRODUCTION'],stationIds:['kitchen']};
  const newStaff={username:' '+newUsername.toUpperCase()+' ',name:'ທົດລອງ QA',password:newPassword,assignments:assignment};
  await check(await post('/staff',staff,newStaff),403,'FORBIDDEN');
  await check(await post('/staff',owner,{...newStaff,password:'password12345'}),400,'INVALID_INPUT');
  await check(await post('/staff',owner,{...newStaff,assignments:{roles:['OWNER'],stationIds:[]}}),400,'INVALID_INPUT');
  await check(await post('/staff',owner,{...newStaff,assignments:{...assignment,stationIds:['missing']}}),409,'STAFF_CONFLICT');
  await db.prepare("CREATE TRIGGER qa_abort_staff BEFORE INSERT ON outbox_events WHEN new.event_type='staff.provisioned' BEGIN SELECT RAISE(ABORT,'qa_injected'); END").run();
  await check(await post('/staff',owner,newStaff),503,'DEPENDENCY_UNAVAILABLE');
  await db.prepare('DROP TRIGGER qa_abort_staff').run();
  assert.equal(await db.prepare('SELECT id FROM user WHERE username=?').bind(newUsername).first(),null);
  const provisionKey=randomUUID();
  const managed=await check(await post('/staff',owner,newStaff,provisionKey),201);
  assert.deepEqual(await check(await post('/staff',owner,newStaff,provisionKey),201),managed);
  assert.ok(!('password' in managed) && !('email' in managed));
  assert.equal(managed.username,newUsername);
  await check(await post('/staff',owner,newStaff),409,'STAFF_CONFLICT');
  const savedAccount=await db.prepare("SELECT password FROM account WHERE user_id=? AND provider_id='credential'").bind(managed.id).first();
  assert.ok(savedAccount.password.length>50 && savedAccount.password!==newPassword);
  const mobileLogin=await post('/auth/sign-in/username',undefined,{username:' '+newUsername.toUpperCase()+' ',password:newPassword});
  assert.equal(mobileLogin.status,200);
  assert.deepEqual(await mobileLogin.json(),{success:true});
  const bearer=mobileLogin.headers.get('set-auth-token');
  assert.ok(bearer?.includes('.'));
  const managedCookie=mobileLogin.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  assert.equal((await check(await send('/api/v1/me',{bearer}),200)).userId,managed.id);
  await check(await send('/api/v1/me',{bearer:bearer.split('.')[0]}),401,'UNAUTHENTICATED');
  assert.ok((await check(await send('/api/v1/tickets/'+destination.id,{bearer}),200)).portions.length>0);
  const staffList=await check(await send('/api/v1/staff',{cookie:owner}),200);
  assert.deepEqual(staffList.staff,[managed]);
  const me=await check(await send('/api/v1/me',{cookie:managedCookie}),200);
  assert.deepEqual(me.roles.map(r=>r.role),managed.roles);
  assert.equal(me.stations[0].stationId,'kitchen');
  assert.equal(me.displayName,managed.name);
  assert.ok(!('email' in me)&&!('password' in me));
  await check(await send('/api/v1/staff',{cookie:managedCookie}),403,'FORBIDDEN');
  await check(await send('/api/v1/stations/bar/tasks',{cookie:managedCookie}),403,'FORBIDDEN');
  const deviceReq=(cookie,body,loc='restaurant')=>post('/devices',cookie,body,randomUUID(),{loc});
  const deleteDevice=(cookie,id,loc='restaurant')=>send('/api/v1/devices/'+id,{cookie,loc,method:'DELETE'});
  const dto={installationId:randomUUID(),platform:'ios',locale:'lo',token:'ExpoPushToken['+randomUUID()+']'};
  const tokenCopy={...dto,installationId:randomUUID(),platform:'android'};
  await check(await deviceReq(undefined,dto),401,'UNAUTHENTICATED');
  await check(await deviceReq(managedCookie,dto,'other'),403,'FORBIDDEN');
  await check(await deviceReq(managedCookie,{...dto,token:'invalid'}),400,'INVALID_INPUT');
  const device=await check(await deviceReq(managedCookie,dto),201);
  const firstDeviceRow=await db.prepare('SELECT token_cipher FROM push_devices WHERE id=?').bind(device.id).first();
  assert.ok(firstDeviceRow.token_cipher.startsWith('v1.'));
  assert.ok(!JSON.stringify(await db.prepare('SELECT * FROM push_devices').all()).includes(dto.token));
  assert.deepEqual(Object.keys(device).sort(),['id','version']);
  assert.deepEqual(await check(await deviceReq(managedCookie,dto),201),device);
  const secondDeviceRow=await db.prepare('SELECT token_cipher FROM push_devices WHERE id=?').bind(device.id).first();
  assert.notEqual(secondDeviceRow.token_cipher,firstDeviceRow.token_cipher);
  await check(await deviceReq(staff,tokenCopy),409,'DEVICE_REGISTRATION_DENIED');
  await check(await deviceReq(other,tokenCopy,'other'),409,'DEVICE_REGISTRATION_DENIED');
  await check(await deleteDevice(staff,device.id),404,'NOT_FOUND');
  await check(await deleteDevice(owner,device.id,'other'),403,'FORBIDDEN');
  const revocable={...tokenCopy,token:'ExpoPushToken['+randomUUID()+']'};
  const revTarget=await check(await deviceReq(staff,revocable),201);
  assert.deepEqual(await check(await deleteDevice(owner,revTarget.id),200),{id:revTarget.id,revoked:true});
  await check(await deviceReq(staff,{...revocable,token:'ExpoPushToken['+randomUUID()+']'}),409,'DEVICE_REGISTRATION_DENIED');
  assert.equal((await db.prepare('SELECT token_cipher FROM push_devices WHERE id=?').bind(revTarget.id).first()).token_cipher,null);
  const rotation={...dto,token:'ExpoPushToken['+randomUUID()+']'};
  const rotated=await check(await deviceReq(managedCookie,rotation),201);
  assert.deepEqual(rotated,{id:device.id,version:2});
  const resetPath='/staff/'+managed.id+'/reset-password';
  await check(await post(resetPath,owner,{expectedVersion:1,password:nextPassword},randomUUID(),{loc:'other'}),403,'FORBIDDEN');
  await check(await post('/staff/'+identities[0].id+'/reset-password',owner,{expectedVersion:1,password:nextPassword}),404,'NOT_FOUND');
  const resetKey=randomUUID();
  const reset=await check(await post(resetPath,owner,{expectedVersion:1,password:nextPassword},resetKey),200);
  assert.deepEqual(await check(await post(resetPath,owner,{expectedVersion:1,password:nextPassword},resetKey),200),reset);
  assert.equal(reset.version,2);
  await check(await send('/api/v1/me',{cookie:managedCookie}),401,'UNAUTHENTICATED');
  await check(await send('/api/v1/me',{bearer}),401,'UNAUTHENTICATED');
  assert.equal(await db.prepare('SELECT id FROM push_devices WHERE id=?').bind(device.id).first(),null);
  const oldLogin=await post('/auth/sign-in/username',undefined,{username:newUsername,password:newPassword});
  assert.equal(oldLogin.status,401);
  const nextLogin=await post('/auth/sign-in/username',undefined,{username:newUsername,password:nextPassword});
  assert.equal(nextLogin.status,200);
  const nextBearer=nextLogin.headers.get('set-auth-token');
  assert.ok(nextBearer);
  await check(await post('/auth/sign-out',undefined,{},randomUUID(),{bearer:nextBearer}).then(async x=>{
    assert.equal(x.status,200);
    return send('/api/v1/me',{bearer:nextBearer});
  }),401,'UNAUTHENTICATED');
  const nextCookie=await login({username:newUsername,password:nextPassword});
  const again=await check(await deviceReq(nextCookie,rotation),201);
  assert.deepEqual(await check(await deleteDevice(nextCookie,again.id),200),{id:again.id,revoked:true});
  assert.equal(await db.prepare('SELECT id FROM push_devices WHERE id=?').bind(again.id).first(),null);
  console.log('PASS: scoped optional push-device registration, encrypted secret, safe rotation/owner block/self unregister and session revocation cascade');
  const update={active:false,assignments:assignment};
  const patchStaff=b=>send('/api/v1/staff/'+managed.id,{method:'PATCH',cookie:owner,body:b,key:randomUUID()});
  await check(await patchStaff({...update,expectedVersion:1}),409,'STAFF_CONFLICT');
  const inactive=await check(await patchStaff({...update,expectedVersion:2}),200);
  assert.equal(inactive.active,false);
  await check(await send('/api/v1/me',{cookie:nextCookie}),401,'UNAUTHENTICATED');
  const blocked=await post('/auth/sign-in/username',undefined,{username:newUsername,password:nextPassword});
  assert.equal(blocked.status,401);
  assert.equal(blocked.headers.getSetCookie().length,0);
  const enabled=await check(await patchStaff({expectedVersion:3,active:true,assignments:{roles:['STAFF'],stationIds:[]}}),200);
  assert.equal(enabled.active,true);
  const reenabled=await login({username:newUsername,password:nextPassword});
  const changed=await check(await send('/api/v1/me',{cookie:reenabled}),200);
  assert.deepEqual(changed.roles.map(x=>x.role),['STAFF']);
  assert.deepEqual(changed.stations,[]);
  const rows=await db.prepare("SELECT before_json,after_json FROM audit_logs WHERE entity_id=? ORDER BY created_at").bind(managed.id).all();
  assert.equal(rows.results.length,4);
  const output=JSON.stringify(rows);
  assert.ok(!output.includes(newPassword) && !output.includes(nextPassword) && !output.includes(savedAccount.password));
  console.log('PASS: Owner staff provisioning/rollback, normalized sign-in, station scoping, reset/revocation, stale version and safe audit');
  const adminDir=await mkdtemp('/tmp/kanghan-staff-receipt-');
  const adminDisk=adminDir+'/receipts.sqlite';
  let adminSql=new DatabaseSync(adminDisk);
  const adminAdapter={
    execAsync:async sql=>adminSql.exec(sql),
    runAsync:async (sql,...args)=>({changes:Number(adminSql.prepare(sql).run(...args).changes)}),
    getFirstAsync:async (sql,...args)=>adminSql.prepare(sql).get(...args)??null,
  };
  const adminOrigin='https://qa-kanghan.example.test';
  const adminData=new Map();
  const adminStorage={
    getItemAsync:async key=>adminData.get(key)??null,
    setItemAsync:async (key,value)=>{adminData.set(key,value);},
    deleteItemAsync:async key=>{adminData.delete(key);},
  };
  let staffPosts=0;
  const adminFetch=async(url,options)=>{
    const target=new URL(url);
    assert.equal(target.origin,adminOrigin);
    assert.equal(options.redirect,'error');
    const headers=new Headers(options.headers);
    headers.set('origin','http://localhost');
    headers.set('CF-Connecting-IP','192.0.2.73');
    headers.set('X-Forwarded-For','192.0.2.73');
    const res=await mf.dispatchFetch('http://localhost'+target.pathname+target.search,{...options,headers});
    if(options.method==='POST'&&(target.pathname.endsWith('/staff')||target.pathname.endsWith('/reset-password'))){
      staffPosts++;
      assert.ok(res.ok,await res.clone().text());
      throw new Error('Synthetic lost response after D1 committed staff command');
    }
    return res;
  };
  try{
    let admin=createClient(adminOrigin,adminStorage,adminFetch);
    const adminIdentity=await admin.login(identities[0].username,identities[0].password);
    const adminScope={userId:adminIdentity.userId,locationId:'restaurant'};
    let receipts=await openStaffReceipts(adminAdapter,adminOrigin);
    const staffName='credential'+randomUUID().slice(0,8);
    const originalSecret=randomUUID()+randomUUID();
    const resetSecret=randomUUID()+randomUUID();
    const online=()=>true;
    const createKey=randomUUID(),nextKey=randomUUID();
    const createInput={kind:'create',username:staffName,name:'QA receipt fixture',password:originalSecret,assignments:{roles:['STAFF'],stationIds:[]}};
    assert.equal((await submitCredential(admin,receipts,adminScope,createKey,createInput,online)).state,'uncertain');
    assert.equal((await submitCredential(admin,receipts,adminScope,nextKey,createInput,online)).state,'pending');
    assert.equal(staffPosts,1);
    adminSql.close();
    adminSql=new DatabaseSync(adminDisk);
    receipts=await openStaffReceipts(adminAdapter,adminOrigin);
    admin=createClient(adminOrigin,adminStorage,adminFetch);
    assert.equal((await admin.restore()).userId,adminIdentity.userId);
    assert.equal(await receipts.read(adminScope),createKey);
    assert.equal(await receipts.read({...adminScope,userId:'other'}),null);
    assert.equal(await receipts.read({...adminScope,locationId:'other'}),null);
    assert.equal(await (await openStaffReceipts(adminAdapter,'https://other.example.test')).read(adminScope),null);
    assert.deepEqual(Object.keys(adminSql.prepare('SELECT * FROM local_staff_receipt_v1').get()).sort(),
      ['api_origin','command_key','location_id','user_id']);
    assert.ok(!(await readFile(adminDisk)).includes(originalSecret));
    assert.equal((await recoverCredential(admin,receipts,adminScope,createKey,online)).state,'committed');
    assert.equal(await receipts.read(adminScope),null);
    const roster=()=>admin.read('/staff','GET',{loc:'restaurant',userId:adminIdentity.userId});
    const account=(await roster()).staff.find(x=>x.username===staffName);
    assert.equal(account.version,1);
    assert.equal((await roster()).staff.filter(x=>x.username===staffName).length,1);
    const managedClient=createClient(adminOrigin,{...adminStorage,setItemAsync:async()=>{},deleteItemAsync:async()=>{}},adminFetch);
    assert.equal((await managedClient.login(staffName,originalSecret)).userId,account.id);
    const resetInput={kind:'reset',id:account.id,expectedVersion:1,password:resetSecret};
    assert.equal((await submitCredential(admin,receipts,adminScope,nextKey,resetInput,online)).state,'uncertain');
    assert.ok(!(await readFile(adminDisk)).includes(resetSecret));
    assert.equal((await recoverCredential(admin,receipts,adminScope,nextKey,online)).state,'committed');
    assert.equal(staffPosts,2);
    assert.equal((await roster()).staff.find(x=>x.id===account.id).version,2);
    await assert.rejects(managedClient.read('/me'),{code:'UNAUTHENTICATED'});
    assert.equal((await managedClient.login(staffName,resetSecret)).userId,account.id);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='staff.reset' AND entity_id=?").bind(account.id).first()).n,1);
    const wire=await db.prepare('SELECT result_json,request_hash FROM command_receipts WHERE command_id IN (?,?)').bind(createKey,nextKey).all();
    assert.equal(wire.results.length,2);
    for(const secret of [originalSecret,resetSecret])assert.ok(!JSON.stringify(wire).includes(secret));
    const unconfirmed=randomUUID();
    assert.equal(await receipts.prepare(adminScope,unconfirmed),true);
    assert.equal((await recoverCredential(admin,receipts,adminScope,unconfirmed,online)).state,'missing');
    assert.equal(await receipts.read(adminScope),unconfirmed);
    assert.equal(staffPosts,2);
    console.log('PASS: phone credential transport, SQLite receipt only, lost create/reset ACK recovered without resend, scoped recovery and revocation');
  }finally{
    adminSql.close();
    await rm(adminDir,{recursive:true,force:true});
  }
  const settings=(cookie=owner,loc='restaurant')=>send('/api/v1/business-settings',{cookie,loc});
  const saveSettings=(body,key=randomUUID(),cookie=owner,loc='restaurant')=>send('/api/v1/business-settings',{method:'PATCH',cookie,loc,body,key});
  const ops=(cookie=owner,loc='restaurant')=>send('/api/v1/operations/status',{cookie,loc});
  await check(await ops(staff),403,'FORBIDDEN');
  await check(await ops(kds),403,'FORBIDDEN');
  await check(await ops(owner,'other'),403,'FORBIDDEN');
  const operational=await check(await ops(),200);
  assert.equal(operational.locationId,'restaurant');
  assert.ok(Number.isSafeInteger(operational.observedAt));
  assert.equal(operational.openTickets,(await check(await send('/api/v1/tickets',{cookie:owner}),200)).tickets.length);
  assert.equal(operational.pushCredentialsConfigured,false);
  assert.ok(!('cash' in operational)&&!('revenue' in operational)&&!('token' in operational));
  const initialSettings=await check(await settings(),200);
  assert.equal(initialSettings.version,1);
  assert.equal(initialSettings.timezone,'Asia/Vientiane');
  assert.equal(initialSettings.currency,'LAK');
  assert.equal(initialSettings.vatStatus,'GATED');
  await check(await settings(owner,'other'),403,'FORBIDDEN');
  await check(await settings(kds),403,'FORBIDDEN');
  const draftSettings={expectedVersion:1,header:'ຮ້ານທົດລອງ',footer:'ຂອບໃຈ',reason:'QA draft check'};
  await check(await saveSettings(draftSettings,randomUUID(),kds),403,'FORBIDDEN');
  await check(await saveSettings(draftSettings,randomUUID(),owner,'other'),403,'FORBIDDEN');
  await check(await saveSettings({...draftSettings,currency:'USD',timezone:'UTC',vatStatus:'ACTIVE'}),400,'INVALID_INPUT');
  await check(await saveSettings({...draftSettings,footer:'A\u001bB'}),400,'INVALID_INPUT');
  await db.prepare("CREATE TRIGGER qa_abort_branding BEFORE INSERT ON outbox_events WHEN new.event_type='settings.branding_draft_updated' BEGIN SELECT RAISE(ABORT,'qa_injected'); END").run();
  await check(await saveSettings(draftSettings),503,'DEPENDENCY_UNAVAILABLE');
  await db.prepare('DROP TRIGGER qa_abort_branding').run();
  assert.deepEqual(await check(await settings(),200),initialSettings);
  const brandingKey=randomUUID();
  const [brandingA,brandingB]=await Promise.all([saveSettings(draftSettings,brandingKey),saveSettings(draftSettings,brandingKey)]
    .map(async promise=>check(await promise,200)));
  assert.deepEqual(brandingA,brandingB);
  assert.equal(brandingA.header,draftSettings.header);
  assert.equal(brandingA.version,2);
  assert.equal(brandingA.receiptStatus,'DRAFT');
  assert.deepEqual(await check(await settings(),200),brandingA);
  await check(await saveSettings({...draftSettings,footer:'changed'},brandingKey),409,'IDEMPOTENCY_MISMATCH');
  await check(await saveSettings(draftSettings),409,'SETTINGS_CONFLICT');
  const brandingReceipt=await check(await send('/api/v1/commands/'+brandingKey,{cookie:owner}),200);
  assert.deepEqual(brandingReceipt.result,brandingA);
  const brandingAudit=await db.prepare("SELECT before_json,after_json,reason FROM audit_logs WHERE action='branding.update'").all();
  assert.equal(brandingAudit.results.length,1);
  assert.equal(brandingAudit.results[0].reason,draftSettings.reason);
  assert.equal(JSON.parse(brandingAudit.results[0].before_json).header,'');
  assert.equal(JSON.parse(brandingAudit.results[0].after_json).header,draftSettings.header);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM receipt_branding_drafts WHERE location_id='other'").first()).n,0);
  console.log('PASS: Owner-only location settings; draft Lao receipt text; immutable before/after audit; stale version and replay; VAT and time zone cannot be changed');
  const ownerStations=await check(await send('/api/v1/me',{cookie:owner}),200);
  assert.deepEqual(ownerStations.stations.map(x=>x.stationId),['bar','kitchen']);
  const stationMenu=await check(await send('/api/v1/stations/kitchen/availability',{cookie:kds}),200);
  assert.deepEqual(stationMenu.products.map(x=>x.id),['rice']);
  await check(await send('/api/v1/stations/bar/availability',{cookie:kds}),403,'FORBIDDEN');
  await check(await send('/api/v1/stations/kitchen/availability',{cookie:staff}),403,'FORBIDDEN');
  const patch=(cookie,id,body,key=randomUUID())=>send('/api/v1/products/'+id+'/availability',{cookie,method:'PATCH',body,key});
  const toggle={stationId:'kitchen',available:false,reason:'QA ingredient missing',expectedCatalogVersion:stationMenu.catalogVersion};
  await check(await patch(staff,'rice',toggle),403,'FORBIDDEN');
  await check(await patch(kds,'water',{...toggle,stationId:'bar'}),404,'NOT_FOUND');
  await check(await patch(kds,'rice',{...toggle,stationId:'bar'}),404,'NOT_FOUND');
  await check(await patch(kds,'rice',{...toggle,reason:' '}),400,'INVALID_INPUT');
  const toggleKey=randomUUID();
  const off=await check(await patch(kds,'rice',toggle,toggleKey),200);
  assert.equal(off.available,false);
  assert.equal(off.catalogVersion,stationMenu.catalogVersion+1);
  assert.deepEqual(await check(await patch(kds,'rice',toggle,toggleKey),200),off);
  await check(await patch(kds,'rice',toggle),409,'AVAILABILITY_CONFLICT');
  const audited=await db.prepare("SELECT reason,before_json,after_json FROM audit_logs WHERE entity_id='rice' AND action='product.availability'").all();
  assert.equal(audited.results.length,1);
  assert.equal(audited.results[0].reason,toggle.reason);
  assert.equal(JSON.parse(audited.results[0].before_json).available,true);
  assert.equal(JSON.parse(audited.results[0].after_json).available,false);
  await db.prepare("INSERT INTO routing_rules VALUES('restaurant','rice','bar',1)").run();
  const latestMenu=await check(await send('/api/v1/products',{cookie:staff}),200);
  assert.equal(latestMenu.products.find(x=>x.id==='rice').available,0);
  const otherTicket='/tickets/'+destination.id+'/orders';
  await check(await post(otherTicket,staff,{...payload,catalogVersion:stationMenu.catalogVersion}),409,'PRICE_CHANGED');
  await check(await post(otherTicket,staff,{...payload,catalogVersion:latestMenu.catalogVersion}),422,'PRODUCT_UNAVAILABLE');
  const reenabledMenu=await check(await patch(owner,'rice',{...toggle,available:true,reason:'QA confirmed stock',expectedCatalogVersion:latestMenu.catalogVersion}),200);
  assert.equal(reenabledMenu.available,true);
  assert.equal((await check(await send('/api/v1/tickets/'+destination.id,{cookie:staff}),200)).itemSubtotalLak,combined.itemSubtotalLak);
  console.log('PASS: scoped sold-out controls, reason/audit, versioned idempotency, fallback cannot bypass unavailable item; existing order preserved');
  async function replay(cookie,loc='restaurant',pageSize=3){
    let after=0;
    const events=[];
    for(let page=0;page<100;page++){
      const frame=await check(await send('/api/v1/sync/events?limit='+pageSize+'&after='+after,{cookie,loc}),200);
      assert.equal(frame.resyncRequired,false);
      assert.ok(frame.nextCursor>=after && frame.nextCursor<=frame.watermark);
      if(frame.hasMore) assert.ok(frame.nextCursor>after);
      for(const e of frame.events){
        assert.equal(e.locationId,loc);
        assert.ok(e.sequence>after && e.sequence<=frame.nextCursor);
        assert.equal(e.schemaVersion,1);
        assert.equal('data' in e,false);
        assert.equal('payload_json' in e,false);
      }
      events.push(...frame.events);
      after=frame.nextCursor;
      if(!frame.hasMore){
        assert.equal(after,frame.watermark);
        assert.equal(new Set(events.map(x=>x.eventId)).size,events.length);
        return {events,after};
      }
    }
    assert.fail('Replay should finish');
  }
  const ownerReplay=await replay(owner);
  const staffReplay=await replay(staff);
  const kitchenReplay=await replay(kds);
  const otherReplay=await replay(other,'other');
  assert.ok(ownerReplay.events.some(e=>e.type==='ticket.bill_requested'));
  assert.ok(!staffReplay.events.some(e=>e.type==='ticket.bill_requested'));
  assert.ok(kitchenReplay.events.some(e=>e.type==='production.ready'));
  assert.ok(kitchenReplay.events.some(e=>e.type==='production.started'&&e.entityId===u));
  assert.ok(kitchenReplay.events.some(e=>e.type==='ticket.merged'&&e.entityId===destination.id));
  assert.ok(!kitchenReplay.events.some(e=>e.type==='order.item_voided'&&e.entityId===bar.id));
  const movedKds=await check(await send(queuePath+'?status=READY&search='+destination.ticketNo,{cookie:kds}),200);
  assert.ok(movedKds.units.some(x=>x.id===u&&x.ticketId===destination.id&&x.position==='18'));
  assert.ok(kitchenReplay.events.some(e=>e.type==='order.submitted' && e.entityId===o1.batchId));
  assert.ok(!kitchenReplay.events.some(e=>e.type==='order.submitted' && e.entityId===otherBatch.batchId));
  assert.ok(kitchenReplay.events.some(e=>e.type==='product.availability.changed'));
  assert.ok(!ownerReplay.events.some(e=>e.type.startsWith('staff.')||e.type.startsWith('business_day.')));
  assert.deepEqual(otherReplay,{events:[],after:0});
  await check(await send('/api/v1/sync/events',{cookie:other}),403,'FORBIDDEN');
  await check(await send('/api/v1/sync/events?after=-1',{cookie:staff}),400,'INVALID_INPUT');
  const gap=await check(await send('/api/v1/sync/events?after='+(staffReplay.after+100),{cookie:staff}),200);
  assert.equal(gap.resyncRequired,true);
  assert.equal(gap.nextCursor,staffReplay.after);
  console.log('PASS: scoped event replay; paid/private payloads not emitted; filtered pages advance cursor; future cursor requires resync');
  const getSnap=(cookie,loc='restaurant')=>send('/api/v1/sync/snapshot',{cookie,loc});
  const getInbox=(cookie,q='',loc='restaurant')=>send('/api/v1/notifications'+q,{cookie,loc});
  const mark=(cookie,id,loc='restaurant')=>send('/api/v1/notifications/'+id+'/read',{cookie,method:'PATCH',loc});
  const snap=await check(await getSnap(staff),200);
  const kitchenSnap=await check(await getSnap(kds),200);
  assert.equal(snap.watermark,staffReplay.after);
  assert.ok(snap.tickets.some(x=>x.id===destination.id));
  assert.deepEqual(snap.units,[]);
  assert.deepEqual(kitchenSnap.tickets,[]);
  assert.ok(kitchenSnap.units.every(x=>x.stationId==='kitchen' && !('priceLak' in x) && !('note' in x)));
  await check(await getSnap(other),403,'FORBIDDEN');
  assert.deepEqual((await check(await getSnap(other,'other'),200)).tickets,[]);
  const newer=await check(await post('/tickets',staff,{clientTicketId:randomUUID(),position:'QA after snapshot'}),201);
  const replayNew=await check(await send('/api/v1/sync/events?after='+snap.watermark,{cookie:staff}),200);
  assert.ok(replayNew.events.some(x=>x.entityId===newer.id && x.sequence>snap.watermark));
  assert.ok(!(await check(await getSnap(staff),200)).ticketsTruncated);
  const person=await check(await getInbox(staff),200);
  const kitchenOnly=await check(await getInbox(kds),200);
  const cashier=await check(await getInbox(owner),200);
  assert.equal(person.unreadCount,snap.unreadCount);
  assert.ok(person.notifications.every(n=>n.type==='production.ready' && !('entityId' in n)));
  assert.ok(kitchenOnly.notifications.some(n=>n.type==='order.submitted'));
  assert.ok(!kitchenOnly.notifications.some(n=>n.type==='ticket.bill_requested'));
  const kitchenOrders=new Set(kitchenOnly.notifications.filter(x=>x.type==='order.submitted').map(x=>x.id));
  assert.ok(kitchenReplay.events.filter(x=>x.type==='order.submitted').some(x=>kitchenOrders.has(x.eventId)));
  const billOnly=cashier.notifications.find(n=>n.type==='ticket.bill_requested');
  const readyNotice=person.notifications.find(n=>n.type==='production.ready');
  assert.ok(readyNotice && billOnly);
  assert.equal(readyNotice.readAt,null);
  assert.ok(kitchenOnly.notifications.some(n=>n.id===readyNotice.id && n.readAt===null));
  const noticeDetail=(cookie,id,loc='restaurant')=>send('/api/v1/notifications/'+id,{cookie,loc});
  const readyStaff=await check(await noticeDetail(staff,readyNotice.id),200);
  assert.equal(readyStaff.readAt,null);
  assert.equal(readyStaff.tickets[0].ticketId,destination.id);
  assert.equal(readyStaff.tickets[0].position,destination.position);
  assert.deepEqual(readyStaff.tickets[0].stationNames,['Kitchen']);
  const readyKitchen=await check(await noticeDetail(kds,readyNotice.id),200);
  assert.deepEqual(readyKitchen.tickets,readyStaff.tickets.map(x=>({...x,ticketId:null})));
  assert.deepEqual(Object.keys(readyKitchen.tickets[0]).sort(),['position','stationNames','ticketId','ticketNo']);
  assert.deepEqual(Object.keys(readyKitchen).sort(),['id','occurredAt','readAt','tickets','type']);
  const privateBillNotice=await check(await noticeDetail(owner,billOnly.id),200);
  assert.ok(privateBillNotice.tickets[0].ticketId);
  await check(await noticeDetail(staff,billOnly.id),404,'NOT_FOUND');
  await check(await noticeDetail(other,readyNotice.id,'other'),404,'NOT_FOUND');
  await check(await noticeDetail(other,readyNotice.id),403,'FORBIDDEN');
  const firstPage=await check(await getInbox(owner,'?limit=1'),200);
  assert.equal(firstPage.notifications.length,1);
  assert.ok(firstPage.nextCursor);
  const secondPage=await check(await getInbox(owner,'?limit=1&before='+firstPage.nextCursor),200);
  assert.ok(secondPage.notifications[0].sequence<firstPage.notifications[0].sequence);
  await check(await mark(staff,billOnly.id),404,'NOT_FOUND');
  await check(await getInbox(other),403,'FORBIDDEN');
  await check(await mark(other,readyNotice.id,'other'),404,'NOT_FOUND');
  const read=await check(await mark(staff,readyNotice.id),200);
  assert.ok(read.readAt);
  assert.deepEqual(await check(await mark(staff,readyNotice.id),200),read);
  const unread=await check(await getInbox(staff,'?unread=1'),200);
  assert.equal(unread.unreadCount,person.unreadCount-1);
  assert.ok(!unread.notifications.some(x=>x.id===readyNotice.id));
  assert.ok((await check(await getInbox(kds),200)).notifications.some(n=>n.id===readyNotice.id && n.readAt===null));
  const myKitchen=(await check(await send('/api/v1/me',{cookie:kds}),200)).userId;
  await db.prepare("DELETE FROM station_assignments WHERE location_id='restaurant' AND user_id=? AND station_id='kitchen'").bind(myKitchen).run();
  assert.deepEqual((await check(await getSnap(kds),200)).units,[]);
  assert.ok(!(await check(await getInbox(kds),200)).notifications.some(n=>n.type==='order.submitted'));
  const kitchenOrder=kitchenOnly.notifications.find(n=>n.type==='order.submitted');
  await check(await mark(kds,kitchenOrder.id),404,'NOT_FOUND');
  await check(await noticeDetail(kds,kitchenOrder.id),404,'NOT_FOUND');
  await db.prepare("INSERT INTO station_assignments(location_id,station_id,user_id) VALUES ('restaurant','kitchen',?)").bind(myKitchen).run();
  const otherUser=(await check(await send('/api/v1/me',{cookie:other}),200)).userId;
  await db.prepare('DELETE FROM session WHERE user_id=?').bind(otherUser).run();
  await check(await getSnap(other,'other'),401,'UNAUTHENTICATED');
  await check(await getInbox(other,'','other'),401,'UNAUTHENTICATED');
  console.log('PASS: atomic snapshot watermark and catch-up; durable, role-scoped inbox, own acknowledgement and live scope revocation');
  // Start the second synthetic scenario with a clean rate-limit window; no production config is changed.
  await db.prepare('DELETE FROM rate_limit').run();
  const shellOrigin='https://qa.example.test';
  const slot=new Map();
  const storage={
    getItemAsync:async key=>slot.get(key)??null,
    setItemAsync:async (key,value)=>{slot.set(key,value);},
    deleteItemAsync:async key=>{slot.delete(key);},
  };
  let lost=false;
  let kioskPosts=0;
  let orderPosts=0;
  let dropNextOrder=false;
  let dropNextTicket=false;
  const mobileFetch=async (url,options)=>{
    const target=new URL(url);
    assert.equal(target.origin,shellOrigin);
    const headers=new Headers(options.headers);
    // Bridge the production transport into the isolated loopback fixture; not a native TLS test.
    headers.set('origin','http://localhost');
    headers.set('CF-Connecting-IP','192.0.2.50');
    const res=await mf.dispatchFetch('http://localhost'+target.pathname+target.search,{...options,headers});
    if(target.pathname==='/api/v1/tickets' && options.method==='POST'){
      kioskPosts++;
      if(!lost||dropNextTicket){assert.ok(res.ok);lost=true;dropNextTicket=false;throw new Error('Synthetic loss after D1 committed');}
    }
    if(/^\/api\/v1\/tickets\/[^/]+\/orders$/.test(target.pathname) && options.method==='POST'){
      orderPosts++;
      if(orderPosts===1||dropNextOrder){dropNextOrder=false;assert.ok(res.ok);throw new Error('Synthetic loss after D1 committed order');}
    }
    return res;
  };
  const mobile=createClient(shellOrigin,storage,mobileFetch);
  const identity=await mobile.login(identities[1].username,identities[1].password);
  const scope={userId:identity.userId,locationId:'restaurant'};
  const localDir=await mkdtemp('/tmp/kanghan-mobile-recovery-');
  const diskPath=localDir+'/commands.sqlite';
  let sqlite=new DatabaseSync(diskPath);
  const adapter={
    execAsync:async sql=>sqlite.exec(sql),
    runAsync:async (sql,...args)=>{const row=sqlite.prepare(sql).run(...args);return {changes:Number(row.changes)};},
    getFirstAsync:async (sql,...args)=>sqlite.prepare(sql).get(...args)??null,
  };
  const bridge=()=>openQueue(adapter,shellOrigin);
  try{
    const queue=await bridge();
    const request=command('/tickets',scope,randomUUID(),{clientTicketId:randomUUID(),position:'ໂຕະ ທົດສອບ'});
    assert.equal(await queue.prepare(request),true);
    assert.deepEqual(await runCommand(mobile,scope,request,'submit'),{state:'uncertain'});
    sqlite.close();
    sqlite=new DatabaseSync(diskPath);
    const relaunched=createClient(shellOrigin,storage,mobileFetch);
    assert.equal((await relaunched.restore()).userId,scope.userId);
    const recoveredQueue=await bridge();
    assert.equal(await recoveredQueue.read({...scope,userId:'another-user'}),null);
    const pending=await recoveredQueue.read(scope);
    assert.deepEqual(pending,request);
    const recovered=await runCommand(relaunched,scope,pending,'recover');
    assert.equal(recovered.state,'committed');
    assert.equal(recovered.data.id,request.body.clientTicketId);
    assert.equal(kioskPosts,1);
    assert.equal(await recoveredQueue.confirm(pending),true);
    assert.equal(await recoveredQueue.read(scope),null);
    assert.equal((await db.prepare('SELECT count(*) n FROM tickets WHERE id=?').bind(request.body.clientTicketId).first()).n,1);
    console.log('PASS: mobile transport + persistent SQLite slot recover a lost ticket response from real D1, no second POST');
    const catalog=await relaunched.read('/products','GET',{loc:scope.locationId,userId:scope.userId});
    const product=catalog.products.find(x=>x.available===1&&(x.id==='qa-fish'||x.id==='fried-rice'))??catalog.products.find(x=>x.available===1);
    assert.ok(product);
    const ticket=recovered.data.id;
    const {stationName:_preview,...draftProduct}=product;
    const draft=[{product:draftProduct,quantity:1,note:'ບໍ່ເຜັດ'}];
    await recoveredQueue.writeDraft(scope,ticket,[{...draft[0],product}]);
    const order=command(`/tickets/${ticket}/orders`,scope,randomUUID(),{
      catalogVersion:catalog.catalogVersion,items:[{productId:product.id,quantity:1,note:draft[0].note}],
    });
    assert.equal(await recoveredQueue.prepare(order),true);
    assert.deepEqual(await runCommand(relaunched,scope,order,'submit'),{state:'uncertain'});
    sqlite.close();
    sqlite=new DatabaseSync(diskPath);
    const restored=await bridge();
    assert.deepEqual(await restored.readDraft(scope,ticket),draft);
    const savedOrder=await restored.read(scope);
    assert.deepEqual(savedOrder,order);
    const finished=await runCommand(relaunched,scope,savedOrder,'recover');
    assert.equal(finished.state,'committed');
    await restored.confirmCommitted(savedOrder);
    assert.deepEqual(await restored.readDraft(scope,ticket),[]);
    assert.equal(await restored.read(scope),null);
    const after=await relaunched.read(`/tickets/${ticket}`,'GET',{loc:scope.locationId,userId:scope.userId});
    assert.equal(after.portions.length,1);
    assert.equal(orderPosts,1);
    console.log('PASS: dropped order ACK; SQLite draft and command reopen, receipt clears both, one POST and one portion');
    const outbox=await openOutbox(adapter,shellOrigin);
    let tick=100;
    const clock={now:()=>tick,lease:randomUUID,jitter:()=>0};
    const nextTicket=randomUUID();
    const queuedTicket=command('/tickets',scope,randomUUID(),{clientTicketId:nextTicket,position:'ໂຕະຄິວ QA'});
    const queuedOrder=command(`/tickets/${nextTicket}/orders`,scope,randomUUID(),order.body);
    assert.equal(await outbox.enqueue(queuedTicket,tick),true);
    await restored.writeDraft(scope,nextTicket,draft);
    const queuedDraft=await restored.readDraftSnapshot(scope,nextTicket);
    assert.ok(queuedDraft);
    assert.equal(await outbox.enqueue(queuedOrder,tick,queuedTicket.key,queuedDraft.revision),true);
    assert.equal((await drainOne(outbox,relaunched,scope,clock)).outcome.state,'committed');
    dropNextOrder=true;
    assert.equal((await drainOne(outbox,relaunched,scope,clock)).outcome.state,'uncertain');
    assert.equal(await drainOne(outbox,relaunched,scope,clock),null);
    const laterDraft=[{...draft[0],note:'ຄຳສັ່ງໃໝ່'}];
    await restored.writeDraft(scope,nextTicket,laterDraft);
    sqlite.close();
    sqlite=new DatabaseSync(diskPath);
    const outboxAfterRestart=await openOutbox(adapter,shellOrigin);
    tick+=1000;
    const recoveredOrder=await drainOne(outboxAfterRestart,relaunched,scope,clock);
    assert.equal(recoveredOrder.key,queuedOrder.key);
    assert.equal(recoveredOrder.outcome.state,'committed');
    assert.equal(orderPosts,2);
    const queuedDetail=await relaunched.read(`/tickets/${nextTicket}`,'GET',{loc:scope.locationId,userId:scope.userId});
    assert.equal(queuedDetail.portions.length,1);
    assert.deepEqual(await (await bridge()).readDraft(scope,nextTicket),laterDraft);
    assert.equal(await drainOne(outboxAfterRestart,relaunched,scope,clock),null);
    console.log('PASS: multi-command SQLite outbox enforces create-before-order; D1 receipt-first retry completes after SQLite reopen with no duplicate POST and preserves a newer draft');
    const later=await (await bridge()).readDraftSnapshot(scope,nextTicket);
    assert.ok(later);
    const staleOrder=command(`/tickets/${nextTicket}/orders`,scope,randomUUID(),{
      catalogVersion:catalog.catalogVersion+1,items:[{productId:product.id,quantity:1,note:laterDraft[0].note}],
    });
    assert.equal(await outboxAfterRestart.enqueue(staleOrder,tick,undefined,later.revision),true);
    const rejected=await drainOne(outboxAfterRestart,relaunched,scope,clock);
    assert.deepEqual(rejected.outcome,{state:'blocked',code:'PRICE_CHANGED'});
    assert.equal((await outboxAfterRestart.pendingOrders(scope))[0].state,'CONFLICT');
    assert.equal(await drainOne(outboxAfterRestart,relaunched,scope,clock),null);
    assert.equal(await outboxAfterRestart.discardKnownOrderConflict(scope,staleOrder.key),true);
    assert.deepEqual(await (await bridge()).readDraft(scope,nextTicket),laterDraft);
    console.log('PASS: D1 stale catalog rejection enters operator review; no blind retry and no lost draft');
    const currentOrder=command(`/tickets/${nextTicket}/orders`,scope,randomUUID(),{
      catalogVersion:catalog.catalogVersion,items:[{productId:product.id,quantity:1,note:laterDraft[0].note}],
    });
    assert.equal(await outboxAfterRestart.enqueue(currentOrder,tick,undefined,later.revision),true);
    const postsBeforeHeldOrder=orderPosts;
    dropNextOrder=true;
    assert.equal((await drainOne(outboxAfterRestart,relaunched,scope,clock)).outcome.state,'uncertain');
    tick+=1000;
    const heldAttempt=await outboxAfterRestart.claim(scope,tick,randomUUID());
    assert.equal(heldAttempt.job.key,currentOrder.key);
    assert.equal(await outboxAfterRestart.finish(heldAttempt,{state:'quarantined',code:'FORBIDDEN'},tick,0),true);
    assert.deepEqual(await outboxAfterRestart.recoverHeldOrder(scope,currentOrder.key,relaunched,clock.now),
      {state:'accepted',route:currentOrder.route});
    assert.equal(orderPosts,postsBeforeHeldOrder+1);
    assert.deepEqual(await (await bridge()).readDraft(scope,nextTicket),[]);
    assert.equal((await relaunched.read(`/tickets/${nextTicket}`,'GET',{loc:scope.locationId,userId:scope.userId})).portions.length,2);
    console.log('PASS: held order recovered from actual D1 receipt by read only; no extra POST and matching draft cleared');
    const localId=randomUUID();
    const duplicate=command('/tickets',scope,randomUUID(),{clientTicketId:localId,position:request.body.position,guestCount:4,note:'ບ່ອນນັ່ງຂ້າງນອກ QA'});
    const child=command(`/tickets/${localId}/orders`,scope,randomUUID(),order.body);
    assert.equal(await outboxAfterRestart.enqueue(duplicate,tick),true);
    await (await bridge()).writeDraft(scope,localId,draft);
    const offlineDraft=await (await bridge()).readDraftSnapshot(scope,localId);
    assert.equal(await outboxAfterRestart.enqueue(child,tick,undefined,offlineDraft.revision),true);
    const beforeDuplicate=kioskPosts;
    assert.equal((await outboxAfterRestart.pendingTickets(scope))[0].id,localId);
    assert.equal((await outboxAfterRestart.pendingTickets({...scope,userId:'qa-other'})).length,0);
    assert.equal((await drainOne(outboxAfterRestart,relaunched,scope,clock)).outcome.code,'DUPLICATE_POSITION');
    assert.equal(await drainOne(outboxAfterRestart,relaunched,scope,clock),null);
    assert.equal(kioskPosts,beforeDuplicate+1);
    sqlite.close();
    sqlite=new DatabaseSync(diskPath);
    const duplicateReopened=await openOutbox(adapter,shellOrigin);
    assert.equal((await duplicateReopened.pendingTickets(scope))[0].error,'DUPLICATE_POSITION');
    assert.deepEqual(await (await bridge()).readDraft(scope,localId),draft);
    assert.equal(await duplicateReopened.confirmDuplicateTicket({...scope,userId:'qa-other'},duplicate.key,randomUUID(),tick),false);
    assert.equal(await duplicateReopened.confirmDuplicateTicket(scope,duplicate.key,duplicate.key,tick),false);
    const consentKey=randomUUID();
    assert.equal(await duplicateReopened.confirmDuplicateTicket(scope,duplicate.key,consentKey,tick),true);
    assert.equal(await duplicateReopened.confirmDuplicateTicket(scope,duplicate.key,randomUUID(),tick),false);
    const opened=await drainOne(duplicateReopened,relaunched,scope,clock);
    assert.equal(opened.key,consentKey);
    assert.equal(opened.outcome.state,'committed');
    assert.equal(opened.outcome.data.id,localId);
    const duplicateExtras=await relaunched.read(`/tickets/${localId}`,'GET',{loc:scope.locationId,userId:scope.userId});
    assert.equal(duplicateExtras.guestCount,4);
    assert.equal(duplicateExtras.note,'ບ່ອນນັ່ງຂ້າງນອກ QA');
    assert.equal((await relaunched.read('/tickets','GET',{loc:scope.locationId,userId:scope.userId,query:{view:'ALL'}}))
      .tickets.find(t=>t.id===localId).guestCount,4);
    assert.deepEqual(await duplicateReopened.pendingTickets(scope),[]);
    assert.equal((await drainOne(duplicateReopened,relaunched,scope,clock)).key,child.key);
    assert.equal(await drainOne(duplicateReopened,relaunched,scope,clock),null);
    assert.deepEqual(await (await bridge()).readDraft(scope,localId),[]);
    assert.equal((await relaunched.read(`/tickets/${localId}`,'GET',{loc:scope.locationId,userId:scope.userId})).portions.length,1);
    assert.equal((await db.prepare('SELECT count(*) n FROM tickets WHERE id=?').bind(localId).first()).n,1);
    console.log('PASS: local ticket UUID and draft survive restart, D1 duplicate requires explicit confirmation, child order sends after the confirmed ticket');
    const readDay=()=>relaunched.read('/business-days/current','GET',{loc:scope.locationId,userId:scope.userId});
    assert.deepEqual(await readDay(),{day:{id:day.id,date:day.date}});
    await check(await send('/api/v1/business-days/current',{cookie:kds}),403,'FORBIDDEN');
    await check(await send('/api/v1/business-days/current',{cookie:staff,loc:'other'}),403,'FORBIDDEN');

    // Inject a lost create acknowledgement before the day boundary, plus two genuinely unsent intents.
    const lostDayTicket=command('/tickets',scope,randomUUID(),{clientTicketId:randomUUID(),position:'QA lost before close',expectedBusinessDayId:day.id});
    assert.equal(await duplicateReopened.enqueue(lostDayTicket,tick),true);
    dropNextTicket=true;
    assert.equal((await drainOne(duplicateReopened,relaunched,scope,clock)).outcome.state,'uncertain');
    const unsent=(name)=>command('/tickets',scope,randomUUID(),{clientTicketId:randomUUID(),position:name,expectedBusinessDayId:day.id});
    const duringClosed=unsent('QA while closed'), afterRollover=unsent('QA after rollover');
    for(const intent of [duringClosed,afterRollover]){
      const id=intent.body.clientTicketId;
      assert.equal(await duplicateReopened.enqueue(intent,tick),true);
      await (await bridge()).writeDraft(scope,id,draft);
      const snapshot=await (await bridge()).readDraftSnapshot(scope,id);
      assert.equal(await duplicateReopened.enqueue(command(`/tickets/${id}/orders`,scope,randomUUID(),order.body),tick,undefined,snapshot.revision),true);
    }
    // Direct fixture turn only; not asserting that production daily close is implemented.
    await db.prepare("UPDATE business_days SET status='CLOSED' WHERE location_id='restaurant' AND id=?").bind(day.id).run();
    assert.deepEqual(await readDay(),{day:null});
    assert.deepEqual((await drainOne(duplicateReopened,relaunched,scope,clock)).outcome,{state:'blocked',code:'DAY_CLOSED'});
    const day2={id:randomUUID(),date:'2099-01-01'};
    await db.prepare("INSERT INTO business_days SELECT location_id,?,?,opened_at,opened_by,opening_float_lak,'OPEN' FROM business_days WHERE location_id='restaurant' AND id=?").bind(day2.id,day2.date,day.id).run();
    assert.deepEqual(await readDay(),{day:day2});
    const beforeLookup=kioskPosts;
    tick+=1000;
    const recoveredOldDay=await drainOne(duplicateReopened,relaunched,scope,clock);
    assert.equal(recoveredOldDay.key,lostDayTicket.key);
    assert.equal(recoveredOldDay.outcome.data.businessDayId,day.id);
    assert.equal(kioskPosts,beforeLookup);
    assert.deepEqual((await drainOne(duplicateReopened,relaunched,scope,clock)).outcome,{state:'blocked',code:'BUSINESS_DAY_CHANGED'});
    assert.equal(await drainOne(duplicateReopened,relaunched,scope,clock),null);
    assert.deepEqual(await duplicateReopened.pendingTickets(scope).then(list=>list.map(row=>row.error)),['DAY_CLOSED','BUSINESS_DAY_CHANGED']);
    for(const intent of [duringClosed,afterRollover]){
      const id=intent.body.clientTicketId;
      assert.equal((await db.prepare('SELECT count(*) n FROM tickets WHERE id=?').bind(id).first()).n,0);
      assert.deepEqual(await (await bridge()).readDraft(scope,id),draft);
      assert.equal(await duplicateReopened.replanTicketDay({...scope,userId:'other'},intent.key,randomUUID(),day2.id,tick),false);
      assert.equal(await duplicateReopened.replanTicketDay(scope,intent.key,intent.key,day2.id,tick),false);
      const reviewed=randomUUID();
      assert.equal(await duplicateReopened.replanTicketDay(scope,intent.key,reviewed,day2.id,tick),true);
      const done=await drainOne(duplicateReopened,relaunched,scope,clock);
      assert.equal(done.key,reviewed);
      assert.equal(done.outcome.data.businessDayId,day2.id);
      assert.equal((await drainOne(duplicateReopened,relaunched,scope,clock)).outcome.state,'committed');
      assert.deepEqual(await (await bridge()).readDraft(scope,id),[]);
      assert.equal((await relaunched.read(`/tickets/${id}`,'GET',{loc:scope.locationId,userId:scope.userId})).portions.length,1);
    }
    assert.equal(await drainOne(duplicateReopened,relaunched,scope,clock),null);
    console.log('PASS: day lookup protected; old-day lost ACK recovered; closed or moved day stops child until fresh review then dispatches once');
    let readyPosts=0;
    const kdsStorage=new Map();
    const ownerMobile=createClient(shellOrigin,{
      getItemAsync:async key=>kdsStorage.get(key)??null,
      setItemAsync:async (key,v)=>{kdsStorage.set(key,v);},deleteItemAsync:async key=>{kdsStorage.delete(key);},
    },async (url,req)=>{
      const r=await mobileFetch(url,req);
      if(new URL(url).pathname.endsWith('/ready')&&req.method==='POST'){
        readyPosts++;
        if(readyPosts===1){assert.ok(r.ok);throw new Error('Synthetic production ACK loss');}
      }
      return r;
    });
    const ownerIdentity=await ownerMobile.login(identities[0].username,identities[0].password);
    const ownerScope={userId:ownerIdentity.userId,locationId:'restaurant'};
    const newDetail=await ownerMobile.read(`/tickets/${afterRollover.body.clientTicketId}`,'GET',{loc:ownerScope.locationId,userId:ownerScope.userId});
    const unit=newDetail.portions[0];
    const queueStart=command(`/production/units/${unit.unitId}/start`,ownerScope,randomUUID(),{expectedVersion:unit.version});
    assert.equal(await duplicateReopened.enqueue(queueStart,tick),true);
    assert.equal(await duplicateReopened.enqueue({...queueStart,key:randomUUID()},tick),false);
    assert.equal((await duplicateReopened.pendingUnits(ownerScope))[0].action,'start');
    assert.deepEqual(await duplicateReopened.pendingUnits(scope),[]);
    assert.equal((await db.prepare('SELECT status FROM production_units WHERE id=?').bind(unit.unitId).first()).status,'PENDING');
    const started=await drainOne(duplicateReopened,ownerMobile,ownerScope,clock);
    assert.equal(started.outcome.data.status,'PREPARING');
    const queuedReady=command(`/production/units/${unit.unitId}/ready`,ownerScope,randomUUID(),{expectedVersion:started.outcome.data.version});
    assert.equal(await duplicateReopened.enqueue(queuedReady,tick),true);
    assert.equal((await drainOne(duplicateReopened,ownerMobile,ownerScope,clock)).outcome.state,'uncertain');
    assert.equal(await duplicateReopened.dismissKnownUnitConflict(ownerScope,queuedReady.key),false);
    sqlite.close();
    sqlite=new DatabaseSync(diskPath);
    const kdsReopened=await openOutbox(adapter,shellOrigin);
    tick+=1000;
    assert.equal((await drainOne(kdsReopened,ownerMobile,ownerScope,clock)).outcome.data.status,'READY');
    assert.deepEqual(await kdsReopened.pendingUnits(ownerScope),[]);
    assert.equal(readyPosts,1);
    assert.equal((await db.prepare("SELECT count(*) n FROM production_events WHERE unit_id=? AND next_status='READY'").bind(unit.unitId).first()).n,1);
    const stale=command(`/production/units/${unit.unitId}/start`,ownerScope,randomUUID(),{expectedVersion:unit.version});
    assert.equal(await kdsReopened.enqueue(stale,tick),true);
    assert.deepEqual((await drainOne(kdsReopened,ownerMobile,ownerScope,clock)).outcome,{state:'blocked',code:'STATE_CONFLICT'});
    assert.equal(await kdsReopened.dismissKnownUnitConflict(scope,stale.key),false);
    assert.equal(await kdsReopened.dismissKnownUnitConflict(ownerScope,stale.key),true);
    const closedDetail=await ownerMobile.read(`/tickets/${localId}`,'GET',{loc:ownerScope.locationId,userId:ownerScope.userId});
    const closedUnit=closedDetail.portions[0];
    assert.equal(await kdsReopened.enqueue(command(`/production/units/${closedUnit.unitId}/start`,ownerScope,randomUUID(),{expectedVersion:closedUnit.version}),tick),true);
    assert.deepEqual((await drainOne(kdsReopened,ownerMobile,ownerScope,clock)).outcome,{state:'blocked',code:'STATE_CONFLICT'});
    console.log('PASS: per-portion queue pending until ACK, same-version concurrency protection, SQLite reopen with one Ready event, and closed-day replay rejected');







  }finally{
    sqlite.close();
    await rm(localDir,{recursive:true,force:true});
  }
  const stations=(cookie,loc='restaurant')=>send('/api/v1/stations',{cookie,loc});
  const ownerStationsPage=await check(await stations(owner),200);
  assert.deepEqual((await check(await stations(kds),200)).stations.map(x=>x.id),['kitchen']);
  await check(await stations(staff,'other'),403,'FORBIDDEN');
  const stationFixture={id:'qa-cafe-next',code:'qa-cafe-next',name:'ຄາເຟທົດສອບ',active:true,reason:'QA prepare a temporary station',
    expectedCatalogVersion:ownerStationsPage.catalogVersion};
  await check(await post('/stations',staff,stationFixture),403,'FORBIDDEN');
  await check(await post('/stations',kds,stationFixture),403,'FORBIDDEN');
  const stationWriteKey=randomUUID();
  const createdStation=await check(await post('/stations',owner,stationFixture,stationWriteKey),201);
  assert.deepEqual(await check(await post('/stations',owner,stationFixture,stationWriteKey),201),createdStation);
  await check(await post('/stations',owner,{...stationFixture,id:'qa-stale-next',code:'qa-stale-next'}),409,'CATALOG_CONFLICT');
  assert.ok(!(await check(await stations(kds),200)).stations.some(x=>x.id===stationFixture.id));
  const patchStation=async(cookie,body,loc='restaurant')=>send('/api/v1/stations/'+stationFixture.id,
    {cookie,loc,method:'PATCH',body,key:randomUUID()});
  const disable={active:false,name:'ຄາເຟ ປິດຊົ່ວຄາວ',reason:'QA maintenance',expectedCatalogVersion:createdStation.catalogVersion};
  await check(await patchStation(staff,disable),403,'FORBIDDEN');
  await check(await patchStation(owner,disable,'other'),403,'FORBIDDEN');
  const disabledStation=await check(await patchStation(owner,disable),200);
  assert.equal(disabledStation.active,false);
  assert.equal(disabledStation.catalogVersion,createdStation.catalogVersion+1);
  await check(await patchStation(owner,disable),409,'CATALOG_CONFLICT');
  assert.ok((await check(await stations(owner),200)).stations.some(x=>x.id===stationFixture.id&&!x.active));
  assert.ok(!(await check(await stations(staff),200)).stations.some(x=>x.id===stationFixture.id));
  const stationAudit=await db.prepare("SELECT before_json,after_json,reason FROM audit_logs WHERE action='station.update' AND entity_id=?").bind(stationFixture.id).first();
  assert.equal(stationAudit.reason,disable.reason);
  assert.equal(JSON.parse(stationAudit.before_json).active,true);
  assert.equal(JSON.parse(stationAudit.after_json).active,false);
  const catalogEvents=await replay(staff);
  assert.ok(catalogEvents.events.some(e=>e.type==='catalog.changed'&&e.entityId===stationFixture.id));
  console.log('PASS: owner station administration, scoped lists, stale/replay protection, audit and catalog invalidation');
  const catApi=(cookie,loc='restaurant')=>send('/api/v1/categories',{cookie,loc});
  const adminProducts=(cookie)=>send('/api/v1/catalog/products',{cookie});
  const versionOf=async()=> (await check(await catApi(owner),200)).catalogVersion;
  const createProduct=(body,key=randomUUID(),cookie=owner)=>post('/products',cookie,body,key);
  const catalogPatch=(path,body,key=randomUUID(),cookie=owner)=>send('/api/v1'+path,{cookie,method:'PATCH',key,body});
  const fixtureCategory={id:'qa-menu',name:'ເມນູທົດສອບ',defaultStationId:'kitchen',sortOrder:7,
    reason:'QA create menu category',expectedCatalogVersion:await versionOf()};
  await check(await post('/categories',staff,fixtureCategory),403,'FORBIDDEN');
  await check(await catApi(staff,'other'),403,'FORBIDDEN');
  const qaCat=await check(await post('/categories',owner,fixtureCategory),201);
  assert.equal(qaCat.catalogVersion,fixtureCategory.expectedCatalogVersion+1);
  assert.ok((await check(await catApi(kds),200)).categories.some(c=>c.id===qaCat.id));
  assert.ok(!(await check(await catApi(kds),200)).categories.some(c=>c.id==='drinks'));
  await check(await adminProducts(staff),403,'FORBIDDEN');

  const baseProduct={id:'qa-catalog-fish',categoryId:qaCat.id,name:'QA ປາທອດ',priceLak:95000,
    primaryStationId:null,fallbackStationIds:['bar'],reason:'QA build menu',expectedCatalogVersion:await versionOf()};
  await check(await createProduct(baseProduct,randomUUID(),staff),403,'FORBIDDEN');
  await check(await createProduct({...baseProduct,priceLak:95.5}),400,'INVALID_INPUT');
  await check(await createProduct({...baseProduct,fallbackStationIds:['bar','bar']}),400,'INVALID_INPUT');
  await check(await createProduct({...baseProduct,fallbackStationIds:['kitchen']}),422,'ROUTE_UNAVAILABLE');
  await check(await createProduct({...baseProduct,fallbackStationIds:['qa-cafe-next']}),422,'ROUTE_UNAVAILABLE');
  await check(await createProduct({...baseProduct,primaryStationId:'does-not-exist'}),422,'ROUTE_UNAVAILABLE');
  const fishKey=randomUUID();
  const fish=await check(await createProduct(baseProduct,fishKey),201);
  assert.deepEqual(await check(await createProduct(baseProduct,fishKey),201),fish);
  assert.equal(fish.catalogVersion,baseProduct.expectedCatalogVersion+2);
  assert.equal(await versionOf(),fish.catalogVersion);
  const activeCafe=await check(await patchStation(owner,{...disable,active:true,expectedCatalogVersion:await versionOf()}),200);
  const beer=await check(await createProduct({...baseProduct,id:'qa-catalog-beer',name:'QA ເບຍ',priceLak:25000,
    primaryStationId:'bar',fallbackStationIds:[],expectedCatalogVersion:activeCafe.catalogVersion}),201);
  const coffee=await check(await createProduct({...baseProduct,id:'qa-catalog-coffee',name:'QA ກາເຟ',priceLak:25000,
    primaryStationId:stationFixture.id,fallbackStationIds:[],expectedCatalogVersion:beer.catalogVersion}),201);
  const menuTicket=await check(await post('/tickets',staff,{clientTicketId:randomUUID(),position:'QA catalog route'}),201);
  const menuOrder='/tickets/'+menuTicket.id+'/orders';
  const orderFromCatalog=(items,catalogVersion)=>post(menuOrder,staff,{catalogVersion,items});
  const three=[{productId:fish.id,quantity:1},{productId:beer.id,quantity:2},{productId:coffee.id,quantity:1}];
  const firstMenuSale=await check(await orderFromCatalog(three,coffee.catalogVersion),201);
  assert.deepEqual(firstMenuSale.items.map(i=>i.stationId),['kitchen','bar',stationFixture.id]);
  assert.equal(firstMenuSale.totalLak,170000);
  await check(await catalogPatch('/categories/'+qaCat.id,{archive:true,reason:'archive in-use category',
    expectedCatalogVersion:await versionOf()}),422,'CATEGORY_IN_USE');
  await check(await catalogPatch('/categories/'+qaCat.id,{name:'QA new name',defaultStationId:'bar',sortOrder:8,reason:'primary conflicts with fallback',
    expectedCatalogVersion:await versionOf()}),422,'ROUTE_UNAVAILABLE');
  const {id:_id,...editFish}=baseProduct;
  const updatedFish=await check(await catalogPatch('/products/'+fish.id,{...editFish,name:'QA ປາທອດໃໝ່',priceLak:99000,
    fallbackStationIds:[stationFixture.id,'bar'],expectedCatalogVersion:await versionOf()}),200);
  assert.equal(updatedFish.catalogVersion,await versionOf());
  await check(await orderFromCatalog([three[0]],coffee.catalogVersion),409,'PRICE_CHANGED');
  const oldPortion=await db.prepare('SELECT name_snapshot,unit_price_lak,station_snapshot FROM order_items WHERE batch_id=? AND product_id=?')
    .bind(firstMenuSale.batchId,fish.id).first();
  assert.deepEqual(oldPortion,{name_snapshot:baseProduct.name,unit_price_lak:95000,station_snapshot:'kitchen'});
  const disableKitchen=await check(await send('/api/v1/stations/kitchen',{method:'PATCH',cookie:owner,key:randomUUID(),
    body:{name:'QA kitchen temporarily offline',active:false,reason:'QA fallback',expectedCatalogVersion:await versionOf()}}),200);
  const fallbackSale=await check(await orderFromCatalog([three[0]],disableKitchen.catalogVersion),201);
  assert.equal(fallbackSale.items[0].stationId,stationFixture.id);
  assert.equal(fallbackSale.totalLak,99000);
  const shownFallback=(await check(await send('/api/v1/products',{cookie:staff}),200)).products.find(p=>p.id===fish.id);
  assert.equal(shownFallback.stationName,activeCafe.name);
  const switchedOff=await check(await patchStation(owner,{...disable,expectedCatalogVersion:await versionOf()}),200);
  if(Date.now()%60000>58500)await new Promise(resolve=>setTimeout(resolve,1600));
  const shownUnavailable=(await check(await send('/api/v1/products',{cookie:staff}),200)).products.find(p=>p.id===coffee.id);
  assert.equal(shownUnavailable.stationName,null);
  const beforeRouteFailure=await check(await send('/api/v1/tickets/'+menuTicket.id,{cookie:owner}),200);
  assert.ok(beforeRouteFailure.portions.every(p=>p.stationName&&Date.parse(p.submittedAt)>0));
  assert.equal(new Set(beforeRouteFailure.portions.map(x=>x.batchId)).size,2);
  const failedRouteKey=randomUUID();
  await check(await post(menuOrder,staff,{items:[three[1],three[2]],catalogVersion:switchedOff.catalogVersion},failedRouteKey),422,'ROUTE_UNAVAILABLE');
  await check(await orderFromCatalog([three[2]],switchedOff.catalogVersion),422,'ROUTE_UNAVAILABLE');
  const afterRouteFailure=await check(await send('/api/v1/tickets/'+menuTicket.id,{cookie:owner}),200);
  assert.deepEqual(afterRouteFailure,beforeRouteFailure);
  assert.equal(await db.prepare('SELECT command_id FROM command_receipts WHERE command_id=?').bind(failedRouteKey).first(),null);
  const routeAlerts=await db.prepare('SELECT id FROM route_alerts WHERE location_id=? AND product_id=?').bind('restaurant',coffee.id).all();
  assert.equal(routeAlerts.results.length,1);
  const alertId=routeAlerts.results[0].id;
  assert.ok((await check(await getInbox(owner),200)).notifications.some(n=>n.id===alertId&&n.type==='routing.unavailable'));
  assert.ok((await check(await getInbox(staff),200)).notifications.every(n=>n.id!==alertId));
  const alertDetail=await check(await noticeDetail(owner,alertId),200);
  assert.equal(alertDetail.affectedProduct,coffee.name);
  assert.deepEqual(alertDetail.tickets.map(t=>t.ticketId),[menuTicket.id]);
  await check(await noticeDetail(staff,alertId),404,'NOT_FOUND');
  await check(await noticeDetail(kds,alertId),404,'NOT_FOUND');
  const escalationSeq=(await db.prepare('SELECT sequence FROM outbox_events WHERE id=?').bind(alertId).first()).sequence;
  assert.ok((await check(await send('/api/v1/sync/events?after='+(escalationSeq-1),{cookie:owner}),200)).events.some(x=>x.eventId===alertId));
  assert.ok((await check(await send('/api/v1/sync/events?after='+(escalationSeq-1),{cookie:staff}),200)).events.every(x=>x.eventId!==alertId));
  console.log('PASS: denied mixed order changes no units/bill/receipt; rapid retry coalesces an Owner-only no-route notice');

  const secondFallback=await check(await orderFromCatalog([three[0]],switchedOff.catalogVersion),201);
  assert.equal(secondFallback.items[0].stationId,'bar');
  const archivedFish=await check(await catalogPatch('/products/'+fish.id,{archive:true,reason:'QA archive product',
    expectedCatalogVersion:await versionOf()}),200);
  assert.ok(archivedFish.archivedAt);
  await check(await orderFromCatalog([three[0]],archivedFish.catalogVersion),422,'PRODUCT_UNAVAILABLE');
  assert.ok(!(await check(await send('/api/v1/products?search=QA',{cookie:staff}),200)).products.some(p=>p.id===fish.id));
  const catalogAdminPage=await check(await adminProducts(owner),200);
  assert.deepEqual(catalogAdminPage.products.find(p=>p.id===fish.id).fallbackStationIds,[stationFixture.id,'bar']);
  for(const item of [beer,coffee]){
    await check(await catalogPatch('/products/'+item.id,{archive:true,reason:'QA finish archive',expectedCatalogVersion:await versionOf()}),200);
  }
  const categoryArchive=await check(await catalogPatch('/categories/'+qaCat.id,{archive:true,reason:'QA archive empty active category',
    expectedCatalogVersion:await versionOf()}),200);
  assert.ok(categoryArchive.archivedAt);
  assert.ok(!(await check(await catApi(staff),200)).categories.some(c=>c.id===qaCat.id));
  assert.equal((await db.prepare('SELECT count(*) n FROM order_items WHERE product_id=?').bind(fish.id).first()).n,3);
  console.log('PASS: catalog routes three ways, version/audit keeps history, explicit ordered fallback, archive blocks ordering without deleting sales');

  await db.batch([
    db.prepare("DELETE FROM user_roles WHERE location_id='restaurant' AND user_id=? AND role='STAFF'").bind(managed.id),
    db.prepare("INSERT INTO user_roles(location_id,user_id,role) VALUES('restaurant',?,'PRODUCTION')").bind(managed.id),
    db.prepare("INSERT INTO station_assignments(location_id,user_id,station_id) VALUES('restaurant',?,'bar')").bind(managed.id),
  ]);
  await db.batch([
    db.prepare("DELETE FROM routing_rules WHERE location_id='restaurant' AND product_id='rice'"),
    db.prepare("UPDATE stations SET active=1 WHERE location_id='restaurant' AND id IN ('bar','kitchen')"),
  ]);
  const rerouteTicket=await check(await post('/tickets',owner,{clientTicketId:randomUUID(),position:'QA move pending'}),201);
  const rerouteOrder=await check(await post(`/tickets/${rerouteTicket.id}/orders`,owner,
    {catalogVersion:await versionOf(),items:[{productId:'rice',quantity:2}]}),201);
  const [rerouteUnit,raceUnit]=rerouteOrder.items[0].unitIds;
  const reroutePath=id=>`/production/units/${id}/reroute`;
  const options=(id,cookie=owner)=>send('/api/v1'+reroutePath(id)+'-options',{cookie});
  const transfer={targetStation:'bar',expectedVersion:1,reason:'QA work temporarily moved'};
  const priorBilling=(await check(await send('/api/v1/tickets/'+rerouteTicket.id,{cookie:owner}),200)).itemSubtotalLak;
  await check(await options(rerouteUnit,staff),403,'FORBIDDEN');
  await check(await post(reroutePath(rerouteUnit),kds,transfer),403,'FORBIDDEN');
  await check(await post(reroutePath(rerouteUnit),owner,transfer,randomUUID(),{loc:'other'}),403,'FORBIDDEN');
  assert.deepEqual((await check(await options(rerouteUnit),200)).stations,[]);
  await check(await post(reroutePath(rerouteUnit),owner,transfer),409,'ROUTE_UNAVAILABLE');
  await db.prepare("INSERT INTO routing_rules(location_id,product_id,station_id,priority) VALUES('restaurant','rice','bar',1)").run();
  assert.deepEqual((await check(await options(rerouteUnit),200)).stations.map(x=>x.id),['bar']);
  await check(await post(reroutePath(rerouteUnit),owner,{...transfer,reason:' '}),400,'INVALID_INPUT');
  const noticeBefore=await db.prepare("SELECT MAX(sequence) AS n FROM outbox_events WHERE location_id='restaurant'").first();
  const laborKey=randomUUID();
  await db.prepare("CREATE TRIGGER qa_abort_reroute BEFORE INSERT ON outbox_events WHEN new.event_type='production.rerouted' BEGIN SELECT RAISE(ABORT,'qa_injected'); END").run();
  await check(await post(reroutePath(rerouteUnit),owner,transfer,laborKey),503,'DEPENDENCY_UNAVAILABLE');
  await db.prepare('DROP TRIGGER qa_abort_reroute').run();
  assert.equal((await check(await options(rerouteUnit),200)).stationId,'kitchen');
  const [moveA,moveB]=await Promise.all([post(reroutePath(rerouteUnit),owner,transfer,laborKey),post(reroutePath(rerouteUnit),owner,transfer,laborKey)]
    .map(async response=>check(await response,200)));
  assert.deepEqual(moveA,moveB);
  assert.deepEqual(moveA,{id:rerouteUnit,stationId:'bar',fromStationId:'kitchen',status:'PENDING',version:2});
  const left=await check(await send('/api/v1/stations/kitchen/tasks',{cookie:kds}),200);
  const arrived=await check(await send('/api/v1/stations/bar/tasks',{cookie:reenabled}),200);
  assert.ok(!left.units.some(x=>x.id===rerouteUnit) && arrived.units.some(x=>x.id===rerouteUnit));
  assert.equal((await check(await send('/api/v1/tickets/'+rerouteTicket.id,{cookie:owner}),200)).itemSubtotalLak,priorBilling);
  assert.equal((await db.prepare('SELECT station_snapshot FROM order_items WHERE id=?').bind(rerouteOrder.items[0].id).first()).station_snapshot,'kitchen');
  const event=await db.prepare("SELECT id FROM outbox_events WHERE correlation_id=? AND event_type='production.rerouted'").bind(laborKey).first();
  for(const cookie of [owner,kds,reenabled]){
    assert.ok((await check(await send('/api/v1/notifications',{cookie}),200)).notifications.some(n=>n.id===event.id));
    const frame=await check(await send('/api/v1/sync/events?after='+noticeBefore.n,{cookie}),200);
    assert.ok(frame.events.some(e=>e.eventId===event.id&&e.type==='production.rerouted'));
  }
  assert.ok(!(await check(await send('/api/v1/sync/events?after='+noticeBefore.n,{cookie:staff}),200)).events.some(e=>e.eventId===event.id));
  const originalEvent=await db.prepare("SELECT id,sequence FROM outbox_events WHERE entity_id=? AND event_type='order.submitted'")
    .bind(rerouteOrder.batchId).first();
  assert.ok((await check(await send('/api/v1/notifications',{cookie:kds}),200)).notifications.some(n=>n.id===originalEvent.id));
  const barHistory=await check(await send('/api/v1/sync/events?after='+(originalEvent.sequence-1),{cookie:reenabled}),200);
  assert.ok(!barHistory.events.some(e=>e.eventId===originalEvent.id));
  const resultRace=await Promise.all([post(reroutePath(raceUnit),owner,transfer),post(`/production/units/${raceUnit}/start`,kds,{expectedVersion:1})]);
  const statuses=resultRace.map(x=>x.status).sort();
  assert.ok(statuses[0]===200&&[403,409].includes(statuses[1]),statuses.join(','));
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM production_events WHERE unit_id=?').bind(raceUnit).first()).n,1);
  const groupA=await check(await post('/tickets',owner,{clientTicketId:randomUUID(),position:'QA inbox ໂຕະ A'}),201);
  const groupB=await check(await post('/tickets',owner,{clientTicketId:randomUUID(),position:'QA inbox ໂຕະ B'}),201);
  const bulkTargets=[];
  for(const ticket of [groupA,groupB]){
    const batch=await check(await post(`/tickets/${ticket.id}/orders`,staff,{catalogVersion:await versionOf(),items:[{productId:'rice',quantity:1}]}),201);
    bulkTargets.push({id:batch.items[0].unitIds[0],expectedVersion:1});
  }
  await check(await post('/production/units/bulk',kds,{action:'START',units:bulkTargets}),200);
  const groupKey=randomUUID();
  await check(await post('/production/units/bulk',kds,{action:'READY',units:bulkTargets.map(x=>({...x,expectedVersion:2}))},groupKey),200);
  const groupEvent=await db.prepare("SELECT id FROM outbox_events WHERE correlation_id=? AND event_type='production.ready'").bind(groupKey).first();
  const readyGroup=await check(await noticeDetail(staff,groupEvent.id),200);
  assert.deepEqual(new Set(readyGroup.tickets.map(x=>x.ticketId)),new Set([groupA.id,groupB.id]));
  assert.deepEqual(new Set(readyGroup.tickets.map(x=>x.position)),new Set([groupA.position,groupB.position]));
  const kdsGroup=await check(await noticeDetail(kds,groupEvent.id),200);
  assert.ok(kdsGroup.tickets.every(x=>x.ticketId===null&&x.stationNames.length===1));
  assert.equal((await check(await getInbox(staff),200)).notifications.filter(n=>n.id===groupEvent.id).length,1);
  console.log('PASS: inbox Ready detail reflects current ticket position; grouped Ready links all tickets once, Production details remain non-financial');
  console.log('PASS: pending-only reroute, guard against Start race, configured active location route, atomic rollback, both stations notified, no new charge or changed original destination');
  const deviceOwnerBody={installationId:randomUUID(),platform:'android',locale:'lo',token:'ExpoPushToken['+randomUUID()+']'};
  const deviceStaffBody={...deviceOwnerBody,installationId:randomUUID(),token:'ExpoPushToken['+randomUUID()+']'};
  const ownerDevice=await check(await deviceReq(owner,deviceOwnerBody),201);
  const staffDevice=await check(await deviceReq(staff,deviceStaffBody),201);
  const injectReady=async(id,time)=>db.prepare(`INSERT INTO outbox_events(id,location_id,event_type,entity_id,entity_version,correlation_id,payload_json,created_at)
    VALUES(?,'restaurant','production.ready',?,1,?,'{}',?)`).bind(id,randomUUID(),randomUUID(),new Date(time).toISOString()).run();
  const dispatcher=async(mode,now)=>{
    const res=await send('/test-push-dispatch',{method:'POST',body:{mode,now}});
    assert.equal(res.status,200);
    return (await res.json()).calls;
  };
  const firstPushEvent=randomUUID(), pushClock=Date.now();
  await injectReady(firstPushEvent,pushClock);
  const queuedPush=()=>db.prepare('SELECT state,attempts,device_id,provider_ticket,failure_code FROM push_delivery_jobs WHERE event_id=? ORDER BY device_id')
    .bind(firstPushEvent).all();
  assert.equal((await queuedPush()).results.length,2);
  const withPushQueue=await check(await ops(),200);
  assert.equal(withPushQueue.queuedPush,2);
  assert.ok(withPushQueue.oldestQueuedPush<=pushClock);
  assert.deepEqual(await dispatcher('disabled',pushClock),[]);
  assert.ok((await queuedPush()).results.every(j=>j.state==='QUEUED'&&j.attempts===0));
  const concurrent=await Promise.all([dispatcher('retry',pushClock),dispatcher('retry',pushClock)]);
  assert.equal(concurrent.flat().filter(x=>x==='send').length,2);
  assert.ok((await queuedPush()).results.every(j=>j.state==='QUEUED'&&j.attempts===1&&j.failure_code==='retry'));
  assert.deepEqual(await dispatcher('success',pushClock+1000),[]);
  const retried=pushClock+31000;
  assert.deepEqual(await dispatcher('success',retried),['send','send']);
  assert.ok((await queuedPush()).results.every(j=>j.state==='ACCEPTED'&&j.attempts===2&&j.provider_ticket));
  const ownerRotated=await check(await deviceReq(owner,{...deviceOwnerBody,token:'ExpoPushToken['+randomUUID()+']'}),201);
  assert.equal(ownerRotated.version,2);
  assert.deepEqual(await dispatcher('invalid',retried+900001),['receipt']);
  const donePush=(await queuedPush()).results;
  assert.equal(donePush.find(j=>j.device_id===ownerDevice.id).failure_code,'scope-or-device-changed');
  assert.equal(donePush.find(j=>j.device_id===staffDevice.id).failure_code,'invalid-token');
  const ownerRow=await db.prepare('SELECT provider_invalid,token_cipher FROM push_devices WHERE id=?').bind(ownerDevice.id).first();
  const staffRow=await db.prepare('SELECT provider_invalid,token_cipher FROM push_devices WHERE id=?').bind(staffDevice.id).first();
  assert.equal(ownerRow.provider_invalid,0);
  assert.ok(ownerRow.token_cipher);
  assert.deepEqual(staffRow,{provider_invalid:1,token_cipher:null});
  const reopted=await check(await deviceReq(staff,deviceStaffBody),201);
  assert.equal(reopted.version,3);
  const recoveredEvent=randomUUID(),secondClock=Date.now();
  await injectReady(recoveredEvent,secondClock);
  await check(await deleteDevice(staff,staffDevice.id),200);
  assert.deepEqual(await dispatcher('success',secondClock),['send']);
  assert.deepEqual(await dispatcher('success',secondClock+900001),['receipt']);
  const confirmedPush=await db.prepare("SELECT state,device_id FROM push_delivery_jobs WHERE event_id=?").bind(recoveredEvent).all();
  assert.deepEqual(confirmedPush.results,[{state:'PROVIDER_ACK',device_id:ownerDevice.id}]);
  console.log('PASS: durable push delivery lease, disabled gate, retry/receipt, invalid token and rotated/revoked device protection (fake transport only)');
  // Socket transport tests are loopback Miniflare only; browser/native WSS and background push are separate acceptance.
  const mint=(cookie,loc='restaurant')=>post('/realtime/grant',cookie,{},randomUUID(),{loc});
  const upgrade=(grant,extra={})=>mf.dispatchFetch('http://localhost/api/v1/realtime'+(extra.search??''),{headers:{
    Upgrade:'websocket','Sec-WebSocket-Protocol':grant?'kanghan.realtime.v1, grant.'+grant:'kanghan.realtime.v1',
    ...(extra.origin?{Origin:extra.origin}:{}),...(extra.loc?{'X-Location-Id':extra.loc}:{}),
  }});
  await check(await mint(undefined),401,'UNAUTHENTICATED');
  await check(await mint(staff,'other'),403,'FORBIDDEN');
  await check(await upgrade(undefined),401,'UNAUTHENTICATED');
  const expiredGrant=await check(await mint(staff),201);
  assert.equal(expiredGrant.protocol,'kanghan.realtime.v1');
  assert.match(expiredGrant.grant,/^[a-f0-9]{64}$/);
  assert.ok(!(JSON.stringify(await db.prepare('SELECT * FROM realtime_grants').all())).includes(expiredGrant.grant));
  await db.prepare('UPDATE realtime_grants SET expires_at=0 WHERE actor_id=?').bind(identities[1].id).run();
  await check(await upgrade(expiredGrant.grant),401,'UNAUTHENTICATED');
  const staffGrant=await check(await mint(staff),201);
  const otherLive=await login(identities[3]);
  const otherGrant=await check(await mint(otherLive,'other'),201);
  await check(await upgrade(staffGrant.grant,{origin:'https://other.example.test'}),403,'FORBIDDEN');
  await check(await upgrade(staffGrant.grant,{search:'?grant=not-supported'}),400,'INVALID_INPUT');
  const socketA=await upgrade(staffGrant.grant,{loc:'other'});
  assert.equal(socketA.status,101,await (socketA.status===101?Promise.resolve(''):socketA.text()));
  assert.equal(socketA.headers.get('Sec-WebSocket-Protocol'),'kanghan.realtime.v1');
  await check(await upgrade(staffGrant.grant),401,'UNAUTHENTICATED');
  const socketB=await upgrade(otherGrant.grant,{loc:'restaurant'});
  assert.equal(socketB.status,101);
  function watch(socket){
    const messages=[];
    let closed;
    socket.addEventListener('message',e=>messages.push(JSON.parse(e.data)));
    socket.addEventListener('close',e=>{closed=e.code;});
    socket.accept();
    return {socket,messages,closed:()=>closed};
  }
  const A=watch(socketA.webSocket),B=watch(socketB.webSocket);
  let rejoined;
  async function until(checkIt,label){
    const deadline=Date.now()+15000;
    while(!checkIt()){
      if(Date.now()>deadline)assert.fail(label);
      await new Promise(resolve=>setTimeout(resolve,60));
    }
  }
  try{
    await until(()=>A.messages.length===1&&B.messages.length===1,'both sockets should request initial replay');
    assert.deepEqual(A.messages,[{type:'refresh'}]);
    const eventsAtConnect=await check(await send('/api/v1/sync/snapshot',{cookie:staff}),200);
    const viaApi=await check(await post('/tickets',staff,{clientTicketId:randomUUID(),position:'QA live hint'}),201);
    await until(()=>A.messages.length>=2,'normal API mutation should trigger invalidation');
    assert.deepEqual(A.messages[1],{type:'refresh'});
    assert.equal(B.messages.length,1);
    const normalReplay=await check(await send('/api/v1/sync/events?after='+eventsAtConnect.watermark,{cookie:staff}),200);
    assert.ok(normalReplay.events.some(x=>x.entityId===viaApi.id));
    // Commit directly in the outbox without calling the Worker wake path, as if delivery failed after commit.
    const missedEvent=randomUUID(),missedEntity=randomUUID();
    await db.prepare(`INSERT INTO outbox_events(id,location_id,event_type,entity_id,entity_version,correlation_id,payload_json,created_at)
      VALUES(?,'restaurant','production.ready',?,1,?,'{}',?)`).bind(missedEvent,missedEntity,randomUUID(),new Date().toISOString()).run();
    await until(()=>A.messages.length===3,'durable alarm should catch the missed publish');
    assert.equal(B.messages.length,1);
    const recovered=await check(await send('/api/v1/sync/events?after='+normalReplay.watermark,{cookie:staff}),200);
    assert.equal(recovered.events.filter(x=>x.eventId===missedEvent).length,1);
    const afterRecovery=await check(await send('/api/v1/sync/events?after='+recovered.watermark,{cookie:staff}),200);
    assert.equal(afterRecovery.events.length,0);
    const missedInbox=await check(await send('/api/v1/notifications',{cookie:staff}),200);
    assert.equal(missedInbox.notifications.filter(x=>x.id===missedEvent).length,1);
    A.socket.close();
    const beforeJoin=await check(await post('/tickets',staff,{clientTicketId:randomUUID(),position:'QA missed while disconnected'}),201);
    const freshGrant=await check(await mint(staff),201);
    const resumed=await upgrade(freshGrant.grant);
    assert.equal(resumed.status,101);
    rejoined=watch(resumed.webSocket);
    await until(()=>rejoined.messages.length===1,'reconnect requests initial replay');
    const gaps=await check(await send('/api/v1/sync/events?after='+recovered.watermark,{cookie:staff}),200);
    assert.equal(gaps.events.filter(x=>x.entityId===beforeJoin.id).length,1);
    assert.ok(!gaps.events.some(x=>x.eventId===missedEvent));
    // Deactivate directly to prove the next scheduled validation closes without waiting for a new broadcast.
    await db.prepare("UPDATE memberships SET active=0 WHERE user_id=? AND location_id='restaurant'").bind(identities[1].id).run();
    await until(()=>rejoined.closed()!==undefined||rejoined.messages.some(m=>m.type==='revoked'),'revoked socket should disconnect');
    assert.ok(rejoined.closed()===4003||rejoined.messages.at(-1)?.type==='revoked');
    assert.equal(B.closed(),undefined);
    assert.equal(rejoined.messages.filter(m=>m.type==='refresh').length,1);
    await check(await mint(staff),403,'FORBIDDEN');
    await check(await send('/api/v1/sync/events',{cookie:staff}),403,'FORBIDDEN');
  }finally{
    for(const watched of [A,B,rejoined])try{watched?.socket.close();}catch{/* already closed */}
  }
  console.log('PASS: single-use scoped socket grants, no foreign hints, revoked connection closed, alarm repairs skipped publish and replay/inbox dedup');
  await db.prepare("UPDATE memberships SET active=0 WHERE user_id=? AND location_id='restaurant'").bind(identities[1].id).run();
  await check(await send('/api/v1/tickets',{cookie:staff}),403,'FORBIDDEN');
  await check(await send('/api/v1/sync/events',{cookie:staff}),403,'FORBIDDEN');
  assert.ok((await post('/auth/sign-out',owner,{})).ok);
  await check(await send('/api/v1/me',{cookie:owner}),401,'UNAUTHENTICATED');
  console.log('PASS: D1 migrations; username sessions; disabled signup; missing auth, cross-location and role denial; day open; concurrent retry and sequence; duplicate acknowledgement; move and bill request; append-only audit; role deactivation; logout');
} finally {await mf.dispose();}
