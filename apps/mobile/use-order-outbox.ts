import { randomUUID } from 'expo-crypto';
import { useCallback,useEffect,useRef,useState } from 'react';
import { AppState } from 'react-native';
import { Failure } from './api';
import type { Client } from './api';
import { command } from './command';
import type { nativeQueue } from './native-queue';
import { drainOne } from './outbox';
import type { PendingOrder,PendingTicket,PendingUnit } from './outbox';

type Local=ReturnType<typeof nativeQueue>;
type Day={id:string;date:string};
import type { TicketDetails } from './ticket-details';

const dayCacheKey='business-day:current';
const dayId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const dependencies={now:()=>Date.now(),lease:randomUUID,jitter:()=>Math.random()};

export function useOrderOutbox(api:Client,open:Local,userId:string,locationId:string,
  onCommitted:(route:string,ticket?:string)=>void,onExpired:()=>void){
  const [pending,setPending]=useState<PendingOrder[]>([]);
  const [tickets,setTickets]=useState<PendingTicket[]>([]);
  const [units,setUnits]=useState<PendingUnit[]>([]);
  const [ready,setReady]=useState(false);
  const [failed,setFailed]=useState(false);
  const alive=useRef(false);
  const processing=useRef(false);
  const submitting=useRef(false);
  const checking=useRef(false);
  const refreshVersion=useRef(0);
  const refresh=useCallback(async()=>{
    const version=++refreshVersion.current;
    const db=await open();
    const scope={userId,locationId};
    const [rows,localTickets,localUnits]=await Promise.all([db.outbox.pendingOrders(scope),db.outbox.pendingTickets(scope),db.outbox.pendingUnits(scope)]);
    if(alive.current&&version===refreshVersion.current){setPending(rows);setTickets(localTickets);setUnits(localUnits);setReady(true);setFailed(false);}
    return rows;
  },[open,userId,locationId]);
  const pump=useCallback(async()=>{
    if(processing.current||!alive.current||AppState.currentState!=='active')return;
    processing.current=true;
    try{
      const scope={userId,locationId};
      const db=await open();
      if(!alive.current||AppState.currentState!=='active')return;
      const out=await drainOne(db.outbox,api,scope,{...dependencies,maySend:()=>alive.current&&AppState.currentState==='active'});
      if(!alive.current)return;
      await refresh();
      if(!alive.current)return;
      if(out?.outcome.state==='committed')onCommitted(out.route,out.route==='/tickets'?(out.outcome.data as {id:string}).id:undefined);
      if(out?.outcome.state==='quarantined'&&out.outcome.code==='UNAUTHENTICATED')onExpired();
    }catch{if(alive.current)setFailed(true);}
    finally{processing.current=false;}
  },[api,open,userId,locationId,refresh,onCommitted,onExpired]);
  useEffect(()=>{
    alive.current=true;
    void refresh().catch(()=>{if(alive.current)setFailed(true);});
    void pump();
    const timer=setInterval(()=>void pump(),2500);
    const sub=AppState.addEventListener('change',state=>{if(state==='active')void pump();});
    return ()=>{alive.current=false;clearInterval(timer);sub.remove();};
  },[refresh,pump]);

  async function enqueue(ticket:string,body:Record<string,unknown>){
    if(!alive.current||submitting.current||!ready||failed)return false;
    submitting.current=true;
    const scope={userId,locationId};
    try{
      const db=await open();
      const snapshot=await db.readDraftSnapshot(scope,ticket);
      if(!alive.current||!snapshot)return false;
      const ok=await db.outbox.enqueue(command(`/tickets/${ticket}/orders`,scope,randomUUID(),body),Date.now(),undefined,snapshot.revision);
      await refresh().catch(()=>{if(alive.current)setFailed(true);});
      if(ok)void pump();
      return ok;
    }catch{if(alive.current)setFailed(true);return false;}
    finally{submitting.current=false;}
  }

  async function discardConflict(key:string){
    if(!alive.current)return false;
    try{
      const db=await open();
      if(!alive.current)return false;
      const ok=await db.outbox.discardKnownOrderConflict({userId,locationId},key);
      await refresh();
      return ok;
    }catch{if(alive.current)setFailed(true);return false;}
  }
  async function recoverHeld(key:string){
    if(checking.current||!alive.current||AppState.currentState!=='active')return undefined;
    checking.current=true;
    try{
      const db=await open();
      const result=await db.outbox.recoverHeldOrder({userId,locationId},key,api,Date.now,
        ()=>alive.current&&AppState.currentState==='active');
      if(!alive.current)return undefined;
      if(result.state==='expired'){onExpired();return undefined;}
      await refresh();
      if(result.state==='accepted'){onCommitted(result.route,'ticket' in result?result.ticket:undefined);return true;}
      return false;
    }catch{if(alive.current)setFailed(true);return undefined;}
    finally{checking.current=false;}
  }
  const readBusinessDay=useCallback(async(allowCache=false)=>{
    const stamp=open.cacheStamp(userId);
    const db=await open(),scope={userId,locationId};
    let value:{day:Day|null}|undefined;
    try{
      value=await api.read<{day:Day|null}>('/business-days/current','GET',{loc:locationId,userId});
      if(alive.current)await db.writeCache(scope,dayCacheKey,value,stamp).catch(()=>{});
    }catch(err){
      if(err instanceof Failure&&err.code==='UNAUTHENTICATED'&&alive.current)onExpired();
      if(!allowCache||!(err instanceof Failure)||err.code!=='NETWORK')return undefined;
      value=(await db.readCache<{day:Day|null}>(scope,dayCacheKey,stamp))?.value;
    }
    return alive.current&&value?.day&&dayId.test(value.day.id)&&/^\d{4}-\d{2}-\d{2}$/.test(value.day.date)?value.day:undefined;
  },[api,open,userId,locationId,onExpired]);
  async function createTicket(position:string,details:TicketDetails={}){
    if(!alive.current||submitting.current||!ready||failed)return undefined;
    submitting.current=true;
    try{
      const db=await open();
      const day=await readBusinessDay(true);
      if(!alive.current||!day)return undefined;
      const id=randomUUID();
      const ok=await db.outbox.enqueue(command('/tickets',{userId,locationId},randomUUID(),{clientTicketId:id,position,expectedBusinessDayId:day.id,...details}),Date.now());
      await refresh().catch(()=>{if(alive.current)setFailed(true);});
      if(ok)void pump();
      return ok?id:undefined;
    }catch{if(alive.current)setFailed(true);return undefined;}
    finally{submitting.current=false;}
  }
  async function confirmDuplicate(key:string){
    if(!alive.current||submitting.current||!ready||failed||AppState.currentState!=='active')return false;
    submitting.current=true;
    try{
      const db=await open();
      if(!alive.current)return false;
      const ok=await db.outbox.confirmDuplicateTicket({userId,locationId},key,randomUUID(),Date.now());
      await refresh().catch(()=>{if(alive.current)setFailed(true);});
      if(ok)void pump();
      return ok;
    }catch{if(alive.current)setFailed(true);return false;}
    finally{submitting.current=false;}
  }
  async function replanTicketDay(key:string,day:Day){
    if(!alive.current||submitting.current||!ready||failed||AppState.currentState!=='active')return false;
    submitting.current=true;
    try{
      const db=await open();
      const current=await readBusinessDay();
      if(!alive.current||current?.id!==day.id)return false;
      const ok=await db.outbox.replanTicketDay({userId,locationId},key,randomUUID(),day.id,Date.now());
      await refresh().catch(()=>{if(alive.current)setFailed(true);});
      if(ok)void pump();
      return ok;
    }catch{if(alive.current)setFailed(true);return false;}
    finally{submitting.current=false;}
  }
  async function enqueueUnit(id:string,action:'start'|'ready',expectedVersion:number){
    if(!alive.current||submitting.current||!ready||failed)return false;
    submitting.current=true;
    try{
      const db=await open();
      if(!alive.current)return false;
      const ok=await db.outbox.enqueue(command(`/production/units/${id}/${action}`,{userId,locationId},randomUUID(),{expectedVersion}),Date.now());
      await refresh().catch(()=>{if(alive.current)setFailed(true);});
      if(ok)void pump();
      return ok;
    }catch{if(alive.current)setFailed(true);return false;}
    finally{submitting.current=false;}
  }
  async function dismissUnitConflict(key:string){
    try{
      const db=await open();
      if(!alive.current)return false;
      const ok=await db.outbox.dismissKnownUnitConflict({userId,locationId},key);
      await refresh();
      return ok;
    }catch{if(alive.current)setFailed(true);return false;}
  }
  return {pending,tickets,units,enqueueUnit,dismissUnitConflict,ready,failed,enqueue,discardConflict,recoverHeld,pump,createTicket,confirmDuplicate,readBusinessDay,replanTicketDay};
}
