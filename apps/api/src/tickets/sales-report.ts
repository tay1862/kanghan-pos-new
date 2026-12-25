import {
  closedDay,
  type SalesAmounts,
  salesAmounts,
  salesReport,
  salesReportQuery,
} from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, statement } from '../commands';
import { type Env, json, requireRole } from '../http';

const empty: SalesAmounts = {
  grossSalesLak: 0,
  discountLak: 0,
  netSalesLak: 0,
  cashPaidLak: 0,
  cashRefundedLak: 0,
  transferPaidLak: 0,
  transferRefundedLak: 0,
  closedTickets: 0,
  settledBills: 0,
  paymentEntries: 0,
  refundEntries: 0,
  outstandingLak: 0,
};
function summation(rows: readonly SalesAmounts[]): SalesAmounts {
  const result = { ...empty };
  for (const row of rows)
    for (const name of Object.keys(empty) as (keyof SalesAmounts)[]) {
      result[name] += row[name];
      if (!Number.isSafeInteger(result[name])) throw new ApiError('REPORT_AMOUNT_OUT_OF_RANGE', 409);
    }
  for (const sum of [
    result.cashPaidLak + result.transferPaidLak,
    result.cashRefundedLak + result.transferRefundedLak,
  ])
    if (!Number.isSafeInteger(sum)) throw new ApiError('REPORT_AMOUNT_OUT_OF_RANGE', 409);
  return salesAmounts.parse(result);
}

// The selected organization and every Owner assignment are evaluated inside
// the database, using the authenticated actor and session; no client location list.
const accessible = `WITH authorized AS (
  SELECT l.id,l.name FROM business_locations l
    JOIN active_roles r ON r.location_id=l.id AND r.role='OWNER' AND r.user_id=?2
  WHERE l.organization_id=(SELECT organization_id FROM business_locations WHERE id=?1)
    AND (?5='AUTHORIZED' OR l.id=?1)
    AND EXISTS(SELECT 1 FROM active_roles a WHERE a.user_id=?2 AND a.location_id=?1 AND a.role='OWNER')
    AND EXISTS(SELECT 1 FROM session s WHERE s.id=?3 AND s.user_id=?2 AND s.expires_at>?4)
)`;
const scopedDays =
  accessible +
  `, days AS (
  SELECT d.* FROM business_days d JOIN authorized a ON a.id=d.location_id
  WHERE d.business_date BETWEEN ?6 AND ?7
)`;

const dailySql =
  scopedDays +
  `,
  money AS (
    SELECT p.location_id,p.business_day_id,
      SUM(p.cash_lak) FILTER (WHERE p.kind='PAYMENT') AS cashPaidLak,
      SUM(p.cash_lak) FILTER (WHERE p.kind='REFUND') AS cashRefundedLak,
      SUM(p.transfer_lak) FILTER (WHERE p.kind='PAYMENT') AS transferPaidLak,
      SUM(p.transfer_lak) FILTER (WHERE p.kind='REFUND') AS transferRefundedLak,
      COUNT(*) FILTER (WHERE p.kind='PAYMENT') AS paymentEntries,
      COUNT(*) FILTER (WHERE p.kind='REFUND') AS refundEntries
    FROM payment_ledger p JOIN days d ON d.location_id=p.location_id AND d.id=p.business_day_id
    GROUP BY p.location_id,p.business_day_id
  ), gross AS (
    SELECT t.location_id,t.business_day_id,SUM(a.base_lak) AS grossSalesLak
    FROM days d JOIN tickets t ON t.location_id=d.location_id AND t.business_day_id=d.id AND t.status='CLOSED'
    JOIN bills b ON b.location_id=t.location_id AND b.ticket_id=t.id AND b.status='PAID'
    JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id AND a.active=1
    GROUP BY t.location_id,t.business_day_id
  ), net AS (
    SELECT t.location_id,t.business_day_id,SUM(b.subtotal) AS netSalesLak,COUNT(*) AS settledBills,
      COUNT(DISTINCT t.id) AS closedTickets
    FROM days d JOIN tickets t ON t.location_id=d.location_id AND t.business_day_id=d.id AND t.status='CLOSED'
    JOIN bill_balances b ON b.location_id=t.location_id AND b.ticket_id=t.id AND b.status='PAID'
    GROUP BY t.location_id,t.business_day_id
  ), unsettled AS (
    SELECT t.location_id,t.business_day_id,SUM(b.subtotal-b.paid+b.refunded) AS outstandingLak
    FROM days d JOIN tickets t ON t.location_id=d.location_id AND t.business_day_id=d.id
      AND t.status IN ('OPEN','BILL_REQUESTED','CHECKOUT')
    JOIN bill_balances b ON b.location_id=t.location_id AND b.ticket_id=t.id AND b.status='OPEN'
    GROUP BY t.location_id,t.business_day_id
  )
  SELECT d.location_id AS locationId,d.id,d.business_date AS date,d.status,d.opening_float_lak AS openingFloatLak,
    COALESCE(m.cashPaidLak,0) AS cashPaidLak,COALESCE(m.cashRefundedLak,0) AS cashRefundedLak,
    COALESCE(m.transferPaidLak,0) AS transferPaidLak,COALESCE(m.transferRefundedLak,0) AS transferRefundedLak,
    COALESCE(m.paymentEntries,0) AS paymentEntries,COALESCE(m.refundEntries,0) AS refundEntries,
    COALESCE(g.grossSalesLak,0) AS grossSalesLak,COALESCE(n.netSalesLak,0) AS netSalesLak,
    COALESCE(n.settledBills,0) AS settledBills,COALESCE(n.closedTickets,0) AS closedTickets,
    COALESCE(u.outstandingLak,0) AS outstandingLak,x.report_json AS closure
  FROM days d LEFT JOIN money m ON m.location_id=d.location_id AND m.business_day_id=d.id
  LEFT JOIN gross g ON g.location_id=d.location_id AND g.business_day_id=d.id
  LEFT JOIN net n ON n.location_id=d.location_id AND n.business_day_id=d.id
  LEFT JOIN unsettled u ON u.location_id=d.location_id AND u.business_day_id=d.id
  LEFT JOIN business_day_closures x ON x.location_id=d.location_id AND x.business_day_id=d.id
  ORDER BY d.business_date DESC,d.location_id LIMIT 1551`;

// Use only each settled active portion, not historical allocations of parent
// or retired split bills. Product and category labels come from sale-time
// snapshots; station displays the dispatched destination snapshot. Join one
// latest persisted discount allocation per active unit; legacy sales have none.
const groups = {
  PRODUCT: ['i.product_id', 'i.name_snapshot'],
  CATEGORY: ["COALESCE(h.category_id,'')", "COALESCE(h.category_name,'')"],
  STATION: ['i.station_snapshot', 'i.station_name_snapshot'],
} as const;
type DayRow = Omit<SalesAmounts, 'discountLak'> & {
  locationId: string;
  id: string;
  date: string;
  status: 'OPEN' | 'CLOSED';
  openingFloatLak: number;
  closure: string | null;
};

export function registerSalesReports(app: Hono<Env>) {
  app.get('/api/v1/reports/sales', async (c) => {
    requireRole(c, 'OWNER');
    const parsed = salesReportQuery.safeParse(c.req.query());
    if (!parsed.success) throw new ApiError('INVALID_INPUT', 400);
    const { from, to, scope, dimension } = parsed.data;
    const db = c.get('db');
    const args = [c.get('location'), c.get('actor'), c.get('session'), Date.now(), scope] as const;
    const [groupKey, groupLabel] = groups[dimension];
    // D1 batch is a single coherent read while concurrent sales may otherwise
    // alter the current-day rows. Closed-day drawer figures come from the
    // immutable original closure, not a newly computed sale balance.
    const [locationRows, dayRows, groupRows] = (await db.batch([
      statement(
        db,
        `${accessible} SELECT id AS locationId,name AS locationName FROM authorized ORDER BY id LIMIT 51`,
        ...args,
      ),
      statement(db, dailySql, ...args, from, to),
      statement(
        db,
        scopedDays +
          ` SELECT t.location_id AS locationId,${groupKey} AS key,${groupLabel} AS label,
        COUNT(*) AS quantity,SUM(a.base_lak) AS grossSalesLak,
        COALESCE(SUM(x.discount_lak),0) AS discountLak,
        SUM(a.base_lak-COALESCE(x.discount_lak,0)) AS netSalesLak
        FROM days d JOIN tickets t ON t.location_id=d.location_id AND t.business_day_id=d.id AND t.status='CLOSED'
        JOIN bills b ON b.location_id=t.location_id AND b.ticket_id=t.id AND b.status='PAID'
        JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id AND a.active=1
        JOIN production_units u ON u.location_id=a.location_id AND u.id=a.unit_id
        JOIN order_items i ON i.location_id=u.location_id AND i.id=u.item_id
        LEFT JOIN order_item_catalog h ON h.location_id=i.location_id AND h.item_id=i.id
        LEFT JOIN active_discount_units x ON x.location_id=t.location_id AND x.ticket_id=t.id AND x.unit_id=a.unit_id
        GROUP BY t.location_id,${groupKey},${groupLabel}
        ORDER BY netSalesLak DESC,t.location_id,key,label LIMIT 501`,
        ...args,
        from,
        to,
      ),
    ])) as [
      { results: { locationId: string; locationName: string }[] },
      { results: DayRow[] },
      { results: unknown[] },
    ];
    const locations = locationRows.results;
    if (!locations.length) throw new ApiError('FORBIDDEN', 403);
    if (locations.length > 50 || dayRows.results.length > 1550) throw new ApiError('INVALID_INPUT', 400);
    const days = dayRows.results.map(({ closure, locationId, id, date, status, openingFloatLak, ...row }) => {
      const saved = closure ? closedDay.parse(JSON.parse(closure)) : null;
      const amount = salesAmounts.parse({
        ...row,
        discountLak: row.grossSalesLak - row.netSalesLak,
        cashPaidLak: saved?.cashPaidLak ?? row.cashPaidLak,
        cashRefundedLak: saved?.cashRefundedLak ?? row.cashRefundedLak,
        transferPaidLak: saved?.transferPaidLak ?? row.transferPaidLak,
        transferRefundedLak: saved?.transferRefundedLak ?? row.transferRefundedLak,
        closedTickets: saved?.closedTickets ?? row.closedTickets,
      });
      const expectedCashLak =
        saved?.expectedCashLak ?? openingFloatLak + amount.cashPaidLak - amount.cashRefundedLak;
      const ledgerMatchesClosure = saved
        ? ['cashPaidLak', 'cashRefundedLak', 'transferPaidLak', 'transferRefundedLak', 'closedTickets'].every(
            (key) => saved[key as keyof typeof saved] === row[key as keyof typeof row],
          )
        : null;
      return {
        ...amount,
        locationId,
        id,
        date,
        status,
        openingFloatLak: saved?.openingFloatLak ?? openingFloatLak,
        expectedCashLak,
        countedCashLak: saved?.countedCashLak ?? null,
        varianceLak: saved?.varianceLak ?? null,
        closedAt: saved?.closedAt ?? null,
        reason: saved?.reason,
        source: saved ? 'SAVED_CLOSE' : 'POSTED_LEDGER',
        ledgerMatchesClosure,
      };
    });
    return json(
      c,
      salesReport.parse({
        from,
        to,
        scope,
        dimension,
        taxStatus: 'NOT_CONFIGURED',
        totals: summation(days),
        locations: locations.map((l) => ({
          ...l,
          totals: summation(days.filter((day) => day.locationId === l.locationId)),
        })),
        days,
        breakdown: groupRows.results.slice(0, 500),
        breakdownTruncated: groupRows.results.length > 500,
      }),
    );
  });
}
