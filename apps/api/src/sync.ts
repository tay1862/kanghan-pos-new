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

// All routes repeat the live authority check inside the SQL statement that reads/writes state.
const scoped=`scoped AS (
  SELECT r.role FROM active_roles r JOIN session s ON s.user_id=r.user_id
  WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4
)`;
const watermark=`(SELECT COALESCE(MAX(sequence),0) FROM outbox_events WHERE location_id=?1)`;
const rerouteVisible=(event:string)=>`EXISTS(SELECT 1 FROM scoped WHERE role='OWNER')
    OR (EXISTS(SELECT 1 FROM scoped WHERE role='PRODUCTION') AND EXISTS (
      SELECT 1 FROM production_events p JOIN station_assignments a ON a.location_id=p.location_id
        AND a.station_id IN (p.from_station_id,p.to_station_id) AND a.user_id=?2
      WHERE p.location_id=?1 AND p.unit_id=${event}.entity_id AND p.version=${event}.entity_version
    ))`;
const inbox=`inbox AS (
  SELECT n.event_id,e.sequence,e.event_type,e.entity_id,e.created_at,n.read_at
  FROM notifications n JOIN outbox_events e ON e.location_id=n.location_id AND e.id=n.event_id
  WHERE n.location_id=?1 AND n.recipient_id=?2 AND EXISTS(SELECT 1 FROM scoped)
   AND (e.event_type='production.ready'
      OR (e.event_type IN ('ticket.bill_requested','routing.unavailable') AND EXISTS(SELECT 1 FROM scoped WHERE role='OWNER'))
      OR (e.event_type='production.rerouted' AND (${rerouteVisible('e')}))
      OR (e.event_type='order.submitted' AND EXISTS(SELECT 1 FROM scoped WHERE role='PRODUCTION')
        AND EXISTS(SELECT 1 FROM order_items i JOIN station_assignments a
          ON a.location_id=i.location_id AND a.station_id=i.station_snapshot AND a.user_id=?2
          WHERE i.location_id=?1 AND i.batch_id=e.entity_id))
   )
)`;

export function registerSyncRoutes(app:Hono<Env>){
  app.get('/api/v1/sync/snapshot',async c=>{
    // Bounded operational summaries, not financial data or a full offline cache.
    // JSON arrays and cursor are produced by the same SQLite statement/snapshot.
    const row=await statement(c.get('db'),`WITH ${scoped}, ${inbox},
      tickets_page AS (
        SELECT id,ticket_no,position,status,version FROM tickets WHERE location_id=?1
          AND status IN ('OPEN','BILL_REQUESTED','CHECKOUT') AND EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF'))
        ORDER BY ticket_no LIMIT 51
      ), units_page AS (
        SELECT u.id,b.ticket_id,t.position,u.station_id,u.status,u.version FROM production_units u
        JOIN order_items i ON i.location_id=u.location_id AND i.id=u.item_id
        JOIN order_batches b ON b.location_id=i.location_id AND b.id=i.batch_id
        JOIN tickets t ON t.location_id=b.location_id AND t.id=b.ticket_id
        WHERE u.location_id=?1 AND u.status IN ('PENDING','PREPARING')
          AND (EXISTS(SELECT 1 FROM scoped WHERE role='OWNER') OR
            (EXISTS(SELECT 1 FROM scoped WHERE role='PRODUCTION') AND EXISTS(SELECT 1 FROM station_assignments a
              WHERE a.location_id=u.location_id AND a.station_id=u.station_id AND a.user_id=?2)))
        ORDER BY b.created_at,u.id LIMIT 51
      )
      SELECT EXISTS(SELECT 1 FROM scoped) AS authorized,${watermark} AS watermark,
        (SELECT count(*) FROM inbox WHERE read_at IS NULL) AS unread,
        (SELECT json_group_array(json_object('id',id,'ticketNo',ticket_no,'position',position,'status',status,'version',version)) FROM tickets_page) AS tickets,
        (SELECT json_group_array(json_object('id',id,'ticketId',ticket_id,'position',position,'stationId',station_id,'status',status,'version',version)) FROM units_page) AS units`,
      c.get('location'),c.get('actor'),c.get('session'),Date.now()).first<{
        authorized:number;watermark:number;unread:number;tickets:string;units:string;
      }>();
    if(!row?.authorized) throw new ApiError('FORBIDDEN',403);
    const tickets=JSON.parse(row.tickets) as unknown[],units=JSON.parse(row.units) as unknown[];
    return json(c,{watermark:row.watermark,unreadCount:row.unread,tickets:tickets.slice(0,50),units:units.slice(0,50),
      ticketsTruncated:tickets.length>50,unitsTruncated:units.length>50});
  });
  app.get('/api/v1/notifications',async c=>{
    const before=cursor.safeParse(c.req.query('before')??Number.MAX_SAFE_INTEGER);
    const limit=size.safeParse(c.req.query('limit')??25);
    const unread=c.req.query('unread');
    if(!before.success||!limit.success||(unread!==undefined&&unread!=='1')) throw new ApiError('INVALID_INPUT',400);
    const row=await statement(c.get('db'),`WITH ${scoped}, ${inbox},
      page AS (SELECT * FROM inbox WHERE sequence<?5 AND (?6=0 OR read_at IS NULL) ORDER BY sequence DESC LIMIT ?7)
      SELECT EXISTS(SELECT 1 FROM scoped) AS authorized,
        (SELECT count(*) FROM inbox WHERE read_at IS NULL) AS unreadCount,
        (SELECT json_group_array(json_object('id',event_id,'sequence',sequence,'type',event_type,'occurredAt',created_at,'readAt',read_at))
         FROM page) AS records`,c.get('location'),c.get('actor'),c.get('session'),Date.now(),before.data,Number(unread==='1'),limit.data+1)
      .first<{authorized:number;unreadCount:number;records:string}>();
    if(!row?.authorized) throw new ApiError('FORBIDDEN',403);
    const records=JSON.parse(row.records) as {sequence:number}[];
    const notifications=records.slice(0,limit.data);
    return json(c,{notifications,unreadCount:row.unreadCount,nextCursor:records.length>limit.data?notifications.at(-1)?.sequence??null:null});
  });
  app.get('/api/v1/notifications/:id',async c=>{
    const id=z.uuid().safeParse(c.req.param('id'));
    if(!id.success)throw new ApiError('NOT_FOUND',404);
    // Authorize the notification first; source JSON is used only for server-side key resolution.
    const notice=await statement(c.get('db'),`WITH ${scoped}, ${inbox},
      chosen AS (
        SELECT n.event_id,n.event_type,n.entity_id,n.created_at,n.read_at,e.payload_json
        FROM inbox n JOIN outbox_events e ON e.location_id=?1 AND e.id=n.event_id WHERE n.event_id=?5
      ), related AS (
        SELECT b.ticket_id,u.station_id
        FROM chosen e JOIN production_units u ON u.location_id=?1 AND
          (u.id=e.entity_id OR (e.event_type='production.ready' AND u.id IN (
            SELECT json_extract(j.value,'$.id') FROM json_each(e.payload_json,'$.units') j WHERE j.type='object')))
        JOIN order_items i ON i.location_id=u.location_id AND i.id=u.item_id
        JOIN order_batches b ON b.location_id=i.location_id AND b.id=i.batch_id
        WHERE e.event_type IN ('production.ready','production.rerouted')
        UNION
        SELECT b.ticket_id,i.station_snapshot FROM chosen e JOIN order_batches b ON b.location_id=?1 AND b.id=e.entity_id
        JOIN order_items i ON i.location_id=b.location_id AND i.batch_id=b.id
        WHERE e.event_type='order.submitted' AND (EXISTS(SELECT 1 FROM scoped WHERE role='OWNER') OR EXISTS(
          SELECT 1 FROM station_assignments a WHERE a.location_id=i.location_id AND a.user_id=?2 AND a.station_id=i.station_snapshot))
        UNION
        SELECT e.entity_id,NULL FROM chosen e WHERE e.event_type='ticket.bill_requested'
        UNION
        SELECT a.ticket_id,NULL FROM chosen e JOIN route_alerts a ON a.location_id=?1 AND a.id=e.entity_id
        WHERE e.event_type='routing.unavailable'
      )
      SELECT e.event_id AS id,e.event_type AS type,e.created_at AS occurredAt,e.read_at AS readAt,
        (SELECT p.name FROM route_alerts a JOIN products p ON p.location_id=a.location_id AND p.id=a.product_id
          WHERE a.location_id=?1 AND a.id=e.entity_id AND e.event_type='routing.unavailable') AS affectedProduct,
        (SELECT json_group_array(json_object(
          'ticketNo',t.ticket_no,'position',t.position,
          'ticketId',CASE WHEN EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF')) THEN t.id ELSE NULL END,
          'stationNames',json((SELECT json_group_array(name) FROM(
            SELECT DISTINCT s.name AS name FROM related r JOIN stations s ON s.location_id=?1 AND s.id=r.station_id
            WHERE r.ticket_id=t.id ORDER BY s.name
          )))
        )) FROM tickets t WHERE t.location_id=?1 AND t.id IN (SELECT ticket_id FROM related)) AS tickets
      FROM chosen e`,
    c.get('location'),c.get('actor'),c.get('session'),Date.now(),id.data).first<{
      id:string;type:string;occurredAt:string;readAt:string|null;tickets:string;affectedProduct:string|null;
    }>();
    if(!notice)throw new ApiError('NOT_FOUND',404);
    const {affectedProduct,...publicNotice}=notice;
    return json(c,{...publicNotice,tickets:JSON.parse(notice.tickets) as unknown[],...(affectedProduct?{affectedProduct}:{})});
  });
  app.patch('/api/v1/notifications/:id/read',async c=>{
    const id=z.uuid().safeParse(c.req.param('id'));
    if(!id.success) throw new ApiError('NOT_FOUND',404);
    const now=Date.now();
    const result=await statement(c.get('db'),`WITH ${scoped}, ${inbox}
      UPDATE notifications SET read_at=COALESCE(read_at,?6)
      WHERE location_id=?1 AND recipient_id=?2 AND event_id=?5 AND EXISTS(SELECT 1 FROM inbox WHERE event_id=?5)
      RETURNING event_id AS id,read_at AS readAt`,
      c.get('location'),c.get('actor'),c.get('session'),now,id.data,new Date(now).toISOString()).first<{id:string;readAt:string}>();
    if(!result) throw new ApiError('NOT_FOUND',404);
    return json(c,result);
  });
  app.get('/api/v1/sync/events',async c=>{
    const after=cursor.safeParse(c.req.query('after')??0);
    const limit=size.safeParse(c.req.query('limit')??50);
    if(!after.success||!limit.success) throw new ApiError('INVALID_INPUT',400);
    const loc=c.get('location'),actor=c.get('actor');
    // Read authorization, the raw scan window, and watermark in one SQLite snapshot.
    // Raw outbox data is never returned. START batch IDs are parsed only for station authorization.
    const selected=await statement(c.get('db'),`WITH ${scoped}, scanned AS (
        SELECT sequence,id,event_type,entity_id,entity_version,correlation_id,created_at,
          CASE WHEN event_type='production.started' THEN payload_json ELSE '{}' END AS timing_payload
        FROM outbox_events WHERE location_id=?1 AND sequence>?5 ORDER BY sequence LIMIT ?6
      ), projected AS (
        SELECT e.sequence,e.id AS eventId,e.event_type AS type,e.entity_id AS entityId,
          e.entity_version AS entityVersion,e.created_at AS occurredAt,e.correlation_id AS correlationId,
          CASE
            WHEN e.event_type IN ('production.ready','product.availability.changed','catalog.changed') THEN 1
            WHEN e.event_type='production.rerouted' THEN (${rerouteVisible('e')})
            WHEN e.event_type IN ('ticket.bill_requested','routing.unavailable') THEN EXISTS(SELECT 1 FROM scoped WHERE role='OWNER')
            WHEN e.event_type='ticket.created' THEN EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF'))
            WHEN e.event_type IN ('ticket.moved','ticket.merged') THEN EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF'))
              OR EXISTS(SELECT 1 FROM scoped r JOIN order_batches b ON b.location_id=?1 AND b.ticket_id=e.entity_id
                JOIN order_items i ON i.location_id=b.location_id AND i.batch_id=b.id
                JOIN production_units u ON u.location_id=i.location_id AND u.item_id=i.id
                JOIN station_assignments a ON a.location_id=u.location_id AND a.station_id=u.station_id AND a.user_id=?2
                WHERE r.role='PRODUCTION')
            WHEN e.event_type='order.item_voided' THEN EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF'))
              OR EXISTS(SELECT 1 FROM scoped r JOIN production_units u ON u.location_id=?1 AND u.item_id=e.entity_id
                JOIN station_assignments a ON a.location_id=u.location_id AND a.station_id=u.station_id AND a.user_id=?2
                WHERE r.role='PRODUCTION')
            WHEN e.event_type='production.started' THEN EXISTS(SELECT 1 FROM scoped WHERE role='OWNER')
              OR EXISTS(SELECT 1 FROM scoped r JOIN production_units u ON u.location_id=?1 AND
                (u.id=e.entity_id OR u.id IN (SELECT json_extract(j.value,'$.id')
                  FROM json_each(e.timing_payload,'$.units') j WHERE j.type='object'))
                JOIN station_assignments a ON a.location_id=u.location_id AND a.station_id=u.station_id AND a.user_id=?2
                WHERE r.role='PRODUCTION')
            WHEN e.event_type='order.submitted' THEN EXISTS(SELECT 1 FROM scoped WHERE role IN ('OWNER','STAFF'))
              OR EXISTS(SELECT 1 FROM scoped r JOIN order_items i ON i.location_id=?1 AND i.batch_id=e.entity_id
                JOIN station_assignments a ON a.location_id=i.location_id AND a.station_id=i.station_snapshot AND a.user_id=?2
                WHERE r.role='PRODUCTION')
            ELSE 0
          END AS visible
        FROM scanned e
      )
      SELECT EXISTS(SELECT 1 FROM scoped) AS authorized,
        ${watermark} AS watermark,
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
