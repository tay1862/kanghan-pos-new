import { Database } from 'bun:sqlite';
import { expect,test } from 'bun:test';
import { Failure } from './api';
import type { Client } from './api';
import { openStaffReceipts,recoverCredential,submitCredential } from './staff-credentials';
import type { CredentialInput } from './staff-credentials';

const key='00000000-0000-4000-8000-000000000001';
const target='00000000-0000-4000-8000-000000000002';
const scope={userId:'owner-qa',locationId:'restaurant'};
const online=()=>true;
const input:CredentialInput={kind:'reset',id:target,expectedVersion:1,password:crypto.randomUUID()};
async function fixture(){
  const db=new Database(':memory:');
  const receipts=await openStaffReceipts({
    execAsync:async sql=>{db.exec(sql);},
    runAsync:async(sql,...args)=>db.prepare(sql).run(...args),
    getFirstAsync:async<T>(sql:string,...args:(string|number)[])=>db.prepare(sql).get(...args) as T|null,
  },'https://qa.example.test');
  return {db,receipts};
}
test('explicit rejection clears metadata, but missing or unauthorized recovery never resends',async()=>{
  const {db,receipts}=await fixture();
  try{
    const methods:string[]=[];
    const api:Pick<Client,'read'>={read:async(_route,method)=>{
      methods.push(method??'GET');
      throw new Failure(method==='POST'?'STAFF_CONFLICT':'NOT_FOUND');
    }};
    expect(await submitCredential(api,receipts,scope,key,input,online)).toEqual({state:'blocked',code:'STAFF_CONFLICT'});
    expect(await receipts.read(scope)).toBeNull();
    await receipts.prepare(scope,key);
    expect(await recoverCredential(api,receipts,{...scope,userId:'other'},key,online)).toEqual({state:'quarantined',code:'SCOPE_CHANGED'});
    expect(await recoverCredential(api,receipts,scope,key,online)).toEqual({state:'missing'});
    expect(await receipts.read(scope)).toBe(key);
    expect(methods).toEqual(['POST','GET']);
  }finally{db.close();}
});
test('scope invalidated during transport keeps receipt pending for the original owner',async()=>{
  const {db,receipts}=await fixture();
  try{
    let here=true;
    const closed=()=>here;
    const api:Pick<Client,'read'>={read:async<T>(_route:string,method?:string)=>{
      expect(method).toBe('POST');
      expect(await receipts.read(scope)).toBe(key);
      here=false;
      return {id:target,version:2,sessionsRevoked:true} as T;
    }};
    expect(await submitCredential(api,receipts,scope,key,input,closed)).toEqual({state:'quarantined',code:'SCOPE_CHANGED'});
    expect(await receipts.read(scope)).toBe(key);
    expect(db.prepare('SELECT * FROM local_staff_receipt_v1').get()).toEqual({
      api_origin:'https://qa.example.test',command_key:key,location_id:'restaurant',user_id:'owner-qa',
    });
  }finally{db.close();}
});
