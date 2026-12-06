import { Failure } from './api';
import type { Client } from './api';
import type { Scope } from './command';
import type { QueueSql } from './queue';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export type CredentialInput=
  | {kind:'create';username:string;name:string;password:string;assignments:{roles:('STAFF'|'PRODUCTION')[];stationIds:string[]}}
  | {kind:'reset';id:string;expectedVersion:number;password:string};
export type CredentialOutcome=
  | {state:'committed'|'missing'|'uncertain'|'pending'}
  | {state:'blocked'|'quarantined';code:string};

export async function openStaffReceipts(sql:QueueSql,origin:string){
  await sql.execAsync(`CREATE TABLE IF NOT EXISTS local_staff_receipt_v1 (
    api_origin TEXT NOT NULL, user_id TEXT NOT NULL, location_id TEXT NOT NULL, command_key TEXT NOT NULL,
    PRIMARY KEY(api_origin,user_id,location_id)
  )`);
  const args=(scope:Scope)=>[origin,scope.userId,scope.locationId];
  return {
    async read(scope:Scope){
      const row=await sql.getFirstAsync<{command_key:string}>(`SELECT command_key FROM local_staff_receipt_v1
        WHERE api_origin=? AND user_id=? AND location_id=?`,...args(scope));
      if(row&&!uuid.test(row.command_key))throw new Failure('INVALID_INPUT');
      return row?.command_key??null;
    },
    async prepare(scope:Scope,key:string){
      if(!uuid.test(key))throw new Failure('INVALID_INPUT');
      return (await sql.runAsync(`INSERT INTO local_staff_receipt_v1 VALUES (?,?,?,?)
        ON CONFLICT(api_origin,user_id,location_id) DO NOTHING`,...args(scope),key)).changes===1;
    },
    async clear(scope:Scope,key:string){
      return (await sql.runAsync(`DELETE FROM local_staff_receipt_v1
        WHERE api_origin=? AND user_id=? AND location_id=? AND command_key=?`,...args(scope),key)).changes===1;
    },
  };
}
export type StaffReceipts=Awaited<ReturnType<typeof openStaffReceipts>>;
const rejected=new Set(['INVALID_INPUT','STAFF_CONFLICT','RATE_LIMIT','NOT_FOUND']);
const quarantined=new Set(['UNAUTHENTICATED','SCOPE_CHANGED','FORBIDDEN']);

export async function submitCredential(api:Pick<Client,'read'>,store:StaffReceipts,scope:Scope,key:string,
  input:CredentialInput,stillHere:()=>boolean):Promise<CredentialOutcome>{
  if(!stillHere())return {state:'quarantined',code:'SCOPE_CHANGED'};
  const {kind,password}=input;
  if(password.length<12||password.length>128||(kind==='reset'&&(!uuid.test(input.id)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1)))
    return {state:'blocked',code:'INVALID_INPUT'};
  if(!await store.prepare(scope,key))return {state:'pending'};
  // There is no queue or retry callback for the payload. Only the receipt key survives interruption.
  if(!stillHere()){
    await store.clear(scope,key);
    return {state:'quarantined',code:'SCOPE_CHANGED'};
  }
  try{
    if(kind==='create'){
      const {username,name,assignments}=input;
      const result=await api.read<{id:string;version:number}>('/staff','POST',{loc:scope.locationId,userId:scope.userId,key,
        body:{username:username.trim().toLowerCase(),name:name.trim(),password,assignments}});
      if(!uuid.test(result.id)||result.version!==1)return {state:'uncertain'};
    }else{
      const {id,expectedVersion}=input;
      const result=await api.read<{id:string;version:number;sessionsRevoked:boolean}>(`/staff/${id}/reset-password`,'POST',{
        loc:scope.locationId,userId:scope.userId,key,body:{expectedVersion,password}});
      if(result.id!==id||result.version!==expectedVersion+1||result.sessionsRevoked!==true)return {state:'uncertain'};
    }
  }catch(e){
    if(!stillHere())return {state:'quarantined',code:'SCOPE_CHANGED'};
    const code=e instanceof Failure?e.code:'UNAVAILABLE';
    if(quarantined.has(code))return {state:'quarantined',code};
    if(!rejected.has(code))return {state:'uncertain'};
    await store.clear(scope,key);
    return {state:'blocked',code};
  }
  if(!stillHere())return {state:'quarantined',code:'SCOPE_CHANGED'};
  await store.clear(scope,key);
  return {state:'committed'};
}

export async function recoverCredential(api:Pick<Client,'read'>,store:StaffReceipts,scope:Scope,key:string,
  stillHere:()=>boolean):Promise<CredentialOutcome>{
  if(!stillHere()||await store.read(scope)!==key||!stillHere())return {state:'quarantined',code:'SCOPE_CHANGED'};
  let found:{state:string;result?:{id:string;version:number}};
  try{
    found=await api.read(`/commands/${key}`,'GET',{loc:scope.locationId,userId:scope.userId});
  }catch(e){
    if(!stillHere())return {state:'quarantined',code:'SCOPE_CHANGED'};
    const code=e instanceof Failure?e.code:'UNAVAILABLE';
    if(quarantined.has(code))return {state:'quarantined',code};
    return {state:code==='NOT_FOUND'?'missing':'uncertain'};
  }
  if(!stillHere())return {state:'quarantined',code:'SCOPE_CHANGED'};
  if(found.state!=='COMMITTED'||!found.result||!uuid.test(found.result.id)||!Number.isSafeInteger(found.result.version)||found.result.version<1)
    return {state:'uncertain'};
  await store.clear(scope,key);
  return {state:'committed'};
}
