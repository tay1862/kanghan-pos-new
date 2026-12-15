import type { Db } from '../auth/config';
import { ApiError, type Command, statement } from '../commands';

export type MergeTarget = { ticketId: string; ticketNo: number; position: string };

// Preserve direct edges for audit. UNION also terminates if imported data contains a cycle.
export function destination(db: Db, location: string, id: string) {
  return statement(db, `WITH RECURSIVE path(id) AS (
      SELECT target_id FROM ticket_merges WHERE location_id=? AND source_id=?
      UNION
      SELECT m.target_id FROM ticket_merges m JOIN path p ON m.source_id=p.id WHERE m.location_id=?
    )
    SELECT t.id AS ticketId,t.ticket_no AS ticketNo,t.position FROM path p
    JOIN tickets t ON t.id=p.id AND t.location_id=? WHERE t.status<>'MERGED' LIMIT 1`,
    location, id, location, location);
}

export async function mergedTicketError(cmd: Pick<Command, 'db' | 'location'>, id: string) {
  const target = await destination(cmd.db, cmd.location, id).first<MergeTarget>();
  return new ApiError('TICKET_MERGED', 409, target ? { ticketId: target.ticketId, ticketNo: target.ticketNo } : undefined);
}
