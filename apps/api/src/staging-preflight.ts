import { z } from 'zod';

const dbId=z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const name=z.string().regex(/^kanghan-(?:[a-z0-9]+-)*staging(?:-[a-z0-9]+)*$/).max(63);
const staging=z.object({
  name,
  main:z.literal('src/app.ts'),
  compatibility_date:z.literal('2026-12-06'),
  compatibility_flags:z.tuple([z.literal('nodejs_compat')]),
  workers_dev:z.literal(true),
  preview_urls:z.literal(false),
  vars:z.object({BETTER_AUTH_URL:z.string(),PUSH_SEND_ENABLED:z.literal('false')}).strict(),
  d1_databases:z.tuple([z.object({
    binding:z.literal('DB'),database_name:name,database_id:dbId,migrations_dir:z.literal('migrations'),
  }).strict()]),
  durable_objects:z.object({bindings:z.tuple([z.object({
    name:z.literal('REALTIME'),class_name:z.literal('LocationRealtime'),
  }).strict()])}).strict(),
  migrations:z.tuple([z.object({tag:z.literal('realtime-v1'),new_sqlite_classes:z.tuple([
    z.literal('LocationRealtime'),
  ])}).strict()]),
}).strict();
const approved=z.object({origin:z.string(),databaseId:dbId,excludedIds:z.array(dbId)}).strict();
type Issue='STAGING_CONFIG_INVALID'|'APPROVAL_INVENTORY_INVALID'|'STAGING_ORIGIN_MISMATCH'|'STAGING_DB_MISMATCH'|'STAGING_DB_NOT_ISOLATED';

export function isStagingWorkerOrigin(raw:string,worker?:string){
  try{
    const url=new URL(raw),labels=url.hostname.split('.');
    return url.origin===raw&&url.protocol==='https:'&&!url.port&&labels.length===4&&name.safeParse(labels[0]).success&&
      (worker===undefined||labels[0]===worker)&&
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(labels[1])&&labels[2]==='workers'&&labels[3]==='dev';
  }catch{return false;}
}

/** Intentionally strict staging-only dry preflight. It never contacts the provider or returns IDs/secrets. */
export function verifyStaging(input:unknown,inventory:unknown):Issue[]{
  const config=staging.safeParse(input);
  if(!config.success)return ['STAGING_CONFIG_INVALID'];
  const expected=approved.safeParse(inventory);
  if(!expected.success)return ['APPROVAL_INVENTORY_INVALID'];
  const issues:Issue[]=[];
  const worker=config.data, approval=expected.data,id=worker.d1_databases[0].database_id;
  if(!isStagingWorkerOrigin(approval.origin,worker.name)||worker.vars.BETTER_AUTH_URL!==approval.origin)issues.push('STAGING_ORIGIN_MISMATCH');
  if(id!==approval.databaseId)issues.push('STAGING_DB_MISMATCH');
  if(approval.excludedIds.includes(id))issues.push('STAGING_DB_NOT_ISOLATED');
  return issues;
}
