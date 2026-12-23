import type { VenueRole } from '@kanghan/contracts';
import type { Db, SqlStatement, SqlValue } from './auth/config';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 503,
    readonly details?: Record<string, string | number>,
  ) {
    super(code);
  }
}

type Receipt = { request_hash: string; result_json: string };

export function statement(db: Db, sql: string, ...values: SqlValue[]) {
  const prepared = db.prepare(sql);
  return values.length ? prepared.bind(...values) : prepared;
}

export type Command = Readonly<{
  db: Db;
  location: string;
  actor: string;
  session: string;
  key: string;
  roles: readonly string[];
  requestId: string;
  time: string;
  now: number;
}>;
type CommandScope = Pick<Command, 'db' | 'location' | 'actor' | 'key'>;
const scope = (c: CommandScope) => [c.location, c.actor, c.key] as const;

export function guard(c: Pick<Command, 'db'>, predicate: string, ...values: SqlValue[]) {
  return statement(c.db, `INSERT INTO command_guard(assertion) SELECT 0 WHERE (${predicate}) IS NOT TRUE`, ...values);
}

export function readReceipt(c: CommandScope, excludeAdmin = false, allowBilling = true) {
  return statement(c.db, `SELECT request_hash,result_json FROM command_receipts cr
    WHERE cr.location_id=? AND cr.actor_id=? AND cr.command_id=?
    AND (?=0 OR NOT EXISTS(SELECT 1 FROM audit_logs a WHERE a.location_id=cr.location_id
      AND a.actor_id=cr.actor_id AND a.command_id=cr.command_id AND a.action LIKE 'admin.%'))
    AND (NOT EXISTS(SELECT 1 FROM audit_logs a WHERE a.location_id=cr.location_id
      AND a.actor_id=cr.actor_id AND a.command_id=cr.command_id AND a.action LIKE 'billing.%')
      OR (?=1 AND EXISTS(SELECT 1 FROM active_roles r WHERE r.location_id=cr.location_id
        AND r.user_id=cr.actor_id AND r.role='OWNER')))`, ...scope(c), Number(excludeAdmin), Number(allowBilling)).first<Receipt>();
}

export type CommandPlan = {
  writes: readonly SqlStatement[];
  // Optional dependent rows use immediate foreign keys to the command receipt.
  afterRecord?: readonly SqlStatement[];
  event: {
    action: string;
    eventType: string;
    entity: string;
    version: number;
    body: Record<string, unknown>;
    before?: Record<string, unknown>;
    auditAfter?: Record<string, unknown>;
    reason?: string;
  };
  result?: { sql: string; args: readonly SqlValue[] };
};

function record(c: Command, hash: string, event: CommandPlan['event'], resultSql='?',
  resultArgs: readonly SqlValue[] = [JSON.stringify(event.body)]) {
  const payload = JSON.stringify(event.body);
  const auditId = crypto.randomUUID();
  const eventId = crypto.randomUUID();
  return [
    statement(c.db, `INSERT INTO command_receipts(location_id,actor_id,command_id,request_hash,result_json,committed_at)
      VALUES(?,?,?,?,${resultSql},?)`, ...scope(c), hash, ...resultArgs, c.time),
    statement(c.db, `INSERT INTO audit_logs(id,location_id,actor_id,action,entity_id,request_id,command_id,created_at,before_json,after_json,reason)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`, auditId, c.location, c.actor, event.action, event.entity, c.requestId, c.key, c.time,
      event.before ? JSON.stringify(event.before) : null, JSON.stringify(event.auditAfter ?? event.body), event.reason ?? null),
    statement(c.db, `INSERT INTO outbox_events(id,location_id,event_type,entity_id,entity_version,correlation_id,payload_json,created_at,command_actor_id)
      VALUES(?,?,?,?,?,?,?,?,?)`, eventId, c.location, event.eventType, event.entity, event.version, c.key, payload, c.time, c.actor),
    guard(c, `EXISTS(SELECT 1 FROM audit_logs WHERE id=?) AND EXISTS(SELECT 1 FROM outbox_events WHERE id=?)`, auditId, eventId),
  ];
}

export async function commandHash(input: unknown) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input)));
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
}

export async function execute(
  c: Command,
  roles: readonly VenueRole[],
  input: unknown,
  buildPlan: () => Promise<CommandPlan>,
  conflict: () => Promise<ApiError>,
  options?: { receiptOnly?: boolean },
) {
  const hash = await commandHash(input);
  const replay = (receipt: Receipt) => {
    if (receipt.request_hash !== hash) throw new ApiError('IDEMPOTENCY_MISMATCH', 409);
    return JSON.parse(receipt.result_json) as unknown;
  };
  const prior = await readReceipt(c);
  const duplicate = (receipt: Receipt) => {
    if (options?.receiptOnly && receipt.request_hash === hash) throw new ApiError('RECEIPT_REQUIRED', 409);
    return replay(receipt);
  };
  if (prior) return duplicate(prior);
  try {
    const plan = await buildPlan();
    const writes = [
      ...plan.writes, ...record(c, hash, plan.event, plan.result?.sql, plan.result?.args),
      ...(plan.afterRecord ?? []),
    ];
    const activeSession = guard(c, `EXISTS (SELECT 1 FROM session s JOIN active_roles r ON r.user_id=s.user_id
        WHERE s.id=? AND s.user_id=? AND s.expires_at>? AND r.location_id=? AND r.role IN (${roles.map(() => '?').join(',')}))`,
      c.session, c.actor, Date.now(), c.location, ...roles);
    await c.db.batch([activeSession, ...writes]);
  } catch (error) {
    const winner = await readReceipt(c);
    if (winner) return duplicate(winner);
    if (error instanceof Error && error.message.includes('protected_order_bill')) throw new ApiError('BILL_PROTECTED', 409);
    if (error instanceof Error && error.message.includes('notification_incomplete')) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
    if (!(error instanceof ApiError) && error instanceof Error && /constraint/i.test(error.message)) throw await conflict();
    throw error;
  }
  const receipt = await readReceipt(c);
  if (!receipt) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
  return replay(receipt);
}
