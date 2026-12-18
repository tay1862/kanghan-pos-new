import type { ProductionPhase, ProductionTarget, VenueRole } from '@kanghan/contracts';
import { nextPhase, type ProductionStep, RuleError } from '@kanghan/domain';
import { ApiError, type Command, type CommandPlan, execute, guard, statement } from '../commands';

export const productionRoles = ['OWNER', 'PRODUCTION'] as const;
type Work = {
  id: string; itemId: string; ticketId: string; ticketVersion: number; ticketStatus: string; dayStatus: string;
  stationId: string; stationActive: number; canPrepare: number; status: ProductionPhase; version: number; priceLak: number;
};

export async function selectWork(cmd: Command, targets: ProductionTarget[], step: ProductionStep) {
  const { results } = await statement(cmd.db, `SELECT w.id,w.item_id AS itemId,w.ticket_id AS ticketId,
      w.ticket_version AS ticketVersion,w.ticket_status AS ticketStatus,w.day_status AS dayStatus,
      w.station_id AS stationId,w.station_active AS stationActive,w.status,w.version,w.unit_price_lak AS priceLak,
      EXISTS(SELECT 1 FROM active_roles r WHERE r.user_id=? AND r.location_id=w.location_id AND (
        (r.role='OWNER' AND ?) OR (r.role='PRODUCTION' AND ? AND w.station_active AND EXISTS (
          SELECT 1 FROM station_assignments a WHERE a.user_id=r.user_id
            AND a.station_id=w.station_id AND a.location_id=w.location_id)))) AS canPrepare
    FROM json_each(?) j JOIN production_work w ON w.id=j.value->>'id'
    WHERE w.location_id=? ORDER BY j.key`, cmd.actor, Number(cmd.roles.includes('OWNER')), Number(cmd.roles.includes('PRODUCTION')), JSON.stringify(targets), cmd.location).all<Work>();
  if (results.length !== targets.length) throw new ApiError('NOT_FOUND', 404);
  if ((step === 'START' || step === 'READY') && results.some(row => !row.canPrepare)) {
    if (targets.length > 1) throw new ApiError('NOT_FOUND', 404);
    throw new ApiError('FORBIDDEN', 403);
  }
  for (const [i, row] of results.entries()) {
    if (row.dayStatus !== 'OPEN') throw new ApiError('DAY_CLOSED', 409);
    if (row.version !== targets[i].expectedVersion || ['MERGED', 'CANCELLED'].includes(row.ticketStatus)) {
      throw new ApiError('STATE_CONFLICT', 409);
    }
    if (step === 'START' && !row.stationActive) throw new ApiError('ROUTE_UNAVAILABLE', 409);
  }
  return results;
}

export function snapshot(rows: Work[]) {
  return rows.map(({ id, stationId, status, version }) => ({ id, stationId, status, version }));
}

export function changeUnits(cmd: Command, rows: Work[], step: ProductionStep, reason?: string, targetStation?: string) {
  const units = rows.map(row => {
    try {
      return { id: row.id, stationId: targetStation ?? row.stationId, version: row.version + 1, status: nextPhase(row.status, step) };
    } catch (error) {
      if (error instanceof RuleError) throw new ApiError('STATE_CONFLICT', 409);
      throw error;
    }
  });
  const expected = JSON.stringify(units.map((unit, i) => ({
    ...unit, ticketId: rows[i].ticketId, prior: rows[i].status, fromStation: rows[i].stationId,
  })));
  // The database checks the prior state, actor and route while applying each event.
  // Verify both sides afterwards, including a trigger that silently skipped a write.
  const writes = [
    ...((step==='START' || step==='READY') && !cmd.roles.includes('OWNER') ? [
      guard(cmd, `NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
        SELECT 1 FROM active_station_users WHERE user_id=? AND location_id=? AND station_id=j.value->>'fromStation'))`,
        expected,cmd.actor,cmd.location),
    ] : []),
    statement(cmd.db, `INSERT INTO production_events(location_id,unit_id,version,actor_id,prior_status,
        next_status,created_at,reason,event_kind,from_station_id,to_station_id,command_id)
      SELECT w.location_id,w.id,j.value->>'version',?,j.value->>'prior',j.value->>'status',?,?,?,
        j.value->>'fromStation',j.value->>'stationId',?
      FROM json_each(?) j JOIN production_work w ON w.id=j.value->>'id'
      WHERE w.location_id=? AND w.ticket_id=j.value->>'ticketId'`,
      cmd.actor, cmd.time, reason ?? null, step, cmd.key, expected, cmd.location),
    guard(cmd, 'changes()=?', units.length),
    guard(cmd, `(SELECT COUNT(*) FROM json_each(?) j JOIN production_units u ON u.id=j.value->>'id'
      JOIN production_events e ON e.location_id=u.location_id AND e.unit_id=u.id AND e.version=u.version
      WHERE u.location_id=? AND u.version=j.value->>'version' AND u.station_id=j.value->>'stationId'
        AND u.status=j.value->>'status' AND e.next_status=u.status AND e.to_station_id=u.station_id
        AND e.actor_id=? AND e.event_kind=? AND e.command_id=? AND e.reason IS ?)=?`,
      expected, cmd.location, cmd.actor, step, cmd.key, reason ?? null, units.length),
  ];
  return { units, writes };
}

export function commitProduction(cmd: Command, roles: readonly VenueRole[], keyData: unknown, plan: () => Promise<CommandPlan>) {
  let observed: CommandPlan['event']['before'];
  return execute(cmd, roles.filter(role=>cmd.roles.includes(role)), keyData, async () => {
    const initial = await plan();
    observed = initial.event.before;
    return initial;
  }, async () => {
    // Re-evaluate against committed state. An unchanged valid request indicates a storage fault.
    const latest = (await plan()).event.before;
    if (observed?.ticketId !== latest?.ticketId || observed?.ticketVersion !== latest?.ticketVersion) {
      return new ApiError('TICKET_CONFLICT', 409);
    }
    return new ApiError('DEPENDENCY_UNAVAILABLE', 503);
  });
}
