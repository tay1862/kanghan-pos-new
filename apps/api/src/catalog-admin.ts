import type { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from './auth/config';
import { ApiError,execute,guard,record,statement } from './commands';
import type { C,Env } from './http';
import { cash,command,input,json,requireRole,ver } from './http';

const id=z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/);
const label=z.string().trim().min(1).max(120).refine(s=>!/[\p{Cc}\p{Cf}]/u.test(s));
const reason=z.string().trim().min(1).max(250);
const version=ver.refine(n=>n<Number.MAX_SAFE_INTEGER);
const edit=z.object({name:label,active:z.boolean(),reason,expectedCatalogVersion:version});
const create=edit.extend({id,code:id}).strict();
const change=edit.strict();
const stationRole=['OWNER'] as const;
type Station={id:string;code:string;name:string;active:number};
const readStation=(db:Db,loc:string,key:string)=>statement(db,
  'SELECT id,code,name,active FROM stations WHERE location_id=? AND id=?',loc,key).first<Station>();
const scoped=(x:Station)=>({...x,active:x.active===1});

export function registerCatalogAdmin(app:Hono<Env>){
  app.get('/api/v1/stations',async c=>{
    requireRole(c,'OWNER','STAFF','PRODUCTION');
    const after=c.req.query('after')??'';
    if(after&&!id.safeParse(after).success)throw new ApiError('INVALID_INPUT',400);
    const owner=Number(c.get('roles').includes('OWNER'));
    const staff=Number(c.get('roles').includes('STAFF'));
    const row=await statement(c.get('db'),`SELECT l.catalog_version AS version,
      (SELECT json_group_array(json_object('id',id,'code',code,'name',name,'active',active))
       FROM (SELECT s.id,s.code,s.name,s.active FROM stations s WHERE s.location_id=l.id AND s.id>?
         AND (?=1 OR (s.active=1 AND (?=1 OR EXISTS (SELECT 1 FROM station_assignments a WHERE
           a.location_id=s.location_id AND a.station_id=s.id AND a.user_id=?))))
         ORDER BY s.id LIMIT 51)) AS page
      FROM business_locations l WHERE l.id=?`,after,owner,staff,c.get('actor'),c.get('location')).first<{version:number;page:string}>();
    if(!row)throw new ApiError('FORBIDDEN',403);
    const stations=(JSON.parse(row.page) as Station[]).map(scoped);
    return json(c,{catalogVersion:row.version,stations:stations.slice(0,50),nextCursor:stations.length>50?stations[49].id:null});
  });
  app.post('/api/v1/stations',async c=>{
    requireRole(c,...stationRole);
    const b=await input(c,create);
    const cmd=command(c);
    const result=await execute(cmd,stationRole,['station.create',b],async hash=>{
      const body={id:b.id,code:b.code,name:b.name,active:b.active,catalogVersion:b.expectedCatalogVersion+1};
      return [
        guard(cmd,'EXISTS(SELECT 1 FROM business_locations WHERE id=? AND catalog_version=?)',cmd.location,b.expectedCatalogVersion),
        statement(cmd.db,'INSERT INTO stations(location_id,id,code,name,active) VALUES(?,?,?,?,?)',cmd.location,b.id,b.code,b.name,Number(b.active)),
        ...record(cmd,hash,{action:'station.create',eventType:'catalog.changed',entity:b.id,version:body.catalogVersion,body,reason:b.reason}),
      ];
    },async()=>new ApiError('CATALOG_CONFLICT',409));
    return json(c,result,201);
  });
  app.patch('/api/v1/stations/:id',async c=>{
    requireRole(c,...stationRole);
    const key=id.safeParse(c.req.param('id'));
    if(!key.success)throw new ApiError('INVALID_INPUT',400);
    const b=await input(c,change);
    const cmd=command(c);
    const result=await execute(cmd,stationRole,['station.update',key.data,b],async hash=>{
      const before=await readStation(cmd.db,cmd.location,key.data);
      if(!before)throw new ApiError('NOT_FOUND',404);
      const body={...scoped(before),name:b.name,active:b.active,catalogVersion:b.expectedCatalogVersion+1};
      return [
        guard(cmd,`EXISTS(SELECT 1 FROM stations s JOIN business_locations l ON l.id=s.location_id
          WHERE s.location_id=? AND s.id=? AND l.catalog_version=?)`,cmd.location,key.data,b.expectedCatalogVersion),
        statement(cmd.db,'UPDATE stations SET name=?,active=? WHERE location_id=? AND id=?',b.name,Number(b.active),cmd.location,key.data),
        ...record(cmd,hash,{action:'station.update',eventType:'catalog.changed',entity:key.data,version:body.catalogVersion,body,before:scoped(before),reason:b.reason}),
      ];
    },async()=>new ApiError('CATALOG_CONFLICT',409));
    return json(c,result);
  });
  app.get('/api/v1/categories',async c=>{
    requireRole(c,'OWNER','STAFF','PRODUCTION');
    const activeOnly=Number(!c.get('roles').includes('OWNER'));
    const productionOnly=Number(!c.get('roles').some(r=>r==='OWNER'||r==='STAFF'));
    const row=await statement(c.get('db'),`SELECT l.catalog_version AS version,
      (SELECT json_group_array(json_object('id',id,'name',name,'defaultStationId',defaultStationId,'sortOrder',sortOrder,'archivedAt',archivedAt))
       FROM (SELECT ${catSelect} FROM categories cat WHERE location_id=l.id AND id>? AND (?=0 OR archived_at IS NULL)
         AND (?=0 OR EXISTS (SELECT 1 FROM station_assignments a WHERE a.location_id=cat.location_id AND a.user_id=?
           AND (a.station_id=cat.default_station_id OR EXISTS (SELECT 1 FROM products p WHERE p.location_id=cat.location_id
             AND p.category_id=cat.id AND p.archived_at IS NULL AND p.primary_station_id=a.station_id))))
         ORDER BY id LIMIT 51)) AS page FROM business_locations l WHERE l.id=?`,
      cursorFor(c),activeOnly,productionOnly,c.get('actor'),c.get('location')).first<{version:number;page:string}>();
    if(!row)throw new ApiError('FORBIDDEN',403);
    const rows=JSON.parse(row.page) as Category[];
    return json(c,{catalogVersion:row.version,categories:rows.slice(0,50),nextCursor:rows.length>50?rows[49].id:null});
  });
  app.get('/api/v1/catalog/products',async c=>{
    requireRole(c,...stationRole);
    const row=await statement(c.get('db'),`SELECT l.catalog_version AS version,
      (SELECT json_group_array(json_object('id',id,'name',name,'categoryId',categoryId,'priceLak',priceLak,'primaryStationId',primaryStationId,
        'archivedAt',archivedAt,'available',available,'fallbackStationIds',json(fallbacks)))
       FROM (SELECT ${productSelect} FROM products p WHERE p.location_id=l.id AND p.id>? ORDER BY p.id LIMIT 51)) AS page
      FROM business_locations l WHERE l.id=?`,cursorFor(c),c.get('location')).first<{version:number;page:string}>();
    if(!row)throw new ApiError('FORBIDDEN',403);
    const rows=JSON.parse(row.page) as {id:string}[];
    return json(c,{catalogVersion:row.version,products:rows.slice(0,50),nextCursor:rows.length>50?rows[49].id:null});
  });
  app.post('/api/v1/categories',c=>writeCategory(c,'create'));
  app.patch('/api/v1/categories/:id',c=>writeCategory(c,'update'));
  app.post('/api/v1/products',c=>writeProduct(c,'create'));
  app.patch('/api/v1/products/:id',c=>writeProduct(c,'update'));

}

const changeFields={reason,expectedCatalogVersion:version};
const categoryFields={name:label,defaultStationId:id.nullable(),sortOrder:z.number().int().min(0).max(9999)};
const productFields={name:label,categoryId:id,priceLak:cash,primaryStationId:id.nullable(),
  fallbackStationIds:z.array(id).max(8).refine(xs=>new Set(xs).size===xs.length)};
const newCategory=z.object({id,...categoryFields,...changeFields}).strict();
const newProduct=z.object({id,...productFields,...changeFields}).strict();
const archive=z.object({archive:z.literal(true),...changeFields}).strict();
const editCategory=z.union([z.object({...categoryFields,...changeFields}).strict(),archive]);
const editProduct=z.union([z.object({...productFields,...changeFields}).strict(),archive]);
type Category={id:string;name:string;defaultStationId:string|null;sortOrder:number;archivedAt:string|null};
type MenuProduct={id:string;name:string;categoryId:string;priceLak:number;primaryStationId:string|null;archivedAt:string|null;available:number;fallbacks:string};
const catSelect='id,name,default_station_id AS defaultStationId,sort_order AS sortOrder,archived_at AS archivedAt';
const productSelect=`p.id,p.name,p.category_id AS categoryId,p.price_lak AS priceLak,p.primary_station_id AS primaryStationId,
  p.archived_at AS archivedAt,p.available,(SELECT json_group_array(station_id) FROM
    (SELECT station_id FROM routing_rules r WHERE r.location_id=p.location_id AND r.product_id=p.id ORDER BY priority)) AS fallbacks`;
const readCategory=(db:Db,loc:string,key:string)=>statement(db,`SELECT ${catSelect} FROM categories WHERE location_id=? AND id=?`,loc,key).first<Category>();
const readMenuProduct=(db:Db,loc:string,key:string)=>statement(db,`SELECT ${productSelect} FROM products p WHERE p.location_id=? AND p.id=?`,loc,key).first<MenuProduct>();
const guardVersion=(cmd:ReturnType<typeof command>,n:number)=>
  guard(cmd,'EXISTS(SELECT 1 FROM business_locations WHERE id=? AND catalog_version=?)',cmd.location,n);
const catalogConflict=async()=>new ApiError('CATALOG_CONFLICT',409);
const cursorFor=(c:C)=>{
  const key=c.req.query('after')??'';
  if(key&&!id.safeParse(key).success)throw new ApiError('INVALID_INPUT',400);
  return key;
};
const targetFor=(c:C)=>{
  const key=id.safeParse(c.req.param('id'));
  if(!key.success)throw new ApiError('INVALID_INPUT',400);
  return key.data;
};
const parseProduct=({fallbacks,...p}:MenuProduct)=>({...p,fallbackStationIds:JSON.parse(fallbacks) as string[]});

async function writeCategory(c:C,mode:'create'|'update'){
  requireRole(c,...stationRole);
  const b=mode==='create'?await input(c,newCategory):await input(c,editCategory);
  const key='id' in b&&typeof b.id==='string'?b.id:targetFor(c);
  const cmd=command(c);
  const action='archive' in b?'category.archive':`category.${mode}`;
  const result=await execute(cmd,stationRole,[action,key,b],async hash=>{
    const old=mode==='update'?await readCategory(cmd.db,cmd.location,key):null;
    if(mode==='update'&&(!old||old.archivedAt))throw new ApiError('NOT_FOUND',404);
    let body:Category;
    if('archive' in b){
      if(!old)throw new ApiError('NOT_FOUND',404);
      const inUse=await statement(cmd.db,'SELECT 1 FROM products WHERE location_id=? AND category_id=? AND archived_at IS NULL LIMIT 1',cmd.location,key).first();
      if(inUse)throw new ApiError('CATEGORY_IN_USE',422);
      body={...old,archivedAt:cmd.time};
    }else{
      if(b.defaultStationId&&(await readStation(cmd.db,cmd.location,b.defaultStationId))?.active!==1)throw new ApiError('ROUTE_UNAVAILABLE',422);
      if(old&&old.defaultStationId!==b.defaultStationId){
        const incompatible=await statement(cmd.db,`SELECT 1 FROM products p WHERE p.location_id=? AND p.category_id=?
          AND p.archived_at IS NULL AND p.primary_station_id IS NULL AND (? IS NULL OR EXISTS
          (SELECT 1 FROM routing_rules r WHERE r.location_id=p.location_id AND r.product_id=p.id AND r.station_id=?)) LIMIT 1`,
          cmd.location,key,b.defaultStationId,b.defaultStationId).first();
        if(incompatible)throw new ApiError('ROUTE_UNAVAILABLE',422);
      }
      body={id:key,name:b.name,defaultStationId:b.defaultStationId,sortOrder:b.sortOrder,archivedAt:null};
    }
    const write=mode==='create'?statement(cmd.db,`INSERT INTO categories(location_id,id,name,default_station_id,sort_order)
      VALUES(?,?,?,?,?)`,cmd.location,key,body.name,body.defaultStationId,body.sortOrder):
      statement(cmd.db,`UPDATE categories SET name=?,default_station_id=?,sort_order=?,archived_at=? WHERE location_id=? AND id=?`,
        body.name,body.defaultStationId,body.sortOrder,body.archivedAt,cmd.location,key);
    return [guardVersion(cmd,b.expectedCatalogVersion),write,...record(cmd,hash,{action,eventType:'catalog.changed',entity:key,
      version:b.expectedCatalogVersion+1,body:{...body,catalogVersion:b.expectedCatalogVersion+1},before:old??undefined,reason:b.reason})];
  },catalogConflict);
  return json(c,result,mode==='create'?201:200);
}

async function writeProduct(c:C,mode:'create'|'update'){
  requireRole(c,...stationRole);
  const b=mode==='create'?await input(c,newProduct):await input(c,editProduct);
  const key='id' in b&&typeof b.id==='string'?b.id:targetFor(c);
  const cmd=command(c);
  const action='archive' in b?'product.archive':`product.${mode}`;
  const result=await execute(cmd,stationRole,[action,key,b],async hash=>{
    const prior=mode==='update'?await readMenuProduct(cmd.db,cmd.location,key):null;
    const old=prior?parseProduct(prior):null;
    if(mode==='update'&&(!old||old.archivedAt))throw new ApiError('NOT_FOUND',404);
    const writes=[guardVersion(cmd,b.expectedCatalogVersion)];
    let body:ReturnType<typeof parseProduct>,catalogVersion=b.expectedCatalogVersion+1;
    if('archive' in b){
      if(!old)throw new ApiError('NOT_FOUND',404);
      body={...old,archivedAt:cmd.time};
      writes.push(statement(cmd.db,'UPDATE products SET archived_at=? WHERE location_id=? AND id=?',cmd.time,cmd.location,key));
    }else{
      const category=await readCategory(cmd.db,cmd.location,b.categoryId);
      if(!category||category.archivedAt)throw new ApiError('NOT_FOUND',404);
      const primary=b.primaryStationId??category.defaultStationId;
      if(!primary||b.fallbackStationIds.includes(primary))throw new ApiError('ROUTE_UNAVAILABLE',422);
      const all=await Promise.all([primary,...b.fallbackStationIds].map(x=>readStation(cmd.db,cmd.location,x)));
      if(!all[0]||all.slice(1).some(x=>x?.active!==1)||(!all[0].active&&!b.fallbackStationIds.length))throw new ApiError('ROUTE_UNAVAILABLE',422);
      body={id:key,name:b.name,categoryId:b.categoryId,priceLak:b.priceLak,primaryStationId:b.primaryStationId,
        fallbackStationIds:b.fallbackStationIds,archivedAt:null,available:old?.available??1};
      writes.push(mode==='create'?statement(cmd.db,`INSERT INTO products(location_id,id,category_id,primary_station_id,name,price_lak)
        VALUES(?,?,?,?,?,?)`,cmd.location,key,b.categoryId,b.primaryStationId,b.name,b.priceLak):
        statement(cmd.db,`UPDATE products SET category_id=?,primary_station_id=?,name=?,price_lak=? WHERE location_id=? AND id=?`,
          b.categoryId,b.primaryStationId,b.name,b.priceLak,cmd.location,key));
      if(JSON.stringify(old?.fallbackStationIds??[])!==JSON.stringify(b.fallbackStationIds)){
        if(old?.fallbackStationIds.length){
          writes.push(statement(cmd.db,'DELETE FROM routing_rules WHERE location_id=? AND product_id=?',cmd.location,key));
          catalogVersion+=old.fallbackStationIds.length;
        }
        writes.push(...b.fallbackStationIds.map((station,i)=>statement(cmd.db,
          'INSERT INTO routing_rules(location_id,product_id,station_id,priority) VALUES(?,?,?,?)',cmd.location,key,station,i+1)));
        catalogVersion+=b.fallbackStationIds.length;
      }
    }
    if(!Number.isSafeInteger(catalogVersion))throw new ApiError('CATALOG_CONFLICT',409);
    return [...writes,...record(cmd,hash,{action,eventType:'catalog.changed',entity:key,version:catalogVersion,
      body:{...body,catalogVersion},before:old??undefined,reason:b.reason})];
  },catalogConflict);
  return json(c,result,mode==='create'?201:200);
}
