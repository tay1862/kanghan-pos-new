import {
  bulkTransitionInput, ownerVoidInput, type ProductionAction, type ProductionTarget,
  rerouteInput, transitionInput, voidInput,
} from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, type Command, type CommandPlan, statement } from '../commands';
import { type C, command, type Env, input, json, requireRole, uuid } from '../http';
import { ticketRoles } from '../tickets/read';
import { changeUnits, commitProduction, productionRoles, selectWork, snapshot } from './events';
import { registerStationMenu } from './availability';
import { stationQueue } from './queue';
import { voidPlan } from './void';

function pathId(c: C) {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) throw new ApiError('NOT_FOUND', 404);
  return id.data;
}

async function transition(cmd: Command, action: ProductionAction, targets: ProductionTarget[], bulk: boolean, context?: { ticketId: string; stationId: string }): Promise<CommandPlan> {
  const rows = await selectWork(cmd, targets, action);
  if (context && rows.some(row => row.ticketId !== context.ticketId || row.stationId !== context.stationId))
    throw new ApiError('STATE_CONFLICT', 409);
  const { units, writes } = changeUnits(cmd, rows, action);
  const before = snapshot(rows);
  return {
    writes,
    event: {
      action: bulk ? `production.bulk.${action}` : `production.${action.toLowerCase()}`,
      eventType: action === 'START' ? 'production.started' : 'production.ready',
      entity: bulk ? crypto.randomUUID() : units[0].id, version: bulk ? 1 : units[0].version,
      body: bulk ? { units } : units[0], before: bulk ? { units: before } : before[0],
    },
  };
}

function ownerReads(app: Hono<Env>) {
  // Include authorization in the same read snapshot as the operator's identity and reason.
  const ownerUnit = (c: C, id: string) => statement(c.get('db'), `SELECT id,station_id AS stationId,status,version
    FROM production_units u WHERE u.location_id=? AND u.id=? AND EXISTS (
      SELECT 1 FROM active_roles r JOIN session ss ON ss.user_id=r.user_id
      WHERE r.location_id=u.location_id AND r.role='OWNER' AND r.user_id=? AND ss.id=? AND ss.expires_at>?)`,
    c.get('location'), id, c.get('actor'), c.get('session'), Date.now());
  app.get('/api/v1/production/units/:id/reroute-options', async c => {
    requireRole(c, 'OWNER');
    const db = c.get('db');
    const loc = c.get('location');
    const id = pathId(c);
    const [unit, destinations] = await db.batch([
      ownerUnit(c, id),
      statement(db, `SELECT station_id AS id,name FROM production_destinations
        WHERE location_id=? AND unit_id=? ORDER BY name,station_id`, loc, id),
    ]) as [{ results: { id: string; stationId: string; version: number }[] }, { results: object[] }];
    if (!unit.results.length) throw new ApiError('NOT_FOUND', 404);
    const { stationId, version } = unit.results[0];
    return json(c, { id, stationId, version, stations: destinations.results });
  });
  app.get('/api/v1/production/units/:id/history', async c => {
    requireRole(c, 'OWNER');
    const db = c.get('db');
    const loc = c.get('location');
    const id = pathId(c);
    const [unit, events] = await db.batch([
      ownerUnit(c, id),
      statement(db, `SELECT version,actor_id AS actorId,prior_status AS priorStatus,next_status AS nextStatus,
          created_at AS createdAt,event_kind AS kind,from_station_id AS fromStationId,to_station_id AS toStationId,reason
        FROM production_events WHERE location_id=? AND unit_id=? ORDER BY version`, loc, id),
    ]) as [{ results: object[] }, { results: object[] }];
    if (!unit.results.length) throw new ApiError('NOT_FOUND', 404);
    return json(c, { unit: unit.results[0], events: events.results });
  });
}

export function registerProduction(app: Hono<Env>) {
  app.get('/api/v1/stations/:id/tasks', stationQueue);
  ownerReads(app);
  registerStationMenu(app);

  for (const route of ['start', 'ready'] as const) {
    app.post(`/api/v1/production/units/:id/${route}`, async c => {
      requireRole(c, ...productionRoles);
      const id = pathId(c);
      const { expectedVersion, context } = await input(c, transitionInput);
      const cmd = command(c);
      const action = route === 'start' ? 'START' : 'READY';
      return json(c, await commitProduction(cmd, productionRoles, ['production', route, id, expectedVersion, ...(context ? [context] : [])],
        () => transition(cmd, action, [{ id, expectedVersion }], false, context)));
    });
  }
  app.post('/api/v1/production/units/bulk', async c => {
    requireRole(c, ...productionRoles);
    const { action, units, context } = await input(c, bulkTransitionInput);
    const cmd = command(c);
    return json(c, await commitProduction(cmd, productionRoles, ['production.bulk', action, units, ...(context ? [context] : [])],
      () => transition(cmd, action, units, true, context)));
  });

  app.post('/api/v1/production/units/:id/reroute', async c => {
    requireRole(c, 'OWNER');
    const id = pathId(c);
    const data = await input(c, rerouteInput);
    const cmd = command(c);
    const { targetStation, reason, expectedVersion } = data;
    return json(c, await commitProduction(cmd, ['OWNER'], ['production.reroute', id, data], async () => {
      const rows = await selectWork(cmd, [{ id, expectedVersion }], 'REROUTE');
      const { units, writes } = changeUnits(cmd, rows, 'REROUTE', reason, targetStation);
      const chosen = await statement(cmd.db, `SELECT 1 FROM production_destinations
        WHERE location_id=? AND unit_id=? AND station_id=?`, cmd.location, id, targetStation).first();
      if (!chosen) throw new ApiError('ROUTE_UNAVAILABLE', 409);
      return {
        writes,
        event: {
          action: 'production.reroute', eventType: 'production.rerouted', entity: id, version: units[0].version,
          body: { ...units[0], fromStationId: rows[0].stationId }, before: snapshot(rows)[0], reason,
        },
      };
    }));
  });
  app.post('/api/v1/order-items/:id/void', async c => {
    requireRole(c, ...ticketRoles);
    const itemId = pathId(c);
    const data = await input(c, voidInput);
    const cmd = command(c);
    return json(c, await commitProduction(cmd, ticketRoles, ['order.void', itemId, data], () => voidPlan(cmd, itemId, data)));
  });
  app.post('/api/v1/order-items/:id/owner-void', async c => {
    requireRole(c, 'OWNER');
    const itemId = pathId(c);
    const data = await input(c, ownerVoidInput);
    const cmd = command(c);
    return json(c, await commitProduction(cmd, ['OWNER'], ['order.owner_void', itemId, data], () => voidPlan(cmd, itemId, data)));
  });
}
