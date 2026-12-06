import { healthResponse } from '@kanghan/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { Bindings,Db } from './auth/config';
import { authFor } from './auth/config';
import { ApiError,execute,guard,record,statement } from './commands';

import type {C,Env} from './http';
import { cash,command,err,input,json,requireRole,uuid,ver } from './http';
import { registerOrderRoutes } from './orders';
import { registerKds } from './kds';
import { registerOperationsStatus } from './operations-status';
import { registerCatalogAdmin } from './catalog-admin';
import { registerMergeRoute } from './merge';
import { registerSyncRoutes } from './sync';
import { registerBusinessSettings } from './business-settings';
import { registerStaffRoutes, usernameField } from './staff';
import { registerRealtimeGrant,registerRealtimeUpgrade,wakeRealtime } from './realtime';
import { registerPushDevices } from './push-devices';
import { runPushBatch } from './push-dispatch';
export { LocationRealtime } from './realtime';

const app = new Hono<Env>();
const pos = z.string().trim().min(1).refine(s=>[...s].length<=80 && ! /\p{Cc}/u.test(s));
const createInput=z.object({clientTicketId:uuid,position:pos,guestCount:z.number().int().min(1).max(999).optional(),
  note:z.string().trim().max(250).optional(),confirmDuplicate:z.boolean().optional(),expectedBusinessDayId:uuid.optional()}).strict()
  .transform(x=>({id:x.clientTicketId,position:x.position,guests:x.guestCount??null,note:x.note??'',confirmed:x.confirmDuplicate??false,expectedDay:x.expectedBusinessDayId}));

function today(epoch:number,tz:string){
  const parts=new Intl.DateTimeFormat('en',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(epoch);
  const part=(type:string)=>parts.find(p=>p.type===type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
const editable=['OWNER','STAFF'] as const;
const openTicket="status IN ('OPEN','BILL_REQUESTED')";
const ticketSelect='id,ticket_no AS ticketNo,position,status,version,guest_count AS guestCount,note,business_day_id AS businessDayId';
type Ticket={id:string;ticketNo:number;position:string;status:string;version:number;guestCount:number|null;note:string;businessDayId:string};
const findTicket=(db:Db,loc:string,id:string)=>statement(db,`SELECT ${ticketSelect} FROM tickets WHERE location_id=? AND id=?`,loc,id).first<Ticket>();
const openDay=(db:Db,loc:string)=>statement(db,"SELECT id FROM business_days WHERE location_id=? AND status='OPEN'",loc).first<{id:string}>();

app.use('*',async(c,next)=>{
  c.set('requestId',crypto.randomUUID()); c.header('X-Request-Id',c.get('requestId'));
  await next();
});
app.get('/health', c => c.json(healthResponse.parse({
  service: 'kanghan-pos', status: 'ok', release: 'foundation'
})));
app.use('/api/v1/*',async(c,next)=>{
  c.header('Cache-Control','no-store');
  await next();
});
app.use('/api/v1/*',bodyLimit({maxSize:65536,onError:c=>c.json({error:{code:'BODY_TOO_LARGE'}},413)}));
app.post('/api/v1/auth/sign-in/username',async c=>{
  const auth=authFor(c.env);
  if(!auth || !c.env.DB) throw new ApiError('DEPENDENCY_UNAVAILABLE',503);
  const origin=new URL(c.env.BETTER_AUTH_URL as string).origin;
  if(c.req.header('origin')!==origin) throw new ApiError('FORBIDDEN',403);
  const body=await input(c,z.object({username:usernameField,password:z.string().min(1).max(128),rememberMe:z.boolean().optional()}).strict());
  const db=c.env.DB;
  const managed=()=>statement(db,`SELECT s.version,m.active FROM managed_staff s JOIN user u ON u.id=s.user_id
    JOIN memberships m USING(location_id,user_id) WHERE u.username=?`,body.username).first<{version:number;active:number}>();
  const before=await managed();
  const headers=new Headers(c.req.raw.headers);
  headers.delete('Content-Length');
  headers.set('Content-Type','application/json');
  const reply=await auth.handler(new Request(c.req.url,{method:'POST',headers,body:JSON.stringify(body)}));
  if(!reply.ok) return reply;
  const after=await managed();
  if((before || after) && (!before || !after?.active || before.version!==after.version)){
    // No credential or newly minted session is returned if account state changed during sign-in.
    const data=await reply.json() as {token?:unknown};
    if(typeof data.token==='string') await db.batch([statement(db,'DELETE FROM session WHERE token=?',data.token)]);
    throw new ApiError('UNAUTHENTICATED',401);
  }
  const publicHeaders=new Headers(reply.headers);
  publicHeaders.delete('Content-Length');
  publicHeaders.set('Cache-Control','no-store');
  return Response.json({success:true},{headers:publicHeaders});
});
function authHandler(c:C){
  const auth=authFor(c.env);
  if(!auth) throw new ApiError('DEPENDENCY_UNAVAILABLE',503);
  if(c.req.header('origin')!==new URL(c.env.BETTER_AUTH_URL as string).origin) throw new ApiError('FORBIDDEN',403);
  return auth.handler(c.req.raw);
}
app.post('/api/v1/auth/sign-out',authHandler);
app.all('/api/v1/auth/*',c=>err(c,new ApiError('NOT_FOUND',404)));

registerRealtimeUpgrade(app);
app.use('/api/v1/*',async(c,next)=>{
  const auth=authFor(c.env);
  if(!auth || !c.env.DB) throw new ApiError('DEPENDENCY_UNAVAILABLE',503);
  if(c.req.method!=='GET' && c.req.header('origin')!==new URL(c.env.BETTER_AUTH_URL as string).origin) throw new ApiError('FORBIDDEN',403);
  const session=await auth.api.getSession({headers:c.req.raw.headers});
  if(!session) throw new ApiError('UNAUTHENTICATED',401);
  c.set('db',c.env.DB); c.set('actor',session.user.id); c.set('session',session.session.id);
  if(c.req.path!=='/api/v1/me'){
    const id=c.req.header('X-Location-Id');
    if(!id || id.length>80) throw new ApiError('LOCATION_REQUIRED',400);
    const rows=await statement(c.env.DB,`SELECT r.role,l.timezone FROM active_roles r
      JOIN business_locations l ON l.id=r.location_id WHERE r.user_id=? AND r.location_id=?`,session.user.id,id).all<{role:string;timezone:string}>();
    if(!rows.results.length) throw new ApiError('FORBIDDEN',403);
    c.set('location',id); c.set('timezone',rows.results[0].timezone); c.set('roles',rows.results.map(r=>r.role));
  }
  await next();
  const loc=c.get('location'),ns=c.env.REALTIME;
  if(ns&&loc&&c.req.method!=='GET'&&(c.res.ok||(c.res.status===422&&c.req.path.endsWith('/orders')))&&!c.req.path.startsWith('/api/v1/realtime/')&&!c.req.path.startsWith('/api/v1/devices')){
    // A wake is an acceleration only. A durable alarm catches commits missed by this call.
    try{c.executionCtx.waitUntil(wakeRealtime(ns,loc).catch(()=>{}));}catch{/* no runtime lifecycle hook; DO alarm remains authoritative for delivery */}
  }
});
registerRealtimeGrant(app);
registerPushDevices(app);
app.get('/api/v1/me',async c=>{
  const actor=c.get('actor');
  const db=c.get('db');
  const roles=await statement(db,'SELECT r.location_id AS locationId,l.name AS locationName,r.role FROM active_roles r JOIN business_locations l ON l.id=r.location_id WHERE r.user_id=? ORDER BY r.location_id,r.role',actor).all();
  const stations=await statement(db,`SELECT s.location_id AS locationId,s.id AS stationId,s.name AS stationName
    FROM stations s WHERE EXISTS(SELECT 1 FROM active_roles r WHERE r.user_id=? AND r.location_id=s.location_id
      AND (r.role='OWNER' OR (r.role='PRODUCTION' AND s.active=1 AND EXISTS(SELECT 1 FROM station_assignments a
        WHERE a.user_id=r.user_id AND a.location_id=s.location_id AND a.station_id=s.id)))) ORDER BY s.location_id,s.id`,actor).all();
  const own=await statement(db,'SELECT name FROM user WHERE id=?',actor).first<{name:string}>();
  return json(c,{userId:actor,displayName:own?.name??'',roles:roles.results,stations:stations.results});
});
app.get('/api/v1/commands/:key',async c=>{
  const key=uuid.safeParse(c.req.param('key'));
  if (!key.success) throw new ApiError('INVALID_INPUT',400);
  const row=await statement(c.get('db'),`SELECT result_json FROM command_receipts
    WHERE location_id=? AND actor_id=? AND command_id=?`,c.get('location'),c.get('actor'),key.data.toLowerCase()).first<{result_json:string}>();
  if(!row) throw new ApiError('NOT_FOUND',404);
  return json(c,{state:'COMMITTED',result:JSON.parse(row.result_json) as unknown});
});
app.get('/api/v1/business-days/current',async c=>{
  requireRole(c,...editable);
  const day=await statement(c.get('db'),"SELECT id,business_date AS date FROM business_days WHERE location_id=? AND status='OPEN'",
    c.get('location')).first<{id:string;date:string}>();
  return json(c,{day});
});
app.post('/api/v1/business-days/open',async c=>{
  requireRole(c,'OWNER');
  const {openingFloatLak}=await input(c,z.object({openingFloatLak:cash}).strict());
  const cmd=command(c);
  const result=await execute(cmd,['OWNER'],['day.open',openingFloatLak],async hash=>{
    const id=crypto.randomUUID();
    const date=today(cmd.now,c.get('timezone'));
    const body={id,date,openingFloatLak,status:'OPEN'};
    return [statement(cmd.db,`INSERT INTO business_days(location_id,id,business_date,opened_at,opened_by,opening_float_lak,status)
      VALUES (?,?,?,?,?,?,'OPEN')`,cmd.location,id,date,cmd.time,cmd.actor,openingFloatLak),
      ...record(cmd,hash,{action:'day.open',eventType:'business_day.opened',entity:id,version:1,body:{id,date,status:'OPEN'}},'?', [JSON.stringify(body)])];
  },async()=>new ApiError('BUSINESS_DAY_CONFLICT',409));
  return json(c,result,201);
});
app.get('/api/v1/tickets',async c=>{
  requireRole(c,...editable);
  const n=z.coerce.number().int().min(1).max(100).safeParse(c.req.query('limit')??50);
  const after=z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).safeParse(c.req.query('after')??0);
  const view=z.enum(['ALL','READY','BILL_REQUESTED']).safeParse(c.req.query('view')??'ALL');
  const search=c.req.query('search')?.trim()??'';
  if(!n.success||!after.success||!view.success||search.length>80)throw new ApiError('INVALID_INPUT',400);
  // Base-item subtotal only; this route never computes an amount due, VAT or settlement.
  const ready=`SELECT COUNT(*) FROM order_batches b JOIN order_items i ON i.location_id=b.location_id AND i.batch_id=b.id
    JOIN production_units u ON u.location_id=i.location_id AND u.item_id=i.id
    WHERE b.location_id=t.location_id AND b.ticket_id=t.id AND u.status='READY'`;
  const row=await statement(c.get('db'),`WITH allowed AS (
      SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
      WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4 AND r.role IN ('OWNER','STAFF')
    ), page AS (
      SELECT t.id,t.ticket_no,t.position,t.status,t.version,t.guest_count,t.created_at,t.business_day_id,
        (${ready}) AS readyCount, (SELECT COALESCE(SUM(a.base_lak),0)
          FROM bills b JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id
          WHERE b.location_id=t.location_id AND b.ticket_id=t.id AND a.active=1) AS itemSubtotalLak
      FROM tickets t WHERE t.location_id=?1 AND t.ticket_no>?5 AND ${openTicket} AND EXISTS(SELECT 1 FROM allowed)
        AND (instr(lower(t.position),lower(?6))>0 OR CAST(t.ticket_no AS TEXT)=?7)
        AND (?8='ALL' OR (?8='BILL_REQUESTED' AND t.status='BILL_REQUESTED') OR (?8='READY' AND (${ready})>0))
      ORDER BY t.ticket_no LIMIT ?9
    ) SELECT EXISTS(SELECT 1 FROM allowed) AS authorized,(SELECT json_group_array(json_object(
      'id',id,'ticketNo',ticket_no,'position',position,'status',status,'version',version,'guestCount',guest_count,
      'createdAt',created_at,'businessDayId',business_day_id,'readyCount',readyCount,'itemSubtotalLak',itemSubtotalLak)) FROM page) AS tickets`,
  c.get('location'),c.get('actor'),c.get('session'),Date.now(),after.data,search,search.replace(/^#/,''),view.data,n.data+1)
    .first<{authorized:number;tickets:string}>();
  if(!row?.authorized)throw new ApiError('FORBIDDEN',403);
  const items=JSON.parse(row.tickets) as {ticketNo:number}[];
  const tickets=items.slice(0,n.data);
  return json(c,{tickets,nextCursor:items.length>n.data?tickets.at(-1)?.ticketNo??null:null});
});
app.get('/api/v1/tickets/:id',async c=>{
  requireRole(c,...editable);
  const result=await statement(c.get('db'),`SELECT ${ticketSelect},(SELECT COALESCE(SUM(a.base_lak),0)
    FROM bills b JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id
    WHERE b.location_id=t.location_id AND b.ticket_id=t.id AND a.active=1) AS itemSubtotalLak,
    (SELECT json_group_array(json_object('batchId',batchId,'itemId',itemId,'name',name,'quantity',quantity,
    'unitPriceLak',unitPriceLak,'note',note,'unitId',unitId,'ordinal',ordinal,'stationId',stationId,'stationName',stationName,
    'submittedAt',submittedAt,'status',unitStatus,'version',unitVersion))
    FROM (SELECT b.id AS batchId,i.id AS itemId,i.name_snapshot AS name,i.qty AS quantity,i.unit_price_lak AS unitPriceLak,i.note,
    u.id AS unitId,u.ordinal,u.station_id AS stationId,s.name AS stationName,b.created_at AS submittedAt,u.status AS unitStatus,u.version AS unitVersion
    FROM order_batches b JOIN order_items i ON i.location_id=b.location_id AND i.batch_id=b.id
    JOIN production_units u ON u.location_id=i.location_id AND u.item_id=i.id
    JOIN stations s ON s.location_id=u.location_id AND s.id=u.station_id
    WHERE b.location_id=t.location_id AND b.ticket_id=t.id ORDER BY b.created_at,b.id,i.id,u.ordinal)) AS portionsJson,
    (SELECT target_id FROM ticket_merges m WHERE m.location_id=t.location_id AND m.source_id=t.id) AS mergedInto
    FROM tickets t WHERE location_id=? AND id=?`,c.get('location'),c.req.param('id')).first<Ticket&{itemSubtotalLak:number;portionsJson:string}>();
  if(!result) throw new ApiError('NOT_FOUND',404);
  const {portionsJson,...summary}=result;
  return json(c,{...summary,portions:JSON.parse(portionsJson) as unknown});
});
app.post('/api/v1/tickets',async c=>{
  requireRole(c,...editable);
  const b=await input(c,createInput);
  const cmd=command(c);
  const result=await execute(cmd,editable,['ticket.create',b],async hash=>{
    const day=await openDay(cmd.db,cmd.location);
    if(!day) throw new ApiError('DAY_CLOSED',409);
    if(b.expectedDay&&day.id!==b.expectedDay)throw new ApiError('BUSINESS_DAY_CHANGED',409);
    const currentDay=guard(cmd,"EXISTS(SELECT 1 FROM business_days WHERE location_id=? AND id=? AND status='OPEN')",cmd.location,day.id);
    const confirmed=guard(cmd,`?=1 OR NOT EXISTS(SELECT 1 FROM tickets WHERE location_id=? AND business_day_id=? AND position=? AND ${openTicket})`,
      Number(b.confirmed),cmd.location,day.id,b.position);
    const bump=statement(cmd.db,`INSERT INTO counters(location_id,kind,value) VALUES (?,'ticket',1)
      ON CONFLICT(location_id,kind) DO UPDATE SET value=value+1`,cmd.location);
    const insert=statement(cmd.db,`INSERT INTO tickets(location_id,id,business_day_id,ticket_no,position,guest_count,note,created_by,created_at)
      VALUES(?,?,?,(SELECT value FROM counters WHERE location_id=? AND kind='ticket'),?,?,?,?,?)`,
      cmd.location,b.id,day.id,cmd.location,b.position,b.guests,b.note,cmd.actor,cmd.time);
    return [currentDay,confirmed,bump,insert,...record(cmd,hash,{action:'ticket.create',eventType:'ticket.created',entity:b.id,version:1,
      body:{id:b.id,position:b.position}},`(SELECT json_object('id',id,'ticketNo',ticket_no,'position',position,'guestCount',guest_count,
        'note',note,'status',status,'version',version,'businessDayId',business_day_id) FROM tickets WHERE location_id=? AND id=?)`,[cmd.location,b.id])];
  },async()=>{
    const day=await openDay(cmd.db,cmd.location);
    if(!day) return new ApiError('DAY_CLOSED',409);
    if(b.expectedDay&&day.id!==b.expectedDay)return new ApiError('BUSINESS_DAY_CHANGED',409);
    const duplicate=await statement(cmd.db,`SELECT id FROM tickets WHERE location_id=? AND business_day_id=? AND position=? AND ${openTicket}`,cmd.location,day.id,b.position).first();
    return new ApiError(duplicate&&!b.confirmed?'DUPLICATE_POSITION':'TICKET_CONFLICT',409);
  });
  return json(c,result,201);
});
registerStaffRoutes(app);
registerBusinessSettings(app);
registerOperationsStatus(app);
registerSyncRoutes(app);
registerOrderRoutes(app);
registerKds(app);
registerCatalogAdmin(app);
registerMergeRoute(app);
app.post('/api/v1/tickets/:id/:action',async c=>{
  requireRole(c,...editable);
  const id=c.req.param('id');
  if(!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND',404);
  const action=c.req.param('action');
  if(action!=='move'&&action!=='request-bill') throw new ApiError('NOT_FOUND',404);
  const data=action==='move' ?
    await input(c,z.object({position:pos,expectedVersion:ver}).strict()) :
    await input(c,z.object({expectedVersion:ver}).strict());
  const cmd=command(c);
  const result=await execute(cmd,editable,[action,id,data],async hash=>{
    const old=await findTicket(cmd.db,cmd.location,id);
    if(!old) throw new ApiError('NOT_FOUND',404);
    const position='position' in data && typeof data.position==='string' ? data.position : old.position;
    const status=action==='request-bill'?'BILL_REQUESTED':old.status;
    const version=data.expectedVersion+1;
    return [
      guard(cmd,`EXISTS(SELECT 1 FROM tickets t JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
      WHERE t.location_id=? AND t.id=? AND t.version=? AND t.status IN ('OPEN','BILL_REQUESTED') AND d.status='OPEN')`,
        cmd.location,id,data.expectedVersion),
      statement(cmd.db,'UPDATE tickets SET position=?,status=?,version=? WHERE location_id=? AND id=?',position,status,version,cmd.location,id),
      ...(action==='move'?[statement(cmd.db,'INSERT INTO ticket_location_history VALUES(?,?,?,?,?,?,?)',
        crypto.randomUUID(),cmd.location,id,cmd.actor,old.position,position,cmd.time)]:[]),
      ...record(cmd,hash,{action:`ticket.${action}`,eventType:action==='move'?'ticket.moved':'ticket.bill_requested',entity:id,version,
        body:{id,position,status,version},before:{position:old.position,status:old.status,version:old.version}}),
    ];
  },async()=>new ApiError('TICKET_CONFLICT',409));
  return json(c,result);
});
app.notFound(c=>err(c,new ApiError('NOT_FOUND',404)));
app.onError((e,c)=>err(c,e instanceof ApiError?e:new ApiError('DEPENDENCY_UNAVAILABLE',503)));
// The app stays injectable for local tests; only Worker cron calls the optional push dispatcher.
export { app };
export default {
  fetch: app.fetch,
  scheduled(_event:unknown,env:Bindings,ctx:{waitUntil(promise:Promise<unknown>):void}){
    ctx.waitUntil(runPushBatch(env,fetch));
  },
};
