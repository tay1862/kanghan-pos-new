import type { VoidRequest } from '@kanghan/contracts';
import { ApiError, type Command, type CommandPlan, guard, statement } from '../commands';
import { changeUnits, selectWork, snapshot } from './events';

type Balance = { subtotal: number; live: number; balanced: number; protectedBill: number; billCount: number };

function checkBalance(cmd: Command, ticket: string, version: number, live: number, subtotal: number) {
  return guard(cmd, `EXISTS(SELECT 1 FROM ticket_transfer_state WHERE location_id=? AND id=? AND version=?
    AND status IN ('OPEN','BILL_REQUESTED') AND day_status='OPEN' AND protected_bill=0 AND bill_count=1
    AND units_balanced AND live_count=allocation_count AND live_count=? AND subtotal_lak=?)`,
    cmd.location, ticket, version, live, subtotal);
}

export async function voidPlan(cmd: Command, itemId: string, request: VoidRequest): Promise<CommandPlan> {
  const step = 'ticketId' in request ? 'OWNER_VOID' : 'VOID';
  const rows = await selectWork(cmd, request.units, step);
  const { ticketId, ticketVersion, ticketStatus } = rows[0];
  if (rows.some(row => row.itemId !== itemId || row.ticketId !== ticketId)) throw new ApiError('NOT_FOUND', 404);
  if ('ticketId' in request && (request.ticketId !== ticketId || request.expectedTicketVersion !== ticketVersion)) {
    throw new ApiError('TICKET_CONFLICT', 409);
  }
  if (ticketStatus === 'CHECKOUT') throw new ApiError('TICKET_LOCKED', 409);
  if (!['OPEN', 'BILL_REQUESTED'].includes(ticketStatus) || !Number.isSafeInteger(ticketVersion + 1)) {
    throw new ApiError('TICKET_CONFLICT', 409);
  }
  const { units, writes } = changeUnits(cmd, rows, step, request.reason);
  const { db, location } = cmd;
  const bill = await statement(db, `SELECT subtotal_lak AS subtotal,live_count AS live,protected_bill AS protectedBill,
      bill_count AS billCount,(units_balanced AND live_count=allocation_count) AS balanced
    FROM ticket_transfer_state WHERE location_id=? AND id=? AND version=?`,
    location, ticketId, ticketVersion).first<Balance>();
  if (!bill) throw new ApiError('TICKET_CONFLICT', 409);
  if (bill.protectedBill || bill.billCount > 1) throw new ApiError('BILL_PROTECTED', 409);
  const voidedLak = rows.reduce((total, row) => total + row.priceLak, 0);
  const itemSubtotalLak = bill.subtotal - voidedLak;
  if (!bill.balanced || bill.billCount !== 1 || !Number.isSafeInteger(bill.subtotal)
    || itemSubtotalLak < 0 || !Number.isSafeInteger(voidedLak)) throw new ApiError('ALLOCATION_CONFLICT', 409);

  const body = { itemId, ticketId, ticketVersion: ticketVersion + 1, units };
  return {
    writes: [
      checkBalance(cmd, ticketId, ticketVersion, bill.live, bill.subtotal),
      ...writes,
      statement(db, `UPDATE bill_allocations SET active=0 WHERE location_id=? AND active=1
        AND bill_id=(SELECT id FROM bills WHERE location_id=? AND ticket_id=? AND status='OPEN')
        AND unit_id IN (SELECT value FROM json_each(?))`,
        location, location, ticketId, JSON.stringify(units.map(unit => unit.id))),
      guard(cmd, 'changes()=?', units.length),
      statement(db, 'UPDATE tickets SET version=version+1 WHERE location_id=? AND id=? AND version=?',
        location, ticketId, ticketVersion),
      guard(cmd, 'changes()=1'),
      checkBalance(cmd, ticketId, ticketVersion + 1, bill.live - units.length, itemSubtotalLak),
    ],
    event: {
      action: step === 'OWNER_VOID' ? 'order.owner_void' : 'order.void', eventType: 'order.item_voided',
      entity: itemId, version: ticketVersion + 1, body, reason: request.reason,
      before: { ticketId, ticketVersion, units: snapshot(rows) },
    },
    result: { sql: '?', args: [JSON.stringify({ ...body, voidedLak, itemSubtotalLak })] },
  };
}
