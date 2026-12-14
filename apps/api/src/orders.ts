import type { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from './auth/config';
import { ApiError,execute,guard,record,statement } from './commands';
import type { Env } from './http';
import { command,input,json,requireRole,uuid,ver } from './http';
type Unit={id:string;station_id:string;status:string;version:number};
const editable=['OWNER','STAFF'] as const;
const production=['OWNER','PRODUCTION'] as const;
const assigned=(db:Db,loc:string,actor:string,station:string)=>statement(db,`SELECT 1 AS ok FROM station_assignments
  WHERE location_id=? AND user_id=? AND station_id=?`,loc,actor,station).first<{ok:number}>();
const inspect=(db:Db,loc:string,unit:string)=>statement(db,`SELECT id,station_id,status,version FROM production_units
  WHERE location_id=? AND id=?`,loc,unit).first<Unit>();

export function registerOrderRoutes(app:Hono<Env>){
  app.get('/api/v1/stations/:id/tasks',async c=>{
    requireRole(c,...production);
    const db=c.get('db');
    const loc=c.get('location');
    const id=c.req.param('id');
    if(!c.get('roles').includes('OWNER') && !await assigned(db,loc,c.get('actor'),id)) throw new ApiError('FORBIDDEN',403);
    const station=await statement(db,'SELECT id,name FROM stations WHERE location_id=? AND id=?',loc,id).first();
    if(!station) throw new ApiError('NOT_FOUND',404);
    const status=c.req.query('status');
    if(status && !['PENDING','PREPARING','READY','CANCELLED'].includes(status)) throw new ApiError('INVALID_INPUT',400);
    const after=c.req.query('after')??'';
    if(after && !uuid.safeParse(after).success) throw new ApiError('INVALID_INPUT',400);
    const {results}=await statement(db,`SELECT u.id,u.ordinal,u.status,u.version,i.name_snapshot AS name,i.note,
      t.id AS ticketId,t.position,b.created_at AS submittedAt FROM production_units u
      JOIN order_items i ON u.location_id=i.location_id AND u.item_id=i.id
      JOIN order_batches b ON b.location_id=i.location_id AND b.id=i.batch_id
      JOIN tickets t ON t.location_id=b.location_id AND t.id=b.ticket_id
      WHERE u.location_id=? AND u.station_id=? AND u.id>? AND ((? IS NULL AND u.status IN ('PENDING','PREPARING')) OR u.status=?)
      ORDER BY u.id LIMIT 101`,loc,id,after,status??null,status??null).all<{id:string}>();
    return json(c,{station,units:results.slice(0,100),nextCursor:results.length>100 ? results[99].id : null});
  });
  app.post('/api/v1/production/units/:id/:action',async c=>{
    requireRole(c,...production);
    const id=c.req.param('id');
    const action=c.req.param('action');
    if(!uuid.safeParse(id).success || (action!=='start'&&action!=='ready')) throw new ApiError('NOT_FOUND',404);
    const {expectedVersion}=await input(c,z.object({expectedVersion:ver}).strict());
    const cmd=command(c);
    const existing=await inspect(cmd.db,cmd.location,id);
    if(!existing) throw new ApiError('NOT_FOUND',404);
    if(!c.get('roles').includes('OWNER')&&!await assigned(cmd.db,cmd.location,cmd.actor,existing.station_id)) throw new ApiError('FORBIDDEN',403);
    const result=await execute(cmd,production,['production',action,id,expectedVersion],async hash=>{
      const [prior,next]=action==='start'?['PENDING','PREPARING']:['PREPARING','READY'];
      const version=expectedVersion+1;
      const body={id,stationId:existing.station_id,status:next,version};
      return [
        guard(cmd,`EXISTS(SELECT 1 FROM production_units u JOIN active_roles r ON r.location_id=u.location_id
          WHERE u.location_id=? AND u.id=? AND u.station_id=? AND u.version=? AND u.status=? AND r.user_id=?
          AND (r.role='OWNER' OR (r.role='PRODUCTION' AND EXISTS(SELECT 1 FROM station_assignments a
          WHERE a.location_id=u.location_id AND a.user_id=r.user_id AND a.station_id=u.station_id))))`,
          cmd.location,id,existing.station_id,expectedVersion,prior,cmd.actor),
        statement(cmd.db,'UPDATE production_units SET status=?,version=? WHERE location_id=? AND id=?',next,version,cmd.location,id),
        statement(cmd.db,'INSERT INTO production_events(location_id,unit_id,version,actor_id,prior_status,next_status,created_at) VALUES (?,?,?,?,?,?,?)',cmd.location,id,version,cmd.actor,prior,next,cmd.time),
        ...record(cmd,hash,{action:`production.${action}`,eventType:action==='start'?'production.started':'production.ready',
          entity:id,version,body,before:{status:prior,version:expectedVersion}}),
      ];
    },async()=>new ApiError('STATE_CONFLICT',409));
    return json(c,result);
  });
  const unitTarget=z.object({id:uuid,expectedVersion:ver}).strict();
  const targets=z.array(unitTarget).min(1).max(25).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length);
  app.post('/api/v1/production/units/bulk',async c=>{
    requireRole(c,...production);
    const {action,units}=await input(c,z.object({action:z.enum(['START','READY']),units:targets}).strict());
    const cmd=command(c);
    const ids=JSON.stringify(units.map(u=>u.id));
    const isOwner=Number(c.get('roles').includes('OWNER'));
    const access=await statement(cmd.db,`SELECT COUNT(*) AS n FROM production_units u
      WHERE u.location_id=? AND u.id IN (SELECT value FROM json_each(?)) AND (?=1 OR EXISTS
        (SELECT 1 FROM station_assignments a WHERE a.location_id=u.location_id AND a.station_id=u.station_id AND a.user_id=?))`,
      cmd.location,ids,isOwner,cmd.actor).first<{n:number}>();
    if(access?.n!==units.length) throw new ApiError('NOT_FOUND',404);
    const [prior,next]=action==='START'?['PENDING','PREPARING']:['PREPARING','READY'];
    const result=await execute(cmd,production,['production.bulk',action,units],async hash=>{
      const changes=JSON.stringify(units);
      const entity=crypto.randomUUID();
      const items=units.map(u=>({id:u.id,version:u.expectedVersion+1,status:next}));
      return [
        guard(cmd,`(SELECT COUNT(*) FROM production_units u JOIN json_each(?) j ON j.value->>'id'=u.id
        WHERE u.location_id=? AND u.status=? AND u.version=j.value->>'expectedVersion' AND EXISTS
          (SELECT 1 FROM active_roles r WHERE r.location_id=u.location_id AND r.user_id=? AND (r.role='OWNER'
          OR (r.role='PRODUCTION' AND EXISTS(SELECT 1 FROM station_assignments a
          WHERE a.location_id=u.location_id AND a.station_id=u.station_id AND a.user_id=r.user_id)))))=?`,
          changes,cmd.location,prior,cmd.actor,units.length),
        statement(cmd.db,'UPDATE production_units SET status=?,version=version+1 WHERE location_id=? AND id IN (SELECT value FROM json_each(?))',next,cmd.location,ids),
        statement(cmd.db,`INSERT INTO production_events(location_id,unit_id,version,actor_id,prior_status,next_status,created_at)
          SELECT location_id,id,version,?,?,?,? FROM production_units WHERE location_id=? AND id IN (SELECT value FROM json_each(?))`,
          cmd.actor,prior,next,cmd.time,cmd.location,ids),
        ...record(cmd,hash,{action:`production.bulk.${action}`,eventType:action==='START'?'production.started':'production.ready',entity,version:1,body:{units:items}}),
      ];
    },async()=>new ApiError('STATE_CONFLICT',409));
    return json(c,result);
  });
  app.post('/api/v1/order-items/:id/void',async c=>{
    requireRole(c,...editable);
    const itemId=c.req.param('id');
    if(!uuid.safeParse(itemId).success) throw new ApiError('NOT_FOUND',404);
    const body=await input(c,z.object({units:targets,reason:z.string().trim().min(1).max(250)}).strict());
    const cmd=command(c);
    const result=await execute(cmd,editable,['order.void',itemId,body],async hash=>{
      const target=await statement(cmd.db,`SELECT b.ticket_id FROM order_items i JOIN order_batches b
        ON b.location_id=i.location_id AND b.id=i.batch_id WHERE i.location_id=? AND i.id=?`,cmd.location,itemId).first<{ticket_id:string}>();
      if(!target) throw new ApiError('NOT_FOUND',404);
      const ids=JSON.stringify(body.units.map(u=>u.id));
      const changes=JSON.stringify(body.units);
      const {ticket_id}=target;
      return [
        guard(cmd,`(SELECT COUNT(*) FROM production_units u JOIN json_each(?) j ON j.value->>'id'=u.id
          JOIN bill_allocations a ON a.location_id=u.location_id AND a.unit_id=u.id AND a.active=1
          JOIN bills b ON b.location_id=a.location_id AND b.id=a.bill_id JOIN tickets t ON t.location_id=b.location_id AND t.id=b.ticket_id
          JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
          WHERE u.location_id=? AND u.item_id=? AND u.status='PENDING' AND u.version=j.value->>'expectedVersion'
          AND b.status='OPEN' AND t.id=? AND t.status IN ('OPEN','BILL_REQUESTED') AND d.status='OPEN')=?`,
          changes,cmd.location,itemId,ticket_id,body.units.length),
        statement(cmd.db,"UPDATE production_units SET status='CANCELLED',version=version+1 WHERE location_id=? AND id IN (SELECT value FROM json_each(?))",cmd.location,ids),
        statement(cmd.db,'UPDATE bill_allocations SET active=0 WHERE location_id=? AND active=1 AND unit_id IN (SELECT value FROM json_each(?))',cmd.location,ids),
        statement(cmd.db,'UPDATE tickets SET version=version+1 WHERE location_id=? AND id=?',cmd.location,ticket_id),
        statement(cmd.db,`INSERT INTO production_events(location_id,unit_id,version,actor_id,prior_status,next_status,created_at,reason)
          SELECT location_id,id,version,?,'PENDING','CANCELLED',?,? FROM production_units WHERE location_id=? AND id IN (SELECT value FROM json_each(?))`,
          cmd.actor,cmd.time,body.reason,cmd.location,ids),
        ...record(cmd,hash,{action:'order.void',eventType:'order.item_voided',entity:itemId,version:1,reason:body.reason,
          body:{itemId,ticketId:ticket_id,units:body.units.map(u=>({id:u.id,version:u.expectedVersion+1,status:'CANCELLED'}))}}),
      ];
    },async()=>new ApiError('STATE_CONFLICT',409));
    return json(c,result);
  });

}
