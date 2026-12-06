import { Database } from 'bun:sqlite';
import { expect,test } from 'bun:test';
import { accountCacheFence,accountLocal } from './account-local';
import { command } from './command';
import { openOutbox } from './outbox';
import { openQueue } from './queue';
import type { QueueSql } from './queue';
import { openStaffReceipts } from './staff-credentials';

const origin='https://qa.example.test';
const otherOrigin='https://staging.example.test';
const a={userId:'first',locationId:'restaurant'},a2={...a,locationId:'resort'},b={...a,userId:'second'};
const id='00000000-0000-4000-8000-000000000001';
const sample=[{product:{id:'rice',name:'QA rice',priceLak:25000,available:1},quantity:1,note:'QA draft'}];

test('logout review spans own locations; removes downloaded data and blocks a late old write, retaining intents',async()=>{
  const db=new Database(':memory:');
  const sql:QueueSql={
    execAsync:async q=>{db.exec(q);},
    runAsync:async(q,...args)=>db.prepare(q).run(...args),
    getFirstAsync:async<T>(q:string,...args:(number|string)[])=>db.prepare(q).get(...args) as T|null,
  };
  try{
    const raw=await openQueue(sql,origin), foreign=await openQueue(sql,otherOrigin);
    const outbox=await openOutbox(sql,origin), receipts=await openStaffReceipts(sql,origin);
    const fence=accountCacheFence(), store=accountLocal(sql,origin,raw,fence);
    fence.activate(a.userId);
    const old=fence.stamp(a.userId);
    await store.writeCache(a,'tickets',{title:'first private'},old);
    await store.writeCache(a2,'tickets',{title:'first branch private'},old);
    await store.saveCursor(a2,98,old);
    await raw.writeCache(b,'tickets',{title:'second private'});
    await foreign.writeCache(a,'tickets',{title:'other server'});
    await raw.writeDraft(a2,id,sample);
    await foreign.writeDraft(a,id,sample);
    const ticket=command('/tickets',a2,crypto.randomUUID(),{clientTicketId:crypto.randomUUID(),position:'QA offline'});
    const legacy=command('/tickets',a,crypto.randomUUID(),{position:'QA legacy'});
    expect(await raw.prepare(legacy)).toBe(true);
    expect(await outbox.enqueue(ticket,Date.now())).toBe(true);
    expect(await receipts.prepare(a,crypto.randomUUID())).toBe(true);
    expect(await store.pendingAccount(a.userId)).toEqual({drafts:1,queued:2,receipts:1,unsaved:0});
    expect(await store.pendingAccount(b.userId)).toEqual({drafts:0,queued:0,receipts:0,unsaved:0});

    let release=()=>{};
    const delayed=fence.edit(()=>new Promise<void>(resolve=>{release=resolve;}));
    const late=store.writeCache(a,'tickets',{title:'must not return'},old);
    const lateCursor=store.saveCursor(a2,99,old);
    await Promise.resolve();
    fence.retire(a.userId);
    const purge=store.clearAccountCache(a.userId);
    expect(await store.readCache(a,'tickets',old)).toBeUndefined();
    release();
    await Promise.all([delayed,late,lateCursor,purge]);
    fence.activate(b.userId);
    const newer=fence.stamp(b.userId);
    expect(await store.readCache(b,'tickets',newer)).toMatchObject({value:{title:'second private'}});
    expect(await store.readCache(a,'tickets',newer)).toBeUndefined();
    expect(await raw.readCache(a,'tickets')).toBeUndefined();
    expect(await raw.readCache(a2,'tickets')).toBeUndefined();
    expect(await raw.readCursor(a2)).toBeUndefined();
    expect(await raw.readDraft(a2,id)).toEqual(sample);
    expect(await raw.read(a)).toEqual(legacy);
    expect(await outbox.pendingTickets(a2)).toHaveLength(1);
    expect(await receipts.read(a)).not.toBeNull();
    expect(await foreign.readCache(a,'tickets')).toMatchObject({value:{title:'other server'}});

    fence.activate(a.userId);
    const refreshed=fence.stamp(a.userId);
    await store.writeCache(a,'tickets',{title:'next session cache'},refreshed);
    await store.writeCache(a,'tickets',{title:'old session late'},old);
    expect(await store.readCache(a,'tickets',refreshed)).toMatchObject({value:{title:'next session cache'}});
  }finally{db.close();}
});

test('a failed draft write is included before logout instead of silently reporting no pending work',async()=>{
  const db=new Database(':memory:');
  const sql:QueueSql={
    execAsync:async q=>{db.exec(q);},
    runAsync:async(q,...args)=>db.prepare(q).run(...args),
    getFirstAsync:async<T>(q:string,...args:(number|string)[])=>db.prepare(q).get(...args) as T|null,
  };
  try{
    const raw=await openQueue(sql,origin);
    await openOutbox(sql,origin);await openStaffReceipts(sql,origin);
    const store=accountLocal(sql,origin,raw,accountCacheFence());
    await expect(raw.writeDraft(a,id,[{...sample[0],quantity:1000}])).rejects.toThrow('Invalid draft');
    expect(await store.pendingAccount(a.userId)).toEqual({drafts:0,queued:0,receipts:0,unsaved:1});
    expect(await store.pendingAccount(b.userId)).toEqual({drafts:0,queued:0,receipts:0,unsaved:0});
    await raw.writeDraft(a,id,sample);
    expect(await store.pendingAccount(a.userId)).toEqual({drafts:1,queued:0,receipts:0,unsaved:0});
  }finally{db.close();}
});
