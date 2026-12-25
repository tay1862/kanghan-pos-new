import type { Hono } from 'hono';
import { cartIds, catalogQuery, modifierGroups } from '@kanghan/contracts';
import type { Db } from '../auth/config';
import { ApiError, statement } from '../commands';
import { type Env, json, requireRole } from '../http';

type ProductRow = {
  id: string;
  name: string;
  namesJson: string;
  categoryId: string;
  categoryName: string;
  priceLak: number;
  available: number;
  version: number;
  primaryStationId: string | null;
  defaultStationId: string | null;
  routes: string;
  imageUrl?: string | null;
  modifierGroupsJson: string;
};
type Route = { id: string; name: string; active: number; primaryRoute: number };

// Both menu pages and order submission use this exact priority order.
const products = (images = false) => `SELECT p.id,p.name,p.names_json AS namesJson,p.category_id AS categoryId,c.name AS categoryName,p.price_lak AS priceLak,
  p.available,p.version,p.modifier_groups_json AS modifierGroupsJson,p.primary_station_id AS primaryStationId,c.default_station_id AS defaultStationId,
  ${images ? 'p.image_url AS imageUrl,' : ''}
  (SELECT json_group_array(json_object('id',id,'name',name,'active',enabled,'primaryRoute',is_primary))
    FROM (SELECT s.id,s.name,s.active AND s.archived_at IS NULL AS enabled,r.is_primary
      FROM product_stations r JOIN stations s ON s.location_id=r.location_id AND s.id=r.station_id
      WHERE r.location_id=p.location_id AND r.product_id=p.id ORDER BY r.is_primary DESC,r.priority)) AS routes
  FROM products p JOIN categories c ON c.location_id=p.location_id AND c.id=p.category_id
  WHERE p.location_id=? AND p.archived_at IS NULL AND c.archived_at IS NULL`;

function resolve(row: ProductRow) {
  const { routes, namesJson, defaultStationId, modifierGroupsJson, ...fields } = row;
  const stations = JSON.parse(routes) as Route[];
  const primary = fields.primaryStationId ?? defaultStationId;
  const destination = primary ? stations.find((station) => station.active === 1) : undefined;
  const fallbackStationIds = stations.filter((station) => !station.primaryRoute).map((station) => station.id);
  const groups = modifierGroups.parse(JSON.parse(modifierGroupsJson));
  const product = { ...fields, names: JSON.parse(namesJson), fallbackStationIds, ...(groups.length ? { modifierGroups: groups } : {}) };
  return { product, destination };
}

export async function orderProducts(db: Db, location: string, ids: string[]) {
  const { results } = await statement(
    db,
    `${products()} AND p.id IN (SELECT value FROM json_each(?))`,
    location,
    JSON.stringify(ids),
  ).all<ProductRow>();
  return new Map(results.map((row) => [row.id, resolve(row)]));
}

export function registerMenu(app: Hono<Env>) {
  app.get('/api/v1/products', async (c) => {
    requireRole(c, 'OWNER', 'STAFF');
    const query = catalogQuery.safeParse(c.req.query());
    if (!query.success) throw new ApiError('INVALID_INPUT', 400);
    const { after, limit, search, category, ids, images } = query.data;
    let selected: string | null = null;
    if (ids !== undefined) {
      try {
        selected = JSON.stringify(cartIds.parse(JSON.parse(ids)));
      } catch {
        throw new ApiError('INVALID_INPUT', 400);
      }
    }
    const db = c.get('db');
    const location = c.get('location');
    const [catalog, page, categories] = (await db.batch([
      statement(db, 'SELECT catalog_version AS version FROM business_locations WHERE id=?', location),
      statement(
        db,
        `${products(images === '1')} AND p.id>?
        AND (? IS NULL OR p.category_id=?)
        AND (? IS NULL OR p.id IN (SELECT value FROM json_each(?)))
        AND (?='' OR instr(lower(p.name),lower(?))>0 OR EXISTS(
          SELECT 1 FROM json_each(p.names_json) n WHERE instr(lower(n.value),lower(?))>0))
        ORDER BY p.id LIMIT ?`,
        location,
        after,
        category ?? null,
        category ?? null,
        selected,
        selected,
        search,
        search,
        search,
        limit + 1,
      ),
      statement(
        db,
        `SELECT id,name FROM categories c WHERE location_id=? AND archived_at IS NULL
        AND EXISTS(SELECT 1 FROM products p WHERE p.location_id=c.location_id AND p.category_id=c.id AND p.archived_at IS NULL)
        ORDER BY sort_order,id`,
        location,
      ),
    ])) as [
      { results: { version: number }[] },
      { results: ProductRow[] },
      { results: { id: string; name: string }[] },
    ];
    if (!catalog.results.length) throw new ApiError('FORBIDDEN', 403);
    return json(c, {
      catalogVersion: catalog.results[0].version,
      categories: categories.results,
      products: page.results.slice(0, limit).map((row) => {
        const { product, destination } = resolve(row);
        return {
          ...product,
          orderable: Boolean(product.available && destination),
          destinationStationId: destination?.id ?? null,
          destinationStationName: destination?.name ?? null,
        };
      }),
      nextCursor: page.results.length > limit ? page.results[limit - 1].id : null,
    });
  });
}
