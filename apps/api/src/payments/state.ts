import { type HistoryQuery, paymentHistory, type Settlement, settlement } from '@kanghan/contracts';
import { billBalance, lak, settlementTotals, sumLak } from '@kanghan/domain';
import { type Bill, type Reader, verifyBills } from '../billing/state';
import { discountSnapshotSql, pricedUnits, readDiscount } from '../billing/discount-state';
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
  tenders: string;
  discount_json: string;
};

export type Account = { row: Row; summary: Settlement; tree: Bill[]; balances: Balance[] };
const authorized = `EXISTS(SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
  WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4 AND r.role='OWNER')`;
const scope = (c: Reader) => [c.location, c.actor, c.session, Date.now()] as const;

export async function account(c: Reader, id: string, expectedVersion?: number, allowClosedDay = false): Promise<Account> {
  const row = await statement(
    c.db,
    `SELECT id,version,status,business_day_id,day_status,live_count,
    allocation_count,subtotal_lak,original_version,bill_snapshot,pending,balances,
    (SELECT json_group_array(json_object('billId',b.bill_id,'cash',b.cash,'transfer',b.transfer))
      FROM (SELECT p.bill_id,SUM(p.cash_lak) AS cash,SUM(p.transfer_lak) AS transfer
        FROM payment_entries p WHERE p.location_id=?1 AND p.ticket_id=?5 AND p.kind='PAYMENT'
        GROUP BY p.bill_id) b) AS tenders,
    ${discountSnapshotSql} AS discount_json,
    prices_match AND (status='CLOSED' OR units_balanced) AS units_balanced
    FROM ticket_settlement t WHERE location_id=?1 AND id=?5 AND ${authorized}`,
    ...scope(c),
    id,
  ).first<Row>();
  if (!row) throw new ApiError('NOT_FOUND', 404);
  if (row.status === 'MERGED') throw await mergedTicketError(c, id);
  if (expectedVersion !== undefined) {
    if (!allowClosedDay && row.day_status !== 'OPEN') throw new ApiError('DAY_CLOSED', 409);
    if (row.version !== expectedVersion || !Number.isSafeInteger(expectedVersion + 1))
      throw new ApiError('TICKET_CONFLICT', 409);
  }
  if (row.status !== 'CHECKOUT' && row.status !== 'CLOSED') throw new ApiError('NOT_IN_CHECKOUT', 409);
  const tree = JSON.parse(row.bill_snapshot) as Bill[];
  verifyBills(tree, row, row.original_version);
  const balances = JSON.parse(row.balances) as Balance[];
  const tenders = new Map((JSON.parse(row.tenders) as {billId:string;cash:number;transfer:number}[]).map((b) => [b.billId,b]));
  const current = tree.filter((b) => b.status !== 'SUPERSEDED');
  const discount = readDiscount(row.discount_json, current.flatMap((b) => b.units), row.version);
  const closed = row.status === 'CLOSED';
  try {
    const bills = current.map(({ billId, units }, index) => {
      const saved = balances[index];
      if (saved?.billId !== billId) throw new ApiError('BILL_INCONSISTENT', 409);
      const priced = pricedUnits(units, discount.units);
      return {
        billId,
        position: index + 1,
        ...priced,
        originalCashLak: tenders.get(billId)?.cash ?? 0,
        originalTransferLak: tenders.get(billId)?.transfer ?? 0,
        ...billBalance(priced.subtotalLak, saved.paidLak, saved.refundedLak, closed),
      };
    });
    if (bills.length !== balances.length || sumLak(bills.map((b) => lak(b.subtotalLak))) !== row.subtotal_lak - discount.total)
      throw new ApiError('BILL_INCONSISTENT', 409);
    const summary = settlement.parse({
      ticketId: id,
      version: row.version,
      status: row.status,
      itemSubtotalLak: row.subtotal_lak,
      ...(discount.total ? { discountLak: discount.total } : {}),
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
export function settlementGuard(c: Command, state: Account, closing: boolean, after?: Balance[], postingDay?: string) {
  const { row, tree } = state;
  const closeNow = closing && !!after;
  const bills = closeNow ? tree.map((b) => (b.status === 'OPEN' ? { ...b, status: 'PAID' } : b)) : tree;
  return guard(
    c,
    `EXISTS(SELECT 1 FROM ticket_settlement t
    WHERE location_id=? AND id=? AND status=? AND version=? AND business_day_id=? AND (day_status='OPEN' OR ? IS NOT NULL)
      AND (? IS NULL OR EXISTS(SELECT 1 FROM business_days d WHERE d.location_id=? AND d.id=? AND d.status='OPEN'))
      AND prices_match AND (status='CLOSED' OR units_balanced) AND live_count=? AND allocation_count=live_count
      AND subtotal_lak=? AND bill_snapshot=? AND balances=? AND original_version=? AND ${discountSnapshotSql}=?
      AND (?=0 OR pending=?))`,
    c.location,
    row.id,
    closeNow ? 'CLOSED' : row.status,
    row.version + (after ? 1 : 0),
    row.business_day_id,
    postingDay ?? null,
    postingDay ?? null,
    c.location,
    postingDay ?? null,
    row.live_count,
    row.subtotal_lak,
    after ? JSON.stringify(bills) : row.bill_snapshot,
    after ? JSON.stringify(after) : row.balances,
    row.original_version,
    row.discount_json,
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
      FROM payment_ledger p LEFT JOIN payment_credit pc ON pc.location_id=p.location_id AND pc.id=p.id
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
