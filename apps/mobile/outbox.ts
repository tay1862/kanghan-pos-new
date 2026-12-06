import { command,runCommand } from './command';
import type { Command,Outcome,Scope } from './command';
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
const draftAck=`CREATE TRIGGER IF NOT EXISTS local_outbox_draft_ack_v1
AFTER UPDATE OF state ON local_outbox_v1
WHEN NEW.state='ACKED' AND OLD.state='SENDING' AND NEW.draft_revision IS NOT NULL
BEGIN
  DELETE FROM local_drafts_v1 WHERE api_origin=NEW.api_origin AND user_id=NEW.user_id
    AND location_id=NEW.location_id AND ticket_id=NEW.draft_ticket
    AND EXISTS (SELECT 1 FROM local_draft_revision_v1 WHERE api_origin=NEW.api_origin
      AND user_id=NEW.user_id AND location_id=NEW.location_id
      AND ticket_id=NEW.draft_ticket AND revision=NEW.draft_revision);
END;

`;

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

type Row={command_key:string;path:string;body_json:string;attempts:number;lease:string};
type Claim={job:Command;attempt:number;lease:string};
export type PendingOrder={key:string;ticket:string;state:'QUEUED'|'SENDING'|'CONFLICT'|'FAILED'|'PAUSED';error:string|null};
export const reviewableOrderCodes=['PRICE_CHANGED','PRODUCT_UNAVAILABLE','ROUTE_UNAVAILABLE','TICKET_MERGED','TICKET_CONFLICT','DAY_CLOSED','NOT_FOUND'] as const;
export function canReviewOrder(code:string|null){
  return reviewableOrderCodes.some(x=>x===code);
}

function laneOf(job:Command){
  if(job.route==='/tickets'){
    const id=job.body.clientTicketId;
    if(typeof id==='string'&&uuid.test(id))return `ticket:${id.toLowerCase()}`;
  }
  const order=/^\/tickets\/([^/]+)\/orders$/.exec(job.route)?.[1];
  if(order&&uuid.test(order))return `ticket:${order.toLowerCase()}`;
  const unit=/^\/production\/units\/([^/]+)\/(?:start|ready)$/.exec(job.route)?.[1];
  if(unit&&uuid.test(unit))return `unit:${unit.toLowerCase()}`;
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
  const args=(scope:Scope)=>[origin,scope.userId,scope.locationId];
  return {
    async enqueue(job:Command,now:number,dependsOn?:string,draftRevision?:string){
      const lane=laneOf(job);
      const draftTicket=draftRevision?(/^\/tickets\/([^/]+)\/orders$/.exec(job.route)?.[1]??''):'';
      if(draftRevision&&(!uuid.test(draftTicket)||!/^[a-f0-9]{32}$/.test(draftRevision)))throw new Error('Invalid draft revision');
      const body=JSON.stringify(job.body);
      if(body.length>65_536||!Number.isSafeInteger(now)||now<0)throw new Error('Invalid queued payload');
      const scope=args(job.scope);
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
        SELECT ?,?,?,?,?,?,?,?,NULLIF(?,''),NULLIF(?,''),'QUEUED',?,?
        WHERE (SELECT count(*) FROM local_outbox_v1 WHERE ${scopeSql} AND state<>'ACKED') < ?
          AND (?='' OR EXISTS (SELECT 1 FROM local_outbox_v1 WHERE ${scopeSql} AND command_key=? AND lane=?))
          AND (?='' OR EXISTS (
            SELECT 1 FROM local_draft_revision_v1 WHERE ${scopeSql} AND ticket_id=? AND revision=?))
          AND (?='' OR NOT EXISTS (
            SELECT 1 FROM local_outbox_v1 WHERE ${scopeSql} AND draft_ticket=? AND state<>'ACKED'))
        ON CONFLICT(api_origin,user_id,location_id,command_key) DO NOTHING`,
        ...scope,job.key,lane,dependsOn??'',job.route,body,draftTicket,draftRevision??'',now,now,
        ...scope,MAX_PENDING,dependsOn??'',...scope,dependsOn??'',lane,draftRevision??'',...scope,draftTicket,draftRevision??'',draftTicket,...scope,draftTicket);
      if(inserted.changes===1)return true;
      const existing=await sql.getFirstAsync<{path:string;body_json:string;depends_on:string;draft_revision:string|null}>(`SELECT path,body_json,depends_on,draft_revision
        FROM local_outbox_v1 WHERE ${scopeSql} AND command_key=?`,...scope,job.key);
      if(!existing)return false;
      if(existing.path!==job.route||existing.body_json!==body||existing.depends_on!==(dependsOn??'')||(existing.draft_revision??'')!==(draftRevision??''))throw new Error('Queued key payload mismatch');
      return true;
    },
    async pendingOrders(scope:Scope):Promise<PendingOrder[]>{
      const result=await sql.getFirstAsync<{payload:string}>(`SELECT json_group_array(
        json_object('key',command_key,'ticket',draft_ticket,'state',state,'error',error_code)) payload
        FROM (SELECT command_key,draft_ticket,state,error_code FROM local_outbox_v1
          WHERE ${scopeSql} AND draft_ticket IS NOT NULL AND state<>'ACKED' ORDER BY seq LIMIT 128)`,...args(scope));
      return result?JSON.parse(result.payload) as PendingOrder[]:[];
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
  const outcome=await runCommand(api,scope,claim.job,claim.attempt===1?'submit':'recover');
  const recorded=await store.finish(claim,outcome,options.now(),options.jitter());
  // A worker with an expired lease must not acknowledge or present its result.
  return recorded?{key:claim.job.key,route:claim.job.route,outcome}:null;
}
