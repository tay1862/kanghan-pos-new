import { Database } from 'bun:sqlite';
import { expect,test } from 'bun:test';
import { mkdtemp,rm } from 'node:fs/promises';
import { command } from './command';
import { Failure } from './api';
import type { Client } from './api';
import { openOutbox } from './outbox';
import { openQueue } from './queue';
import type { QueueSql } from './queue';

const key=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const scope={userId:'qa-staff',locationId:'qa-venue'};
const url='https://test.example.test';
function bridge(db:Database):QueueSql{
  return {execAsync:async s=>{db.exec(s);},runAsync:async (s,...a)=>db.prepare(s).run(...a),
    getFirstAsync:async <T>(s:string,...a:(string|number)[])=>db.prepare(s).get(...a) as T|null};
}

test('persistent offline outbox orders dependent work, fences expired leases, and isolates scope',async()=>{
  const root=await mkdtemp('/tmp/kanghan-outbox-');
  const path=`${root}/test.sqlite`;
  let db=new Database(path);
  const create=command('/tickets',scope,key(1),{clientTicketId:key(100),position:'ໂຕະ 1'});
  const append=command(`/tickets/${key(100)}/orders`,scope,key(2),{items:[{productId:'rice',quantity:2,note:'ບໍ່ເຜັດ'}]});
  const other=command('/tickets',scope,key(3),{clientTicketId:key(101),position:'ໂຕະ 2'});
  try{
    const first=await openOutbox(bridge(db),url);
    if(!first)throw new Error('Expected leased command');
    expect(await first.enqueue(append,0,create.key)).toBe(false);
    expect(await first.enqueue(create,0)).toBe(true);
    expect(await first.enqueue(append,0,create.key)).toBe(true);
    expect(await first.enqueue(other,0)).toBe(true);
    expect(await first.enqueue(append,1,create.key)).toBe(true);
    await expect(first.enqueue({...append,body:{items:[]}},1,create.key)).rejects.toThrow('payload mismatch');
    const initial=await first.claim(scope,0,key(200));
    if(!initial)throw new Error('Expected leased command');
    expect(initial).toEqual({job:create,attempt:1,lease:key(200)});
    expect(await first.claim({...scope,userId:'other'},0,key(201))).toBeNull();
    expect(await first.claim({...scope,locationId:'other'},0,key(201))).toBeNull();
    expect(await (await openOutbox(bridge(db),'https://other.example.test')).claim(scope,0,key(201))).toBeNull();
    const parallel=new Database(path);
    try{
      const second=await openOutbox(bridge(parallel),url);
      const independent=await second.claim(scope,0,key(201));
      if(!independent)throw new Error('Expected leased command');
      expect(independent?.job).toEqual(other);
      expect(await second.claim(scope,0,key(202))).toBeNull();
      expect(await second.finish(independent,{state:'committed',data:{}},1,0)).toBe(true);
    }finally{parallel.close();}
    db.close();db=new Database(path);
    const reopened=await openOutbox(bridge(db),url);
    const recovered=await reopened.claim(scope,45_000,key(203));
    if(!recovered)throw new Error('Expected leased command');
    expect(recovered).toEqual({job:create,attempt:2,lease:key(203)});
    expect(await reopened.finish(initial,{state:'committed',data:{}},45_000,0)).toBe(false);
    expect(await reopened.finish(recovered,{state:'committed',data:{}},45_001,0)).toBe(true);
    expect((await reopened.claim(scope,45_001,key(204)))?.job).toEqual(append);
  }finally{
    db.close();await rm(root,{recursive:true,force:true});
  }
});

test('offline outbox bounds retries and holds a conflict and its dependents for review',async()=>{
  const db=new Database(':memory:');
  try{
    const outbox=await openOutbox(bridge(db),url);
    const id=key(100);
    const create=command('/tickets',scope,key(1),{clientTicketId:id,position:'QA'});
    const append=command(`/tickets/${id}/orders`,scope,key(2),{catalogVersion:1});
    await expect(outbox.enqueue(command(`/tickets/${id}/move`,scope,key(9),{}),0)).rejects.toThrow('Not eligible');
    await expect(outbox.enqueue({...create,route:'/payments'},0)).rejects.toThrow('Not eligible');
    await outbox.enqueue(create,0);
    await outbox.enqueue(append,0,create.key);
    const first=await outbox.claim(scope,0,key(10));
    if(!first)throw new Error('Expected leased command');
    expect(await outbox.finish(first,{state:'uncertain'},0,0)).toBe(true);
    expect(await outbox.claim(scope,999,key(11))).toBeNull();
    const retry=await outbox.claim(scope,1000,key(11));
    if(!retry)throw new Error('Expected leased command');
    expect(retry?.attempt).toBe(2);
    expect(await outbox.finish(retry,{state:'blocked',code:'DAY_CLOSED'},1000,0)).toBe(true);
    expect(await outbox.claim(scope,100_000,key(12))).toBeNull();
    const another=command('/tickets',scope,key(3),{clientTicketId:key(103),position:'QA2'});
    await outbox.enqueue(another,1);
    for(let i=1;i<=8;i++){
      const now=i*120_000;
      const leased=await outbox.claim(scope,now,key(i+100));
      if(!leased)throw new Error('Expected leased command');
      expect(leased?.attempt).toBe(i);
      expect(await outbox.finish(leased,{state:'uncertain'},now,0)).toBe(true);
    }
    expect(await outbox.claim(scope,2_000_000,key(40))).toBeNull();
    expect(db.query('SELECT state FROM local_outbox_v1 ORDER BY seq').all()).toEqual([
      {state:'CONFLICT'},{state:'QUEUED'},{state:'FAILED'},
    ]);
  }finally{db.close();}
});

test('receipt clears only the exact draft revision; a newer edit or stale enqueue is preserved',async()=>{
  const db=new Database(':memory:');
  try{
    const local=await openQueue(bridge(db),url);
    const outbox=await openOutbox(bridge(db),url);
    const ticket=key(100);
    const old=[{product:{id:'rice',name:'ຂ້າວ',priceLak:15000,available:1},quantity:1,note:'old'}];
    const newer=[{...old[0],note:'new'}];
    await local.writeDraft(scope,ticket,old);
    const earlier=await local.readDraftSnapshot(scope,ticket);
    if(!earlier)throw new Error('Missing draft');
    const payload=(lines:typeof old)=>({items:lines.map(x=>({productId:x.product.id,quantity:x.quantity,note:x.note}))});
    const original=command(`/tickets/${ticket}/orders`,scope,key(1),payload(old));
    await expect(outbox.enqueue({...original,body:payload(newer)},0,undefined,earlier.revision)).rejects.toThrow('does not match');
    expect(await outbox.enqueue(original,0,undefined,earlier.revision)).toBe(true);
    const first=await outbox.claim(scope,0,key(10));
    if(!first)throw new Error('Missing claim');
    await local.writeDraft(scope,ticket,newer);
    const latest=await local.readDraftSnapshot(scope,ticket);
    if(!latest)throw new Error('Missing updated draft');
    expect(latest.revision).not.toBe(earlier.revision);
    expect(await outbox.finish(first,{state:'committed',data:{}},0,0)).toBe(true);
    expect(await local.readDraft(scope,ticket)).toEqual(newer);
    const second=command(`/tickets/${ticket}/orders`,scope,key(2),payload(newer));
    expect(await outbox.enqueue(second,1,undefined,earlier.revision)).toBe(false);
    expect(await outbox.enqueue(second,1,undefined,latest.revision)).toBe(true);
    const claim=await outbox.claim(scope,1,key(11));
    if(!claim)throw new Error('Missing claim');
    expect(await outbox.finish(claim,{state:'committed',data:{}},1,0)).toBe(true);
    expect(await local.readDraftSnapshot(scope,ticket)).toBeUndefined();
  }finally{db.close();}
});

test('outbox schema upgrade preserves an older pending command',async()=>{
  const db=new Database(':memory:');
  try{
    const old=await openOutbox(bridge(db),url);
    const queued=command('/tickets',scope,key(1),{clientTicketId:key(100),position:'QA'});
    await old.enqueue(queued,0);
    db.exec(`DROP TRIGGER local_outbox_draft_ack_v1;
      DROP TRIGGER local_outbox_recovered_draft_ack_v1;
      ALTER TABLE local_outbox_v1 DROP COLUMN draft_ticket;
      ALTER TABLE local_outbox_v1 DROP COLUMN draft_revision;`);
    const reopened=await openOutbox(bridge(db),url);
    expect((await reopened.claim(scope,0,key(10)))?.job).toEqual(queued);
  }finally{db.close();}
});

test('repeated process stops cannot exceed the maximum automatic attempts',async()=>{
  const db=new Database(':memory:');
  try{
    const store=await openOutbox(bridge(db),url);
    const queued=command('/tickets',scope,key(1),{clientTicketId:key(100),position:'QA'});
    await store.enqueue(queued,0);
    for(let attempt=1;attempt<=8;attempt++){
      expect((await store.claim(scope,(attempt-1)*45_000,key(attempt+10)))?.attempt).toBe(attempt);
    }
    expect(await store.claim(scope,360_000,key(40))).toBeNull();
    expect(db.query('SELECT state,error_code FROM local_outbox_v1').get()).toEqual({state:'FAILED',error_code:'UNCONFIRMED'});
  }finally{db.close();}
});

test('legacy and durable queues cannot both admit pending work for the same signed-in scope',async()=>{
  const db=new Database(':memory:');
  try{
    const legacy=await openQueue(bridge(db),url);
    const outbox=await openOutbox(bridge(db),url);
    const old=command('/tickets',scope,key(1),{clientTicketId:key(101),position:'QA1'});
    const next=command('/tickets',scope,key(2),{clientTicketId:key(102),position:'QA2'});
    expect(await legacy.prepare(old)).toBe(true);
    expect(await outbox.enqueue(next,0)).toBe(false);
    expect(await legacy.read(scope)).toEqual(old);
    expect(await legacy.confirm(old)).toBe(true);
    expect(await outbox.enqueue(next,0)).toBe(true);
    expect(await legacy.prepare(old)).toBe(false);
    expect(await legacy.prepare({...old,scope:{...scope,userId:'other'}})).toBe(true);
    const claim=await outbox.claim(scope,0,key(10));
    if(!claim)throw new Error('Missing claim');
    expect(await outbox.finish(claim,{state:'committed',data:{}},0,0)).toBe(true);
    expect(await legacy.prepare(old)).toBe(true);
  }finally{db.close();}
});

test('operator queue shows scoped orders and unlocks only known reviewable failures',async()=>{
  const db=new Database(':memory:');
  try{
    const legacy=await openQueue(bridge(db),url);
    const outbox=await openOutbox(bridge(db),url);
    const ticket=key(100);
    const product={id:'rice',name:'Rice',priceLak:15000,available:1};
    await legacy.writeDraft(scope,ticket,[{product,quantity:1,note:''}]);
    const draft=await legacy.readDraftSnapshot(scope,ticket);
    if(!draft)throw new Error('Missing draft');
    const order=command(`/tickets/${ticket}/orders`,scope,key(1),{items:[{productId:'rice',quantity:1,note:''}]});
    expect(await outbox.enqueue(order,0,undefined,draft.revision)).toBe(true);
    expect(await outbox.enqueue({...order,key:key(2)},0,undefined,draft.revision)).toBe(false);
    expect(await outbox.pendingOrders({...scope,userId:'other'})).toEqual([]);
    expect(await outbox.pendingOrders(scope)).toMatchObject([{key:order.key,ticket,state:'QUEUED'}]);
    const first=await outbox.claim(scope,0,key(10));
    if(!first)throw new Error('Missing claim');
    expect(await outbox.discardKnownOrderConflict(scope,order.key)).toBe(false);
    expect(await outbox.finish(first,{state:'blocked',code:'PRICE_CHANGED'},0,0)).toBe(true);
    expect(await outbox.discardKnownOrderConflict(scope,order.key)).toBe(true);
    expect(await outbox.pendingOrders(scope)).toEqual([]);
    expect(await legacy.readDraft(scope,ticket)).toEqual(draft.lines);
    const next={...order,key:key(2)};
    expect(await outbox.enqueue(next,1,undefined,draft.revision)).toBe(true);
    const second=await outbox.claim(scope,1,key(11));
    if(!second)throw new Error('Missing claim');
    expect(await outbox.finish(second,{state:'blocked',code:'IDEMPOTENCY_MISMATCH'},1,0)).toBe(true);
    expect(await outbox.discardKnownOrderConflict(scope,next.key)).toBe(false);
  }finally{db.close();}
});

test('held order recovery only reads the original scoped receipt and preserves uncertain drafts',async()=>{
  const db=new Database(':memory:');
  try{
    const legacy=await openQueue(bridge(db),url),outbox=await openOutbox(bridge(db),url);
    const ticket=key(100),order=command(`/tickets/${ticket}/orders`,scope,key(1),{items:[{productId:'rice',quantity:1,note:''}]});
    await legacy.writeDraft(scope,ticket,[{product:{id:'rice',name:'Rice',priceLak:15000,available:1},quantity:1,note:''}]);
    const draft=await legacy.readDraftSnapshot(scope,ticket);
    if(!draft)throw new Error('Missing draft');
    expect(await outbox.enqueue(order,0,undefined,draft.revision)).toBe(true);
    const claim=await outbox.claim(scope,0,key(10));
    if(!claim)throw new Error('Missing claim');
    await outbox.finish(claim,{state:'quarantined',code:'FORBIDDEN'},0,0);
    let reads=0, found=false;
    const api={read:async (route,method,options)=>{
      reads++;
      expect([route,method,options]).toEqual([`/commands/${order.key}`,'GET',{loc:scope.locationId,userId:scope.userId}]);
      if(!found)throw new Failure('NOT_FOUND');
      return {state:'COMMITTED',result:{accepted:true}};
    }} as Pick<Client,'read'>;
    expect(await outbox.recoverHeldOrder({...scope,userId:'another'},order.key,api,()=>1)).toEqual({state:'not-held'});
    expect(reads).toBe(0);
    expect(await outbox.recoverHeldOrder(scope,order.key,api,()=>1)).toEqual({state:'unconfirmed'});
    expect(await legacy.readDraft(scope,ticket)).toEqual(draft.lines);
    found=true;
    expect(await outbox.recoverHeldOrder(scope,order.key,api,()=>2)).toEqual({state:'accepted',route:order.route});
    expect(await outbox.pendingOrders(scope)).toEqual([]);
    expect(await legacy.readDraft(scope,ticket)).toEqual([]);
    expect(reads).toBe(2);
  }finally{db.close();}
});
