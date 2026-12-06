import type {Hono} from 'hono';
import {z} from 'zod';
import {ApiError,execute,guard,record,statement} from './commands';
import type {Env} from './http';
import {command,input,json,requireRole,uuid,ver} from './http';

export function registerMergeRoute(app:Hono<Env>){
  app.post('/api/v1/tickets/merge',async c=>{
    requireRole(c,'OWNER','STAFF');
    const b=await input(c,z.object({sourceId:uuid,targetId:uuid,sourceVersion:ver,targetVersion:ver}).strict().refine(x=>x.sourceId!==x.targetId));
    const cmd=command(c);
    const result=await execute(cmd,['OWNER','STAFF'],['ticket.merge',b],async hash=>{
      const ids=await statement(cmd.db,'SELECT id FROM tickets WHERE location_id=? AND id IN (?,?)',cmd.location,b.sourceId,b.targetId).all();
      if(ids.results.length!==2) throw new ApiError('NOT_FOUND',404);
      const body={sourceId:b.sourceId,targetId:b.targetId,targetVersion:b.targetVersion+1};
      return [
        guard(cmd,`EXISTS(SELECT 1 FROM tickets s JOIN tickets t ON t.location_id=s.location_id AND t.business_day_id=s.business_day_id
          JOIN business_days d ON d.location_id=s.location_id AND d.id=s.business_day_id
          WHERE s.location_id=? AND s.id=? AND t.id=? AND s.version=? AND t.version=? AND d.status='OPEN'
          AND s.status IN ('OPEN','BILL_REQUESTED') AND t.status IN ('OPEN','BILL_REQUESTED'))`,
          cmd.location,b.sourceId,b.targetId,b.sourceVersion,b.targetVersion),
        // Before finance is introduced, conservatively disallow any historical bill on either ticket.
        // Finance integration must also guard payment/refund/lock/split facts in this transaction.
        guard(cmd,`NOT EXISTS(SELECT 1 FROM bills WHERE location_id=? AND ticket_id IN (?,?) AND status<>'OPEN')`,cmd.location,b.sourceId,b.targetId),
        guard(cmd,`(SELECT COALESCE(SUM(a.base_lak),0) FROM bill_allocations a JOIN bills b
          ON b.location_id=a.location_id AND b.id=a.bill_id WHERE b.location_id=? AND b.ticket_id IN (?,?) AND a.active=1)<=?`,
          cmd.location,b.sourceId,b.targetId,Number.MAX_SAFE_INTEGER),
        statement(cmd.db,`INSERT INTO bills(location_id,id,ticket_id) SELECT ?,?,? WHERE NOT EXISTS
          (SELECT 1 FROM bills WHERE location_id=? AND ticket_id=? AND status='OPEN')`,cmd.location,crypto.randomUUID(),b.targetId,cmd.location,b.targetId),
        statement(cmd.db,`UPDATE bill_allocations SET bill_id=(SELECT id FROM bills WHERE location_id=? AND ticket_id=? AND status='OPEN')
          WHERE location_id=? AND active=1 AND bill_id IN (SELECT id FROM bills WHERE location_id=? AND ticket_id=? AND status='OPEN')`,
          cmd.location,b.targetId,cmd.location,cmd.location,b.sourceId),
        statement(cmd.db,"UPDATE bills SET status='SUPERSEDED' WHERE location_id=? AND ticket_id=? AND status='OPEN'",cmd.location,b.sourceId),
        statement(cmd.db,'UPDATE order_batches SET ticket_id=? WHERE location_id=? AND ticket_id=?',b.targetId,cmd.location,b.sourceId),
        statement(cmd.db,`UPDATE tickets SET status='MERGED',version=version+1 WHERE location_id=? AND id=?`,cmd.location,b.sourceId),
        statement(cmd.db,`UPDATE tickets SET status='OPEN',version=version+1 WHERE location_id=? AND id=?`,cmd.location,b.targetId),
        statement(cmd.db,'INSERT INTO ticket_merges VALUES(?,?,?,?,?)',cmd.location,b.sourceId,b.targetId,cmd.actor,cmd.time),
        ...record(cmd,hash,{action:'ticket.merge',eventType:'ticket.merged',entity:b.targetId,version:body.targetVersion,body,
          before:{sourceVersion:b.sourceVersion,targetVersion:b.targetVersion}}),
      ];
    },async()=>new ApiError('TICKET_CONFLICT',409));
    return json(c,result);
  });
}
