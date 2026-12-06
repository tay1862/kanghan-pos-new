import type { Hono } from 'hono';
import { ApiError,statement } from './commands';
import { json,requireRole } from './http';
import type { Env } from './http';

export function registerOperationsStatus(app:Hono<Env>){
  app.get('/api/v1/operations/status',async c=>{
    requireRole(c,'OWNER');
    const now=Date.now();
    // Operational gauges only. No tender, money, customer, token, or raw failure details.
    const result=await statement(c.get('db'),`WITH authorized AS (
      SELECT r.location_id FROM active_roles r JOIN session s ON s.user_id=r.user_id
      WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4 AND r.role='OWNER'
    ), ticket_counts AS (
      SELECT COUNT(*) AS openTickets FROM tickets WHERE location_id IN (SELECT location_id FROM authorized)
        AND status IN ('OPEN','BILL_REQUESTED','CHECKOUT')
    ), kitchen AS (
      SELECT COALESCE(SUM(status='PENDING'),0) AS pendingPortions,COALESCE(SUM(status='PREPARING'),0) AS preparingPortions
      FROM production_units WHERE location_id IN (SELECT location_id FROM authorized)
    ), push AS (
      SELECT COALESCE(SUM(state='QUEUED'),0) AS queuedPush,COALESCE(SUM(state='ACCEPTED'),0) AS receiptWait,
        MIN(CASE WHEN state='QUEUED' THEN created_at END) AS oldestQueuedPush,
        COALESCE(SUM(state='DROPPED' AND created_at>=?4-86400000),0) AS stoppedPush24h
      FROM push_delivery_jobs WHERE location_id IN (SELECT location_id FROM authorized)
    ), events AS (
      SELECT MAX(created_at) AS lastEventAt FROM outbox_events WHERE location_id IN (SELECT location_id FROM authorized)
    )
    SELECT * FROM authorized CROSS JOIN ticket_counts CROSS JOIN kitchen CROSS JOIN push CROSS JOIN events`,
    c.get('location'),c.get('actor'),c.get('session'),now).first<{
      location_id:string;openTickets:number;pendingPortions:number;preparingPortions:number;
      queuedPush:number;receiptWait:number;oldestQueuedPush:number|null;stoppedPush24h:number;lastEventAt:string|null;
    }>();
    if(!result)throw new ApiError('FORBIDDEN',403);
    const {location_id:locationId,...gauges}=result;
    return json(c,{locationId,observedAt:now,...gauges,pushCredentialsConfigured:c.env.PUSH_SEND_ENABLED==='true'&&
      Boolean(c.env.EXPO_PUSH_ACCESS_TOKEN)&&/^[a-f0-9]{64}$/i.test(c.env.PUSH_TOKEN_KEY??'')});
  });
}
