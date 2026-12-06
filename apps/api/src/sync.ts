import type { Hono } from 'hono';
import { z } from 'zod';
import { ApiError,statement } from './commands';
import type { Env } from './http';
import { json } from './http';

type Row={
  sequence:number;eventId:string;type:string;entityId:string;entityVersion:number;
  occurredAt:string;correlationId:string;visible:number;
};
const cursor=z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const size=z.coerce.number().int().min(1).max(100);

export function registerSyncRoutes(app:Hono<Env>){
  app.get('/api/v1/sync/events',async c=>{
    const after=cursor.safeParse(c.req.query('after')??0);
    const limit=size.safeParse(c.req.query('limit')??50);
    if(!after.success||!limit.success) throw new ApiError('INVALID_INPUT',400);
    const loc=c.get('location'),actor=c.get('actor');
    // Read authorization, the raw scan window, and watermark in one SQLite snapshot.
    // Raw outbox data is never selected, including amounts, identities, reasons and customer notes.
    const selected=await statement(c.get('db'),`WITH scoped AS (
        SELECT r.role FROM active_roles r JOIN session session_row ON session_row.user_id=r.user_id
        WHERE r.location_id=?1 AND r.user_id=?2 AND session_row.id=?3 AND session_row.expires_at>?4
      ), scanned AS (
        SELECT sequence,id,event_type,entity_id,entity_version,correlation_id,created_at
        FROM outbox_events WHERE location_id=?1 AND sequence>?5 ORDER BY sequence LIMIT ?6
      ), projected AS (
        SELECT e.sequence,e.id AS eventId,e.event_type AS type,e.entity_id AS entityId,
          e.entity_version AS entityVersion,e.created_at AS occurredAt,e.correlation_id AS correlationId,
          CASE
            WHEN e.event_type IN ('production.ready','product.availability.changed') THEN 1
            WHEN e.event_type='ticket.bill_requested' THEN EXISTS(SELECT 1 FROM scoped WHERE role='OWNER')
            WHEN e.event_type IN ('ticket.created','ticket.moved','ticket.merged','order.item_voided')
              THEN EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF'))
            WHEN e.event_type='order.submitted' THEN EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF'))
              OR EXISTS(SELECT 1 FROM scoped r JOIN order_items i ON i.location_id=?1 AND i.batch_id=e.entity_id
                JOIN production_units u ON u.location_id=i.location_id AND u.item_id=i.id
                JOIN station_assignments a ON a.location_id=u.location_id AND a.station_id=u.station_id AND a.user_id=?2
                WHERE r.role='PRODUCTION')
            ELSE 0
          END AS visible
        FROM scanned e
      )
      SELECT EXISTS(SELECT 1 FROM scoped) AS authorized,
        (SELECT COALESCE(MAX(sequence),0) FROM outbox_events WHERE location_id=?1) AS watermark,
        (SELECT json_group_array(json_object('sequence',sequence,'eventId',eventId,'type',type,'entityId',entityId,
          'entityVersion',entityVersion,'occurredAt',occurredAt,'correlationId',correlationId,'visible',visible))
          FROM (SELECT * FROM projected ORDER BY sequence)) AS rows`,
      loc,actor,c.get('session'),Date.now(),after.data,limit.data+1).first<{authorized:number;watermark:number;rows:string}>();
    if(!selected?.authorized) throw new ApiError('FORBIDDEN',403);
    if(after.data>selected.watermark){
      return json(c,{events:[],nextCursor:selected.watermark,watermark:selected.watermark,hasMore:false,resyncRequired:true});
    }
    const raw=JSON.parse(selected.rows) as Row[];
    const scanned=raw.slice(0,limit.data);
    const events=scanned.filter(e=>e.visible).map(({eventId,sequence,type,entityId,entityVersion,occurredAt,correlationId})=>({
      eventId,sequence,schemaVersion:1,type,locationId:loc,entityId,entityVersion,occurredAt,correlationId,
    }));
    const hasMore=raw.length>limit.data;
    return json(c,{events,nextCursor:hasMore?(scanned.at(-1)?.sequence??after.data):selected.watermark,
      watermark:selected.watermark,hasMore,resyncRequired:false});
  });
}
