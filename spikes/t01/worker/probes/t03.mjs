import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { withLocalWorker } from './runtime.mjs';

await withLocalWorker(async (worker) => {
  const db = await worker.getD1Database('DB');
  const statement = (query, ...values) => db.prepare(query).bind(...values);
  const one = async (query, ...values) => (await statement(query, ...values).first());
  const sql = await readFile(new URL('./t03-schema.sql', import.meta.url), 'utf8');
  await db.batch(sql.trim().split('\n-- statement\n').map((s) => db.prepare(s)));
  await db.batch([
    statement('INSERT INTO unit(site,id) VALUES (?,?),(?,?)','shop-test','meal','resort-test','meal'),
    statement('INSERT INTO bill(site,id,total) VALUES (?,?,?),(?,?,?)','shop-test','bill',100000,'resort-test','bill',200000),
  ]);

  const execute = async ({ site='shop-test', actor='worker-a', key, kind, target, expected=0, amount=0 }, fault=false) => {
    assert.ok(Number.isSafeInteger(amount) && amount >= 0);
    const hash = createHash('sha256').update(JSON.stringify([kind,target,expected,amount])).digest('hex');
    const load = () => one('SELECT hash,kind,target FROM command WHERE site=? AND actor=? AND key=?',site,actor,key);
    const replay = (prior) => {
      if (prior.hash !== hash) throw Error('changed_request');
      return { kind: prior.kind, target: prior.target };
    };
    const prior = await load();
    if (prior) return replay(prior);
    const batch = [statement('INSERT INTO command(site,actor,key,hash,kind,target,expected,amount) VALUES (?,?,?,?,?,?,?,?)',site,actor,key,hash,kind,target,expected,amount)];
    if (fault) batch.push(statement('INSERT INTO fault (allowed) VALUES (0)'));
    try { await db.batch(batch); }
    catch (err) {
      const existing = await load();
      if (existing) return replay(existing);
      throw err;
    }
    return replay(await load());
  };

  async function count(table) {
    if (!['audit','outbox','command','payment'].includes(table)) throw Error('unexpected table');
    return (await one('SELECT count(*) AS n FROM ' + table)).n;
  }
  async function counts(expected, payment) {
    for (const table of ['audit','outbox','command']) assert.equal(await count(table), expected, table);
    assert.equal(await count('payment'), payment);
  }
  const race = async (a,b) => {
    const results = await Promise.allSettled([execute(a),execute(b)]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(results.filter(x=>x.status==='rejected').length,1);
    return results[0].status==='fulfilled' ? a : b;
  };

  const winner = await race({kind:'START',target:'meal',key:'unit-start'}, {kind:'VOID',target:'meal',key:'unit-void',actor:'worker-b'});
  const unit = await one("SELECT state,version FROM unit WHERE site='shop-test'");
  assert.deepEqual(unit,{state:winner.kind==='START'?'PREPARING':'CANCELLED',version:1});
  assert.deepEqual(await one("SELECT state,version FROM unit WHERE site='resort-test'"),{state:'PENDING',version:0});
  await counts(1,0);
  console.log('PASS: concurrent START/VOID, one state transition; other site unchanged');

  const options = {kind:'PAY',target:'bill',amount:100000,actor:'owner-test'};
  const paid = await race({...options,key:'pay-a'},{...options,key:'pay-b'});
  await counts(2,1);
  assert.deepEqual(await one("SELECT received,version FROM bill WHERE site='shop-test'"),{received:100000,version:1});
  assert.deepEqual(await one("SELECT received,version FROM bill WHERE site='resort-test'"),{received:0,version:0});
  const replayResults = await Promise.all([execute(paid),execute(paid)]);
  assert.deepEqual(replayResults,[{kind:'PAY',target:'bill'},{kind:'PAY',target:'bill'}]);
  await assert.rejects(execute({...paid,amount:90000}),/changed_request/);
  await counts(2,1);
  console.log('PASS: concurrent payments cannot overpay; repeat deduplicated, changed body rejected');

  await assert.rejects(execute({kind:'START',target:'missing',key:'nothing'}),/unit_conflict/);
  await counts(2,1);
  await assert.rejects(execute({...options,key:'rollback',site:'resort-test'},true),/constraint/i);
  await counts(2,1);
  assert.deepEqual(await one("SELECT received,version FROM bill WHERE site='resort-test'"),{received:0,version:0});
  console.log('PASS: missing target has no side effects; injected failed statement rolled back all writes');
});
