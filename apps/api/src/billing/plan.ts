import type { SplitInput } from '@kanghan/contracts';
import type { SqlStatement } from '../auth/config';
import { ApiError, type Command, type CommandPlan, guard, statement } from '../commands';
import { type Bill, type BillingState, describe, preview, snapshotGuard } from './state';

type Change =
  | { action: 'checkout' | 'reopen'; input: { expectedVersion: number } }
  | { action: 'split'; input: SplitInput };

function createSplit(cmd: Command, current: BillingState, input: SplitInput, writes: SqlStatement[]) {
  const allocation = preview(current, input);
  const { db, location } = cmd;
  const root = current.bills[0];
  const byId = new Map(root.units.map((u) => [u.unitId, u]));
  const children = allocation.groups.map((group) => ({
    billId: crypto.randomUUID(),
    position: group.position,
    unitIds: group.unitIds,
  }));
  const groups = JSON.stringify(children);
  writes.push(
    statement(
      db,
      "UPDATE bills SET status='SUPERSEDED' WHERE location_id=? AND id=? AND status='OPEN'",
      location,
      root.billId,
    ),
    guard(cmd, 'changes()=1'),
    statement(
      db,
      'UPDATE bill_allocations SET active=0 WHERE location_id=? AND bill_id=? AND active=1',
      location,
      root.billId,
    ),
    guard(cmd, 'changes()=?', current.live_count),
    statement(
      db,
      `INSERT INTO bill_split_parts(location_id,ticket_id,split_version,position,parent_id,bill_id)
      SELECT ?,?,?,value->>'position',?,value->>'billId' FROM json_each(?)`,
      location,
      current.id,
      current.version + 1,
      root.billId,
      groups,
    ),
    guard(cmd, 'changes()=?', children.length),
    statement(
      db,
      `INSERT INTO bill_allocations(location_id,bill_id,unit_id,base_lak)
      SELECT a.location_id,g.value->>'billId',a.unit_id,a.base_lak
      FROM json_each(?) g CROSS JOIN json_each(g.value,'$.unitIds') u
      JOIN bill_allocations a ON a.unit_id=u.value AND a.location_id=? AND a.bill_id=? AND a.active=0`,
      groups,
      location,
      root.billId,
    ),
    guard(cmd, 'changes()=?', current.live_count),
  );
  const result: Bill[] = [{ ...root, status: 'SUPERSEDED', units: [] }];
  for (const child of children) {
    result.push({
      billId: child.billId,
      status: 'OPEN',
      parentId: root.billId,
      splitVersion: current.version + 1,
      position: child.position,
      units: child.unitIds.map((id) => {
        const unit = byId.get(id);
        if (!unit) throw new ApiError('BILL_INCONSISTENT', 409);
        return unit;
      }),
    });
  }
  return result;
}

function reunite(cmd: Command, current: BillingState, writes: SqlStatement[]) {
  const [root, ...parts] = current.bills;
  if (!parts.length) return [root];
  const { db, location } = cmd;
  const units = parts.flatMap((b) => b.units).sort((a, b) => (a.unitId < b.unitId ? -1 : 1));
  const partsSql =
    'SELECT bill_id FROM bill_split_parts WHERE location_id=? AND ticket_id=? AND split_version=?';
  const key = [location, current.id, parts[0].splitVersion] as const;
  writes.push(
    statement(
      db,
      `UPDATE bill_allocations SET active=0 WHERE location_id=? AND active=1 AND bill_id IN (${partsSql})`,
      location,
      ...key,
    ),
    guard(cmd, 'changes()=?', units.length),
    statement(
      db,
      `UPDATE bills SET status='CANCELLED' WHERE location_id=? AND status='OPEN' AND id IN (${partsSql})`,
      location,
      ...key,
    ),
    guard(cmd, 'changes()=?', parts.length),
    statement(
      db,
      "UPDATE bills SET status='OPEN' WHERE location_id=? AND id=? AND status='SUPERSEDED'",
      location,
      root.billId,
    ),
    guard(cmd, 'changes()=1'),
    // Never restore a portion that was cancelled before this split.
    statement(
      db,
      `UPDATE bill_allocations SET active=1 WHERE location_id=? AND bill_id=? AND active=0
      AND unit_id IN (SELECT value FROM json_each(?))`,
      location,
      root.billId,
      JSON.stringify(units.map((u) => u.unitId)),
    ),
    guard(cmd, 'changes()=?', units.length),
  );
  return [{ ...root, status: 'OPEN' as const, units }];
}

export function billingPlan(cmd: Command, current: BillingState, change: Change): CommandPlan {
  const { action } = change;
  if (action === 'checkout' && current.status === 'CHECKOUT') throw new ApiError('TICKET_LOCKED', 409);
  if (action === 'reopen' && current.status !== 'CHECKOUT') throw new ApiError('NOT_IN_CHECKOUT', 409);
  const status = action === 'reopen' ? 'OPEN' : 'CHECKOUT';
  const version = current.version + 1;
  const writes = [
    snapshotGuard(cmd, current),
    statement(
      cmd.db,
      'UPDATE tickets SET status=?,version=? WHERE location_id=? AND id=? AND version=?',
      status,
      version,
      cmd.location,
      current.id,
      current.version,
    ),
    guard(cmd, 'changes()=1'),
  ];
  let bills = current.bills;
  if (change.action === 'split') bills = createSplit(cmd, current, change.input, writes);
  if (action === 'reopen') bills = reunite(cmd, current, writes);
  const next: BillingState = { ...current, version, status, bills, bill_snapshot: JSON.stringify(bills),
    discount_json: action === 'reopen' ? 'null' : current.discount_json };
  writes.push(snapshotGuard(cmd, next));
  const result = describe(next);
  const eventType = { checkout: 'ticket.checkout_locked', split: 'bill.split', reopen: 'ticket.reopened' }[
    action
  ];
  return {
    writes,
    event: {
      action: `billing.${action}`,
      eventType,
      entity: current.id,
      version,
      before: { ...describe(current) },
      body: { ...result },
    },
  };
}
