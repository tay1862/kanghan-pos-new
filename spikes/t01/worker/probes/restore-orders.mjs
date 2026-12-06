import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir,readdir } from 'node:fs/promises';
import { dirname,join,relative } from 'node:path';
import { backup,DatabaseSync } from 'node:sqlite';

// Helpers for the isolated synthetic load fixture only. Never point this at another environment.
const tables=['tickets','order_batches','order_items','production_units','production_events','bills',
  'bill_allocations','command_receipts','audit_logs','outbox_events','notifications'];
const sortedRows=rows=>rows.map(row=>JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a],[b])=>a<b?-1:a>b?1:0)))).sort();
export async function serviceFingerprint(db){
  const result={};
  for(const table of tables){
    const {results}=await db.prepare(`SELECT * FROM ${table} WHERE location_id='restaurant'`).all();
    result[table]={count:results.length,digest:createHash('sha256').update(sortedRows(results).join('\n')).digest('hex')};
  }
  const base=await db.prepare("SELECT SUM(base_lak) AS amount FROM bill_allocations WHERE location_id='restaurant' AND active=1").first();
  const last=await db.prepare("SELECT MAX(created_at) AS at FROM outbox_events WHERE location_id='restaurant'").first();
  return {tables:result,subtotalLak:base.amount,lastEventAt:last.at};
}

export async function snapshotAndRestore(sourceRoot,targetRoot){
  const entries=await readdir(sourceRoot,{recursive:true,withFileTypes:true});
  const paths=entries.filter(e=>e.isFile()&&e.name.endsWith('.sqlite')).map(e=>join(e.parentPath,e.name));
  let found=false;
  const start=performance.now();
  for(const file of paths){
    const source=new DatabaseSync(file,{readOnly:true});
    try{
      const matches=source.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='order_batches'").get();
      if(!matches)continue;
      assert.equal(found,false,'multiple synthetic DBs');
      found=true;
      const rel=relative(sourceRoot,file);assert.ok(rel&&!rel.startsWith('..'));
      const target=join(targetRoot,rel);
      await mkdir(dirname(target),{recursive:true,mode:0o700});
      await backup(source,target);
      const clone=new DatabaseSync(target,{readOnly:true});
      try{
        assert.equal(clone.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
        assert.deepEqual(clone.prepare('PRAGMA foreign_key_check').all(),[]);
      }finally{clone.close();}
    }finally{source.close();}
  }
  assert.ok(found,'could not locate the generated synthetic SQLite database');
  return Math.round((performance.now()-start)*10)/10;
}
