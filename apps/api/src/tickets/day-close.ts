import { closeDayInput, closedDay, dayBook, dayReview } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, type Command, execute, guard, statement } from '../commands';
import { command, type Env, input, json, requireRole } from '../http';
import { activeStatus } from './read';
import { registerSalesReports } from './sales-report';
import { businessDate } from './write';

// A ticket can be cancelled at day close only if it has no live work, active charge or payment history.
const emptyTicket = `t.status IN ('OPEN','BILL_REQUESTED')
  AND NOT EXISTS(SELECT 1 FROM production_work w WHERE w.location_id=t.location_id AND w.ticket_id=t.id AND w.status<>'CANCELLED')
  AND NOT EXISTS(SELECT 1 FROM bills b JOIN bill_allocations a ON a.location_id=b.location_id AND a.bill_id=b.id
    WHERE b.location_id=t.location_id AND b.ticket_id=t.id AND a.active=1)
  AND NOT EXISTS(SELECT 1 FROM payment_entries p WHERE p.location_id=t.location_id AND p.ticket_id=t.id)`;
const revision = 'COALESCE((SELECT MAX(sequence) FROM outbox_events WHERE location_id=?1),0)';

const reviewQuery = `WITH current_day AS (
    SELECT id,business_date,opening_float_lak FROM business_days WHERE location_id=?1 AND status='OPEN'
  ), totals AS (
    SELECT COALESCE(SUM(cash_lak) FILTER (WHERE kind='PAYMENT'),0) AS cashPaidLak,
      COALESCE(SUM(cash_lak) FILTER (WHERE kind='REFUND'),0) AS cashRefundedLak,
      COALESCE(SUM(transfer_lak) FILTER (WHERE kind='PAYMENT'),0) AS transferPaidLak,
      COALESCE(SUM(transfer_lak) FILTER (WHERE kind='REFUND'),0) AS transferRefundedLak
    FROM payment_ledger WHERE location_id=?1 AND business_day_id=(SELECT id FROM current_day)
  ), tickets_in_day AS (
    SELECT t.status,(${emptyTicket}) AS empty FROM tickets t
    WHERE t.location_id=?1 AND t.business_day_id=(SELECT id FROM current_day)
  )
  SELECT d.id,d.business_date AS date,d.opening_float_lak AS openingFloatLak,totals.*,
    d.opening_float_lak+(cashPaidLak-cashRefundedLak) AS expectedCashLak,${revision} AS revision,
    (SELECT COUNT(*) FROM tickets_in_day WHERE status='CLOSED') AS closedTickets,
    (SELECT COUNT(*) FROM tickets_in_day WHERE status IN ${activeStatus} AND NOT empty) AS openTickets,
    (SELECT COUNT(*) FROM tickets_in_day WHERE empty) AS emptyTickets,
    (SELECT COUNT(*) FROM production_work w JOIN tickets t ON t.location_id=w.location_id AND t.id=w.ticket_id
      WHERE w.location_id=?1 AND t.business_day_id=d.id AND w.status IN ('PENDING','PREPARING')) AS pendingPortions
  FROM current_day d CROSS JOIN totals`;

async function reviewedDay(c: Command) {
  const row = await statement(c.db, reviewQuery, c.location).first();
  if (!row) throw new ApiError('DAY_CLOSED', 409);
  return dayReview.parse(row);
}

export function registerDayClose(app: Hono<Env>) {
  registerSalesReports(app);
  app.get('/api/v1/business-days/closing', async (c) => {
    requireRole(c, 'OWNER');
    const db = c.get('db');
    const location = c.get('location');
    const [access, current, history] = (await db.batch([
      statement(
        db,
        `SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
        WHERE r.location_id=? AND r.user_id=? AND r.role='OWNER' AND s.id=? AND s.expires_at>?`,
        location,
        c.get('actor'),
        c.get('session'),
        Date.now(),
      ),
      statement(db, reviewQuery, location),
      statement(
        db,
        `SELECT x.report_json FROM business_day_closures x JOIN business_days d
        ON d.location_id=x.location_id AND d.id=x.business_day_id
        WHERE x.location_id=? ORDER BY d.business_date DESC LIMIT 7`,
        location,
      ),
    ])) as [{ results: unknown[] }, { results: unknown[] }, { results: { report_json: string }[] }];
    if (!access.results.length) throw new ApiError('FORBIDDEN', 403);
    return json(
      c,
      dayBook.parse({
        today: businessDate(Date.now(), c.get('timezone')),
        current: current.results[0] ?? null,
        recent: history.results.map(({ report_json }) => JSON.parse(report_json)),
      }),
    );
  });

  app.post('/api/v1/business-days/close', async (c) => {
    requireRole(c, 'OWNER');
    const change = await input(c, closeDayInput);
    const cmd = command(c);
    const { db, location, actor, key, time } = cmd;
    const result = await execute(
      cmd,
      ['OWNER'],
      ['billing.day.close', change],
      async () => {
        const {
          openTickets,
          emptyTickets,
          pendingPortions,
          revision: version,
          ...totals
        } = await reviewedDay(cmd);
        if (totals.id !== change.id || version !== change.expectedRevision)
          throw new ApiError('DAY_CLOSING_CHANGED', 409);
        if (openTickets || pendingPortions)
          throw new ApiError('DAY_WORK_REMAINS', 409, { openTickets, pendingPortions });
        const varianceLak = change.countedCashLak - totals.expectedCashLak;
        if (varianceLak && !change.reason) throw new ApiError('CASH_VARIANCE_REASON', 422);
        const closure = closedDay.parse({
          ...totals,
          closedAt: time,
          countedCashLak: change.countedCashLak,
          // Owner manually reconciled every device; the server cannot see offline queues.
          queuesReconciled: change.queuesReconciled,
          varianceLak,
          cancelledTickets: emptyTickets,
          reason: change.reason,
        });
        const report = JSON.stringify(closure);
        const empty = `SELECT t.id FROM tickets t WHERE t.location_id=? AND t.business_day_id=? AND ${emptyTicket}`;
        return {
          writes: [
            // A normal order, payment, refund or kitchen transition changes the location revision.
            guard(
              cmd,
              `(${revision})=?2 AND EXISTS(SELECT 1 FROM business_days
            WHERE location_id=?1 AND id=?3 AND status='OPEN')`,
              location,
              version,
              change.id,
            ),
            statement(
              db,
              `UPDATE bills SET status='CANCELLED' WHERE location_id=? AND status='OPEN'
            AND ticket_id IN (${empty})`,
              location,
              location,
              change.id,
            ),
            statement(
              db,
              `UPDATE tickets SET status='CANCELLED',version=version+1
            WHERE location_id=? AND id IN (${empty})`,
              location,
              location,
              change.id,
            ),
            guard(cmd, 'changes()=?', emptyTickets),
            guard(
              cmd,
              `NOT EXISTS(SELECT 1 FROM tickets WHERE location_id=? AND business_day_id=?
            AND status IN ${activeStatus})`,
              location,
              change.id,
            ),
            statement(
              db,
              "UPDATE business_days SET status='CLOSED' WHERE location_id=? AND id=? AND status='OPEN'",
              location,
              change.id,
            ),
            guard(cmd, 'changes()=1'),
          ],
          event: {
            action: 'billing.day.close',
            eventType: 'business_day.closed',
            entity: change.id,
            version: 2,
            body: { id: change.id, date: totals.date },
            auditAfter: closure,
            reason: change.reason,
          },
          result: { sql: '?', args: [report] },
          afterRecord: [
            statement(
              db,
              `INSERT INTO business_day_closures(location_id,business_day_id,actor_id,command_id,report_json)
            VALUES(?,?,?,?,?)`,
              location,
              change.id,
              actor,
              key,
              report,
            ),
            guard(cmd, 'changes()=1'),
          ],
        };
      },
      async () => new ApiError('DAY_CLOSING_CHANGED', 409),
    );
    return json(c, result);
  });
}
