import { modifierGroups, validModifierPrices } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { z } from 'zod';
import { ApiError, execute, guard, statement } from '../commands';
import { type Env, cash, command, input, json, requireRole, ver } from '../http';

const update = z.strictObject({
  expectedVersion: ver,
  priceLak: cash.optional(),
  name: z.string().trim().min(1).max(120).optional(),
}).refine(body => body.priceLak !== undefined || body.name !== undefined);

export function registerProductEdits(app: Hono<Env>) {
  app.patch('/api/v1/products/:id', async c => {
    requireRole(c, 'OWNER');
    const id = c.req.param('id');
    const data = await input(c, update);
    const cmd = command(c);
    const { db, location } = cmd;
    const result = await execute(cmd, ['OWNER'], ['product.update', id, data], async () => {
      const old = await statement(db, `SELECT name,price_lak AS priceLak,version,modifier_groups_json AS modifiersJson FROM products
        WHERE location_id=? AND id=? AND archived_at IS NULL`, location, id)
        .first<{ name: string; priceLak: number; version: number; modifiersJson: string }>();
      if (!old) throw new ApiError('NOT_FOUND', 404);
      if (data.expectedVersion !== old.version || old.version >= Number.MAX_SAFE_INTEGER) {
        throw new ApiError('CATALOG_CONFLICT', 409);
      }
      const body = { id, name: data.name ?? old.name, priceLak: data.priceLak ?? old.priceLak, version: old.version + 1 };
      if (!validModifierPrices(body.priceLak, modifierGroups.parse(JSON.parse(old.modifiersJson))))
        throw new ApiError('INVALID_INPUT', 400);
      return {
        writes: [
          statement(db, `UPDATE products SET name=?,price_lak=?,version=?
            WHERE location_id=? AND id=? AND version=? AND archived_at IS NULL`,
            body.name, body.priceLak, body.version, location, id, old.version),
          guard(cmd, 'changes()=1'),
        ],
        event: { action: 'product.update', eventType: 'product.updated', entity: id, version: body.version, body, before: { name: old.name, priceLak: old.priceLak, version: old.version } },
      };
    }, async () => new ApiError('CATALOG_CONFLICT', 409));
    return json(c, result);
  });
}
