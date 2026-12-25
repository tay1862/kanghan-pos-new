import { checkoutInput, discountInput, splitInput } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, execute } from '../commands';
import { type C, type Env, command, input, json, requireRole, uuid } from '../http';
import { billingPlan } from './plan';
import { discountPlan } from './discount';
import { describe, loadBills, preview } from './state';

function target(c: C) {
  requireRole(c, 'OWNER');
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) throw new ApiError('NOT_FOUND', 404);
  return id.data;
}

function reader(c: C) {
  return { db: c.get('db'), location: c.get('location'), actor: c.get('actor'), session: c.get('session') };
}

export function registerBilling(app: Hono<Env>) {
  app.get('/api/v1/tickets/:id/bills', async (c) => {
    const ticket = target(c);
    return json(c, describe(await loadBills(reader(c), ticket)));
  });
  app.post('/api/v1/tickets/:id/split/preview', async (c) => {
    const ticket = target(c);
    const data = await input(c, splitInput);
    return json(c, preview(await loadBills(reader(c), ticket, data.expectedVersion), data));
  });
  app.post('/api/v1/tickets/:id/discount', async (c) => {
    const ticket = target(c);
    const data = await input(c, discountInput);
    const cmd = command(c);
    const plan = async () => discountPlan(cmd, await loadBills(cmd, ticket, data.expectedVersion), data);
    return json(c, await execute(cmd, ['OWNER'], ['billing', 'discount', ticket, data], plan, async () => {
      await plan();
      return new ApiError('DEPENDENCY_UNAVAILABLE', 503);
    }));
  });
  for (const action of ['checkout', 'split', 'reopen'] as const) {
    app.post(`/api/v1/tickets/:id/${action}`, async (c) => {
      const ticket = target(c);
      const cmd = command(c);
      const change =
        action === 'split'
          ? { action, input: await input(c, splitInput) }
          : { action, input: await input(c, checkoutInput) };
      const plan = async () =>
        billingPlan(cmd, await loadBills(cmd, ticket, change.input.expectedVersion), change);
      const result = await execute(
        cmd,
        ['OWNER'],
        ['billing', action, ticket, change.input],
        plan,
        async () => {
          // If the current state is still valid this failure was in storage.
          await plan();
          return new ApiError('DEPENDENCY_UNAVAILABLE', 503);
        },
      );
      return json(c, result);
    });
  }
}
