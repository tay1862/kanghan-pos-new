import { type BillSummary, billSummary, type SplitInput, splitPreview } from '@kanghan/contracts';
import { previewPortionSplit } from '@kanghan/domain';
import { ApiError, type Command, guard, statement } from '../commands';
import { mergedTicketError } from '../tickets/redirect';
import { discountSnapshotSql, pricedUnits, readDiscount } from './discount-state';

type Portion = { unitId: string; baseLak: number };
export type Bill = {
  billId: string;
  status: 'OPEN' | 'SUPERSEDED' | 'PAID' | 'CANCELLED';
  parentId: string | null;
  splitVersion: number | null;
  position: number;
  units: Portion[];
};

type StateRow = {
  id: string;
  version: number;
  status: string;
  business_day_id: string;
  day_status: string;
  live_count: number;
  allocation_count: number;
  subtotal_lak: number;
  units_balanced: number;
  bill_snapshot: string;
  has_activity: number;
  discount_json: string;
};
export type BillingState = StateRow & { bills: Bill[]; status: BillSummary['status'] };
export type Reader = Pick<Command, 'db' | 'location' | 'session' | 'actor'>;

// A payment advances the ticket version without replacing its split generation.
export function verifyBills(
  bills: Bill[],
  state: Pick<
    StateRow,
    'live_count' | 'allocation_count' | 'status' | 'units_balanced' | 'subtotal_lak' | 'version'
  >,
  splitVersion = state.version,
) {
  const expected = state.status === 'CLOSED' ? 'PAID' : 'OPEN';
  if (bills.length === 0 && !state.live_count) throw new ApiError('EMPTY_BILL', 409);
  const [root, ...parts] = bills;
  const generation = parts[0]?.splitVersion;
  if (
    !root ||
    root.parentId !== null ||
    (parts.length === 0
      ? root.status !== expected
      : (state.status !== 'CHECKOUT' && state.status !== 'CLOSED') ||
        root.status !== 'SUPERSEDED' ||
        root.units.length !== 0 ||
        parts.length < 2 ||
        parts.some(
          (part, i) =>
            part.parentId !== root.billId ||
            part.status !== expected ||
            !generation || generation > splitVersion || part.splitVersion !== generation ||
            part.position !== i + 1 ||
            !part.units.length,
        ))
  ) {
    throw new ApiError('BILL_PROTECTED', 409);
  }
  if (
    !state.units_balanced ||
    state.live_count !== state.allocation_count ||
    !Number.isSafeInteger(state.subtotal_lak) ||
    state.subtotal_lak < 0 ||
    bills.reduce((n, bill) => n + bill.units.length, 0) !== state.live_count
  ) {
    throw new ApiError('BILL_INCONSISTENT', 409);
  }
  if (!state.live_count) throw new ApiError('EMPTY_BILL', 409);
}

// Read the ticket, active allocations and original prices in one D1 snapshot.
export async function loadBills(c: Reader, ticketId: string, expectedVersion?: number): Promise<BillingState> {
  const state = await statement(
    c.db,
    `SELECT id,version,status,business_day_id,day_status,
      live_count,allocation_count,subtotal_lak,units_balanced,bill_snapshot,
      ${discountSnapshotSql} AS discount_json,
      EXISTS(SELECT 1 FROM payment_entries p WHERE p.location_id=t.location_id AND p.ticket_id=t.id) AS has_activity
    FROM ticket_billing_state t WHERE location_id=? AND id=? AND EXISTS (
      SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
      WHERE s.id=? AND s.user_id=? AND s.expires_at>? AND r.location_id=? AND r.role='OWNER')`,
    c.location,
    ticketId,
    c.session,
    c.actor,
    Date.now(),
    c.location,
  ).first<StateRow>();
  if (!state) throw new ApiError('NOT_FOUND', 404);
  if (state.status === 'MERGED') throw await mergedTicketError(c, ticketId);
  if (state.day_status !== 'OPEN') throw new ApiError('DAY_CLOSED', 409);
  const status = state.status;
  if (status !== 'OPEN' && status !== 'BILL_REQUESTED' && status !== 'CHECKOUT')
    throw new ApiError('TICKET_CONFLICT', 409);
  if (
    expectedVersion !== undefined &&
    (state.version !== expectedVersion || !Number.isSafeInteger(expectedVersion + 1))
  ) {
    throw new ApiError('TICKET_CONFLICT', 409);
  }
  if (state.has_activity) throw new ApiError('BILL_PROTECTED', 409);
  const bills = JSON.parse(state.bill_snapshot) as Bill[];
  verifyBills(bills, state);
  return { ...state, status, bills };
}

export function describe(state: BillingState): BillSummary {
  const split = state.bills.length > 1;
  const discount = readDiscount(state.discount_json, state.bills.flatMap((b) => b.units), state.version);
  return billSummary.parse({
    ticketId: state.id,
    version: state.version,
    status: state.status,
    itemSubtotalLak: state.subtotal_lak,
    ...(discount.total ? { discountLak: discount.total } : {}),
    parentBillId: split ? state.bills[0].billId : null,
    bills: state.bills
      .filter((b) => b.status === 'OPEN')
      .map((b) => ({
        billId: b.billId,
        position: b.position || 1,
        unitIds: b.units.map((u) => u.unitId),
        ...pricedUnits(b.units, discount.units),
      })),
  });
}

export function preview(state: BillingState, input: SplitInput) {
  const [root] = state.bills;
  if (state.bills.length !== 1) throw new ApiError('BILL_PROTECTED', 409);
  if (input.billId !== root.billId) throw new ApiError('BILL_CONFLICT', 409);
  const discount = readDiscount(state.discount_json, root.units, state.version);
  // The current catalog stores base prices only. Never infer a VAT mode or
  // consult today's menu when repartitioning an existing order.
  const snapshots = root.units.map(({ unitId, baseLak }) => ({
    unitId,
    grossLak: baseLak,
    discountLak: discount.units.get(unitId) ?? 0,
    taxLak: 0,
    netLak: baseLak - (discount.units.get(unitId) ?? 0),
  }));
  try {
    const plan = previewPortionSplit(snapshots, input.groups);
    return splitPreview.parse({
      ticketId: state.id,
      version: state.version,
      billId: root.billId,
      itemSubtotalLak: plan.original.grossLak,
      ...(discount.total ? { discountLak: discount.total } : {}),
      groups: plan.groups.map(({ rows, totals }, i) => ({
        position: i + 1,
        unitIds: rows.map((row) => row.unitId).sort(),
        subtotalLak: totals.netLak,
        ...(totals.discountLak ? { grossLak: totals.grossLak, discountLak: totals.discountLak } : {}),
      })),
    });
  } catch (error) {
    if (error instanceof RangeError) throw new ApiError('INVALID_SPLIT', 422);
    throw error;
  }
}

// In addition to the ticket version, compare the complete ordered per-bill
// mapping. A payment or an allocation change may leave the ticket total intact.
export function snapshotGuard(c: Command, state: BillingState) {
  return guard(
    c,
    `EXISTS(SELECT 1 FROM ticket_billing_state t WHERE location_id=? AND id=?
    AND version=? AND status=? AND business_day_id=? AND day_status='OPEN'
    AND units_balanced AND live_count=allocation_count AND live_count=? AND subtotal_lak=?
    AND bill_snapshot=? AND ${discountSnapshotSql}=? AND NOT EXISTS (SELECT 1 FROM payment_entries p
      WHERE p.location_id=t.location_id AND p.ticket_id=t.id))`,
    c.location,
    state.id,
    state.version,
    state.status,
    state.business_day_id,
    state.live_count,
    state.subtotal_lak,
    state.bill_snapshot,
    state.discount_json,
  );
}
