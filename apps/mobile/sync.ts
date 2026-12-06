import { useEffect,useState } from 'react';
import { AppState } from 'react-native';
import { Failure } from './api';
import type { Client } from './api';
import type { nativeQueue } from './native-queue';
import { createRealtime } from './realtime';

type Frame={events:{eventId:string;sequence:number}[];nextCursor:number;watermark:number;hasMore:boolean;resyncRequired:boolean};

export function useLocationUpdates(api:Client,queue:ReturnType<typeof nativeQueue>,userId:string,loc:string,onExpired:()=>void){
  const [updated,setUpdated]=useState(false);
  const [revision,setRevision]=useState(0);
  const [connection,setConnection]=useState<{state:'checking'|'online'|'offline'|'unavailable';last?:number}>({state:'checking'});
  useEffect(()=>{
    setConnection({state:'checking'});
    let cursor:number|undefined;
    let restored=false;
    const scope={userId,locationId:loc};
    const stamp=queue.cacheStamp(userId);
    async function snapshot(){
      const state=await api.read<{watermark:number}>('/sync/snapshot','GET',{loc,userId});
      if(!current)return;
      cursor=state.watermark;
      // Snapshot establishes the replay boundary; existing views refresh explicitly to preserve drafts.
      setUpdated(true);
      setRevision(n=>n+1);
    }
    let running=false;
    let requested=false;
    let current=true;
    let authorized=true;
    let foreground=AppState.currentState==='active';
    let timer:ReturnType<typeof setTimeout>|undefined;
    let delay=12000;

    function cancelTimer(){if(timer!==undefined){clearTimeout(timer);timer=undefined;}}
    async function poll(){
      if(!current||!authorized||!foreground)return;
      if(running){requested=true;return;}
      requested=false;
      running=true;
      cancelTimer();
      let nextDelay=12000;
      try{
        const storage=await queue();
        if(!current)return;
        if(!restored){cursor=await storage.readCursor(scope,stamp);restored=true;}
        if(!current)return;
        if(cursor===undefined){
          await snapshot();
          nextDelay=1000;
        }else{
          const frame=await api.read<Frame>('/sync/events','GET',{loc,userId,query:{after:cursor,limit:50}});
          if(!current)return;
          if(frame.resyncRequired){
            await snapshot();
            nextDelay=1000;
          }else{
            cursor=frame.nextCursor;
            if(frame.events.length>0){setUpdated(true);setRevision(n=>n+1);}
            if(frame.hasMore)nextDelay=1000;
          }
        }
        if(current && cursor!==undefined) await storage.saveCursor(scope,cursor,stamp);
        setConnection({state:'online',last:Date.now()});
        delay=12000;
      }catch(err){
        if(!current)return;
        if(err instanceof Failure && ['UNAUTHENTICATED','FORBIDDEN','SCOPE_CHANGED'].includes(err.code)){
          authorized=false;
          realtime.dispose();
          if(err.code==='UNAUTHENTICATED')onExpired();
        }else{
          setConnection(old=>({state:err instanceof Failure&&err.code==='NETWORK'?'offline':'unavailable',last:old.last}));
          delay=Math.min(delay*2,60000);
          nextDelay=delay;
        }
      }finally{
        running=false;
        if(current&&authorized&&foreground)timer=setTimeout(()=>void poll(),requested?0:nextDelay);
      }
    }

    const realtime=createRealtime(api,loc,userId,()=>void poll());
    const subscription=AppState.addEventListener('change',state=>{
      foreground=state==='active';
      realtime.foreground(foreground);
      if(foreground)void poll();else cancelTimer();
    });
    realtime.foreground(foreground);
    void poll();
    return ()=>{current=false;realtime.dispose();cancelTimer();subscription.remove();};
  },[api,queue,userId,loc,onExpired]);
  return {updated,revision,connection,acknowledge:()=>setUpdated(false)};
}
