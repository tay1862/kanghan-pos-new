import type { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '../auth/config';
import { ApiError, statement } from '../commands';
import { type Env, json, requireRole } from '../http';

type ProductRow = {
  id: string; name: string; namesJson: string; categoryId: string; priceLak: number;
  available: number; version: number; primaryStationId: string | null; defaultStationId: string | null;
  routes: string;
};
type Route = { id: string; name: string; active: number; primaryRoute: number };

// Both menu pages and order submission use this exact priority order.
const products = `SELECT p.id,p.name,p.names_json AS namesJson,p.category_id AS categoryId,p.price_lak AS priceLak,
  p.available,p.version,p.primary_station_id AS primaryStationId,c.default_station_id AS defaultStationId,
  (SELECT json_group_array(json_object('id',id,'name',name,'active',enabled,'primaryRoute',is_primary))
    FROM (SELECT s.id,s.name,s.active AND s.archived_at IS NULL AS enabled,r.is_primary
      FROM product_stations r JOIN stations s ON s.location_id=r.location_id AND s.id=r.station_id
      WHERE r.location_id=p.location_id AND r.product_id=p.id ORDER BY r.is_primary DESC,r.priority)) AS routes
  FROM products p JOIN categories c ON c.location_id=p.location_id AND c.id=p.category_id
  WHERE p.location_id=? AND p.archived_at IS NULL AND c.archived_at IS NULL`;

function resolve(row: ProductRow) {
  const { routes, namesJson, defaultStationId, ...fields } = row;
  const stations = JSON.parse(routes) as Route[];
  const primary = fields.primaryStationId ?? defaultStationId;
  const destination = primary ? stations.find(station => station.active === 1) : undefined;
  const fallbackStationIds = stations.filter(station => !station.primaryRoute).map(station => station.id);
  const product = { ...fields, names: JSON.parse(namesJson), fallbackStationIds };
  return { product, destination };
}

export async function orderProducts(db: Db, location: string, ids: string[]) {
  const { results } = await statement(db, `${products} AND p.id IN (SELECT value FROM json_each(?))`,
    location, JSON.stringify(ids)).all<ProductRow>();
  return new Map(results.map(row => [row.id, resolve(row)]));
}

const filters = z.strictObject({
  after: z.string().max(80).default(''),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function registerMenu(app: Hono<Env>) {
  app.get('/api/v1/products', async c => {
    requireRole(c, 'OWNER', 'STAFF');
    const query = filters.safeParse(c.req.query());
    if (!query.success) throw new ApiError('INVALID_INPUT', 400);
    const { after, limit } = query.data;
    const db = c.get('db');
    const location = c.get('location');
    const [catalog, page] = await db.batch([
      statement(db, 'SELECT catalog_version AS version FROM business_locations WHERE id=?', location),
      statement(db, `${products} AND p.id>? ORDER BY p.id LIMIT ?`, location, after, limit + 1),
    ]) as [{ results: { version: number }[] }, { results: ProductRow[] }];
    if (!catalog.results.length) throw new ApiError('FORBIDDEN', 403);
    return json(c, {
      catalogVersion: catalog.results[0].version,
      products: page.results.slice(0, limit).map(row => {
        const { product, destination } = resolve(row);
        return { ...product, orderable: Boolean(product.available && destination), destinationStationId: destination?.id ?? null };
      }),
      nextCursor: page.results.length > limit ? page.results[limit - 1].id : null,
    });
  });
}
