import { randomUUID } from 'expo-crypto';
import { useEffect,useRef,useState } from 'react';
import { command,runCommand } from './command';
import type { Command,Outcome } from './command';
import type { Client } from './api';
import type { nativeQueue } from './native-queue';

type QueueFactory=ReturnType<typeof nativeQueue>;
export function useCommand(api:Client,open:QueueFactory,userId:string,locationId:string){
  const [job,setJob]=useState<Command|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<Outcome<unknown>>();
  const lock=useRef(false);
  useEffect(()=>{
    let active=true;
    open().then(queue=>queue.read({userId,locationId})).then(restored=>{
      if(!active)return;
      setJob(restored);setLoaded(true);
      if(restored)setResult({state:'uncertain'});
    }).catch(()=>{if(active)setResult({state:'blocked',code:'LOCAL_UNAVAILABLE'});});
    return ()=>{active=false;};
  },[open,userId,locationId]);

  async function submit(route?:string,body?:Record<string,unknown>){
    if(lock.current||!loaded)return undefined;
    const scope={userId,locationId};
    lock.current=true;setBusy(true);
    let attempted=false;
    try{
      const queue=await open();
      let entry=await queue.read(scope);
      const retry=entry!==null;
      if(!entry && route && body){
        entry=command(route,scope,randomUUID(),body);
        if(!await queue.prepare(entry)){
          const current=await queue.read(scope);
          setJob(current);
          const out=current?{state:'uncertain' as const}:{state:'blocked' as const,code:'LOCAL_PENDING_OUTBOX'};
          setResult(out);
          return out;
        }
      }
      if(!entry)return undefined;
      setJob(entry);
      attempted=true;
      const out=await runCommand(api,scope,entry,retry?'recover':'submit');
      if(out.state==='committed'||out.state==='blocked'){
        if(out.state==='committed')await queue.confirmCommitted(entry);
        else await queue.confirm(entry);
        setJob(null);
      }
      setResult(out);
      return out;
    }catch{
      setResult(attempted||job?{state:'uncertain'}:{state:'blocked',code:'LOCAL_UNAVAILABLE'});
      return undefined;
    }finally{
      lock.current=false;
      setBusy(false);
    }
  }
  return {job,loaded,busy,result,submit};
}
