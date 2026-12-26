import {
  closeTicketInput,
  historyQuery,
  paymentInput,
  refundInput,
  settlementWithPortions,
} from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, execute } from '../commands';
import { type C, type Env, command, input, json, requireRole, uuid } from '../http';
import { closePlan } from './close';
import { paymentPlan, quote, refundPlan } from './ledger';
import { account, history } from './state';

const base = '/api/v1/tickets/:id';
function requireFinancialWrites(c: C) {
  if (c.env.FINANCIAL_WRITES_ENABLED !== 'true')
    throw new ApiError('FINANCIAL_WRITES_DISABLED', 409);
}

function owner(c: C) {
  requireRole(c, 'OWNER');
  const ticket = uuid.safeParse(c.req.param('id'));
  if (!ticket.success) throw new ApiError('NOT_FOUND', 404);
  const reader = {
    db: c.get('db'),
    location: c.get('location'),
    actor: c.get('actor'),
    session: c.get('session'),
  };
  return { id: ticket.data, reader };
}

export function registerPayments(app: Hono<Env>) {
  app.get(`${base}/settlement`, async (c) => {
    const { id, reader } = owner(c);
    const { summary, tree } = await account(reader, id);
    if (c.req.query('portions') !== '1') return json(c, summary);
    const portions = new Map(tree.map((b) => [b.billId, b.units.map((unit) => unit.unitId)]));
    return json(
      c,
      settlementWithPortions.parse({
        ...summary,
        bills: summary.bills.map((bill) => ({ ...bill, unitIds: portions.get(bill.billId) })),
      }),
    );
  });
  app.get(`${base}/payments`, async (c) => {
    const { id, reader } = owner(c);
    const query = historyQuery.safeParse(c.req.query());
    if (!query.success) throw new ApiError('INVALID_INPUT', 400);
    return json(c, await history(reader, id, query.data));
  });
  app.post(`${base}/payments/preview`, async (c) => {
    const { id, reader } = owner(c);
    requireFinancialWrites(c);
    const data = await input(c, paymentInput);
    const state = await account(reader, id, data.expectedVersion);
    return json(c, (await quote(reader, state, data)).preview);
  });
  for (const action of ['payments', 'refunds', 'close'] as const) {
    app.post(`${base}/${action}`, async (c) => {
      const { id } = owner(c);
      const cmd = command(c);
      const change =
        action === 'payments'
          ? { action, data: await input(c, paymentInput) }
          : action === 'refunds'
            ? { action, data: await input(c, refundInput) }
            : { action, data: await input(c, closeTicketInput) };
      const plan = async () => {
        // Already-committed keys can still be replayed by execute after a pause.
        requireFinancialWrites(c);
        const state = await account(cmd, id, change.data.expectedVersion, change.action === 'refunds');
        if (change.action === 'payments') return paymentPlan(cmd, state, change.data);
        if (change.action === 'refunds') return refundPlan(cmd, state, change.data);
        if (!c.env.BETTER_AUTH_SECRET) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
        return closePlan(cmd, state, change.data, c.env.BETTER_AUTH_SECRET);
      };
      const result = await execute(cmd, ['OWNER'], ['billing', action, id, change.data], plan, async () => {
        await plan();
        return new ApiError('DEPENDENCY_UNAVAILABLE', 503);
      });
      return json(c, result);
    });
  }
}
