import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp,readFile,readdir,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Miniflare,convertV4MiniflareOptions } from 'miniflare';
import { serviceFingerprint,snapshotAndRestore } from './restore-orders.mjs';

// Isolated loopback process; no staging keys, public host, live payment, or actual devices.
const api=new URL('../../../../apps/api/',import.meta.url);
const restore=process.argv.includes('--restore');
const rootPath=restore?await mkdtemp('/tmp/kanghan-synthetic-recovery-'):undefined;
const sourcePath=rootPath?join(rootPath,'source'):undefined;
const targetPath=rootPath?join(rootPath,'isolated-target'):undefined;
const script=await readFile(new URL('dist/local/local-test-worker.js',api),'utf8');
const fixtureSecret=randomUUID()+randomUUID();
const createFixture=async persist=>new Miniflare(await convertV4MiniflareOptions({
  modules:true,script,compatibilityDate:'2026-12-06',compatibilityFlags:['nodejs_compat'],
  d1Databases:{DB:'kanghan-load-synthetic'},bindings:{BETTER_AUTH_SECRET:fixtureSecret,BETTER_AUTH_URL:'http://localhost'},
  ...(persist?{resourcePersistencePath:persist}:{}),
}));
const mf=await createFixture(sourcePath);
let sourceDisposed=false;
const percentile=(values,p)=>Math.round([...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]*10)/10;
const root='http://localhost';
const loc='restaurant';
let requests=0,peak=0;
async function request(path,{method='GET',cookie,key,body,ip='192.0.2.10',measure}={}){
  const start=performance.now();
  requests++;
  peak=Math.max(peak,requests);
  try{
    const response=await mf.dispatchFetch(root+path,{method,headers:{Origin:root,'X-Location-Id':loc,'X-Forwarded-For':ip,
      ...(cookie?{Cookie:cookie}:{}),...(key?{'Idempotency-Key':key}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
    const cookieLine=response.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
    const payload=await response.json();
    if(measure)measure.push(performance.now()-start);
    return {status:response.status,payload,cookie:cookieLine};
  }finally{requests--;}
}
function expectStatus(res,status,code){
  assert.equal(res.status,status,JSON.stringify(res.payload));
  if(code)assert.equal(res.payload.error?.code,code);
  return res.payload.data;
}
const post=(path,cookie,body,key=randomUUID(),measure)=>request('/api/v1'+path,{method:'POST',cookie,key,body,measure});
const get=(path,cookie,measure)=>request('/api/v1'+path,{cookie,measure});
const login=async({username,password},i)=>{
  const result=await request('/api/v1/auth/sign-in/username',{method:'POST',ip:`192.0.2.${20+i}`,body:{username,password}});
  expectStatus(result,200);assert.ok(result.cookie);
  return result.cookie;
};

try{
  const db=await mf.getD1Database('DB');
  const names=(await readdir(new URL('migrations/',api))).filter(n=>n.endsWith('.sql')).sort();
  for(const name of names){
    const raw=await readFile(new URL('migrations/'+name,api),'utf8');
    const stmts=[];
    let buffer='';
    for(const line of raw.split('\n')){
      if(!line.trim()||line.trim().startsWith('--'))continue;
      buffer+=(buffer?'\n':'')+line;
      if(line.trim().endsWith(';')&&(!buffer.startsWith('CREATE TRIGGER')||/\bEND;$/.test(line.trim()))){
        stmts.push(buffer);buffer='';
      }
    }
    assert.equal(buffer,'');
    await db.batch(stmts.map(q=>db.prepare(q)));
  }
  const fixture=await request('/test-fixtures',{method:'POST'});
  expectStatus(fixture,200);
  const [ownerFixture,staffFixture,kdsFixture]=fixture.payload;
  const [owner,staff,kds]=await Promise.all([ownerFixture,staffFixture,kdsFixture].map(login));
  await db.batch([
    db.prepare("INSERT INTO stations(location_id,id,code,name) VALUES('restaurant','kitchen','K','Kitchen'),('restaurant','bar','B','Bar'),('restaurant','cafe','C','Café')"),
    db.prepare("INSERT INTO station_assignments(location_id,user_id,station_id) VALUES('restaurant',?,'kitchen')").bind(kdsFixture.id),
    db.prepare("INSERT INTO categories(location_id,id,name,default_station_id) VALUES('restaurant','food','Food','kitchen'),('restaurant','cold','Cold','bar'),('restaurant','coffee','Coffee','cafe')"),
    db.prepare("INSERT INTO products(location_id,id,category_id,name,price_lak) VALUES('restaurant','rice','food','QA Rice',38000),('restaurant','soda','cold','QA Soda',17000),('restaurant','coffee','coffee','QA Coffee',12500)"),
  ]);
  const newAccounts=await Promise.all(Array.from({length:4},async(_,i)=>{
    const username=`qaload${i}${randomUUID().slice(0,8)}`;
    const password=randomUUID()+randomUUID();
    const assignment=i===3?{roles:['PRODUCTION'],stationIds:['kitchen']}:{roles:['STAFF'],stationIds:[]};
    expectStatus(await post('/staff',owner,{username,password,name:'QA local load account',assignments:assignment}),201);
    return {username,password};
  }));
  const additional=await Promise.all(newAccounts.map((account,i)=>login(account,i+3)));
  const foh=[owner,staff,...additional.slice(0,3)],kitchen=[kds,additional[3]];
  assert.equal(new Set([...foh,...kitchen]).size,7);
  expectStatus(await post('/business-days/open',owner,{openingFloatLak:0}),201);
  const tickets=await Promise.all(foh.map(async(cookie,i)=>expectStatus(await post('/tickets',cookie,{
    clientTicketId:randomUUID(),position:`QA load table ${i+1}`,
  }),201)));
  const catalog=expectStatus(await get('/products',staff),200);
  const body={catalogVersion:catalog.catalogVersion,items:['rice','soda','coffee'].map(productId=>({productId,quantity:1}))};
  const sent=[],orderTimes=[],readTimes=[],conflictTimes=[];
  let phaseGate=()=>{};
  const gate=new Promise(resolve=>{phaseGate=resolve;});
  const orderLanes=foh.map(async(cookie,actor)=>{
    await gate;
    for(let turn=0;turn<10;turn++){
      const ticket=tickets[(turn+actor)%tickets.length],route=`/tickets/${ticket.id}/orders`,key=randomUUID();
      const batch=expectStatus(await post(route,cookie,body,key,orderTimes),201);
      assert.equal(batch.totalLak,67500);
      assert.deepEqual(batch.items.map(x=>x.stationId),['kitchen','bar','cafe']);
      sent.push({batch,cookie,route,key});
    }
  });
  const kitchenLanes=kitchen.map(async cookie=>{
    await gate;
    for(let turn=0;turn<10;turn++){
      const state=expectStatus(await get('/stations/kitchen/tasks?limit=16',cookie,readTimes),200);
      assert.ok(state.units.every(x=>!('priceLak' in x)&&!('itemSubtotalLak' in x)));
    }
  });
  phaseGate();
  await Promise.all([...orderLanes,...kitchenLanes]);
  assert.equal(peak,7);
  assert.equal(sent.length,50);
  assert.equal(new Set(sent.map(x=>x.batch.batchId)).size,50);

  const replay=sent.slice(0,10);
  await Promise.all(replay.map(async row=>assert.deepEqual(expectStatus(await post(row.route,row.cookie,body,row.key),201),row.batch)));
  await Promise.all([
    ...replay.map(async row=>expectStatus(await post(row.route,row.cookie,{...body,items:[{productId:'rice',quantity:2}]},row.key,conflictTimes),409,'IDEMPOTENCY_MISMATCH')),
    ...replay.map(async row=>{
      const id=row.batch.items[0].unitIds[0],route=`/production/units/${id}/start`;
      const results=await Promise.all(kitchen.map(cookie=>post(route,cookie,{expectedVersion:1},randomUUID(),conflictTimes)));
      assert.deepEqual(results.map(res=>res.status).sort(),[200,409]);
      assert.equal(results.find(res=>res.status===409).payload.error?.code,'STATE_CONFLICT');
    }),
  ]);
  const [batches,items,units,allocations,events]=await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM order_batches WHERE location_id='restaurant'").first(),
    db.prepare("SELECT COUNT(*) AS n FROM order_items WHERE location_id='restaurant'").first(),
    db.prepare("SELECT COUNT(*) AS n, SUM(status='PREPARING') AS preparing FROM production_units WHERE location_id='restaurant'").first(),
    db.prepare("SELECT COUNT(*) AS n,COUNT(DISTINCT unit_id) AS uniqueUnits,SUM(base_lak) AS base FROM bill_allocations WHERE location_id='restaurant' AND active=1").first(),
    db.prepare("SELECT COUNT(*) AS n FROM production_events WHERE location_id='restaurant' AND next_status='PREPARING'").first(),
  ]);
  assert.deepEqual(batches,{n:50});
  assert.deepEqual(items,{n:150});
  assert.deepEqual(units,{n:150,preparing:10});
  assert.deepEqual(allocations,{n:150,uniqueUnits:150,base:3375000});
  assert.deepEqual(events,{n:10});
  console.log(JSON.stringify({environment:'local synthetic loopback',sessions:7,uniqueBatches:50,identicalReplays:10,
    rejectedConflicts:20,units:150,duplicateUnits:0,itemSubtotalLak:allocations.base,
    p95Ms:{order:percentile(orderTimes,0.95),kdsRead:percentile(readTimes,0.95),conflictAndRace:percentile(conflictTimes,0.95)}},null,2));
  if(sourcePath&&targetPath){
    const original=await serviceFingerprint(db);
    const backupAt=Date.now();
    const start=performance.now();
    await mf.dispose();
    sourceDisposed=true;
    const copiedMs=await snapshotAndRestore(sourcePath,targetPath);
    const target=await createFixture(targetPath);
    try{
      const copyDb=await target.getD1Database('DB');
      const cloned=await serviceFingerprint(copyDb);
      assert.deepEqual(cloned,original);
      assert.equal(cloned.subtotalLak,3375000);
      const readCopy=async()=>target.dispatchFetch(root+'/api/v1/tickets',{headers:{Origin:root,'X-Location-Id':loc,Cookie:owner}});
      const beforeRevoke=await readCopy();assert.equal(beforeRevoke.status,200);
      assert.equal((await beforeRevoke.json()).data.tickets.length,5);
      // Demonstrate stale inherited sessions can be drained on the clone, with domain evidence intact.
      await copyDb.prepare('DELETE FROM session').run();
      assert.equal((await readCopy()).status,401);
      assert.deepEqual(await serviceFingerprint(copyDb),original);
      console.log(JSON.stringify({environment:'isolated synthetic D1 clone',matchingTables:Object.keys(original.tables).length,
        restoredTickets:cloned.tables.tickets.count,restoredBatches:cloned.tables.order_batches.count,restoredUnits:cloned.tables.production_units.count,
        orderSubtotalLak:cloned.subtotalLak,noSyntheticEventLoss:true,sqliteSnapshotMs:copiedMs,
        latestEventAgeAtBackupMs:backupAt-Date.parse(cloned.lastEventAt),
        localRestoreAndChecksMs:Math.round((performance.now()-start)*10)/10},null,2));
    }finally{await target.dispose();}
  }
}finally{
  if(!sourceDisposed)await mf.dispose();
  if(rootPath)await rm(rootPath,{recursive:true,force:true});
}
