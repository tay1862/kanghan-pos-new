import { Database } from 'bun:sqlite';
import { expect,test } from 'bun:test';
import { mkdtemp,rm } from 'node:fs/promises';
import { command } from './command';
import { openOutbox } from './outbox';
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
