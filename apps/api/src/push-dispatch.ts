import type { Bindings,Db,SqlValue } from './auth/config';
import { statement } from './commands';
import { getExpoReceipt,sendExpoPush } from './expo-push';
import type { ReceiptResult,SendResult } from './expo-push';
import { pushKey,unsealToken } from './push-device-secrets';
import type { DeviceScope } from './push-device-secrets';

type Job={id:number;state:'QUEUED'|'ACCEPTED';attempts:number;receiptChecks:number;providerTicket:string|null;
  createdAt:number;locationId:string;actorId:string;eventId:string;eventType:'production.ready'|'order.submitted'|'ticket.bill_requested'|'production.rerouted';
  deviceId:string;deviceVersion:number};
type Target=DeviceScope&{locale:'lo'|'th'|'en';cipher:string};
type Transport=Parameters<typeof sendExpoPush>[1]['transport'];
const workLease=30000,sendBudget=4,receiptBudget=4,ttl=600000,receiptInterval=900000,receiptMaxAge=86400000;
function nextSend(now:number,count:number){return now+Math.min(180000,30000*2**Math.max(0,count-1));}
const readyToRun=`state IN ('QUEUED','ACCEPTED') AND next_at<=? AND (lease_until IS NULL OR lease_until<=?)`;
const leaseFence='id=? AND lease_id=?';
async function claim(db:Db,id:number,now:number,lease:string){
  return statement(db,`UPDATE push_delivery_jobs SET lease_id=?,lease_until=?,
    attempts=attempts+(state='QUEUED'),receipt_checks=receipt_checks+(state='ACCEPTED')
    WHERE id=? AND ${readyToRun}
    RETURNING id,state,attempts,receipt_checks AS receiptChecks,provider_ticket AS providerTicket,created_at AS createdAt,
      location_id AS locationId,actor_id AS actorId,event_id AS eventId,event_type AS eventType,device_id AS deviceId,device_version AS deviceVersion`,
  lease,now+workLease,id,now,now).first<Job>();
}
function getTarget(db:Db,job:Job,lease:string,now:number){
  // Only the already-resolved recipient is considered; current membership, session, station and token version are all revalidated.
  return statement(db,`SELECT d.location_id AS locationId,d.actor_id AS actorId,d.session_id AS sessionId,
    d.installation_id AS installationId,d.locale,d.token_cipher AS cipher
    FROM push_delivery_jobs j JOIN push_devices d ON d.id=j.device_id AND d.device_version=j.device_version
    JOIN session s ON s.id=d.session_id AND s.user_id=d.actor_id AND s.expires_at>?
    JOIN outbox_events e ON e.location_id=j.location_id AND e.id=j.event_id
    WHERE j.id=? AND j.lease_id=? AND d.location_id=j.location_id AND d.actor_id=j.actor_id
      AND d.revoked_by_owner=0 AND d.provider_invalid=0 AND d.token_cipher IS NOT NULL AND EXISTS(
        SELECT 1 FROM active_roles r WHERE r.location_id=d.location_id AND r.user_id=d.actor_id AND
          (j.event_type='production.ready' OR (j.event_type='ticket.bill_requested' AND r.role='OWNER')
          OR (j.event_type='order.submitted' AND r.role='PRODUCTION' AND EXISTS(
            SELECT 1 FROM order_items i JOIN station_assignments a ON a.location_id=i.location_id AND a.station_id=i.station_snapshot
            WHERE i.location_id=d.location_id AND i.batch_id=e.entity_id AND a.user_id=d.actor_id))
          OR (j.event_type='production.rerouted' AND (r.role='OWNER' OR (r.role='PRODUCTION' AND EXISTS(
            SELECT 1 FROM production_events p JOIN station_assignments a ON a.location_id=p.location_id
              AND a.station_id IN (p.from_station_id,p.to_station_id)
            WHERE p.location_id=d.location_id AND p.unit_id=e.entity_id AND p.version=e.entity_version AND a.user_id=d.actor_id)))))
      )`,now,job.id,lease).first<Target>();
}
function transition(db:Db,job:Job,lease:string,changes:string,...values:SqlValue[]){
  return statement(db,`UPDATE push_delivery_jobs SET ${changes},lease_id=NULL,lease_until=NULL WHERE ${leaseFence}`,...values,job.id,lease);
}
async function drop(db:Db,job:Job,lease:string,reason:string){
  await transition(db,job,lease,"state='DROPPED',failure_code=?",reason).first();
}
async function finish(db:Db,job:Job,lease:string,result:SendResult|ReceiptResult,now:number){
  switch(result.state){
    case 'accepted':
      await transition(db,job,lease,"state='ACCEPTED',provider_ticket=?,next_at=?,failure_code=NULL",result.ticketId,now+receiptInterval).first();
      break;
    case 'provider-accepted':
      await transition(db,job,lease,"state='PROVIDER_ACK',failure_code=NULL").first();
      break;
    case 'invalid-token':
      await db.batch([
        statement(db,`UPDATE push_devices SET provider_invalid=1,token_cipher=NULL,device_version=device_version+1
          WHERE id=? AND device_version=? AND EXISTS(SELECT 1 FROM push_delivery_jobs WHERE ${leaseFence})`,
        job.deviceId,job.deviceVersion,job.id,lease),
        transition(db,job,lease,"state='DROPPED',failure_code='invalid-token'"),
      ]);
      break;
    case 'invalid-payload':
    case 'unconfigured':
      await drop(db,job,lease,result.state);
      break;
    case 'pending':
    case 'retry': {
      const sending=job.state==='QUEUED';
      const allowed=sending?job.attempts<sendBudget:job.receiptChecks<receiptBudget;
      const next=sending?nextSend(now,job.attempts):now+Math.min(receiptInterval,60000*2**job.receiptChecks);
      if(allowed&&next<job.createdAt+(sending?ttl:receiptMaxAge)){
        await transition(db,job,lease,"next_at=?,failure_code=?",next,result.state).first();
      }else await drop(db,job,lease,'retry-exhausted');
      break;
    }
  }
}

export async function runPushBatch(env:Bindings,transport:Transport,clock:()=>number=Date.now){
  if(env.PUSH_SEND_ENABLED!=='true'||!env.DB||!env.EXPO_PUSH_ACCESS_TOKEN)return;
  const key=await pushKey(env.PUSH_TOKEN_KEY);
  if(!key)return;
  const db=env.DB,now=clock();
  const options={accessToken:env.EXPO_PUSH_ACCESS_TOKEN,transport};
  const {results}=await statement(db,`SELECT id FROM push_delivery_jobs WHERE ${readyToRun} ORDER BY next_at,id LIMIT 8`,now,now).all<{id:number}>();
  await Promise.allSettled(results.map(async row=>{
    const lease=crypto.randomUUID(),started=clock();
    const job=await claim(db,row.id,started,lease);
    if(!job)return;
    const target=await getTarget(db,job,lease,started);
    if(!target){await drop(db,job,lease,'scope-or-device-changed');return;}
    const sending=job.state==='QUEUED';
    if(job.createdAt+(sending?ttl:receiptMaxAge)<=started||(sending?job.attempts>sendBudget:job.receiptChecks>receiptBudget)){
      await drop(db,job,lease,'retry-exhausted');return;
    }
    if(!sending){
      const result=job.providerTicket?await getExpoReceipt(job.providerTicket,options):{state:'invalid-payload'} as const;
      await finish(db,job,lease,result,clock());
      return;
    }
    let token:string;
    try{token=await unsealToken(key,target,target.cipher);}
    catch{await drop(db,job,lease,'credential-unreadable');return;}
    const result=await sendExpoPush({token,noticeId:job.eventId,kind:job.eventType,locale:target.locale},options);
    await finish(db,job,lease,result,clock());
  }));
}
