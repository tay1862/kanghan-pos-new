import { useEffect,useState } from 'react';
import { AppState } from 'react-native';
import { Failure } from './api';
import type { Client } from './api';

type Frame={events:{eventId:string;sequence:number}[];nextCursor:number;watermark:number;hasMore:boolean;resyncRequired:boolean};

export function useLocationUpdates(api:Client,userId:string,loc:string,onExpired:()=>void){
  const [updated,setUpdated]=useState(false);
  useEffect(()=>{
    let cursor:number|undefined;
    let running=false;
    let current=true;
    let authorized=true;
    let foreground=AppState.currentState==='active';
    let timer:ReturnType<typeof setTimeout>|undefined;
    let delay=12000;

    function cancelTimer(){if(timer!==undefined){clearTimeout(timer);timer=undefined;}}
    async function poll(){
      if(!current||!authorized||!foreground||running)return;
      running=true;
      cancelTimer();
      let nextDelay=12000;
      try{
        const frame=await api.read<Frame>('/sync/events','GET',{loc,userId,query:{after:cursor??0,limit:cursor===undefined?1:50}});
        if(!current)return;
        if(cursor===undefined){cursor=frame.watermark;}
        else{
          cursor=frame.nextCursor;
          if(frame.resyncRequired||frame.events.length>0)setUpdated(true);
          if(frame.hasMore)nextDelay=1000;
        }
        delay=12000;
      }catch(err){
        if(!current)return;
        if(err instanceof Failure && ['UNAUTHENTICATED','FORBIDDEN','SCOPE_CHANGED'].includes(err.code)){
          authorized=false;
          if(err.code==='UNAUTHENTICATED')onExpired();
        }else{
          delay=Math.min(delay*2,60000);
          nextDelay=delay;
        }
      }finally{
        running=false;
        if(current&&authorized&&foreground)timer=setTimeout(()=>void poll(),nextDelay);
      }
    }

    const subscription=AppState.addEventListener('change',state=>{
      foreground=state==='active';
      if(foreground)void poll();else cancelTimer();
    });
    void poll();
    return ()=>{current=false;cancelTimer();subscription.remove();};
  },[api,userId,loc,onExpired]);
  return {updated,acknowledge:()=>setUpdated(false)};
}
