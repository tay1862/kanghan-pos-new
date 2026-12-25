import { type AdminAck, type CatalogChange, modifierGroups, validModifierPrices } from '@kanghan/contracts';
import { ApiError, type Command, type CommandPlan, execute, guard, statement } from '../commands';
import { event, owner, written } from './owner';

const catalogConflict = () => new ApiError('CATALOG_CONFLICT', 409);
const routeUnavailable = () => new ApiError('ROUTE_UNAVAILABLE', 422);
const notFound = () => new ApiError('NOT_FOUND', 404);
const versionGuard = (cmd: Command, version: number) =>
  guard(
    cmd,
    'EXISTS(SELECT 1 FROM business_locations WHERE id=? AND catalog_version=?)',
    cmd.location,
    version,
  );

const stationSelect = 's.id,s.code,s.name,s.version,(s.active=1 AND s.archived_at IS NULL) AS active';
const categorySelect =
  'cat.id,cat.name,cat.version,cat.default_station_id AS defaultStationId,cat.sort_order AS sortOrder,cat.archived_at AS archivedAt';
const productSelect = `p.id,p.name,p.version,p.names_json AS names,p.category_id AS categoryId,
  p.primary_station_id AS primaryStationId,p.price_lak AS priceLak,p.image_url AS imageUrl,p.modifier_groups_json AS modifierGroupsJson,p.available,p.archived_at AS archivedAt,
  (SELECT json_group_array(station_id ORDER BY priority)
    FROM routing_rules WHERE location_id=p.location_id AND product_id=p.id) AS fallbackStationIds`;
const destination = `(SELECT s.name FROM product_stations r JOIN stations s
  ON s.location_id=r.location_id AND s.id=r.station_id
  WHERE r.location_id=p.location_id AND r.product_id=p.id AND s.active=1 AND s.archived_at IS NULL
  ORDER BY r.is_primary DESC,r.priority LIMIT 1)`;
export const catalogLists = {
  station: {
    select: stationSelect,
    source: 'stations s',
    alias: 's',
    search: 's.name || char(32) || s.code',
  },
  category: { select: categorySelect, source: 'categories cat', alias: 'cat', search: 'cat.name' },
  product: {
    select: `${productSelect},cat.name AS categoryName,${destination} AS destinationName`,
    source: 'products p JOIN categories cat ON cat.location_id=p.location_id AND cat.id=p.category_id',
    alias: 'p',
    search:
      "p.name || char(32) || coalesce(json_extract(p.names_json,'$.th'),'') || char(32) || coalesce(json_extract(p.names_json,'$.en'),'')",
  },
} as const;

type StationRow = { id: string; code: string; name: string; version: number; active: number };
type CategoryRow = {
  id: string;
  name: string;
  version: number;
  sortOrder: number;
  defaultStationId: string | null;
  archivedAt: string | null;
};
type ProductRow = {
  id: string;
  name: string;
  version: number;
  names: string;
  categoryId: string;
  primaryStationId: string | null;
  priceLak: number;
  imageUrl: string | null;
  modifierGroupsJson: string;
  available: number;
  archivedAt: string | null;
  fallbackStationIds: string;
};

const readStation = (cmd: Command, id: string) =>
  statement(
    cmd.db,
    `SELECT ${stationSelect} FROM stations s WHERE s.location_id=? AND s.id=?`,
    cmd.location,
    id,
  ).first<StationRow>();
const readCategory = (cmd: Command, id: string) =>
  statement(
    cmd.db,
    `SELECT ${categorySelect} FROM categories cat WHERE cat.location_id=? AND cat.id=?`,
    cmd.location,
    id,
  ).first<CategoryRow>();
const readProduct = (cmd: Command, id: string) =>
  statement(
    cmd.db,
    `SELECT ${productSelect} FROM products p WHERE p.location_id=? AND p.id=?`,
    cmd.location,
    id,
  ).first<ProductRow>();
function decodeProduct(row: ProductRow) {
  const { modifierGroupsJson, ...fields } = row;
  const groups = modifierGroups.parse(JSON.parse(modifierGroupsJson));
  return {
    ...fields,
    ...(groups.length ? { modifierGroups: groups } : {}),
    available: !!row.available,
    names: JSON.parse(row.names) as Record<string, string>,
    fallbackStationIds: JSON.parse(row.fallbackStationIds) as string[],
  };
}

export function catalogEntry(kind: keyof typeof catalogLists, row: Record<string, unknown>, images?: '1') {
  if (kind === 'product') {
    const { imageUrl, ...product } = decodeProduct(row as ProductRow);
    return { ...product, kind, ...(images ? { imageUrl } : {}) };
  }
  if (kind === 'station') return { ...row, kind, active: row.active === 1 };
  return { ...row, kind };
}

const unfinished = `SELECT 1 FROM production_units WHERE location_id=? AND station_id=?
  AND status IN ('PENDING','PREPARING')`;
const stationBusy = (cmd: Command, id: string) => statement(cmd.db, unfinished, cmd.location, id).first();
const inCategory = `SELECT 1 FROM products p WHERE p.location_id=? AND p.category_id=? AND p.archived_at IS NULL`;

type CatalogPlan = {
  writes: CommandPlan['writes'];
  before?: Record<string, unknown>;
  after: Record<string, unknown>;
  revisionSteps?: number;
};

async function stationPlan(
  cmd: Command,
  id: string,
  data: Extract<CatalogChange, { action: 'station.save' }>,
): Promise<CatalogPlan> {
  const previous = data.id ? await readStation(cmd, data.id) : null;
  if (data.id && !previous) throw notFound();
  if (previous && !data.active && (await stationBusy(cmd, id))) throw new ApiError('STATION_HAS_WORK', 422);
  const { name, code, active } = data;
  return {
    before: previous ? { ...previous, active: !!previous.active } : undefined,
    after: { id, name, code, active },
    writes: previous
      ? [
          ...(active ? [] : [guard(cmd, `NOT EXISTS(${unfinished})`, cmd.location, id)]),
          ...written(
            cmd,
            `UPDATE stations SET name=?,code=?,active=?,archived_at=NULL,version=version+1
            WHERE location_id=? AND id=?`,
            name,
            code,
            Number(active),
            cmd.location,
            id,
          ),
        ]
      : written(
          cmd,
          'INSERT INTO stations(location_id,id,name,code,active) VALUES(?,?,?,?,?)',
          cmd.location,
          id,
          name,
          code,
          Number(active),
        ),
  };
}

async function categoryPlan(
  cmd: Command,
  id: string,
  data: Extract<CatalogChange, { action: 'category.save' | 'category.archive' }>,
): Promise<CatalogPlan> {
  const previous = data.id ? await readCategory(cmd, data.id) : null;
  if (data.id && !previous) throw notFound();
  if (data.action === 'category.archive') {
    if (!previous || previous.archivedAt) throw notFound();
    if (await statement(cmd.db, inCategory, cmd.location, id).first())
      throw new ApiError('CATEGORY_IN_USE', 422);
    return {
      before: previous,
      after: { ...previous, archivedAt: cmd.time, version: previous.version + 1 },
      writes: [
        guard(cmd, `NOT EXISTS(${inCategory})`, cmd.location, id),
        ...written(
          cmd,
          'UPDATE categories SET archived_at=?,version=version+1 WHERE location_id=? AND id=?',
          cmd.time,
          cmd.location,
          id,
        ),
      ],
    };
  }
  const { name, defaultStationId, sortOrder } = data;
  // Keep existing default routes editable even if the station was intentionally paused.
  if (
    defaultStationId &&
    defaultStationId !== previous?.defaultStationId &&
    !(await readStation(cmd, defaultStationId))?.active
  )
    throw routeUnavailable();
  if (previous && previous.defaultStationId !== defaultStationId) {
    const incompatible = await statement(
      cmd.db,
      `${inCategory} AND p.primary_station_id IS NULL
      AND (? IS NULL OR EXISTS(SELECT 1 FROM routing_rules r
        WHERE r.location_id=p.location_id AND r.product_id=p.id AND r.station_id=?))`,
      cmd.location,
      id,
      defaultStationId,
      defaultStationId,
    ).first();
    if (incompatible) throw routeUnavailable();
  }
  return {
    before: previous ?? undefined,
    after: { id, name, defaultStationId, sortOrder, archivedAt: null },
    writes: previous
      ? written(
          cmd,
          `UPDATE categories SET name=?,default_station_id=?,sort_order=?,archived_at=NULL,version=version+1
        WHERE location_id=? AND id=?`,
          name,
          defaultStationId,
          sortOrder,
          cmd.location,
          id,
        )
      : written(
          cmd,
          `INSERT INTO categories(location_id,id,name,default_station_id,sort_order) VALUES(?,?,?,?,?)`,
          cmd.location,
          id,
          name,
          defaultStationId,
          sortOrder,
        ),
  };
}

async function productPlan(
  cmd: Command,
  id: string,
  data: Extract<CatalogChange, { action: 'product.save' | 'product.archive' }>,
): Promise<CatalogPlan> {
  const row = data.id ? await readProduct(cmd, data.id) : null;
  const previous = row ? decodeProduct(row) : undefined;
  if (data.id && !previous) throw notFound();
  if (data.action === 'product.archive') {
    if (!previous || previous.archivedAt) throw notFound();
    return {
      before: previous,
      after: { ...previous, archivedAt: cmd.time, version: previous.version + 1 },
      writes: written(
        cmd,
        'UPDATE products SET archived_at=?,version=version+1 WHERE location_id=? AND id=?',
        cmd.time,
        cmd.location,
        id,
      ),
    };
  }
  const { name, categoryId, primaryStationId, fallbackStationIds, priceLak, available } = data;
  const category = await readCategory(cmd, categoryId);
  if (!category || category.archivedAt) throw notFound();
  const primary = primaryStationId ?? category.defaultStationId;
  if (!primary || fallbackStationIds.includes(primary)) throw routeUnavailable();
  const [station, ...fallbacks] = await Promise.all(
    [primary, ...fallbackStationIds].map((key) => readStation(cmd, key)),
  );
  if (
    !station ||
    fallbacks.some((value) => !value) ||
    (available && !station.active && !fallbacks.some((value) => value?.active))
  )
    throw routeUnavailable();
  const names: Record<string, string> = { ...previous?.names, lo: name };
  delete names.th;
  delete names.en;
  Object.assign(names, data.names);
  const imageUrl = data.imageUrl === undefined ? (previous?.imageUrl ?? null) : data.imageUrl;
  // Older clients omit this field; retain configured choices on unrelated product edits.
  const groups = data.modifierGroups ?? previous?.modifierGroups ?? [];
  if (!validModifierPrices(priceLak, groups)) throw new ApiError('INVALID_INPUT', 400);
  const fields = [
    name,
    JSON.stringify(names),
    categoryId,
    primaryStationId,
    priceLak,
    Number(available),
    imageUrl,
    JSON.stringify(groups),
  ] as const;
  const writes = previous
    ? written(
        cmd,
        `UPDATE products SET name=?,names_json=?,category_id=?,primary_station_id=?,price_lak=?,
      available=?,image_url=?,modifier_groups_json=?,archived_at=NULL,version=version+1 WHERE location_id=? AND id=?`,
        ...fields,
        cmd.location,
        id,
      )
    : written(
        cmd,
        `INSERT INTO products(name,names_json,category_id,primary_station_id,price_lak,available,image_url,modifier_groups_json,location_id,id)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
        ...fields,
        cmd.location,
        id,
      );
  let revisionSteps = 1;
  const former = previous?.fallbackStationIds ?? [];
  if (JSON.stringify(former) !== JSON.stringify(fallbackStationIds)) {
    if (former.length) {
      writes.push(
        statement(cmd.db, 'DELETE FROM routing_rules WHERE location_id=? AND product_id=?', cmd.location, id),
      );
      writes.push(guard(cmd, 'changes()=?', former.length));
    }
    for (const [index, fallback] of fallbackStationIds.entries())
      writes.push(
        ...written(
          cmd,
          'INSERT INTO routing_rules(location_id,product_id,station_id,priority) VALUES(?,?,?,?)',
          cmd.location,
          id,
          fallback,
          index + 1,
        ),
      );
    revisionSteps += former.length + fallbackStationIds.length;
  }
  if (previous && previous.available !== available)
    writes.push(
      ...written(
        cmd,
        `INSERT INTO product_availability
      (location_id,product_id,version,station_id,available,reason,changed_by,created_at) VALUES(?,?,?,?,?,?,?,?)`,
        cmd.location,
        id,
        previous.version + 1,
        primary,
        Number(available),
        data.reason,
        cmd.actor,
        cmd.time,
      ),
    );
  return {
    writes,
    revisionSteps,
    before: previous,
    after: {
      id,
      name,
      names,
      categoryId,
      priceLak,
      imageUrl,
      ...(data.modifierGroups !== undefined || previous?.modifierGroups?.length ? { modifierGroups: groups } : {}),
      primaryStationId,
      fallbackStationIds,
      available,
      archivedAt: null,
    },
  };
}

export function saveCatalog(cmd: Command, data: CatalogChange) {
  return execute(
    cmd,
    owner,
    ['admin.catalog', data],
    async () => {
      const version = data.expectedCatalogVersion;
      const current = await statement(
        cmd.db,
        'SELECT catalog_version AS version FROM business_locations WHERE id=?',
        cmd.location,
      ).first<{ version: number }>();
      if (current?.version !== version) throw catalogConflict();
      const id = data.id ?? crypto.randomUUID();
      let plan: CatalogPlan;
      switch (data.action) {
        case 'station.save':
          plan = await stationPlan(cmd, id, data);
          break;
        case 'category.save':
        case 'category.archive':
          plan = await categoryPlan(cmd, id, data);
          break;
        default:
          plan = await productPlan(cmd, id, data);
      }
      const next = version + (plan.revisionSteps ?? 1);
      if (!Number.isSafeInteger(next)) throw catalogConflict();
      const result: AdminAck = { id, action: data.action, version: next };
      return {
        writes: [versionGuard(cmd, version), ...plan.writes, versionGuard(cmd, next)],
        event: event(result, plan.after, plan.before, data.reason),
      };
    },
    async () => {
      if (data.action === 'station.save' && data.id && !data.active && (await stationBusy(cmd, data.id)))
        return new ApiError('STATION_HAS_WORK', 422);
      return catalogConflict();
    },
  );
}
