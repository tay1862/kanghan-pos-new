import type { Hono } from 'hono';
import { z } from 'zod';
import { ApiError,execute,guard,record,statement } from './commands';
import type { Command } from './commands';
import { command,input,json,requireRole,ver } from './http';
import type { C,Env } from './http';

// Formatting/text only. Currency, location access, business dates and taxation are not changed here.
const clean=(max:number)=>z.string().trim().max(max).refine(s=>![...s].some(ch=>{
  const cp=ch.codePointAt(0)??0;
  return cp<32||(cp>=127&&cp<=159)||(cp>=0x202a&&cp<=0x202e)||(cp>=0x2066&&cp<=0x2069);
}));
const patch=z.object({expectedVersion:ver.max(Number.MAX_SAFE_INTEGER-1),header:clean(80),footer:clean(120),
  reason:clean(120).refine(s=>s.length>0)}).strict();
type Settings={locationId:string;locationName:string;timezone:string;currency:'LAK';header:string;footer:string;version:number};
function load(c:C,now:number){
  return statement(c.get('db'),`SELECT l.id AS locationId,l.name AS locationName,l.timezone,l.currency,
    COALESCE(d.header,'') AS header,COALESCE(d.footer,'') AS footer,COALESCE(d.version,1) AS version
    FROM business_locations l LEFT JOIN receipt_branding_drafts d ON d.location_id=l.id
    WHERE l.id=? AND EXISTS (SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
      WHERE r.location_id=l.id AND r.user_id=? AND s.id=? AND s.expires_at>? AND r.role='OWNER')`,
    c.get('location'),c.get('actor'),c.get('session'),now).first<Settings>();
}
function receiptVersion(cmd:Command,expected:number){
  return guard(cmd,'COALESCE((SELECT version FROM receipt_branding_drafts WHERE location_id=?),1)=?',cmd.location,expected);
}
export function registerBusinessSettings(app:Hono<Env>){
  app.get('/api/v1/business-settings',async c=>{
    requireRole(c,'OWNER');
    const data=await load(c,Date.now());
    if(!data)throw new ApiError('FORBIDDEN',403);
    return json(c,{...data,vatStatus:'GATED',receiptStatus:'DRAFT'});
  });
  app.patch('/api/v1/business-settings',async c=>{
    requireRole(c,'OWNER');
    const b=await input(c,patch),cmd=command(c);
    const result=await execute(cmd,['OWNER'],['branding.update',b],async hash=>{
      const previous=await load(c,Date.now());
      if(!previous)throw new ApiError('FORBIDDEN',403);
      if(previous.version!==b.expectedVersion)throw new ApiError('SETTINGS_CONFLICT',409);
      const version=b.expectedVersion+1;
      const body={...previous,version,header:b.header,footer:b.footer,vatStatus:'GATED',receiptStatus:'DRAFT'};
      return [receiptVersion(cmd,b.expectedVersion),statement(cmd.db,`INSERT INTO receipt_branding_drafts(location_id,version,header,footer) VALUES(?,?,?,?)
        ON CONFLICT(location_id) DO UPDATE SET version=excluded.version,header=excluded.header,footer=excluded.footer`,
      cmd.location,version,b.header,b.footer),
      ...record(cmd,hash,{action:'branding.update',eventType:'settings.branding_draft_updated',entity:cmd.location,version,
        before:previous,body,reason:b.reason,payload:{version}})];
    },async()=>{
      const current=await load(c,Date.now());
      return current?(current.version===b.expectedVersion?new ApiError('DEPENDENCY_UNAVAILABLE',503):new ApiError('SETTINGS_CONFLICT',409)):
        new ApiError('FORBIDDEN',403);
    });
    return json(c,result);
  });
}
