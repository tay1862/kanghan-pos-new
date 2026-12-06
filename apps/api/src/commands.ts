import type {Db,SqlStatement,SqlValue} from './auth/config';

export class ApiError extends Error {
  constructor(readonly code: string, readonly status: 400|401|403|404|409|422|503) { super(code); }
}
type Receipt = { request_hash:string; result_json:string };

export function statement(db:Db, sql:string, ...values:SqlValue[]) {
  const prepared=db.prepare(sql);
  return values.length ? prepared.bind(...values) : prepared;
}
export type Command = Readonly<{
  db:Db; location:string; actor:string; session:string; key:string; requestId:string; time:string; now:number;
}>;
const scope = (c:Command) => [c.location,c.actor,c.key] as const;
export function guard(c:Command, predicate:string, ...values:SqlValue[]) {
  return statement(c.db,`INSERT INTO command_guard(assertion) SELECT 0 WHERE NOT (${predicate})`,...values);
}
const getReceipt = (c:Command) => statement(c.db,
  'SELECT request_hash,result_json FROM command_receipts WHERE location_id=? AND actor_id=? AND command_id=?',...scope(c)).first<Receipt>();

export type EventPlan = {
  action:string; eventType:string; entity:string; version:number; body:Record<string,unknown>; before?:Record<string,unknown>; reason?:string; payload?:Record<string,unknown>;
};

export function record(c:Command, hash:string, e:EventPlan, resultSql='?', resultArgs:SqlValue[]=[JSON.stringify(e.body)]) {
  return [
    statement(c.db,`INSERT INTO command_receipts VALUES (?,?,?,?,${resultSql},?)`,...scope(c),hash,...resultArgs,c.time),
    statement(c.db,`INSERT INTO audit_logs(id,location_id,actor_id,action,entity_id,request_id,command_id,created_at,before_json,after_json,reason)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(),c.location,c.actor,e.action,e.entity,c.requestId,c.key,c.time,e.before ? JSON.stringify(e.before) : null,JSON.stringify(e.body),e.reason??null),
    statement(c.db,`INSERT INTO outbox_events(id,location_id,event_type,entity_id,entity_version,correlation_id,payload_json,created_at)
      VALUES(?,?,?,?,?,?,?,?)`,crypto.randomUUID(),c.location,e.eventType,e.entity,e.version,c.key,JSON.stringify(e.payload??e.body),c.time),
  ];
}
export async function execute(c:Command, roles:readonly ('OWNER'|'STAFF'|'PRODUCTION')[], input:unknown,
  plan:(hash:string)=>Promise<SqlStatement[]>, conflict:()=>Promise<ApiError>) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(input)));
  const hash=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
  const replay=(receipt:Receipt)=>{
    if (receipt.request_hash!==hash) throw new ApiError('IDEMPOTENCY_MISMATCH',409);
    return JSON.parse(receipt.result_json) as unknown;
  };
  const prior=await getReceipt(c);
  if (prior) return replay(prior);
  try {
    const writes=await plan(hash);
    await c.db.batch([
      guard(c,`EXISTS (SELECT 1 FROM session s JOIN active_roles r ON r.user_id=s.user_id
        WHERE s.id=? AND s.user_id=? AND s.expires_at>? AND r.location_id=? AND r.role IN (${roles.map(()=>'?').join(',')}))`,
        c.session,c.actor,Date.now(),c.location,...roles),
      ...writes,
    ]);
  } catch (err) {
    const winner=await getReceipt(c);
    if (winner) return replay(winner);
    if (!(err instanceof ApiError) && err instanceof Error && /constraint/i.test(err.message)) throw await conflict();
    throw err;
  }
  const receipt=await getReceipt(c);
  if (!receipt) throw new ApiError('DEPENDENCY_UNAVAILABLE',503);
  return replay(receipt);
}
