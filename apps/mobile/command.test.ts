import { expect, test } from 'bun:test';
import { Failure } from './api';
import type { Client } from './api';
import { command,runCommand } from './command';
const scope={userId:'operator',locationId:'qa-branch'};
const key='00000000-0000-4000-8000-000000000001';
const job=command('/tickets',scope,key,{position:'ໂຕະ 07'});

type Mock=Parameters<Client['read']>;
function fake(perform:(...x:Mock)=>unknown){
  return {read:async <T>(...x:Mock)=>perform(...x) as T};
}
test('recovers a lost response via the original receipt instead of creating another order',async()=>{
  const calls:Mock[]=[];
  let committed=false;
  const api=fake((...args)=>{
    calls.push(args);
    if(args[1]==='GET') return {state:'COMMITTED',result:{id:'same-ticket'}};
    committed=true;
    throw new Failure('NETWORK');
  });
  expect(await runCommand(api,scope,job,'submit')).toEqual({state:'uncertain'});
  expect(committed).toBe(true);
  expect(await runCommand(api,scope,job,'recover')).toEqual({state:'committed',data:{id:'same-ticket'}});
  expect(calls[0][2]?.key).toBe(key);
  expect(calls.map(x=>x[1])).toEqual(['POST','GET']);
});
test('missing receipt reuses the exact original command; authorization and finance stay outside',async()=>{
  const calls:Mock[]=[];
  const api=fake((...args)=>{
    calls.push(args);
    if(args[1]==='GET') throw new Failure('NOT_FOUND');
    return {id:'same-ticket'};
  });
  expect(await runCommand(api,{...scope,userId:'other'},job,'recover')).toEqual({state:'quarantined',code:'SCOPE_CHANGED'});
  expect(calls).toHaveLength(0);
  expect(()=>command('/payments',scope,key,{amount:1})).toThrow('INVALID_INPUT');
  expect(await runCommand(api,scope,job,'recover')).toEqual({state:'committed',data:{id:'same-ticket'}});
  expect(calls[0]).toEqual([`/commands/${key}`,'GET',{loc:scope.locationId,userId:scope.userId}]);
  expect(calls[1]).toEqual(['/tickets','POST',{loc:scope.locationId,userId:scope.userId,key,body:{position:'ໂຕະ 07'}}]);
});

test('recovers an online-only action by receipt but never replays it after a missing receipt',async()=>{
  const online=command('/products/rice/availability',scope,key,{available:false});
  const calls:Mock[]=[];
  const api=fake((...args)=>{
    calls.push(args);
    if(args[1]==='GET') throw new Failure('NOT_FOUND');
    return {available:false};
  });
  expect(await runCommand(api,scope,online,'recover')).toEqual({state:'blocked',code:'REFRESH_REQUIRED'});
  expect(calls.map(x=>x[1])).toEqual(['GET']);
  expect(await runCommand(api,scope,online,'submit')).toEqual({state:'committed',data:{available:false}});
  expect(calls.map(x=>x[1])).toEqual(['GET','PATCH']);
});

test('owner catalog edits choose write method and recover without posting again',async()=>{
  const patched=command('/products/qa-rice',scope,key,{priceLak:27000,expectedCatalogVersion:4});
  const created=command('/categories',scope,key,{name:'QA menu',expectedCatalogVersion:4});
  const calls:Mock[]=[];
  let receipt=false;
  const api=fake((...args)=>{
    calls.push(args);
    if(args[1]==='GET'){
      if(receipt)return {state:'COMMITTED',result:{id:'qa-rice',priceLak:27000}};
      throw new Failure('NOT_FOUND');
    }
    if(args[1]==='PATCH')throw new Failure('NETWORK');
    return {id:'qa-menu'};
  });
  expect(await runCommand(api,scope,patched,'submit')).toEqual({state:'uncertain'});
  expect(await runCommand(api,scope,patched,'recover')).toEqual({state:'blocked',code:'REFRESH_REQUIRED'});
  receipt=true;
  expect(await runCommand(api,scope,patched,'recover')).toEqual({state:'committed',data:{id:'qa-rice',priceLak:27000}});
  expect(await runCommand(api,scope,created,'submit')).toEqual({state:'committed',data:{id:'qa-menu'}});
  expect(calls.map(x=>[x[0],x[1]])).toEqual([['/products/qa-rice','PATCH'],[`/commands/${key}`,'GET'],[`/commands/${key}`,'GET'],['/categories','POST']]);
});

test('only non-secret owner staff changes enter the persistent command slot',async()=>{
  const staff='/staff/00000000-0000-4000-8000-000000000002';
  const safe={active:false,expectedVersion:4,assignments:{roles:['STAFF'],stationIds:[]}};
  const calls:Mock[]=[];
  const api=fake((...args)=>{calls.push(args);if(args[1]==='GET')throw new Failure('NOT_FOUND');return {active:false};});
  expect(()=>command('/staff',scope,key,{password:'example-not-a-real-secret'})).toThrow('INVALID_INPUT');
  expect(()=>command(`${staff}/reset-password`,scope,key,{password:'example-not-a-real-secret'})).toThrow('INVALID_INPUT');
  expect(()=>command(staff,scope,key,{...safe,password:'example-not-a-real-secret'})).toThrow('INVALID_INPUT');
  expect(()=>command(staff,scope,key,{...safe,assignments:{...safe.assignments,extra:'example-not-a-real-secret'}})).toThrow('INVALID_INPUT');
  expect(()=>command(staff,scope,key,{...safe,expectedVersion:'example-not-a-real-secret'})).toThrow('INVALID_INPUT');
  const job=command(staff,scope,key,safe);
  expect(await runCommand(api,scope,job,'recover')).toEqual({state:'blocked',code:'REFRESH_REQUIRED'});
  expect(await runCommand(api,scope,job,'submit')).toEqual({state:'committed',data:{active:false}});
  expect(calls.map(x=>x[1])).toEqual(['GET','PATCH']);
});

test('receipt branding draft is online only and cannot admit tax or scope fields',async()=>{
  const route='/business-settings';
  const safe={expectedVersion:1,header:'ຮ້ານ',footer:'',reason:'QA branding'};
  expect(()=>command(route,scope,key,{...safe,vatEnabled:true})).toThrow('INVALID_INPUT');
  expect(()=>command(route,scope,key,{...safe,locationId:'other'})).toThrow('INVALID_INPUT');
  const methods:string[]=[];
  const api=fake((_route,method)=>{methods.push(method??'GET');if(method==='GET')throw new Failure('NOT_FOUND');return {version:2};});
  const settings=command(route,scope,key,safe);
  expect(await runCommand(api,scope,settings,'recover')).toEqual({state:'blocked',code:'REFRESH_REQUIRED'});
  expect(await runCommand(api,scope,settings,'submit')).toEqual({state:'committed',data:{version:2}});
  expect(methods).toEqual(['GET','PATCH']);
});

test('manual station reroute cannot bypass a review after a lost or missing receipt',async()=>{
  const path='/production/units/00000000-0000-4000-8000-000000000002/reroute';
  const safe={targetStation:'bar',expectedVersion:2,reason:'QA support'};
  expect(()=>command(path,scope,key,{...safe,ignoreStation:true})).toThrow('INVALID_INPUT');
  const work=command(path,scope,key,safe);
  const methods:string[]=[];
  const api=fake((_path,method)=>{methods.push(method??'GET');if(method==='GET')throw new Failure('NOT_FOUND');return {stationId:'bar'};});
  expect(await runCommand(api,scope,work,'recover')).toEqual({state:'blocked',code:'REFRESH_REQUIRED'});
  expect(await runCommand(api,scope,work,'submit')).toEqual({state:'committed',data:{stationId:'bar'}});
  expect(methods).toEqual(['GET','POST']);
});
