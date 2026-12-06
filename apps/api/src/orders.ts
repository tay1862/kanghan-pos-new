import type { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from './auth/config';
import { ApiError,execute,guard,record,statement } from './commands';
import type { Env } from './http';
import { command,input,json,requireRole,uuid,ver } from './http';
import { NoOrderRoute,recordRouteAlert } from './route-alerts';
type Product={id:string;name:string;price_lak:number;available:number;primary_station_id:string|null;default_station_id:string|null};
type Route={id:string;name:string;active:number;priority:number};
type Unit={id:string;station_id:string;status:string;version:number};
const orders=z.object({
  catalogVersion:ver,
  items:z.array(z.object({productId:z.string().min(1).max(80),quantity:z.number().int().min(1).max(30),
    note:z.string().trim().max(250).default('')}).strict()).min(1).max(12),
}).strict().refine(b=>b.items.reduce((total,item)=>total+item.quantity,0)<=30);
const currentCatalog=(db:Db,loc:string)=>statement(db,'SELECT catalog_version FROM business_locations WHERE id=?',loc).first<{catalog_version:number}>();
const editable=['OWNER','STAFF'] as const;
const production=['OWNER','PRODUCTION'] as const;
const assigned=(db:Db,loc:string,actor:string,station:string)=>statement(db,`SELECT 1 AS ok FROM station_assignments
  WHERE location_id=? AND user_id=? AND station_id=?`,loc,actor,station).first<{ok:number}>();
const ticketInfo=(db:Db,loc:string,id:string)=>statement(db,`SELECT t.status,d.status AS day_status FROM tickets t
  JOIN business_days d ON d.id=t.business_day_id AND d.location_id=t.location_id
  WHERE t.location_id=? AND t.id=?`,loc,id).first<{status:string;day_status:string}>();
const inspect=(db:Db,loc:string,unit:string)=>statement(db,`SELECT id,station_id,status,version FROM production_units
  WHERE location_id=? AND id=?`,loc,unit).first<Unit>();

export function registerOrderRoutes(app:Hono<Env>){
  app.get('/api/v1/products',async c=>{
    requireRole(c,...editable);
    const db=c.get('db');
    const loc=c.get('location');
    const after=c.req.query('after')??'';
    const search=c.req.query('search')?.trim()??'';
    const limit=z.coerce.number().int().min(1).max(100).safeParse(c.req.query('limit')??100);
    if(after.length>80||search.length>80||!limit.success) throw new ApiError('INVALID_INPUT',400);
    // Version and product page come from the same SQL snapshot.
    const row=await statement(db,`SELECT catalog_version AS version, (SELECT json_group_array(json_object('id',id,'name',name,'priceLak',price_lak,'available',available))
      FROM (SELECT id,name,price_lak,available FROM products p WHERE p.location_id=l.id AND p.archived_at IS NULL AND EXISTS (SELECT 1 FROM categories cat WHERE cat.location_id=p.location_id AND cat.id=p.category_id AND cat.archived_at IS NULL) AND id>? AND instr(lower(name),lower(?))>0 ORDER BY id LIMIT ?)) AS page
      FROM business_locations l WHERE id=?`,after,search,limit.data+1,loc).first<{version:number;page:string}>();
    if(!row) throw new ApiError('FORBIDDEN',403);
    const products=JSON.parse(row.page) as {id:string}[];
    const page=products.slice(0,limit.data);
    return json(c,{catalogVersion:row.version,products:page,nextCursor:products.length>limit.data ? page.at(-1)?.id??null : null});
  });
  app.get('/api/v1/stations/:id/availability',async c=>{
    requireRole(c,...production);
    const db=c.get('db'),loc=c.get('location'),id=c.req.param('id');
    if(!c.get('roles').includes('OWNER')&&!await assigned(db,loc,c.get('actor'),id)) throw new ApiError('FORBIDDEN',403);
    const after=c.req.query('after')??'';
    if(id.length>80||after.length>80) throw new ApiError('INVALID_INPUT',400);
    const row=await statement(db,`SELECT l.catalog_version AS version, (SELECT json_group_array(json_object('id',id,'name',name,'available',available)) FROM (
      SELECT p.id,p.name,p.available FROM products p JOIN categories cat ON cat.location_id=p.location_id AND cat.id=p.category_id
      WHERE p.location_id=l.id AND p.archived_at IS NULL AND cat.archived_at IS NULL AND COALESCE(p.primary_station_id,cat.default_station_id)=s.id AND p.id>?
      ORDER BY p.id LIMIT 25)) AS page FROM business_locations l JOIN stations s ON s.location_id=l.id AND s.id=?
      WHERE l.id=?`,after,id,loc).first<{version:number;page:string}>();
    if(!row) throw new ApiError('NOT_FOUND',404);
    const products=JSON.parse(row.page) as {id:string}[];
    return json(c,{catalogVersion:row.version,products:products.slice(0,24),nextCursor:products.length>24?products[23].id:null});
  });
  app.patch('/api/v1/products/:id/availability',async c=>{
    requireRole(c,...production);
    const id=c.req.param('id');
    if(id.length>80) throw new ApiError('INVALID_INPUT',400);
    const inputValue=await input(c,z.object({
      stationId:z.string().min(1).max(80),available:z.boolean(),
      reason:z.string().trim().min(1).max(250),expectedCatalogVersion:ver,
    }).strict());
    const cmd=command(c);
    const {stationId,available,reason,expectedCatalogVersion}=inputValue;
    // Fallback is a routing mechanism, not grant of control over another station's menu.
    const scopeSql=`SELECT p.available FROM products p JOIN categories cat ON cat.location_id=p.location_id AND cat.id=p.category_id
      WHERE p.location_id=? AND p.id=? AND p.archived_at IS NULL AND cat.archived_at IS NULL AND COALESCE(p.primary_station_id,cat.default_station_id)=?
      AND (EXISTS(SELECT 1 FROM active_roles r WHERE r.location_id=p.location_id AND r.user_id=? AND r.role='OWNER')
      OR EXISTS(SELECT 1 FROM station_assignments a WHERE a.location_id=p.location_id AND a.station_id=COALESCE(p.primary_station_id,cat.default_station_id) AND a.user_id=?))`;
    const args=[cmd.location,id,stationId,cmd.actor,cmd.actor] as const;
    if(!await statement(cmd.db,scopeSql,...args).first()) throw new ApiError('NOT_FOUND',404);
    const result=await execute(cmd,production,['product.availability',id,inputValue],async hash=>{
      const old=await statement(cmd.db,scopeSql,...args).first<{available:number}>();
      if(!old) throw new ApiError('NOT_FOUND',404);
      const body={productId:id,stationId,available,catalogVersion:expectedCatalogVersion+1};
      return [
        guard(cmd,`EXISTS(${scopeSql}) AND EXISTS(SELECT 1 FROM business_locations WHERE id=? AND catalog_version=?)`,...args,cmd.location,expectedCatalogVersion),
        statement(cmd.db,'UPDATE products SET available=? WHERE location_id=? AND id=?',Number(available),cmd.location,id),
        ...record(cmd,hash,{action:'product.availability',eventType:'product.availability.changed',entity:id,version:body.catalogVersion,body,
          before:{productId:id,stationId,available:!!old.available,catalogVersion:expectedCatalogVersion},reason}),
      ];
    },async()=>new ApiError('AVAILABILITY_CONFLICT',409));
    return json(c,result);
  });
  app.post('/api/v1/tickets/:id/orders',async c=>{
    requireRole(c,...editable);
    const id=c.req.param('id');
    if(!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND',404);
    const b=await input(c,orders);
    const cmd=command(c);
    const result=await execute(cmd,editable,['order.submit',id,b],async hash=>{
      const t=await ticketInfo(cmd.db,cmd.location,id);
      if(!t) throw new ApiError('NOT_FOUND',404);
      if(t.day_status!=='OPEN') throw new ApiError('DAY_CLOSED',409);
      if(t.status==='MERGED') throw new ApiError('TICKET_MERGED',409);
      if(!['OPEN','BILL_REQUESTED'].includes(t.status)) throw new ApiError('TICKET_CONFLICT',409);
      if((await currentCatalog(cmd.db,cmd.location))?.catalog_version!==b.catalogVersion) throw new ApiError('PRICE_CHANGED',409);
      const requested=[...new Set(b.items.map(x=>x.productId))];
      const [products,stations,rules]=await Promise.all([
        statement(cmd.db,`SELECT p.id,p.name,p.price_lak,p.available,p.primary_station_id,c.default_station_id
        FROM products p JOIN categories c ON p.location_id=c.location_id AND p.category_id=c.id
        WHERE p.location_id=? AND p.archived_at IS NULL AND c.archived_at IS NULL AND p.id IN (SELECT value FROM json_each(?))`,cmd.location,JSON.stringify(requested)).all<Product>(),
        statement(cmd.db,'SELECT id,name,active FROM stations WHERE location_id=?',cmd.location).all<Route>(),
        statement(cmd.db,`SELECT product_id,station_id FROM routing_rules WHERE location_id=?
          AND product_id IN (SELECT value FROM json_each(?)) ORDER BY priority`,cmd.location,JSON.stringify(requested)).all<{product_id:string;station_id:string}>(),
      ]);
      const plan=b.items.map(i=>{
        const product=products.results.find(p=>p.id===i.productId);
        if(!product?.available) throw new ApiError('PRODUCT_UNAVAILABLE',422);
        const primary=product.primary_station_id??product.default_station_id;
        if(!primary) throw new NoOrderRoute(product.id);
        const targets=[primary,...rules.results.filter(r=>r.product_id===i.productId).map(r=>r.station_id)];
        const station=targets.map(target=>stations.results.find(s=>s.id===target)).find(s=>s?.active===1);
        if(!station) throw new NoOrderRoute(product.id);
        return {...i,id:crypto.randomUUID(),product,station,unitIds:Array.from({length:i.quantity},()=>crypto.randomUUID())};
      });
      const totalLak=plan.reduce((total,i)=>total+i.product.price_lak*i.quantity,0);
      if(!Number.isSafeInteger(totalLak)) throw new ApiError('INVALID_TOTAL',422);
      const batchId=crypto.randomUUID();
      const billId=crypto.randomUUID();
      const units=plan.flatMap(item=>item.unitIds.map((u,idx)=>({id:u,item:item.id,station:item.station.id,ordinal:idx+1,price:item.product.price_lak})));
      const items=plan.map(i=>({id:i.id,quantity:i.quantity,stationId:i.station.id,unitIds:i.unitIds}));
      const snapshot=plan.map(i=>({id:i.id,product:i.product.id,name:i.product.name,quantity:i.quantity,price:i.product.price_lak,note:i.note,station:i.station.id,stationName:i.station.name}));
      const body={ticketId:id,batchId,totalLak,items};
      return [
        guard(cmd,`EXISTS(SELECT 1 FROM tickets t JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
          JOIN business_locations l ON l.id=t.location_id WHERE t.location_id=? AND t.id=?
          AND t.status IN ('OPEN','BILL_REQUESTED') AND d.status='OPEN' AND l.catalog_version=?)`,cmd.location,id,b.catalogVersion),
        statement(cmd.db,"UPDATE tickets SET version=version+1,status='OPEN' WHERE location_id=? AND id=?",cmd.location,id),
        statement(cmd.db,'INSERT INTO order_batches VALUES (?,?,?,?,?,?,?)',cmd.location,batchId,id,id,cmd.actor,cmd.key,cmd.time),
        statement(cmd.db,`INSERT INTO order_items
          SELECT ?,value->>'id',?,value->>'product',value->>'name',value->>'quantity',value->>'price',
          value->>'note',value->>'station',value->>'stationName' FROM json_each(?)`,cmd.location,batchId,JSON.stringify(snapshot)),
        statement(cmd.db,`INSERT INTO production_units(location_id,id,item_id,station_id,ordinal)
          SELECT ?,value->>'id',value->>'item',value->>'station',value->>'ordinal' FROM json_each(?)`,cmd.location,JSON.stringify(units)),
        statement(cmd.db,`INSERT OR IGNORE INTO bills(location_id,id,ticket_id) VALUES(?,?,?)`,cmd.location,billId,id),
        guard(cmd,`(SELECT COALESCE(SUM(a.base_lak),0) FROM bill_allocations a JOIN bills b
          ON b.location_id=a.location_id AND b.id=a.bill_id WHERE b.location_id=? AND b.ticket_id=? AND a.active=1)<=?`,
          cmd.location,id,Number.MAX_SAFE_INTEGER-totalLak),
        statement(cmd.db,`INSERT INTO bill_allocations(location_id,bill_id,unit_id,base_lak)
          SELECT ?, (SELECT id FROM bills WHERE location_id=? AND ticket_id=? AND status='OPEN'),value->>'id',value->>'price'
          FROM json_each(?)`,cmd.location,cmd.location,id,JSON.stringify(units)),
        ...record(cmd,hash,{action:'order.submit',eventType:'order.submitted',entity:batchId,version:1,
          body:{ticketId:id,batchId}},`(SELECT json_set(?,'$.ticketVersion',version) FROM tickets WHERE location_id=? AND id=?)`,
          [JSON.stringify(body),cmd.location,id]),
      ];
    },async()=>{
      if((await currentCatalog(cmd.db,cmd.location))?.catalog_version!==b.catalogVersion) return new ApiError('PRICE_CHANGED',409);
      const t=await ticketInfo(cmd.db,cmd.location,id);
      if(t?.day_status==='CLOSED') return new ApiError('DAY_CLOSED',409);
      return new ApiError('TICKET_CONFLICT',409);
    }).catch(async error=>{
      if(error instanceof NoOrderRoute)await recordRouteAlert(cmd,id,error.productId).catch(()=>{});
      throw error;
    });
    return json(c,result,201);
  });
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
    const validWorkDay=`EXISTS (SELECT 1 FROM order_items i JOIN order_batches b ON b.location_id=i.location_id AND b.id=i.batch_id
      JOIN tickets t ON t.location_id=b.location_id AND t.id=b.ticket_id
      JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id
      WHERE i.location_id=u.location_id AND i.id=u.item_id AND d.status='OPEN')`;
  const eligibleReroute=`SELECT s.id,s.name FROM order_items i JOIN products p ON p.location_id=i.location_id AND p.id=i.product_id
    JOIN categories cat ON cat.location_id=p.location_id AND cat.id=p.category_id
    JOIN stations s ON s.location_id=p.location_id AND s.active=1
    WHERE i.location_id=u.location_id AND i.id=u.item_id AND s.id<>u.station_id
    AND (s.id=COALESCE(p.primary_station_id,cat.default_station_id)
      OR EXISTS (SELECT 1 FROM routing_rules r WHERE r.location_id=p.location_id AND r.product_id=p.id AND r.station_id=s.id))`;
  app.get('/api/v1/production/units/:id/reroute-options',async c=>{
    requireRole(c,'OWNER');
    const id=c.req.param('id');
    if(!uuid.safeParse(id).success)throw new ApiError('NOT_FOUND',404);
    const row=await statement(c.get('db'),`SELECT u.id,u.version,u.station_id AS stationId,u.status,
      (${validWorkDay}) AS dayOpen,
      (SELECT json_group_array(json_object('id',x.id,'name',x.name)) FROM (${eligibleReroute} ORDER BY s.name,s.id) x) AS options
      FROM production_units u WHERE u.location_id=? AND u.id=? AND EXISTS (
        SELECT 1 FROM active_roles r JOIN session ss ON ss.user_id=r.user_id
        WHERE r.location_id=u.location_id AND r.user_id=? AND r.role='OWNER' AND ss.id=? AND ss.expires_at>?)`,
      c.get('location'),id,c.get('actor'),c.get('session'),Date.now()).first<{id:string;version:number;stationId:string;status:string;dayOpen:number;options:string}>();
    if(!row)throw new ApiError('NOT_FOUND',404);
    return json(c,{id:row.id,version:row.version,stationId:row.stationId,
      stations:row.status==='PENDING'&&row.dayOpen?JSON.parse(row.options) as unknown[]:[]});
  });
  app.post('/api/v1/production/units/:id/reroute',async c=>{
    requireRole(c,'OWNER');
    const id=c.req.param('id');
    if(!uuid.safeParse(id).success)throw new ApiError('NOT_FOUND',404);
    const b=await input(c,z.object({targetStation:z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
      reason:z.string().trim().min(1).max(250),expectedVersion:ver.max(Number.MAX_SAFE_INTEGER-1)}).strict());
    const cmd=command(c);
    const match=`SELECT 1 FROM production_units u WHERE u.location_id=? AND u.id=? AND u.station_id=? AND u.version=? AND u.status='PENDING'
      AND ${validWorkDay} AND EXISTS (${eligibleReroute} AND s.id=?)`;
    const result=await execute(cmd,['OWNER'],['production.reroute',id,b],async hash=>{
      const before=await inspect(cmd.db,cmd.location,id);
      if(!before)throw new ApiError('NOT_FOUND',404);
      const version=b.expectedVersion+1;
      const body={id,stationId:b.targetStation,fromStationId:before.station_id,status:'PENDING',version};
      return [
        guard(cmd,`EXISTS(${match})`,cmd.location,id,before.station_id,b.expectedVersion,b.targetStation),
        statement(cmd.db,'UPDATE production_units SET station_id=?,version=? WHERE location_id=? AND id=?',b.targetStation,version,cmd.location,id),
        statement(cmd.db,`INSERT INTO production_events(location_id,unit_id,version,actor_id,prior_status,next_status,created_at,reason,from_station_id,to_station_id)
          VALUES (?,?,?,?,'PENDING','PENDING',?,?,?,?)`,cmd.location,id,version,cmd.actor,cmd.time,b.reason,before.station_id,b.targetStation),
        ...record(cmd,hash,{action:'production.reroute',eventType:'production.rerouted',entity:id,version,body,
          before:{stationId:before.station_id,status:before.status,version:before.version},reason:b.reason,
          payload:{id,fromStationId:before.station_id,toStationId:b.targetStation,version}}),
      ];
    },async()=>{
      const latest=await inspect(cmd.db,cmd.location,id);
      if(!latest||latest.version!==b.expectedVersion||latest.status!=='PENDING')return new ApiError('STATE_CONFLICT',409);
      const work=await statement(cmd.db,`SELECT (${validWorkDay}) AS allowed FROM production_units u WHERE u.location_id=? AND u.id=?`,cmd.location,id)
        .first<{allowed:number}>();
      if(!work?.allowed)return new ApiError('DAY_CLOSED',409);
      if(!await statement(cmd.db,match,cmd.location,id,latest.station_id,b.expectedVersion,b.targetStation).first())
        return new ApiError('ROUTE_UNAVAILABLE',409);
      return new ApiError('DEPENDENCY_UNAVAILABLE',503);
    });
    return json(c,result);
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
          WHERE u.location_id=? AND u.id=? AND u.station_id=? AND u.version=? AND u.status=? AND r.user_id=? AND ${validWorkDay}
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
        WHERE u.location_id=? AND u.status=? AND u.version=j.value->>'expectedVersion' AND ${validWorkDay} AND EXISTS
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
