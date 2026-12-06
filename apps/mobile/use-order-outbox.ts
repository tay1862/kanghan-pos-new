import { randomUUID } from 'expo-crypto';
import { useCallback,useEffect,useRef,useState } from 'react';
import { AppState } from 'react-native';
import type { Client } from './api';
import { command } from './command';
import type { nativeQueue } from './native-queue';
import { drainOne } from './outbox';
import type { PendingOrder } from './outbox';

type Local=ReturnType<typeof nativeQueue>;
const dependencies={now:()=>Date.now(),lease:randomUUID,jitter:()=>Math.random()};

export function useOrderOutbox(api:Client,open:Local,userId:string,locationId:string,
  onCommitted:(route:string)=>void,onExpired:()=>void){
  const [pending,setPending]=useState<PendingOrder[]>([]);
  const [ready,setReady]=useState(false);
  const [failed,setFailed]=useState(false);
  const alive=useRef(false);
  const processing=useRef(false);
  const submitting=useRef(false);
  const refresh=useCallback(async()=>{
    const db=await open();
    const rows=await db.outbox.pendingOrders({userId,locationId});
    if(alive.current){setPending(rows);setReady(true);setFailed(false);}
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
      if(out?.outcome.state==='committed')onCommitted(out.route);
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
      await refresh();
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
  return {pending,ready,failed,enqueue,discardConflict,pump};
}
