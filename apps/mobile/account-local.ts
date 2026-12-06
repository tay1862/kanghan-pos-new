import type { Scope } from './command';
import type { openQueue,QueueSql } from './queue';

type Local=Awaited<ReturnType<typeof openQueue>>;
export type LocalWork={drafts:number;queued:number;receipts:number;unsaved:number};

export function accountCacheFence(){
  let userId:string|undefined,generation=0;
  let tail:Promise<void>=Promise.resolve();
  return {
    activate(user:string){generation++;userId=user;},
    retire(user:string){if(userId===user){generation++;userId=undefined;}},
    stamp(user:string){return userId===user?generation:undefined;},
    matches(user:string,stamp:number|undefined){return user===userId&&stamp===generation;},
    edit<T>(run:()=>Promise<T>){
      const work=tail.then(run);
      tail=work.then(()=>{},()=>{});
      return work;
    },
  };
}

export function accountLocal(sql:QueueSql,origin:string,local:Local,fence:ReturnType<typeof accountCacheFence>){
  return {
    async pendingAccount(userId:string):Promise<LocalWork>{
      await local.flushDraftWrites();
      const summary=await sql.getFirstAsync<Omit<LocalWork,'unsaved'>>(`SELECT
        (SELECT COUNT(*) FROM local_drafts_v1 WHERE api_origin=?1 AND user_id=?2) AS drafts,
        (SELECT COUNT(*) FROM local_outbox_v1 WHERE api_origin=?1 AND user_id=?2 AND state<>'ACKED')
          +(SELECT COUNT(*) FROM local_commands_v1 WHERE api_origin=?1 AND user_id=?2) AS queued,
        (SELECT COUNT(*) FROM local_staff_receipt_v1 WHERE api_origin=?1 AND user_id=?2) AS receipts`,origin,userId);
      if(!summary)throw new Error('Local review unavailable');
      return {...summary,unsaved:local.unwrittenDrafts(userId)};
    },
    async readCache<T>(scope:Scope,key:string,stamp:number|undefined){
      if(!fence.matches(scope.userId,stamp))return undefined;
      const result=await local.readCache<T>(scope,key);
      return fence.matches(scope.userId,stamp)?result:undefined;
    },
    writeCache(scope:Scope,key:string,value:unknown,stamp:number|undefined){
      return fence.edit(async()=>{if(fence.matches(scope.userId,stamp))await local.writeCache(scope,key,value);});
    },
    async readCursor(scope:Scope,stamp:number|undefined){
      if(!fence.matches(scope.userId,stamp))return undefined;
      const cursor=await local.readCursor(scope);
      return fence.matches(scope.userId,stamp)?cursor:undefined;
    },
    saveCursor(scope:Scope,cursor:number,stamp:number|undefined){
      return fence.edit(async()=>{if(fence.matches(scope.userId,stamp))await local.saveCursor(scope,cursor);});
    },
    clearAccountCache(userId:string){
      // Local intent, outbox leases/ACKs, and credential receipt-only rows deliberately stay untouched.
      return fence.edit(async()=>{
        await sql.runAsync('DELETE FROM local_read_cache_v1 WHERE api_origin=? AND user_id=?',origin,userId);
        await sql.runAsync('DELETE FROM local_sync_v1 WHERE api_origin=? AND user_id=?',origin,userId);
        await local.forgetUnwritten(userId);
      });
    },
  };
}
