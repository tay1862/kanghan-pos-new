import { type MergeTicketsInput, mergeTicketsInput } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, type Command, type CommandPlan, execute, guard, statement } from './commands';
import { type Env, command, input, json, requireRole } from './http';
import { ticketRoles } from './tickets/read';
import { type TransferState, stateFields, transferConflict, transferGuard } from './tickets/transfer';

type Balance = { batch_count: number; live_count: number; subtotal_lak: number };
type MergeState = TransferState & Balance & { allocation_count: number; units_balanced: number };

async function inspectPair(cmd: Command, data: MergeTicketsInput) {
  // Read both tickets in the same snapshot. A missing member of the pair discloses no other state.
  const { results } = await statement(cmd.db, `SELECT ${stateFields},batch_count,live_count,subtotal_lak,
    allocation_count,units_balanced FROM ticket_transfer_state WHERE location_id=? AND id IN (?,?)`,
    cmd.location, data.sourceId, data.targetId).all<MergeState>();
  const source = results.find(row => row.id === data.sourceId);
  const target = results.find(row => row.id === data.targetId);
  if (!source || !target) throw new ApiError('NOT_FOUND', 404);
  if (source.business_day_id !== target.business_day_id) throw new ApiError('TICKET_CONFLICT', 409);
  for (const [row, version] of [[source, data.sourceVersion], [target, data.targetVersion]] as const) {
    const conflict = await transferConflict(cmd, row, version);
    if (conflict) throw conflict;
    if (!row.units_balanced || row.live_count !== row.allocation_count) throw new ApiError('ALLOCATION_CONFLICT', 409);
  }
  const combined = {
    batch_count: source.batch_count + target.batch_count,
    live_count: source.live_count + target.live_count,
    subtotal_lak: source.subtotal_lak + target.subtotal_lak,
  };
  if (!Number.isSafeInteger(combined.subtotal_lak)) throw new ApiError('INVALID_TOTAL', 422);
  return { source, target, combined };
}

function balanceGuard(cmd: Command, id: string, expected: Balance) {
  return guard(cmd, `EXISTS(SELECT 1 FROM ticket_transfer_state WHERE location_id=? AND id=?
    AND units_balanced=1 AND batch_count=? AND live_count=? AND allocation_count=live_count AND subtotal_lak=?)`,
    cmd.location, id, expected.batch_count, expected.live_count, expected.subtotal_lak);
}

function mergePlan(cmd: Command, pair: Awaited<ReturnType<typeof inspectPair>>): CommandPlan {
  const { source, target, combined } = pair;
  const { db, location } = cmd;
  const sourceVersion = source.version + 1;
  const targetVersion = target.version + 1;
  const body = { sourceId: source.id, targetId: target.id, sourceVersion, targetVersion, targetTicketNo: target.ticket_no };
  const result = { ...body, itemSubtotalLak: combined.subtotal_lak, portionCount: combined.live_count };
  const writes = [
    transferGuard(cmd, source), transferGuard(cmd, target),
    balanceGuard(cmd, source.id, source), balanceGuard(cmd, target.id, target),
  ];

  // Keep the target bill if present. Two empty tickets need no new bill.
  if (source.bill_count) {
    if (!target.bill_count) {
      writes.push(
        statement(db, 'INSERT INTO bills(location_id,id,ticket_id) VALUES(?,?,?)', location, crypto.randomUUID(), target.id),
        guard(cmd, 'changes()=1'),
      );
    }
    // Inactive (voided) allocations remain attached to their historical bill.
    writes.push(
      statement(db, `UPDATE bill_allocations SET bill_id=(
        SELECT id FROM bills WHERE location_id=? AND ticket_id=? AND status='OPEN')
        WHERE location_id=? AND active=1 AND bill_id=(
          SELECT id FROM bills WHERE location_id=? AND ticket_id=? AND status='OPEN')`,
        location, target.id, location, location, source.id),
      guard(cmd, 'changes()=?', source.live_count),
      statement(db, "UPDATE bills SET status='SUPERSEDED' WHERE location_id=? AND ticket_id=? AND status='OPEN'", location, source.id),
      guard(cmd, 'changes()=1'),
    );
  }

  writes.push(
    statement(db, 'UPDATE order_batches SET ticket_id=? WHERE location_id=? AND ticket_id=?', target.id, location, source.id),
    guard(cmd, 'changes()=?', source.batch_count),
    statement(db, "UPDATE tickets SET status='MERGED',version=? WHERE location_id=? AND id=?", sourceVersion, location, source.id),
    guard(cmd, 'changes()=1'),
    statement(db, "UPDATE tickets SET status='OPEN',version=? WHERE location_id=? AND id=?", targetVersion, location, target.id),
    guard(cmd, 'changes()=1'),
    statement(db, `INSERT INTO ticket_merges(location_id,source_id,target_id,actor_id,created_at)
      VALUES(?,?,?,?,?)`, location, source.id, target.id, cmd.actor, cmd.time),
    guard(cmd, 'changes()=1'),
    balanceGuard(cmd, source.id, { batch_count: 0, live_count: 0, subtotal_lak: 0 }),
    balanceGuard(cmd, target.id, combined),
  );
  return {
    writes,
    event: {
      action: 'ticket.merge', eventType: 'ticket.merged', entity: target.id, version: targetVersion,
      body: { ...body, position: target.position },
      before: { sourceVersion: source.version, targetVersion: target.version, sourceStatus: source.status, targetStatus: target.status },
    },
    result: { sql: '?', args: [JSON.stringify(result)] },
  };
}

export function registerMergeRoute(app: Hono<Env>) {
  app.post('/api/v1/tickets/merge', async c => {
    requireRole(c, ...ticketRoles);
    const data = await input(c, mergeTicketsInput);
    const cmd = command(c);
    const result = await execute(cmd, ticketRoles, ['ticket.merge', data], async () => {
      return mergePlan(cmd, await inspectPair(cmd, data));
    }, async () => {
      // Re-read after rollback to report a real conflict. A missing write is a dependency failure.
      await inspectPair(cmd, data);
      return new ApiError('DEPENDENCY_UNAVAILABLE', 503);
    });
    return json(c, result);
  });
}
