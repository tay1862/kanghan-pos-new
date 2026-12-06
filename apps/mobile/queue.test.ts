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


test('SQLite sync cursor survives reopen, can resync backward, and isolates each scope',async()=>{
  const dir=await import('node:fs/promises');
  const root=await dir.mkdtemp('/tmp/kanghan-sync-');
  const file=`${root}/sync.sqlite`;
  let db=new Database(file);
  const sql:QueueSql={
    execAsync:async statement=>{db.exec(statement);},
    runAsync:async (statement,...args)=>db.prepare(statement).run(...args),
    getFirstAsync:async <T>(statement:string,...args:(string|number)[])=>db.prepare(statement).get(...args) as T|null,
  };
  const scope={userId:'qa-actor',locationId:'qa-site'};
  try{
    const first=await openQueue(sql,'https://qa.example.test');
    expect(await first.readCursor(scope)).toBeUndefined();
    await first.saveCursor(scope,42);
    db.close();db=new Database(file);
    const restored=await openQueue(sql,'https://qa.example.test');
    expect(await restored.readCursor(scope)).toBe(42);
    expect(await restored.readCursor({...scope,userId:'other'})).toBeUndefined();
    expect(await restored.readCursor({...scope,locationId:'other'})).toBeUndefined();
    expect(await (await openQueue(sql,'https://other.example.test')).readCursor(scope)).toBeUndefined();
    await expect(restored.saveCursor(scope,-1)).rejects.toThrow();
    await restored.saveCursor(scope,8);
    expect(await restored.readCursor(scope)).toBe(8);
  }finally{
    db.close();
    await dir.rm(root,{recursive:true,force:true});
  }
});

test('SQLite drafts and cached reads reopen by account/location/origin, and only matching order ACK clears a draft',async()=>{
  const fs=await import('node:fs/promises');
  const root=await fs.mkdtemp('/tmp/kanghan-drafts-');
  const file=`${root}/drafts.sqlite`;
  let db=new Database(file);
  const sql:QueueSql={
    execAsync:async statement=>{db.exec(statement);},
    runAsync:async (statement,...args)=>db.prepare(statement).run(...args),
    getFirstAsync:async <T>(statement:string,...args:(string|number)[])=>db.prepare(statement).get(...args) as T|null,
  };
  const origin='https://qa.example.test';
  const scope={userId:'qa-actor',locationId:'qa-site'};
  const ticket='00000000-0000-4000-8000-000000000001',otherTicket='00000000-0000-4000-8000-000000000002';
  const product={id:'qa-rice',name:'ເຂົ້າຜັດ',priceLak:50000,available:1};
  const draft=[{product,quantity:1,note:'ບໍ່ເຜັດ'}];
  const order=command(`/tickets/${ticket}/orders`,scope,'00000000-0000-4000-8000-000000000003',{items:[{productId:product.id,quantity:1,note:draft[0].note}]});
  try{
    const first=await openQueue(sql,origin);
    const old=first.writeDraft(scope,ticket,[{...draft[0],note:'older'}]);
    const current=first.writeDraft(scope,ticket,draft);
    await Promise.all([old,current,first.writeDraft(scope,otherTicket,draft)]);
    await first.writeCache(scope,'catalog',{products:[product],catalogVersion:1});
    await first.prepare(order);
    db.close();db=new Database(file);
    const restored=await openQueue(sql,origin);
    expect(await restored.readDraft(scope,ticket)).toEqual(draft);
    expect(await restored.readCache(scope,'catalog')).toMatchObject({value:{products:[product]},savedAt:expect.any(Number)});
    expect(await restored.readCache(scope,'different query')).toBeUndefined();
    db.exec('UPDATE local_read_cache_v1 SET saved_at=1');
    expect(await restored.readCache(scope,'catalog')).toBeUndefined();
    await restored.writeCache(scope,'catalog',[product]);
    for(const other of [{...scope,userId:'other'},{...scope,locationId:'other'}]){
      expect(await restored.readDraft(other,ticket)).toEqual([]);
      expect(await restored.readCache(other,'catalog')).toBeUndefined();
    }
    const otherOrigin=await openQueue(sql,'https://other.example.test');
    expect(await otherOrigin.readDraft(scope,ticket)).toEqual([]);
    expect(await otherOrigin.readCache(scope,'catalog')).toBeUndefined();
    await restored.confirmCommitted({...order,key:otherTicket});
    expect(await restored.readDraft(scope,ticket)).toEqual(draft);
    expect(await restored.read(scope)).toEqual(order);
    await restored.confirm(order); // a known rejection drops the command, not the draft
    expect(await restored.readDraft(scope,ticket)).toEqual(draft);
    await restored.prepare(order);
    await restored.confirmCommitted(order);
    expect(await restored.read(scope)).toBeNull();
    expect(await restored.readDraft(scope,ticket)).toEqual([]);
    expect(await restored.readDraft(scope,otherTicket)).toEqual(draft);
  }finally{
    db.close();
    await fs.rm(root,{recursive:true,force:true});
  }
});
