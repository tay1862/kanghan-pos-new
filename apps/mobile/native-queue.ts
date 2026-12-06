import { openDatabaseAsync } from 'expo-sqlite';
import { openQueue } from './queue';
import { openOutbox } from './outbox';
import { openStaffReceipts } from './staff-credentials';
import { accountCacheFence,accountLocal } from './account-local';

export function nativeQueue(origin:string){
  const fence=accountCacheFence();
  const open=async()=>{
    const sql=await openDatabaseAsync('kanghan-operations-v1.db');
    try{
      const legacy=await openQueue(sql,origin);
      const outbox=await openOutbox(sql,origin);
      const staffReceipts=await openStaffReceipts(sql,origin);
      return {...legacy,...accountLocal(sql,origin,legacy,fence),outbox,staffReceipts};
    }catch(e){await sql.closeAsync().catch(()=>{});throw e;}
  };
  let opening:ReturnType<typeof open>|undefined;
  const database=()=>{
    if(!opening) opening=open()
      .catch(e=>{opening=undefined;throw e;});
    return opening;
  };
  return Object.assign(database,{
    activateAccount:(user:string)=>fence.activate(user),
    cacheStamp:(user:string)=>fence.stamp(user),
    async retireAccount(user:string){
      fence.retire(user);
      await (await database()).clearAccountCache(user);
    },
  });
}
