import { type HistoryQuery, paymentHistory, type Settlement, settlement } from '@kanghan/contracts';
import { billBalance, lak, settlementTotals, sumLak } from '@kanghan/domain';
import { type Bill, type Reader, verifyBills } from '../billing/state';
import { ApiError, type Command, guard, statement } from '../commands';
import { mergedTicketError } from '../tickets/redirect';

type Balance = Pick<Settlement['bills'][number], 'billId' | 'paidLak' | 'refundedLak'>;
type Row = {
  id: string;
  status: string;
  version: number;
  business_day_id: string;
  day_status: string;
  live_count: number;
  allocation_count: number;
  subtotal_lak: number;
  units_balanced: number;
  original_version: number;
  bill_snapshot: string;
  pending: string;
  balances: string;
};

export type Account = { row: Row; summary: Settlement; tree: Bill[]; balances: Balance[] };
const authorized = `EXISTS(SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
  WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4 AND r.role='OWNER')`;
const scope = (c: Reader) => [c.location, c.actor, c.session, Date.now()] as const;

export async function account(c: Reader, id: string, expectedVersion?: number): Promise<Account> {
  const row = await statement(
    c.db,
    `SELECT id,version,status,business_day_id,day_status,live_count,
    allocation_count,subtotal_lak,original_version,bill_snapshot,pending,balances,
    prices_match AND (status='CLOSED' OR units_balanced) AS units_balanced
    FROM ticket_settlement WHERE location_id=?1 AND id=?5 AND ${authorized}`,
    ...scope(c),
    id,
  ).first<Row>();
  if (!row) throw new ApiError('NOT_FOUND', 404);
  if (row.status === 'MERGED') throw await mergedTicketError(c, id);
  if (expectedVersion !== undefined) {
    if (row.day_status !== 'OPEN') throw new ApiError('DAY_CLOSED', 409);
    if (row.version !== expectedVersion || !Number.isSafeInteger(expectedVersion + 1))
      throw new ApiError('TICKET_CONFLICT', 409);
  }
  if (row.status !== 'CHECKOUT' && row.status !== 'CLOSED') throw new ApiError('NOT_IN_CHECKOUT', 409);
  const tree = JSON.parse(row.bill_snapshot) as Bill[];
  verifyBills(tree, row, row.original_version);
  const balances = JSON.parse(row.balances) as Balance[];
  const current = tree.filter((b) => b.status !== 'SUPERSEDED');
  const closed = row.status === 'CLOSED';
  try {
    const bills = current.map(({ billId, units }, index) => {
      const saved = balances[index];
      if (saved?.billId !== billId) throw new ApiError('BILL_INCONSISTENT', 409);
      const subtotalLak = sumLak(units.map((unit) => lak(unit.baseLak)));
      return {
        billId,
        position: index + 1,
        subtotalLak,
        ...billBalance(subtotalLak, saved.paidLak, saved.refundedLak, closed),
      };
    });
    if (bills.length !== balances.length || sumLak(bills.map((b) => b.subtotalLak)) !== row.subtotal_lak)
      throw new ApiError('BILL_INCONSISTENT', 409);
    const summary = settlement.parse({
      ticketId: id,
      version: row.version,
      status: row.status,
      itemSubtotalLak: row.subtotal_lak,
      pendingCount: JSON.parse(row.pending).length,
      ...settlementTotals(bills),
      bills,
    });
    return { row, summary, tree, balances };
  } catch (error) {
    if (error instanceof RangeError) throw new ApiError('BILL_INCONSISTENT', 409);
    throw error;
  }
}

// Compare the complete sale and financial state before the first and after
// the last write. Only close needs a stable kitchen revision.
export function settlementGuard(c: Command, state: Account, closing: boolean, after?: Balance[]) {
  const { row, tree } = state;
  const closeNow = closing && !!after;
  const bills = closeNow ? tree.map((b) => (b.status === 'OPEN' ? { ...b, status: 'PAID' } : b)) : tree;
  return guard(
    c,
    `EXISTS(SELECT 1 FROM ticket_settlement
    WHERE location_id=? AND id=? AND status=? AND version=? AND business_day_id=? AND day_status='OPEN'
      AND prices_match AND (status='CLOSED' OR units_balanced) AND live_count=? AND allocation_count=live_count
      AND subtotal_lak=? AND bill_snapshot=? AND balances=? AND original_version=?
      AND (?=0 OR pending=?))`,
    c.location,
    row.id,
    closeNow ? 'CLOSED' : row.status,
    row.version + (after ? 1 : 0),
    row.business_day_id,
    row.live_count,
    row.subtotal_lak,
    after ? JSON.stringify(bills) : row.bill_snapshot,
    after ? JSON.stringify(after) : row.balances,
    row.original_version,
    closing ? 1 : 0,
    row.pending,
  );
}

export async function history(c: Reader, id: string, params: HistoryQuery) {
  const { limit, beforeVersion } = params;
  const [ticket, entries] = (await c.db.batch([
    statement(c.db, `SELECT 1 FROM tickets WHERE location_id=?1 AND id=?5 AND ${authorized}`, ...scope(c), id),
    statement(
      c.db,
      `SELECT p.id AS entryId,p.ticket_version AS version,p.bill_id AS billId,p.kind,
      p.cash_lak AS cashLak,p.transfer_lak AS transferLak,p.tendered_lak AS tenderedLak,
      CASE p.kind WHEN 'PAYMENT' THEN p.tendered_lak-p.cash_lak ELSE 0 END AS changeLak,
      p.refund_of AS paymentId,p.reason,COALESCE(pc.cash_credit,0) AS refundableCashLak,
      COALESCE(pc.transfer_credit,0) AS refundableTransferLak,p.actor_id AS actorId,p.created_at AS createdAt
      FROM payment_entries p LEFT JOIN payment_credit pc ON pc.location_id=p.location_id AND pc.id=p.id
      WHERE p.location_id=?1 AND p.ticket_id=?5 AND ${authorized}
      AND (?6 IS NULL OR p.ticket_version<?6) ORDER BY p.ticket_version DESC LIMIT ?7`,
      ...scope(c),
      id,
      beforeVersion ?? null,
      limit + 1,
    ),
  ])) as [{ results: unknown[] }, { results: { version: number }[] }];
  if (!ticket.results.length) throw new ApiError('NOT_FOUND', 404);
  return paymentHistory.parse({
    ticketId: id,
    entries: entries.results.slice(0, limit),
    nextBeforeVersion: entries.results.length > limit ? entries.results[limit - 1].version : null,
  });
}
