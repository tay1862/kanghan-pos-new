import { adminAck, adminChange, adminPage, adminQuery } from '@kanghan/contracts';
import type { Hono } from 'hono';
import { ApiError, statement } from '../commands';
import { type C, type Env, command, input, json, requireRole, uuid } from '../http';
import { catalogEntry, catalogLists, saveCatalog } from './catalog';
import { ownerSession, scope } from './owner';
import { managedHere, staffEntry, staffSelect, staffSource, saveStaff } from './staff';

function readScope(c: C) {
  return { location: c.get('location'), actor: c.get('actor'), session: c.get('session') };
}
async function list(c: C) {
  const query = adminQuery.safeParse(c.req.query());
  if (!query.success) throw new ApiError('INVALID_INPUT', 400);
  const { kind, after, search, limit, images } = query.data;
  const db = c.get('db');
  const context = readScope(c);
  const allowed = `SELECT catalog_version AS version FROM business_locations WHERE id=? AND ${ownerSession}`;
  const params = [context.location, after, search, limit + 1] as const;
  const config = kind === 'staff' ? undefined : catalogLists[kind];
  const sql = config
    ? `SELECT ${config.select} FROM ${config.source} WHERE ${config.alias}.location_id=?
      AND ${config.alias}.id>? AND instr(lower(${config.search}),lower(?))>0
      ORDER BY ${config.alias}.id LIMIT ?`
    : `SELECT ${staffSelect} FROM ${staffSource} WHERE ms.location_id=? AND ms.user_id>?
      AND ${managedHere} AND instr(lower(u.name || ' ' || u.username),lower(?))>0 ORDER BY ms.user_id LIMIT ?`;
  const [revision, page] = (await db.batch([
    statement(db, allowed, context.location, ...scope(context)),
    statement(db, sql, ...params),
  ])) as [{ results: { version: number }[] }, { results: Record<string, unknown>[] }];
  const current = revision.results[0]?.version;
  if (!current) throw new ApiError('FORBIDDEN', 403);
  const entries = page.results
    .slice(0, limit)
    .map((row) =>
      kind === 'staff' ? staffEntry(row as Parameters<typeof staffEntry>[0]) : catalogEntry(kind, row, images),
    );
  return json(
    c,
    adminPage.parse({
      kind,
      catalogVersion: current,
      entries,
      nextCursor: page.results.length > limit ? page.results[limit - 1].id : null,
    }),
  );
}

export function registerAdministration(app: Hono<Env>) {
  app.get('/api/v1/admin/entries', (c) => {
    requireRole(c, 'OWNER');
    return list(c);
  });
  app.post('/api/v1/admin/changes', async (c) => {
    requireRole(c, 'OWNER');
    const data = await input(c, adminChange);
    const cmd = command(c);
    const result =
      data.action === 'staff.create' || data.action === 'staff.update' || data.action === 'staff.reset'
        ? await saveStaff(cmd, data, c.env)
        : await saveCatalog(cmd, data);
    return json(c, adminAck.parse(result));
  });
  app.get('/api/v1/admin/commands/:key', async (c) => {
    requireRole(c, 'OWNER');
    const key = uuid.safeParse(c.req.param('key'));
    if (!key.success) throw new ApiError('INVALID_INPUT', 400);
    const context = readScope(c);
    const row = await statement(
      c.get('db'),
      `SELECT cr.result_json FROM command_receipts cr
      JOIN audit_logs a ON a.location_id=cr.location_id AND a.actor_id=cr.actor_id AND a.command_id=cr.command_id
      WHERE cr.location_id=? AND cr.actor_id=? AND cr.command_id=? AND a.action LIKE 'admin.%'
      AND ${ownerSession}`,
      context.location,
      context.actor,
      key.data.toLowerCase(),
      ...scope(context),
    ).first<{ result_json: string }>();
    if (!row) throw new ApiError('NOT_FOUND', 404);
    return json(c, { state: 'COMMITTED', result: adminAck.parse(JSON.parse(row.result_json)) });
  });
}
