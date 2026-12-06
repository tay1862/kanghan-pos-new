import type { Hono } from 'hono';
import { z } from 'zod';
import { authFor } from './auth/config';
import type { Db } from './auth/config';
import { ApiError,execute,guard,record,statement } from './commands';
import type { Command } from './commands';
import { command,input,json,requireRole,uuid,ver } from './http';
import type { C,Env } from './http';

export const usernameField=z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_.]{2,29}$/);
const name=z.string().trim().min(1).max(80).refine(s=>!(/\p{Cc}/u.test(s)));
const role=z.enum(['STAFF','PRODUCTION']);
const password=z.string().min(12).max(128).refine(s=>{
  const folded=s.toLowerCase().replace(/[^a-z0-9]/g,'');
  return !/^(?:password|letmein|qwerty|iloveyou|changeme|admin|kanghan)\d*$/.test(folded)
    && !/^([a-z0-9])\1+$/.test(folded) && !/^(1234567890)+(123456789)?$/.test(folded)
    && new TextEncoder().encode(s).byteLength<=256;
});
const assignments=z.object({roles:z.array(role).min(1).max(2),stationIds:z.array(z.string().min(1).max(80)).max(24)})
  .transform(a=>({roles:[...new Set(a.roles)].sort(),stationIds:[...new Set(a.stationIds)].sort()}))
  .refine(a=>a.roles.includes('PRODUCTION') === (a.stationIds.length>0));
const provision=z.object({username:usernameField,name,password,assignments}).strict().refine(b=>!b.password.toLowerCase().includes(b.username));
const patch=z.object({expectedVersion:ver,active:z.boolean(),assignments}).strict();
const reset=z.object({expectedVersion:ver,password}).strict();
const owner=['OWNER'] as const;
type Staff={id:string;username:string;name:string;active:boolean;version:number;roles:string[];stationIds:string[]};
type StaffRow=Omit<Staff,'active'|'roles'|'stationIds'>&{active:number;roles:string;stationIds:string};
const staffSelect=`SELECT u.id,u.username,u.name,m.active,s.version,
  (SELECT json_group_array(role) FROM (SELECT role FROM user_roles r WHERE r.location_id=s.location_id AND r.user_id=s.user_id ORDER BY role)) roles,
  (SELECT json_group_array(station_id) FROM (SELECT station_id FROM station_assignments a WHERE a.location_id=s.location_id AND a.user_id=s.user_id ORDER BY station_id)) stationIds
  FROM managed_staff s JOIN memberships m USING(location_id,user_id) JOIN user u ON u.id=s.user_id`;
const decode=(row:StaffRow):Staff=>({...row,active:row.active===1,roles:JSON.parse(row.roles),stationIds:JSON.parse(row.stationIds)});
async function read(db:Db,location:string,id:string){
  const row=await statement(db,`${staffSelect} WHERE s.location_id=? AND s.user_id=?`,location,id).first<StaffRow>();
  if(!row) throw new ApiError('NOT_FOUND',404);
  return decode(row);
}
function checkScope(cmd:Command,id:string,version:number){
  return guard(cmd,`EXISTS(SELECT 1 FROM managed_staff WHERE location_id=? AND user_id=? AND version=?)
    AND NOT EXISTS(SELECT 1 FROM memberships WHERE user_id=? AND location_id<>?)
    AND NOT EXISTS(SELECT 1 FROM user_roles WHERE user_id=? AND role='OWNER')`,cmd.location,id,version,id,cmd.location,id);
}
function stationGuard(cmd:Command,id:string){
  return guard(cmd,'EXISTS(SELECT 1 FROM stations WHERE location_id=? AND id=? AND active=1)',cmd.location,id);
}
function assignmentWrites(cmd:Command,id:string,a:z.output<typeof assignments>){
  return [
    ...a.stationIds.map(station=>stationGuard(cmd,station)),
    ...a.roles.map(r=>statement(cmd.db,'INSERT INTO user_roles(location_id,user_id,role) VALUES(?,?,?)',cmd.location,id,r)),
    ...a.stationIds.map(s=>statement(cmd.db,'INSERT INTO station_assignments(location_id,station_id,user_id) VALUES(?,?,?)',cmd.location,s,id)),
  ];
}
async function hashPassword(c:C,value:string){
  const auth=authFor(c.env);
  if(!auth) throw new ApiError('DEPENDENCY_UNAVAILABLE',503);
  return (await auth.$context).password.hash(value);
}
async function conflict(cmd:Command, options:{username?:string;id?:string;version?:number;stations?:string[]}){
  const allowed=await statement(cmd.db,`SELECT 1 FROM session s JOIN active_roles r ON r.user_id=s.user_id
    WHERE s.id=? AND s.expires_at>? AND r.location_id=? AND r.role='OWNER'`,cmd.session,Date.now(),cmd.location).first();
  if(!allowed) return new ApiError('FORBIDDEN',403);
  if(options.username && await statement(cmd.db,'SELECT 1 FROM user WHERE username=?',options.username).first()) return new ApiError('STAFF_CONFLICT',409);
  if(options.id){
    const current=await statement(cmd.db,`SELECT version FROM managed_staff WHERE location_id=? AND user_id=?
      AND NOT EXISTS(SELECT 1 FROM memberships WHERE user_id=? AND location_id<>?)
      AND NOT EXISTS(SELECT 1 FROM user_roles WHERE user_id=? AND role='OWNER')`,cmd.location,options.id,options.id,cmd.location,options.id).first<{version:number}>();
    if(!current || current.version!==options.version) return new ApiError('STAFF_CONFLICT',409);
  }
  for(const station of options.stations??[]){
    if(!await statement(cmd.db,'SELECT 1 FROM stations WHERE location_id=? AND id=? AND active=1',cmd.location,station).first()) return new ApiError('STAFF_CONFLICT',409);
  }
  return new ApiError('DEPENDENCY_UNAVAILABLE',503);
}
function idFrom(c:C){
  const id=c.req.param('id');
  if(!id || !uuid.safeParse(id).success) throw new ApiError('NOT_FOUND',404);
  return id;
}

export function registerStaffRoutes(app:Hono<Env>){
  app.get('/api/v1/staff',async c=>{
    requireRole(c,...owner);
    const after=c.req.query('after')??'';
    if(after && !uuid.safeParse(after).success) throw new ApiError('INVALID_INPUT',400);
    const {results}=await statement(c.get('db'),`${staffSelect} WHERE s.location_id=? AND s.user_id>? ORDER BY s.user_id LIMIT 101`,c.get('location'),after).all<StaffRow>();
    const staff=results.slice(0,100).map(decode);
    return json(c,{staff,nextCursor:results.length>100?staff.at(-1)?.id:null});
  });
  app.post('/api/v1/staff',async c=>{
    requireRole(c,...owner);
    const b=await input(c,provision);
    const cmd=command(c);
    // Credentials are deliberately excluded from request fingerprints, replay, audit and outbox.
    const value=await execute(cmd,owner,['staff.provision',b.username,b.name,b.assignments],async hash=>{
      const id=crypto.randomUUID();
      const credential=await hashPassword(c,b.password);
      const body={id,username:b.username,name:b.name,version:1,active:true,...b.assignments};
      return [
        statement(cmd.db,`INSERT INTO user (id,email,name,email_verified,created_at,updated_at,username,display_username)
          VALUES(?,?,?,0,?,?,?,?)`,id,`${id}@staff.invalid`,b.name,cmd.now,cmd.now,b.username,b.username),
        statement(cmd.db,`INSERT INTO account(id,account_id,provider_id,user_id,password,created_at,updated_at)
          VALUES(?,?,'credential',?,?,?,?)`,crypto.randomUUID(),id,id,credential,cmd.now,cmd.now),
        statement(cmd.db,'INSERT INTO memberships(location_id,user_id) VALUES(?,?)',cmd.location,id),
        statement(cmd.db,'INSERT INTO managed_staff(user_id,location_id) VALUES(?,?)',id,cmd.location),
        ...assignmentWrites(cmd,id,b.assignments),
        ...record(cmd,hash,{action:'staff.provision',eventType:'staff.provisioned',entity:id,version:1,body,payload:{id,version:1}}),
      ];
    },()=>conflict(cmd,{username:b.username,stations:b.assignments.stationIds}));
    return json(c,value,201);
  });
  app.patch('/api/v1/staff/:id',async c=>{
    requireRole(c,...owner);
    const id=idFrom(c);
    const b=await input(c,patch);
    const cmd=command(c);
    const value=await execute(cmd,owner,['staff.update',id,b],async hash=>{
      const before=await read(cmd.db,cmd.location,id);
      const version=b.expectedVersion+1;
      const body={...before,version,active:b.active,...b.assignments};
      return [
        checkScope(cmd,id,b.expectedVersion),
        statement(cmd.db,'UPDATE memberships SET active=? WHERE location_id=? AND user_id=?',Number(b.active),cmd.location,id),
        statement(cmd.db,'DELETE FROM station_assignments WHERE location_id=? AND user_id=?',cmd.location,id),
        statement(cmd.db,'DELETE FROM user_roles WHERE location_id=? AND user_id=?',cmd.location,id),
        ...assignmentWrites(cmd,id,b.assignments),
        statement(cmd.db,'UPDATE managed_staff SET version=? WHERE location_id=? AND user_id=?',version,cmd.location,id),
        statement(cmd.db,'DELETE FROM session WHERE user_id=?',id),
        ...record(cmd,hash,{action:'staff.update',eventType:'staff.updated',entity:id,version,before,body,payload:{id,version}}),
      ];
    },()=>conflict(cmd,{id,version:b.expectedVersion,stations:b.assignments.stationIds}));
    return json(c,value);
  });
  app.post('/api/v1/staff/:id/reset-password',async c=>{
    requireRole(c,...owner);
    const id=idFrom(c);
    const b=await input(c,reset);
    const cmd=command(c);
    const value=await execute(cmd,owner,['staff.reset',id,b.expectedVersion],async hash=>{
      const before=await read(cmd.db,cmd.location,id);
      if(b.password.toLowerCase().includes(before.username)) throw new ApiError('INVALID_INPUT',400);
      const credential=await hashPassword(c,b.password);
      const version=b.expectedVersion+1;
      return [
        checkScope(cmd,id,b.expectedVersion),
        guard(cmd,"EXISTS (SELECT 1 FROM account WHERE account_id=? AND user_id=? AND provider_id='credential')",id,id),
        statement(cmd.db,"UPDATE account SET password=?,updated_at=? WHERE account_id=? AND user_id=? AND provider_id='credential'",credential,cmd.now,id,id),
        statement(cmd.db,'UPDATE managed_staff SET version=? WHERE location_id=? AND user_id=?',version,cmd.location,id),
        statement(cmd.db,'DELETE FROM session WHERE user_id=?',id),
        ...record(cmd,hash,{action:'staff.reset',eventType:'staff.password_reset',entity:id,version,body:{id,version,sessionsRevoked:true}}),
      ];
    },()=>conflict(cmd,{id,version:b.expectedVersion}));
    return json(c,value);
  });
}
