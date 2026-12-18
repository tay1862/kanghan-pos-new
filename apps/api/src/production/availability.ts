import { availabilityInput, availabilityQuery } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, execute, guard, statement } from '../commands';
import { type C, command, type Env, input, json, requireRole } from '../http';
import { productionRoles } from './events';

// A fallback route can receive work. It never owns availability for the primary station.
const scope = `s.location_id=? AND s.active=1 AND s.archived_at IS NULL AND EXISTS (
  SELECT 1 FROM active_roles r JOIN session ss ON ss.user_id=r.user_id
  WHERE r.location_id=s.location_id AND r.user_id=? AND ss.id=? AND ss.expires_at>?
    AND ((r.role='OWNER' AND ?) OR (r.role='PRODUCTION' AND ? AND EXISTS (
      SELECT 1 FROM station_assignments a WHERE a.location_id=s.location_id
      AND a.station_id=s.id AND a.user_id=r.user_id))))`;
const args = (c: C) =>
  [
    c.get('location'),
    c.get('actor'),
    c.get('session'),
    Date.now(),
    ...productionRoles.map((role) => Number(c.get('roles').includes(role))),
  ] as const;
const menu = `FROM products p
  JOIN categories cat ON cat.location_id=p.location_id AND cat.id=p.category_id
  JOIN stations s ON s.location_id=p.location_id AND s.id=COALESCE(p.primary_station_id,cat.default_station_id)
  WHERE p.archived_at IS NULL AND cat.archived_at IS NULL AND ${scope} AND s.id=?`;

type Row = { id: string; name: string; namesJson: string; available: number };
export function registerStationMenu(app: Hono<Env>) {
  app.get('/api/v1/production/stations', async (c) => {
    requireRole(c, ...productionRoles);
    const { results } = await statement(
      c.get('db'),
      `SELECT s.id,s.name FROM stations s WHERE ${scope} ORDER BY s.name,s.id`,
      ...args(c),
    ).all();
    return json(c, results);
  });
  app.get('/api/v1/stations/:id/availability', async (c) => {
    requireRole(c, ...productionRoles);
    const id = c.req.param('id');
    const parsed = availabilityQuery.safeParse(c.req.query());
    if (!parsed.success || id.length > 80) throw new ApiError('INVALID_INPUT', 400);
    const { after, search, limit } = parsed.data;
    const db = c.get('db'),
      params = [...args(c), id] as const;
    const [catalog, page] = (await db.batch([
      statement(
        db,
        `SELECT l.catalog_version AS version FROM stations s JOIN business_locations l ON l.id=s.location_id
        WHERE ${scope} AND s.id=?`,
        ...params,
      ),
      statement(
        db,
        `SELECT p.id,p.name,p.names_json AS namesJson,p.available ${menu}
        AND p.id>? AND (?='' OR instr(lower(p.name),lower(?))>0 OR EXISTS(
          SELECT 1 FROM json_each(p.names_json) n WHERE instr(lower(n.value),lower(?))>0))
        ORDER BY p.id LIMIT ?`,
        ...params,
        after,
        search,
        search,
        search,
        limit + 1,
      ),
    ])) as [{ results: { version: number }[] }, { results: Row[] }];
    if (!catalog.results.length) throw new ApiError('FORBIDDEN', 403);
    return json(c, {
      stationId: id,
      catalogVersion: catalog.results[0].version,
      products: page.results
        .slice(0, limit)
        .map(({ id, name, namesJson, available }) => ({
          id,
          name,
          names: JSON.parse(namesJson),
          available: available === 1,
        })),
      nextCursor: page.results.length > limit ? page.results[limit - 1].id : null,
    });
  });
  app.patch('/api/v1/products/:id/availability', async (c) => {
    requireRole(c, ...productionRoles);
    const productId = c.req.param('id');
    if (productId.length > 80) throw new ApiError('INVALID_INPUT', 400);
    const data = await input(c, availabilityInput);
    const { stationId, reason, available, expectedCatalogVersion } = data;
    const cmd = command(c);
    const { db, location } = cmd;
    const read = () =>
      statement(
        db,
        `SELECT p.version,p.available,
      (SELECT catalog_version FROM business_locations WHERE id=p.location_id) AS catalogVersion
      ${menu} AND p.id=?`,
        ...args(c),
        stationId,
        productId,
      ).first<{ version: number; available: number; catalogVersion: number }>();
    // Re-check scope even for retries. An old receipt must not restore revoked access.
    const previous = await read();
    if (!previous) throw new ApiError('NOT_FOUND', 404);
    const conflict = () => new ApiError('AVAILABILITY_CONFLICT', 409);
    const result = await execute(
      cmd,
      productionRoles.filter((role) => cmd.roles.includes(role)),
      ['product.availability', productId, data],
      async () => {
        if (
          previous.catalogVersion !== expectedCatalogVersion ||
          previous.available === Number(available) ||
          previous.version >= Number.MAX_SAFE_INTEGER
        )
          throw conflict();
        const version = previous.version + 1;
        const body = { productId, stationId, available, catalogVersion: expectedCatalogVersion + 1 };
        return {
          writes: [
            guard(
              cmd,
              `EXISTS(SELECT 1 ${menu} AND p.id=? AND p.version=? AND p.available=?)
            AND EXISTS(SELECT 1 FROM business_locations WHERE id=? AND catalog_version=?)`,
              ...args(c),
              stationId,
              productId,
              previous.version,
              previous.available,
              location,
              expectedCatalogVersion,
            ),
            statement(
              db,
              'UPDATE products SET available=?,version=? WHERE location_id=? AND id=?',
              Number(available),
              version,
              location,
              productId,
            ),
            guard(
              cmd,
              `changes()=1 AND EXISTS(SELECT 1 FROM business_locations WHERE id=? AND catalog_version=?)`,
              location,
              body.catalogVersion,
            ),
            statement(
              db,
              `INSERT INTO product_availability(location_id,product_id,version,station_id,available,reason,changed_by,created_at)
            VALUES(?,?,?,?,?,?,?,?)`,
              location,
              productId,
              version,
              stationId,
              Number(available),
              reason,
              cmd.actor,
              cmd.time,
            ),
            guard(cmd, 'changes()=1'),
          ],
          event: {
            action: 'product.availability',
            eventType: 'product.updated',
            entity: productId,
            version,
            body,
            before: {
              productId,
              stationId,
              available: !!previous.available,
              catalogVersion: previous.catalogVersion,
            },
            reason,
          },
        };
      },
      async () => {
        const current = await read();
        if (!current) return new ApiError('NOT_FOUND', 404);
        return current.catalogVersion !== expectedCatalogVersion
          ? conflict()
          : new ApiError('DEPENDENCY_UNAVAILABLE', 503);
      },
    );
    return json(c, result);
  });
}
