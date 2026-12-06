import type { Hono } from 'hono';
import { z } from 'zod';
import { ApiError,statement } from './commands';
import { json,requireRole,uuid } from './http';
import type { Env } from './http';

const status=z.enum(['PENDING','PREPARING','READY','CANCELLED']);
const windowValue=z.enum(['all','24h','7d']);
const size=z.coerce.number().int().min(1).max(100);
const iso=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function registerKds(app:Hono<Env>){
  app.get('/api/v1/stations/:id/tasks',async c=>{
    requireRole(c,'OWNER','PRODUCTION');
    const station=c.req.param('id');
    if(!station||station.length>80)throw new ApiError('NOT_FOUND',404);
    const requested=c.req.query('status'),after=c.req.query('after')??'',search=c.req.query('search')?.trim()??'';
    const statusValue=requested===undefined?undefined:status.safeParse(requested);
    const limit=size.safeParse(c.req.query('limit')??100),period=windowValue.safeParse(c.req.query('window')??'all');
    const history=requested==='READY'||requested==='CANCELLED';
    if((statusValue&&!statusValue.success)||!limit.success||!period.success||search.length>80||(!history&&period.data!=='all'))
      throw new ApiError('INVALID_INPUT',400);
    let afterTime:string|null=null,afterId:string|null=null;
    if(after){
      const [time,id,...rest]=after.split('|');
      if(rest.length||!iso.test(time)||!Number.isFinite(Date.parse(time))||!uuid.safeParse(id).success)
        throw new ApiError('INVALID_INPUT',400);
      if(new Date(time).toISOString()!==time)throw new ApiError('INVALID_INPUT',400);
      afterTime=time;afterId=id;
    }
    const now=Date.now();
    const since=period.data==='all'?null:new Date(now-(period.data==='24h'?1:7)*86400000).toISOString();
    const result=await statement(c.get('db'),`WITH
      allowed AS (
        SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
        WHERE r.location_id=?1 AND r.user_id=?3 AND s.id=?4 AND s.expires_at>?5 AND
          (r.role='OWNER' OR (r.role='PRODUCTION' AND EXISTS(
            SELECT 1 FROM station_assignments a WHERE a.location_id=r.location_id AND a.station_id=?2 AND a.user_id=r.user_id)))
      ), tasks AS (
        SELECT u.id,u.ordinal,u.status,u.version,i.name_snapshot AS name,i.note,u.item_id AS itemId,
          t.id AS ticketId,t.ticket_no AS ticketNo,t.position,b.id AS batchId,b.created_at AS submittedAt,
          (SELECT p.created_at FROM production_events p WHERE p.location_id=u.location_id AND p.unit_id=u.id
            AND p.next_status='PREPARING' ORDER BY p.version LIMIT 1) AS startedAt,
          CASE WHEN u.status IN ('READY','CANCELLED') THEN (SELECT p.created_at FROM production_events p
            WHERE p.location_id=u.location_id AND p.unit_id=u.id AND p.next_status=u.status
            ORDER BY p.version DESC LIMIT 1) ELSE NULL END AS finishedAt
        FROM production_units u JOIN order_items i ON u.location_id=i.location_id AND u.item_id=i.id
        JOIN order_batches b ON i.location_id=b.location_id AND i.batch_id=b.id
        JOIN tickets t ON b.location_id=t.location_id AND b.ticket_id=t.id
        WHERE u.location_id=?1 AND u.station_id=?2 AND EXISTS(SELECT 1 FROM allowed)
      ), scoped_page AS (
        SELECT *,CASE WHEN ?13=1 THEN COALESCE(finishedAt,submittedAt) ELSE submittedAt END AS sortAt
        FROM tasks WHERE ((?6 IS NULL AND status IN ('PENDING','PREPARING')) OR status=?6)
          AND (?7='' OR instr(lower(position),lower(?7))>0 OR CAST(ticketNo AS TEXT)=?8)
      ), page AS (
        SELECT * FROM scoped_page
        WHERE (?9 IS NULL OR sortAt>=?9) AND (?10 IS NULL OR
          (?13=1 AND sortAt<?10) OR (?13=0 AND sortAt>?10) OR (sortAt=?10 AND id>?11))
        ORDER BY CASE WHEN ?13=1 THEN sortAt END DESC,CASE WHEN ?13=0 THEN sortAt END,id
        LIMIT ?12
      )
      SELECT EXISTS(SELECT 1 FROM allowed) AS authorized,(SELECT name FROM stations WHERE location_id=?1 AND id=?2) AS stationName,
        (SELECT COUNT(*) FROM tasks WHERE status='PENDING') AS pending,
        (SELECT COUNT(*) FROM tasks WHERE status='PREPARING') AS preparing,
        (SELECT json_group_array(json_object('id',id,'ordinal',ordinal,'status',status,'version',version,'name',name,'note',note,
          'ticketId',ticketId,'ticketNo',ticketNo,'position',position,'itemId',itemId,'batchId',batchId,
          'submittedAt',submittedAt,'startedAt',startedAt,'finishedAt',finishedAt,'sortAt',sortAt)) FROM page) AS units`,
    c.get('location'),station,c.get('actor'),c.get('session'),now,requested??null,search,search.replace(/^#/,''),since,afterTime,afterId,limit.data+1,Number(history))
      .first<{authorized:number;stationName:string|null;pending:number;preparing:number;units:string}>();
    if(!result?.authorized)throw new ApiError('FORBIDDEN',403);
    if(!result.stationName)throw new ApiError('NOT_FOUND',404);
    const rows=JSON.parse(result.units) as ({id:string;sortAt:string}&Record<string,unknown>)[];
    const page=rows.slice(0,limit.data),last=page.at(-1);
    return json(c,{station:{id:station,name:result.stationName},counts:{pending:result.pending,preparing:result.preparing},asOf:now,
      units:page.map(({sortAt:_sortAt,...unit})=>unit),nextCursor:rows.length>limit.data&&last?`${last.sortAt}|${last.id}`:null});
  });
}
