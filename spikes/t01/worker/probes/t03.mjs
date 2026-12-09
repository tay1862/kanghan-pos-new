import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { withLocalWorker } from './runtime.mjs';

await withLocalWorker(async (worker) => {
  const db = await worker.getD1Database('DB');
  function statement(query, ...values) {
    const prepared = db.prepare(query);
    return values.length ? prepared.bind(...values) : prepared;
  }

  const one = (query, ...values) => statement(query, ...values).first();
  const sql = await readFile(new URL('./t03-schema.sql', import.meta.url), 'utf8');
  await db.batch(sql.trim().split('\n-- statement\n').map((s) => db.prepare(s)));
  await db.batch([
    statement('INSERT INTO unit(site,id) VALUES (?,?),(?,?)', 'shop-test', 'meal', 'resort-test', 'meal'),
    statement('INSERT INTO bill(site,id,total) VALUES (?,?,?),(?,?,?)', 'shop-test', 'bill', 100_000, 'resort-test', 'bill', 200_000),
  ]);

  async function execute({
    site = 'shop-test', actor = 'worker-a', key, kind, target, expected = 0, amount = 0,
  }, fault = false) {
    assert.ok(Number.isSafeInteger(amount) && amount >= 0);
    const hash = createHash('sha256').update(JSON.stringify([kind, target, expected, amount])).digest('hex');
    const load = () => one(
      'SELECT hash,result_json FROM command WHERE site=? AND actor=? AND key=?', site, actor, key,
    );
    const replay = (prior) => {
      if (prior.hash !== hash) throw Error('changed_request');
      return JSON.parse(prior.result_json);
    };
    const prior = await load();
    if (prior) return replay(prior);

    const batch = [statement(
      'INSERT INTO command(site,actor,key,hash,kind,target,expected,amount) VALUES (?,?,?,?,?,?,?,?)',
      site, actor, key, hash, kind, target, expected, amount,
    )];
    if (fault) batch.push(statement('INSERT INTO fault (allowed) VALUES (0)'));
    try {
      await db.batch(batch);
    } catch (err) {
      const existing = await load();
      if (existing) return replay(existing);
      throw err;
    }

    const committed = await load();
    assert.ok(committed, 'a committed command has a receipt');
    return replay(committed);
  }

  async function snapshot() {
    const reads = [
      'SELECT * FROM unit ORDER BY site,id',
      'SELECT * FROM bill ORDER BY site,id',
      'SELECT * FROM command ORDER BY site,actor,key',
      'SELECT * FROM payment ORDER BY site,actor,key',
      'SELECT * FROM audit ORDER BY site,actor,key',
      'SELECT * FROM outbox ORDER BY sequence',
      'SELECT * FROM batch_probe ORDER BY id',
      'SELECT * FROM command_guard ORDER BY assertion',
      'SELECT * FROM fault ORDER BY allowed',
    ];
    const results = await db.batch(reads.map((query) => db.prepare(query)));
    return results.map(({ results: rows }) => rows);
  }

  async function counts(expected, payment) {
    for (const table of ['audit', 'outbox', 'command']) {
      assert.equal((await one('SELECT count(*) AS n FROM ' + table)).n, expected, table);
    }
    assert.equal((await one('SELECT count(*) AS n FROM payment')).n, payment);
  }

  async function race(commands, conflict) {
    const results = await Promise.allSettled(commands.map((command) => execute(command)));
    const succeeded = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    assert.equal(succeeded.length, 1);
    assert.equal(rejected.length, 1);
    assert.match(rejected[0].reason.message, conflict);
    return { command: commands[results.indexOf(succeeded[0])], receipt: succeeded[0].value };
  }

  // The unit exists at version 0. An UPDATE for version 1 matches nothing.
  const staleUpdate = () => statement(
    "UPDATE unit SET state='PREPARING',version=version+1 WHERE site=? AND id=? AND version=?",
    'shop-test', 'meal', 1,
  );
  const [miss] = await db.batch([
    staleUpdate(),
    statement('INSERT INTO batch_probe(id) VALUES (?)', 'unchecked-write'),
  ]);
  assert.equal(miss.meta.changes, 0);
  assert.deepEqual(await one('SELECT id FROM batch_probe'), { id: 'unchecked-write' });
  assert.deepEqual(await one("SELECT state,version FROM unit WHERE site='shop-test'"), { state: 'PENDING', version: 0 });
  const beforeGuardedMiss = await snapshot();

  await assert.rejects(db.batch([
    statement(
      'INSERT INTO command_guard(assertion) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM unit WHERE site=? AND id=? AND version=?)',
      'shop-test', 'meal', 1,
    ),
    staleUpdate(),
    statement('INSERT INTO batch_probe(id) VALUES (?)', 'guarded-write'),
  ]), /CHECK constraint failed/i);
  assert.deepEqual(await snapshot(), beforeGuardedMiss);
  console.log('PASS: an unguarded UPDATE had meta.changes=0 and the next write committed; a CHECK precondition aborted the guarded batch');

  const winner = await race([
    { kind: 'START', target: 'meal', key: 'unit-start' },
    { kind: 'VOID', target: 'meal', key: 'unit-void', actor: 'worker-b' },
  ], /unit_conflict/);
  const unit = await one("SELECT state,version FROM unit WHERE site='shop-test'");
  const state = winner.command.kind === 'START' ? 'PREPARING' : 'CANCELLED';
  assert.deepEqual(unit, { state, version: 1 });
  assert.deepEqual(winner.receipt, { kind: winner.command.kind, target: 'meal', state, version: 1 });
  assert.deepEqual(await one("SELECT state,version FROM unit WHERE site='resort-test'"), { state: 'PENDING', version: 0 });
  await counts(1, 0);
  console.log('PASS: concurrent START/VOID produced one versioned transition, receipt, audit row and outbox event');

  const options = { kind: 'PAY', target: 'bill', amount: 60_000, actor: 'owner-test' };
  const paid = await race([
    { ...options, key: 'pay-a' },
    { ...options, key: 'pay-b' },
  ], /bill_conflict/);
  assert.deepEqual(paid.receipt, {
    kind: 'PAY', target: 'bill', version: 1, appliedLak: 60_000, remainingLak: 40_000,
  });
  assert.deepEqual(await one("SELECT received,version FROM bill WHERE site='shop-test'"), { received: 60_000, version: 1 });
  await counts(2, 1);

  const beforeRejectedPayments = await snapshot();
  await assert.rejects(execute({ ...options, key: 'stale', expected: 0, amount: 1 }), /bill_conflict/);
  await assert.rejects(execute({ ...options, key: 'over-due', expected: 1, amount: 40_001 }), /bill_conflict/);
  assert.deepEqual(await snapshot(), beforeRejectedPayments);
  console.log('PASS: competing 60000 LAK payments left 40000 LAK due; stale version and a 40001 LAK payment left every row unchanged');

  const settle = { ...options, key: 'pay-remainder', expected: 1, amount: 40_000 };
  const settled = { kind: 'PAY', target: 'bill', version: 2, appliedLak: 40_000, remainingLak: 0 };
  assert.deepEqual(await Promise.all([execute(settle), execute(settle)]), [settled, settled]);
  const settledBill = { received: 100_000, version: 2 };
  assert.deepEqual(await one("SELECT received,version FROM bill WHERE site='shop-test'"), settledBill);
  assert.deepEqual(await one("SELECT sum(amount) AS total FROM payment WHERE site='shop-test'"), { total: 100_000 });
  assert.deepEqual(await one("SELECT received,version FROM bill WHERE site='resort-test'"), { received: 0, version: 0 });
  await counts(3, 2);
  const beforeReplay = await snapshot();
  assert.deepEqual(await execute(paid.command), paid.receipt);
  await assert.rejects(execute({ ...paid.command, amount: 59_999 }), /changed_request/);
  assert.deepEqual(await snapshot(), beforeReplay);
  console.log('PASS: same-key settlement committed once; the ledger reconciled to 100000 LAK and replay returned the original 40000 LAK balance');

  const beforeFailures = await snapshot();
  await assert.rejects(execute({ kind: 'START', target: 'missing', key: 'nothing' }), /unit_conflict/);
  assert.deepEqual(await snapshot(), beforeFailures);
  const otherLocation = { ...paid.command, site: 'resort-test' };
  await assert.rejects(execute(otherLocation, true), /CHECK constraint failed/i);
  assert.deepEqual(await snapshot(), beforeFailures);
  assert.deepEqual(await execute(otherLocation), {
    kind: 'PAY', target: 'bill', version: 1, appliedLak: 60_000, remainingLak: 140_000,
  });
  assert.deepEqual(await one("SELECT received,version FROM bill WHERE site='shop-test'"), settledBill);
  await counts(4, 3);
  console.log('PASS: missing target and injected late failure left every row unchanged; retry used the same key in a distinct location scope');
});
