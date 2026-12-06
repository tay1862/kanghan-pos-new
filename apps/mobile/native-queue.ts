import { openDatabaseAsync } from 'expo-sqlite';
import { openQueue } from './queue';
import { openOutbox } from './outbox';

export function nativeQueue(origin:string){
  const open=async()=>{
    const sql=await openDatabaseAsync('kanghan-operations-v1.db');
    try{
      const legacy=await openQueue(sql,origin);
      const outbox=await openOutbox(sql,origin);
      return {...legacy,outbox};
    }catch(e){await sql.closeAsync().catch(()=>{});throw e;}
  };
  let opening:ReturnType<typeof open>|undefined;
  return ()=>{
    if(!opening) opening=open()
      .catch(e=>{opening=undefined;throw e;});
    return opening;
  };
}
