import { Database } from 'bun:sqlite';
import { expect,test } from 'bun:test';
import { command } from './command';
import { openQueue } from './queue';
import type { QueueSql } from './queue';

test('SQLite durable command slot survives reopening, scopes reads and cannot overwrite uncertain work',async()=>{
  const dir=await import('node:fs/promises');
  const root=await dir.mkdtemp('/tmp/kanghan-queue-');
  const dbFile=`${root}/queue.sqlite`;
  let db=new Database(dbFile);
  const wrap=():QueueSql=>({
    execAsync:async sql=>{db.exec(sql);},
    runAsync:async (sql,...args)=>db.prepare(sql).run(...args),
    getFirstAsync:async <T>(sql:string,...args:(string|number)[])=>db.prepare(sql).get(...args) as T|null,
  });
  const scope={userId:'qas',locationId:'branch'};
  const a=command('/tickets',scope,'00000000-0000-4000-8000-000000000001',{position:'ໂຕະ 07'});
  const b=command('/tickets',scope,'00000000-0000-4000-8000-000000000002',{position:'ໂຕະ 08'});
  try{
    const first=await openQueue(wrap(),'https://qa.example.test');
    expect(await first.prepare(a)).toBe(true);
    expect(await first.prepare(b)).toBe(false);
    db.close();
    db=new Database(dbFile);
    const restored=await openQueue(wrap(),'https://qa.example.test');
    const otherOrigin=await openQueue(wrap(),'https://staging.example.test');
    expect(await restored.read(scope)).toEqual(a);
    expect(await restored.read({...scope,userId:'someone-else'})).toBeNull();
    expect(await restored.read({...scope,locationId:'other-branch'})).toBeNull();
    expect(await otherOrigin.read(scope)).toBeNull();
    expect(await restored.confirm(b)).toBe(false);
    expect(await restored.confirm(a)).toBe(true);
    expect(await restored.read(scope)).toBeNull();
    expect(await restored.prepare(b)).toBe(true);
  }finally{
    db.close();
    await dir.rm(root,{recursive:true,force:true});
  }
});
