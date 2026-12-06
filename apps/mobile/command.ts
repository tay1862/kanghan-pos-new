import { Failure } from './api';
import type { Client } from './api';

export type Scope={userId:string;locationId:string};
export type Command=Readonly<{
  scope:Scope;
  key:string;
  route:string;
  body:Readonly<Record<string,unknown>>;
}>;
export type Outcome<T>=
  | {state:'committed';data:T}
  | {state:'uncertain'}
  | {state:'quarantined';code:string}
  | {state:'blocked';code:string};

const catalogRoute=/^\/(?:stations|categories|products)(?:\/[a-z0-9][a-z0-9_-]{0,79})?$/;
// Password provisioning/reset routes are never admitted to the persistent slot.
const settingsEdit='/business-settings';
const rerouteEdit=/^\/production\/units\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/reroute$/i;
const staffEdit=/^\/staff\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function command(route:string,scope:Scope,key:string,body:Record<string,unknown>):Command{
  // Financial mutations never use this queue path.
  if (!(catalogRoute.test(route)||staffEdit.test(route)||route===settingsEdit||rerouteEdit.test(route)||/^(?:\/tickets(?:\/[a-f0-9-]+\/(?:orders|move|request-bill)|\/merge)?|\/order-items\/[a-f0-9-]+\/void|\/products\/[a-z0-9_-]+\/availability|\/production\/units\/(?:[a-f0-9-]+\/(?:start|ready)|bulk))$/i.test(route))
    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key)) throw new Failure('INVALID_INPUT');
  if(route===settingsEdit&&(Object.keys(body).sort().join(',')!=='expectedVersion,footer,header,reason'||
    typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<1||
    typeof body.header!=='string'||body.header.length>80||typeof body.footer!=='string'||body.footer.length>120||
    typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>120))throw new Failure('INVALID_INPUT');
  if(rerouteEdit.test(route)&&(Object.keys(body).sort().join(',')!=='expectedVersion,reason,targetStation'||
    typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<1||
    typeof body.targetStation!=='string'||!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(body.targetStation)||
    typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>250))throw new Failure('INVALID_INPUT');
  if(staffEdit.test(route)){
    const assignments=body.assignments as {roles?:unknown;stationIds?:unknown}|undefined;
    if(Object.keys(body).some(k=>!['expectedVersion','active','assignments'].includes(k))||
       typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<1||
       typeof body.active!=='boolean'||!assignments||Object.keys(assignments).some(k=>k!=='roles'&&k!=='stationIds')||
       !Array.isArray(assignments.roles)||assignments.roles.length<1||assignments.roles.length>2||
       assignments.roles.some(v=>v!=='STAFF'&&v!=='PRODUCTION')||!Array.isArray(assignments.stationIds)||assignments.stationIds.length>24||
       assignments.stationIds.some(v=>typeof v!=='string'||!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(v))||
       assignments.roles.includes('PRODUCTION')!==(assignments.stationIds.length>0))throw new Failure('INVALID_INPUT');
  }
  return {route,scope:{...scope},key,body:JSON.parse(JSON.stringify(body))};
}

const knownRejections=new Set(['INVALID_INPUT','FORBIDDEN','NOT_FOUND','DUPLICATE_POSITION','DAY_CLOSED','BUSINESS_DAY_CHANGED','CATEGORY_IN_USE','CATALOG_CONFLICT','STAFF_CONFLICT','SETTINGS_CONFLICT','TICKET_MERGED',
  'TICKET_CONFLICT','STATE_CONFLICT','AVAILABILITY_CONFLICT','PRICE_CHANGED','PRODUCT_UNAVAILABLE','ROUTE_UNAVAILABLE','INVALID_TOTAL','IDEMPOTENCY_MISMATCH']);

export async function runCommand<T>(api:Pick<Client,'read'>,current:Scope,job:Command,attempt:'submit'|'recover'):Promise<Outcome<T>>{
  if(current.userId!==job.scope.userId||current.locationId!==job.scope.locationId) return {state:'quarantined',code:'SCOPE_CHANGED'};
  const loc=job.scope.locationId,userId=job.scope.userId;
  if(attempt==='recover'){
    try{
      const found=await api.read<{state:string;result:T}>(`/commands/${job.key}`,'GET',{loc,userId});
      return found.state==='COMMITTED'?{state:'committed',data:found.result}:{state:'uncertain'};
    }catch(e){
      if(!(e instanceof Failure)) return {state:'uncertain'};
      if(['UNAUTHENTICATED','FORBIDDEN','SCOPE_CHANGED'].includes(e.code)) return {state:'quarantined',code:e.code};
      if(e.code!=='NOT_FOUND') return {state:'uncertain'};
      // These actions require a fresh operator decision; only look up their receipt after interruption.
      if(catalogRoute.test(job.route)||staffEdit.test(job.route)||job.route===settingsEdit||rerouteEdit.test(job.route)||/(?:\/move|\/merge|\/void|\/availability)$/.test(job.route)) return {state:'blocked',code:'REFRESH_REQUIRED'};
    }
  }
  try{
    const method=job.route.endsWith('/availability')||staffEdit.test(job.route)||job.route===settingsEdit||(catalogRoute.test(job.route)&&job.route.slice(1).includes('/'))?'PATCH':'POST';
    const result=await api.read<T>(job.route,method,{loc,userId,key:job.key,body:job.body});
    return {state:'committed',data:result};
  }catch(e){
    if(!(e instanceof Failure)) return {state:'uncertain'};
    if(['UNAUTHENTICATED','FORBIDDEN','SCOPE_CHANGED'].includes(e.code)) return {state:'quarantined',code:e.code};
    if(knownRejections.has(e.code)) return {state:'blocked',code:e.code};
    return {state:'uncertain'};
  }
}
