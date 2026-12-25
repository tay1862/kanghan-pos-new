import { stationQuery } from '@kanghan/contracts';
import { ApiError, statement } from '../commands';
import { type C, json, requireRole } from '../http';
import { batchOrdinal } from '../portion-labels';
import { productionRoles } from './events';

type Task = { id: string; sortAt: string; modifiersJson: string };
type Station = { id: string; name: string; authorized: number };
type Counts = { pending: number; preparing: number };

export async function stationQueue(c: C) {
  requireRole(c, ...productionRoles);
  const stationId = c.req.param('id');
  if (!stationId || stationId.length > 80) throw new ApiError('NOT_FOUND', 404);
  const query = stationQuery.safeParse(c.req.query());
  if (!query.success) throw new ApiError('INVALID_INPUT', 400);
  const { limit, status, after, search, window, ordinals } = query.data;
  const history = status === 'READY' || status === 'CANCELLED';
  if (!history && window !== 'all') throw new ApiError('INVALID_INPUT', 400);
  // Accept the zero-padded numbers printed on the station cards, e.g. #0046.
  const displayNo = search.replace(/^#/, '').replace(/^0+(?=\d)/, '');
  const asOf = Date.now();
  const since = window === 'all' ? null : new Date(asOf - (window === '24h' ? 1 : 7) * 86400000).toISOString();
  // Finish any pages requested with a T12 UUID in the original order.
  const legacy = after !== undefined && !after.includes('|');
  const [time, id] = legacy ? [null, after] : (after ?? '').split('|');
  const db = c.get('db');
  const loc = c.get('location');
  const work = "day_status='OPEN' AND ticket_status NOT IN ('MERGED','CANCELLED')";
  const order = legacy ? 'id' : history ? 'sortAt DESC,id' : 'sortAt,id';
  const label = ordinals ? `,${batchOrdinal('w.location_id', 'w.batch_id', 'w.item_id', 'w.ordinal')} AS batchOrdinal` : '';
  const [access, counts, page] = await db.batch([
    statement(db, `SELECT s.id,s.name,EXISTS(SELECT 1 FROM active_roles r JOIN session ss ON ss.user_id=r.user_id
      WHERE r.location_id=s.location_id AND r.user_id=? AND ss.id=? AND ss.expires_at>?
        AND ((r.role='OWNER' AND ?) OR (r.role='PRODUCTION' AND ? AND s.active=1 AND s.archived_at IS NULL
          AND EXISTS(SELECT 1 FROM station_assignments a WHERE a.location_id=s.location_id
            AND a.user_id=r.user_id AND a.station_id=s.id)))) AS authorized
      FROM stations s WHERE s.location_id=? AND s.id=?`, c.get('actor'), c.get('session'), asOf, Number(c.get('roles').includes('OWNER')), Number(c.get('roles').includes('PRODUCTION')), loc, stationId),
    statement(db, `SELECT COUNT(*) FILTER(WHERE status='PENDING') AS pending,
        COUNT(*) FILTER(WHERE status='PREPARING') AS preparing
      FROM production_work WHERE location_id=? AND station_id=? AND status IN ('PENDING','PREPARING') AND ${work}`,
      loc, stationId),
    statement(db, `WITH tasks AS (
      SELECT w.id,w.ordinal${label},w.status,w.version,w.item_id AS itemId,w.batch_id AS batchId,w.name_snapshot AS name,w.note,
        (SELECT i.modifier_snapshot FROM order_items i WHERE i.location_id=w.location_id AND i.id=w.item_id) AS modifiersJson,
        w.ticket_id AS ticketId,w.ticket_no AS ticketNo,w.position,w.submitted_at AS submittedAt,
        (SELECT e.created_at FROM production_events e WHERE e.location_id=w.location_id AND e.unit_id=w.id
          AND e.next_status='PREPARING' ORDER BY e.version LIMIT 1) AS startedAt,
        (SELECT e.created_at FROM production_events e WHERE e.location_id=w.location_id AND e.unit_id=w.id
          AND e.version=w.version AND e.next_status IN ('READY','CANCELLED')) AS finishedAt
      FROM production_work w WHERE w.location_id=? AND w.station_id=?
        AND ${history ? 'w.status=?' : `(${work}) AND w.status IN ('PENDING','PREPARING') AND (? IS NULL OR w.status=?)`}
        AND (?='' OR instr(lower(w.position),lower(?))>0 OR CAST(w.ticket_no AS TEXT)=?)
    ), ordered AS (
      SELECT *,${history ? 'COALESCE(finishedAt,submittedAt)' : 'submittedAt'} AS sortAt FROM tasks
    )
    SELECT * FROM ordered WHERE (? IS NULL OR sortAt>=?)
      AND ${legacy ? 'id>?' : `(? IS NULL OR sortAt${history ? '<' : '>'}? OR (sortAt=? AND id>?))`}
    ORDER BY ${order} LIMIT ?`, loc, stationId, ...(history ? [status] : [status ?? null, status ?? null]),
      search, search, displayNo, since, since,
      ...(legacy ? [id] : [time || null, time || null, time || null, id ?? null]), limit + 1),
  ]) as [{ results: Station[] }, { results: Counts[] }, { results: Task[] }];
  const station = access.results[0];
  if (!station && c.get('roles').includes('OWNER')) throw new ApiError('NOT_FOUND', 404);
  if (!station?.authorized) throw new ApiError('FORBIDDEN', 403);
  const rows = page.results.slice(0, limit);
  const last = rows.at(-1);
  return json(c, {
    station: { id: station.id, name: station.name }, counts: counts.results[0], asOf,
    units: rows.map(({ sortAt: _sortAt, modifiersJson, ...unit }) => {
      // Production needs preparation labels, never addon prices or other financial data.
      const modifiers = JSON.parse(modifiersJson) as { groupName: string; optionName: string }[];
      const modifierLabels = modifiers.map(m => m.groupName + ": " + m.optionName);
      return { ...unit, ...(modifierLabels.length ? { modifierLabels } : {}) };
    }),
    nextCursor: page.results.length > limit && last ? (legacy ? last.id : `${last.sortAt}|${last.id}`) : null,
  });
}
