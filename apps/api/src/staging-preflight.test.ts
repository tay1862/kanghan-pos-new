import { expect,test } from 'bun:test';
import { verifyStaging } from './staging-preflight';

const database='24000000-0000-4000-8000-000000000001';
const other='24000000-0000-4000-8000-000000000002';
const origin='https://kanghan-api-staging.synthetic-account.workers.dev';
const inventory={origin,databaseId:database,excludedIds:[other]};
const config={
  name:'kanghan-api-staging',main:'src/app.ts',compatibility_date:'2026-12-06',
  compatibility_flags:['nodejs_compat'],workers_dev:true,preview_urls:false,
  vars:{BETTER_AUTH_URL:origin,PUSH_SEND_ENABLED:'false'},
  d1_databases:[{binding:'DB',database_name:'kanghan-pos-staging',database_id:database,migrations_dir:'migrations'}],
  durable_objects:{bindings:[{name:'REALTIME',class_name:'LocationRealtime'}]},
  migrations:[{tag:'realtime-v1',new_sqlite_classes:['LocationRealtime']}],
};
test('offline stage preflight uses one named staging worker, explicit approved origin and isolated DB',()=>{
  expect(verifyStaging(config,inventory)).toEqual([]);
  expect(verifyStaging(config,{...inventory,databaseId:other,excludedIds:[database]})).toEqual([
    'STAGING_DB_MISMATCH','STAGING_DB_NOT_ISOLATED',
  ]);
  expect(verifyStaging(config,{...inventory,origin:origin.replace('.workers.dev','.example.net')})).toEqual(['STAGING_ORIGIN_MISMATCH']);
  expect(verifyStaging(config,{...inventory,origin:`${origin}/`})).toEqual(['STAGING_ORIGIN_MISMATCH']);
  expect(verifyStaging(config,{...inventory,origin:'https://other-worker.synthetic-account.workers.dev'})).toEqual(['STAGING_ORIGIN_MISMATCH']);
  expect(verifyStaging(config,undefined)).toEqual(['APPROVAL_INVENTORY_INVALID']);
});
test('rejects secrets in config, embedded triggers or custom routes, remote preview bindings and send-on staging',()=>{
  for(const value of [
    {...config,triggers:{crons:['* * * * *']}}, {...config,routes:['shop.example.net/*']},
    {...config,preview_urls:true}, {...config,name:'kanghan-api-production'},
    {...config,vars:{...config.vars,BETTER_AUTH_SECRET:'not-a-secret'}},
    {...config,vars:{...config.vars,PUSH_SEND_ENABLED:'true'}},
    {...config,d1_databases:[{...config.d1_databases[0],preview_database_id:other}]},
    {...config,durable_objects:{bindings:[{...config.durable_objects.bindings[0],script_name:'other-worker'}]}},
  ])expect(verifyStaging(value,inventory)).toEqual(['STAGING_CONFIG_INVALID']);
});
