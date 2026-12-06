import { command,runCommand } from './command';
import type { Command,Outcome,Scope } from './command';
import { Failure } from './api';
import type { Client } from './api';
import { draftSchema } from './local';
import { legacySlotSchema } from './legacy-slot-schema';
import type { DraftLine } from './local';
import type { QueueSql } from './queue';

const MAX_ATTEMPTS=8;
const LEASE_MS=45_000;
const MAX_PENDING=128;
const scopeSql='api_origin=? AND user_id=? AND location_id=?';
const sameScope='p.api_origin=q.api_origin AND p.user_id=q.user_id AND p.location_id=q.location_id';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const schema=`
CREATE TABLE IF NOT EXISTS local_outbox_v1 (
  seq INTEGER PRIMARY KEY,
  api_origin TEXT NOT NULL, user_id TEXT NOT NULL, location_id TEXT NOT NULL,
  command_key TEXT NOT NULL, lane TEXT NOT NULL, depends_on TEXT,
  path TEXT NOT NULL, body_json TEXT NOT NULL,
  draft_ticket TEXT, draft_revision TEXT,
  state TEXT NOT NULL CHECK(state IN ('QUEUED','SENDING','ACKED','CONFLICT','FAILED','PAUSED')),
  attempts INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
  lease TEXT, acked_at INTEGER, error_code TEXT,
  UNIQUE(api_origin,user_id,location_id,command_key)
);
CREATE INDEX IF NOT EXISTS local_outbox_lane_v1 ON local_outbox_v1
  (api_origin,user_id,location_id,lane,seq,state);
`;
const clearMatchingDraft=`
  DELETE FROM local_drafts_v1 WHERE api_origin=NEW.api_origin AND user_id=NEW.user_id
    AND location_id=NEW.location_id AND ticket_id=NEW.draft_ticket
    AND EXISTS (SELECT 1 FROM local_draft_revision_v1 WHERE api_origin=NEW.api_origin
      AND user_id=NEW.user_id AND location_id=NEW.location_id
      AND ticket_id=NEW.draft_ticket AND revision=NEW.draft_revision);
`;
const draftAck=`CREATE TRIGGER IF NOT EXISTS local_outbox_draft_ack_v1
AFTER UPDATE OF state ON local_outbox_v1
WHEN NEW.state='ACKED' AND OLD.state='SENDING' AND NEW.draft_revision IS NOT NULL
BEGIN ${clearMatchingDraft} END;
CREATE TRIGGER IF NOT EXISTS local_outbox_recovered_draft_ack_v1
AFTER UPDATE OF state ON local_outbox_v1
WHEN NEW.state='ACKED' AND OLD.state IN ('FAILED','PAUSED') AND NEW.draft_revision IS NOT NULL
BEGIN ${clearMatchingDraft} END;`;
const transitionGate=`
CREATE TRIGGER IF NOT EXISTS local_outbox_wait_for_legacy_v1 BEFORE INSERT ON local_outbox_v1
WHEN EXISTS (SELECT 1 FROM local_commands_v1 WHERE api_origin=NEW.api_origin
  AND user_id=NEW.user_id AND location_id=NEW.location_id)
BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER IF NOT EXISTS local_legacy_wait_for_outbox_v1 BEFORE INSERT ON local_commands_v1
WHEN EXISTS (SELECT 1 FROM local_outbox_v1 WHERE api_origin=NEW.api_origin
  AND user_id=NEW.user_id AND location_id=NEW.location_id AND state<>'ACKED')
BEGIN SELECT RAISE(IGNORE); END;
`;

const replaceTicketDependency=`
CREATE TRIGGER IF NOT EXISTS local_outbox_ticket_rekey_v1
AFTER UPDATE OF command_key ON local_outbox_v1
WHEN OLD.path='/tickets' AND OLD.state='CONFLICT' AND OLD.error_code='DUPLICATE_POSITION'
BEGIN UPDATE local_outbox_v1 SET depends_on=NEW.command_key
  WHERE api_origin=NEW.api_origin AND user_id=NEW.user_id AND location_id=NEW.location_id
    AND lane=NEW.lane AND depends_on=OLD.command_key; END;
CREATE TRIGGER IF NOT EXISTS local_outbox_ticket_day_rekey_v1
AFTER UPDATE OF command_key ON local_outbox_v1
WHEN OLD.path='/tickets' AND OLD.state='CONFLICT' AND OLD.error_code IN ('DAY_CLOSED','BUSINESS_DAY_CHANGED')
BEGIN UPDATE local_outbox_v1 SET depends_on=NEW.command_key
  WHERE api_origin=NEW.api_origin AND user_id=NEW.user_id AND location_id=NEW.location_id
    AND lane=NEW.lane AND depends_on=OLD.command_key; END;
`;

type Row={command_key:string;path:string;body_json:string;attempts:number;lease:string};
type Claim={job:Command;attempt:number;lease:string};
export type PendingTicket=Omit<PendingOrder,'ticket'>&{id:string;position:string;confirmedDuplicate:0|1};
export type PendingUnit=Omit<PendingOrder,'ticket'>&{id:string;action:'start'|'ready'};
export type PendingOrder={key:string;ticket:string;state:'QUEUED'|'SENDING'|'CONFLICT'|'FAILED'|'PAUSED';error:string|null};
export const reviewableOrderCodes=['PRICE_CHANGED','PRODUCT_UNAVAILABLE','ROUTE_UNAVAILABLE','TICKET_MERGED','TICKET_CONFLICT','DAY_CLOSED','NOT_FOUND'] as const;
export function canReviewOrder(code:string|null){
  return reviewableOrderCodes.some(x=>x===code);
}

const unitTarget=(route:string)=>/^\/production\/units\/([a-f0-9-]+)\/(start|ready)$/i.exec(route);
function validReceipt(route:string,body:Readonly<Record<string,unknown>>,result:unknown){
  const target=unitTarget(route);
  if(route!=='/tickets'&&!target)return result!==undefined;
  if(!result||typeof result!=='object'||!('id' in result))return false;
  if(!target)return result.id===body.clientTicketId;
  return result.id===target[1]&&'status' in result&&result.status===(target[2]==='start'?'PREPARING':'READY')&&
    'version' in result&&typeof body.expectedVersion==='number'&&result.version===body.expectedVersion+1;
}

function laneOf(job:Command){
  if(job.route==='/tickets'){
    const id=job.body.clientTicketId;
    if(typeof id==='string'&&uuid.test(id))return `ticket:${id.toLowerCase()}`;
  }
  const order=/^\/tickets\/([^/]+)\/orders$/.exec(job.route)?.[1];
  if(order&&uuid.test(order))return `ticket:${order.toLowerCase()}`;
  const unit=unitTarget(job.route)?.[1],version=job.body.expectedVersion;
  if(unit&&uuid.test(unit)&&typeof version==='number'&&Number.isSafeInteger(version)&&version>=1&&version<Number.MAX_SAFE_INTEGER&&
     Object.keys(job.body).length===1)return `unit:${unit.toLowerCase()}`;
  // No queueing finance, move, merge, void, bulk station intents or availability through this store.
  throw new Error('Not eligible for the durable offline outbox');
}

export async function openOutbox(sql:QueueSql,origin:string){
  await sql.execAsync(legacySlotSchema);
  await sql.execAsync(draftSchema);
  await sql.execAsync(schema);
  // Upgrade a database opened by the earlier outbox core without dropping pending commands.
  for(const column of ['draft_ticket','draft_revision'] as const){
    const present=()=>sql.getFirstAsync<{name:string}>("SELECT name FROM pragma_table_info('local_outbox_v1') WHERE name=?",column);
    if(!await present()){
      try{await sql.execAsync(`ALTER TABLE local_outbox_v1 ADD COLUMN ${column} TEXT`);}
      catch(err){if(!await present())throw err;}
    }
  }
  await sql.execAsync(draftAck);
  await sql.execAsync(transitionGate);
  await sql.execAsync(replaceTicketDependency);
  const args=(scope:Scope)=>[origin,scope.userId,scope.locationId];
  return {
    async enqueue(job:Command,now:number,dependsOn?:string,draftRevision?:string){
      const lane=laneOf(job);
      const draftTicket=draftRevision?(/^\/tickets\/([^/]+)\/orders$/.exec(job.route)?.[1]??''):'';
      if(draftRevision&&(!uuid.test(draftTicket)||!/^[a-f0-9]{32}$/.test(draftRevision)))throw new Error('Invalid draft revision');
      const body=JSON.stringify(job.body);
      if(body.length>65_536||!Number.isSafeInteger(now)||now<0)throw new Error('Invalid queued payload');
      const scope=args(job.scope);
      if(job.route==='/tickets' && (typeof job.body.position!=='string'||!job.body.position.trim()||
        job.body.position.length>80||job.body.confirmDuplicate===true||dependsOn||
        (job.body.guestCount!==undefined&&(typeof job.body.guestCount!=='number'||!Number.isInteger(job.body.guestCount)||job.body.guestCount<1||job.body.guestCount>999))||
        (job.body.note!==undefined&&(typeof job.body.note!=='string'||job.body.note.length>250))))throw new Error('Invalid new ticket intent');
      if(draftRevision){
        const row=await sql.getFirstAsync<{lines_json:string}>(`SELECT d.lines_json FROM local_drafts_v1 d
          JOIN local_draft_revision_v1 r USING(api_origin,user_id,location_id,ticket_id)
          WHERE d.api_origin=? AND d.user_id=? AND d.location_id=? AND d.ticket_id=? AND r.revision=?`,
          ...scope,draftTicket,draftRevision);
        if(row){
          const lines=JSON.parse(row.lines_json) as DraftLine[];
          const expected=lines.map(x=>[x.product.id,x.quantity,x.note]);
          const submitted=Array.isArray(job.body.items)?job.body.items.map(x=>[x?.productId,x?.quantity,x?.note??'']):null;
          if(JSON.stringify(expected)!==JSON.stringify(submitted))throw new Error('Queued order does not match draft');
        }
      }
      // The authoritative revision check is in the INSERT; an edit after the read cannot bind a stale draft.
      const inserted=await sql.runAsync(`INSERT INTO local_outbox_v1
        (api_origin,user_id,location_id,command_key,lane,depends_on,path,body_json,draft_ticket,draft_revision,state,due_at,created_at)
        SELECT ?,?,?,?,?,
          COALESCE(NULLIF(?,''),(SELECT command_key FROM local_outbox_v1 parent WHERE ${scopeSql}
            AND lane=? AND path='/tickets' AND ?<>'/tickets' ORDER BY seq DESC LIMIT 1),''),
          ?,?,NULLIF(?,''),NULLIF(?,''),'QUEUED',?,?
        WHERE (SELECT count(*) FROM local_outbox_v1 WHERE ${scopeSql} AND state<>'ACKED') < ?
          AND (?='' OR EXISTS (SELECT 1 FROM local_outbox_v1 WHERE ${scopeSql} AND command_key=? AND lane=?))
          AND (?='' OR EXISTS (
            SELECT 1 FROM local_draft_revision_v1 WHERE ${scopeSql} AND ticket_id=? AND revision=?))
          AND (?='' OR NOT EXISTS (
            SELECT 1 FROM local_outbox_v1 WHERE ${scopeSql} AND draft_ticket=? AND state<>'ACKED'))
          AND (?<>'/tickets' OR NOT EXISTS (
            SELECT 1 FROM local_outbox_v1 WHERE ${scopeSql} AND path='/tickets' AND
              (lane=? OR (state<>'ACKED' AND json_extract(body_json,'$.position')=?))))
          AND (? NOT LIKE 'unit:%' OR NOT EXISTS (
            SELECT 1 FROM local_outbox_v1 WHERE ${scopeSql} AND lane=? AND state<>'ACKED'))
        ON CONFLICT(api_origin,user_id,location_id,command_key) DO NOTHING`,
        ...scope,job.key,lane,dependsOn??'',...scope,lane,job.route,job.route,body,draftTicket,draftRevision??'',now,now,
        ...scope,MAX_PENDING,dependsOn??'',...scope,dependsOn??'',lane,draftRevision??'',...scope,draftTicket,draftRevision??'',draftTicket,...scope,draftTicket,job.route,...scope,lane,String(job.body.position??''),lane,...scope,lane);
      if(inserted.changes===1)return true;
      const existing=await sql.getFirstAsync<{path:string;body_json:string;depends_on:string;draft_revision:string|null}>(`SELECT path,body_json,depends_on,draft_revision
        FROM local_outbox_v1 WHERE ${scopeSql} AND command_key=?`,...scope,job.key);
      if(!existing)return false;
      if(existing.path!==job.route||existing.body_json!==body||(dependsOn!==undefined&&existing.depends_on!==dependsOn)||(existing.draft_revision??'')!==(draftRevision??''))throw new Error('Queued key payload mismatch');
      return true;
    },
    async pendingTickets(scope:Scope):Promise<PendingTicket[]>{
      const result=await sql.getFirstAsync<{payload:string}>(`SELECT json_group_array(json_object(
        'key',command_key,'id',json_extract(body_json,'$.clientTicketId'),'position',json_extract(body_json,'$.position'),
        'confirmedDuplicate',COALESCE(json_extract(body_json,'$.confirmDuplicate'),0),'state',state,'error',error_code)) payload
        FROM (SELECT command_key,body_json,state,error_code FROM local_outbox_v1
          WHERE ${scopeSql} AND path='/tickets' AND state<>'ACKED' ORDER BY seq LIMIT 128)`,...args(scope));
      return result?JSON.parse(result.payload) as PendingTicket[]:[];
    },
    async confirmDuplicateTicket(scope:Scope,key:string,newKey:string,now:number){
      if(!uuid.test(key)||!uuid.test(newKey)||key===newKey||!Number.isSafeInteger(now)||now<0)return false;
      // Only a definitive duplicate response permits a new key. Keep the ticket UUID and atomically rebind dependent orders.
      const updated=await sql.runAsync(`UPDATE local_outbox_v1 SET command_key=?,
        body_json=json_set(body_json,'$.confirmDuplicate',json('true')), state='QUEUED',attempts=0,due_at=?,error_code=NULL
        WHERE ${scopeSql} AND command_key=? AND path='/tickets' AND state='CONFLICT' AND error_code='DUPLICATE_POSITION'
          AND NOT EXISTS (SELECT 1 FROM local_outbox_v1 WHERE ${scopeSql} AND command_key=?)`,
        newKey,now,...args(scope),key,...args(scope),newKey);
      return updated.changes===1;
    },
    async replanTicketDay(scope:Scope,key:string,newKey:string,day:string,now:number){
      if(!uuid.test(key)||!uuid.test(newKey)||key===newKey||!uuid.test(day)||!Number.isSafeInteger(now)||now<0)return false;
      // Duplicate confirmation only applies to its original sales day; re-check the position after rollover.
      const updated=await sql.runAsync(`UPDATE local_outbox_v1 SET command_key=?,
        body_json=json_set(json_remove(body_json,'$.confirmDuplicate'),'$.expectedBusinessDayId',?),
        state='QUEUED',attempts=0,due_at=?,error_code=NULL
        WHERE ${scopeSql} AND command_key=? AND path='/tickets' AND state='CONFLICT'
          AND error_code IN ('DAY_CLOSED','BUSINESS_DAY_CHANGED')
          AND NOT EXISTS (SELECT 1 FROM local_outbox_v1 WHERE ${scopeSql} AND command_key=?)`,
        newKey,day,now,...args(scope),key,...args(scope),newKey);
      return updated.changes===1;
    },
    async pendingOrders(scope:Scope):Promise<PendingOrder[]>{
      const result=await sql.getFirstAsync<{payload:string}>(`SELECT json_group_array(
        json_object('key',command_key,'ticket',draft_ticket,'state',state,'error',error_code)) payload
        FROM (SELECT command_key,draft_ticket,state,error_code FROM local_outbox_v1
          WHERE ${scopeSql} AND draft_ticket IS NOT NULL AND state<>'ACKED' ORDER BY seq LIMIT 128)`,...args(scope));
      return result?JSON.parse(result.payload) as PendingOrder[]:[];
    },
    async pendingUnits(scope:Scope):Promise<PendingUnit[]>{
      const result=await sql.getFirstAsync<{payload:string}>(`SELECT json_group_array(json_object(
        'key',command_key,'id',substr(lane,6),'action',CASE WHEN path LIKE '%/start' THEN 'start' ELSE 'ready' END,
        'state',state,'error',error_code)) payload FROM (SELECT command_key,lane,path,state,error_code FROM local_outbox_v1
        WHERE ${scopeSql} AND lane LIKE 'unit:%' AND state<>'ACKED' ORDER BY seq LIMIT 128)`,...args(scope));
      return result?JSON.parse(result.payload) as PendingUnit[]:[];
    },
    async dismissKnownUnitConflict(scope:Scope,key:string){
      return (await sql.runAsync(`DELETE FROM local_outbox_v1 WHERE ${scopeSql} AND command_key=? AND lane LIKE 'unit:%'
        AND state='CONFLICT' AND error_code IN ('STATE_CONFLICT','NOT_FOUND')`,...args(scope),key)).changes===1;
    },
    async recoverHeldOrder(scope:Scope,key:string,api:Pick<Client,'read'>,now:()=>number,mayRead:()=>boolean=()=>true){
      if(!uuid.test(key))return {state:'not-held'} as const;
      const row=await sql.getFirstAsync<{path:string;body_json:string;ticket:string|null}>(`SELECT path,body_json,
        CASE WHEN path='/tickets' THEN json_extract(body_json,'$.clientTicketId') END ticket FROM local_outbox_v1
        WHERE ${scopeSql} AND command_key=? AND (draft_ticket IS NOT NULL OR path='/tickets' OR lane LIKE 'unit:%') AND state IN ('FAILED','PAUSED')`,...args(scope),key);
      if(!row||!mayRead())return {state:'not-held'} as const;
      try{
        // Read only: never resend a command whose automatic attempts were exhausted or paused.
        const receipt=await api.read<{state:string;result?:unknown}>(`/commands/${key}`,'GET',
          {loc:scope.locationId,userId:scope.userId});
        if(!mayRead()||receipt.state!=='COMMITTED'||!validReceipt(row.path,JSON.parse(row.body_json),receipt.result))return {state:'unconfirmed'} as const;
        const saved=await sql.runAsync(`UPDATE local_outbox_v1 SET state='ACKED',acked_at=?,error_code=NULL,lease=NULL
          WHERE ${scopeSql} AND command_key=? AND (draft_ticket IS NOT NULL OR path='/tickets' OR lane LIKE 'unit:%') AND state IN ('FAILED','PAUSED')`,now(),...args(scope),key);
        return saved.changes===1?{state:'accepted',route:row.path,...(row.ticket?{ticket:row.ticket}:{})} as const:{state:'not-held'} as const;
      }catch(err){
        return {state:err instanceof Failure&&err.code==='UNAUTHENTICATED'?'expired':'unconfirmed'} as const;
      }
    },
    async discardKnownOrderConflict(scope:Scope,key:string){
      // Only a definitive, reviewable rejection can release its lane. An unknown outcome keeps its original key.
      const deleted=await sql.runAsync(`DELETE FROM local_outbox_v1 AS q
        WHERE ${scopeSql} AND command_key=? AND draft_ticket IS NOT NULL AND state='CONFLICT'
          AND error_code IN (${reviewableOrderCodes.map(()=>'?').join(',')})
          AND NOT EXISTS (SELECT 1 FROM local_outbox_v1 p WHERE ${sameScope} AND p.depends_on=q.command_key)`,
        ...args(scope),key,...reviewableOrderCodes);
      return deleted.changes===1;
    },
    async claim(scope:Scope,now:number,lease:string):Promise<Claim|null>{
      if(!uuid.test(lease)||!Number.isSafeInteger(now)||now<0)throw new Error('Invalid outbox lease');
      // A crash on the final attempt still leaves an uncertain command for operator review.
      await sql.runAsync(`UPDATE local_outbox_v1 SET state='FAILED',lease=NULL,error_code='UNCONFIRMED'
        WHERE ${scopeSql} AND state='SENDING' AND due_at<=? AND attempts>=?`,...args(scope),now,MAX_ATTEMPTS);
      // A single UPDATE with RETURNING makes the lease acquisition atomic even on two SQLite connections.
      // A timed-out prior SENDING attempt is retried with the same command key.
      const row=await sql.getFirstAsync<Row>(`UPDATE local_outbox_v1
        SET state='SENDING', attempts=attempts+1, lease=?, due_at=?
        WHERE seq=(SELECT q.seq FROM local_outbox_v1 q
          WHERE q.api_origin=? AND q.user_id=? AND q.location_id=?
          AND NOT EXISTS (SELECT 1 FROM local_commands_v1 p WHERE ${sameScope})
          AND q.state IN ('QUEUED','SENDING') AND q.due_at<=? AND q.attempts<?
          AND NOT EXISTS (SELECT 1 FROM local_outbox_v1 p WHERE ${sameScope}
            AND p.lane=q.lane AND p.seq<q.seq AND p.state<>'ACKED')
          AND (q.depends_on='' OR EXISTS (SELECT 1 FROM local_outbox_v1 p WHERE ${sameScope}
            AND p.command_key=q.depends_on AND p.state='ACKED'))
          ORDER BY q.seq LIMIT 1)
        RETURNING command_key,path,body_json,attempts,lease`,lease,now+LEASE_MS,...args(scope),now,MAX_ATTEMPTS);
      return row?{job:command(row.path,scope,row.command_key,JSON.parse(row.body_json)),attempt:row.attempts,lease:row.lease}:null;
    },
    async finish(claim:Claim,outcome:Outcome<unknown>,now:number,jitter:number){
      if(!Number.isSafeInteger(now)||!Number.isFinite(jitter)||jitter<0||jitter>=1)throw new Error('Invalid outbox clock');
      const state=outcome.state==='committed'?'ACKED':outcome.state==='blocked'?'CONFLICT':
        outcome.state==='quarantined'?'PAUSED':claim.attempt>=MAX_ATTEMPTS?'FAILED':'QUEUED';
      const delay=Math.min(120_000,1000*2**Math.min(claim.attempt,7))*(0.5+0.5*jitter);
      const code='code' in outcome?outcome.code:outcome.state==='uncertain'?'UNCONFIRMED':'';
      const update=await sql.runAsync(`UPDATE local_outbox_v1 SET state=?, lease=NULL, due_at=?, error_code=?,
        acked_at=CASE WHEN ?='ACKED' THEN ? ELSE NULL END
        WHERE ${scopeSql} AND command_key=? AND state='SENDING' AND lease=?`,
        state,now+Math.ceil(delay),code,state,now,...args(claim.job.scope),claim.job.key,claim.lease);
      return update.changes===1;
    },
  };
}

export async function drainOne(
  store:Awaited<ReturnType<typeof openOutbox>>, api:Pick<Client,'read'>, scope:Scope,
  options:{now:()=>number;lease:()=>string;jitter:()=>number;maySend?:()=>boolean},
){
  const claim=await store.claim(scope,options.now(),options.lease());
  if(!claim)return null;
  if(options.maySend&&!options.maySend()){
    await store.finish(claim,{state:'uncertain'},options.now(),options.jitter());
    return null;
  }
  // Retrying an uncertain dispatch always checks its original receipt first.
  let outcome=await runCommand(api,scope,claim.job,claim.attempt===1?'submit':'recover');
  if(outcome.state==='committed'&&!validReceipt(claim.job.route,claim.job.body,outcome.data)){
    outcome={state:'uncertain'};
  }
  const recorded=await store.finish(claim,outcome,options.now(),options.jitter());
  // A worker with an expired lease must not acknowledge or present its result.
  return recorded?{key:claim.job.key,route:claim.job.route,outcome}:null;
}
