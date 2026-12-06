import { ApiError,statement } from './commands';
import type { Command } from './commands';

export class NoOrderRoute extends ApiError{
  constructor(readonly productId:string){super('ROUTE_UNAVAILABLE',422);}
}
export async function recordRouteAlert(cmd:Command,ticketId:string,productId:string){
  const again=Date.now();
  // Operational alert only: no order receipt, stock, amount, note, quantity, or business row is mutated.
  // Recheck the actual outage and the originating session to avoid stale/cross-location diagnostics.
  await statement(cmd.db,`INSERT INTO route_alerts(id,location_id,ticket_id,product_id,window,created_at)
    SELECT ?,t.location_id,t.id,p.id,?,? FROM tickets t
    JOIN business_days d ON d.location_id=t.location_id AND d.id=t.business_day_id AND d.status='OPEN'
    JOIN products p ON p.location_id=t.location_id AND p.id=?
    JOIN categories c ON c.location_id=p.location_id AND c.id=p.category_id
    WHERE t.location_id=? AND t.id=? AND t.status IN ('OPEN','BILL_REQUESTED')
      AND p.archived_at IS NULL AND c.archived_at IS NULL AND p.available=1
      AND EXISTS(SELECT 1 FROM active_roles a JOIN session s ON s.user_id=a.user_id
        WHERE a.location_id=t.location_id AND a.user_id=? AND a.role IN ('OWNER','STAFF') AND s.id=? AND s.expires_at>?)
      AND (COALESCE(p.primary_station_id,c.default_station_id) IS NULL OR NOT EXISTS (
        SELECT 1 FROM stations s WHERE s.location_id=p.location_id AND s.active=1 AND
          (s.id=COALESCE(p.primary_station_id,c.default_station_id) OR EXISTS(
            SELECT 1 FROM routing_rules r WHERE r.location_id=p.location_id AND r.product_id=p.id AND r.station_id=s.id))
      ))
    ON CONFLICT(location_id,product_id,window) DO NOTHING`,
  crypto.randomUUID(),Math.floor(again/60000),new Date(again).toISOString(),productId,cmd.location,ticketId,cmd.actor,cmd.session,again).first();
}
