import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const work = await mkdtemp(join(tmpdir(), 'kanghan-restore-'));
const originalState = join(work, 'src');
const restoredState = join(work, 'restored');
let worker;
try {
  worker = await localApi({ state: originalState });
  const f = await notificationFixture(worker);
  const ticketPath = '/tickets/' + f.ticket.id;
  const { ticketVersion, items } = await f.expect(f.submit([{ productId: 'rice', quantity: 4 }]), 201);
  await f.expect(f.batch('START', items[0].unitIds, 1));
  await f.expect(f.batch('READY', items[0].unitIds, 2));
  const post = (path, body, key) => f.expect(worker.post(ticketPath + path, f.owner, body, key));
  const checkout = await post('/checkout', { expectedVersion: ticketVersion });
  const billId = checkout.bills[0].billId;
  const partial = {
    expectedVersion: checkout.version, billId, tenders: [{ method: 'CASH', tenderedLak: 20000 }],
  };
  const key = randomUUID();
  const payment = await post('/payments', partial, key);
  const remainder = await post('/payments', {
    expectedVersion: payment.version, billId,
    tenders: [
      { method: 'CASH', tenderedLak: 40000 },
      { method: 'TRANSFER', amountLak: 50000, reference: 'RESTORE-SALE', verifiedByOwner: true },
    ],
  });
  assert.deepEqual([payment.ticketDueLak, remainder.ticketDueLak, remainder.changeLak], [80000, 0, 10000]);
  const closed = await post('/close', { expectedVersion: remainder.version });
  const refund = await post('/refunds', {
    expectedVersion: closed.version, billId, reason: 'Synthetic restore scenario',
    reference: 'RESTORE-REFUND', verifiedByOwner: true,
  });
  assert.deepEqual([refund.cashLak, refund.transferLak, refund.amountLak], [50000, 50000, 100000]);
  const before = await f.expect(f.get(ticketPath, f.owner));
  const summary = await f.expect(f.get('/business-days/closing', f.owner));
  const reportPath = '/reports/sales?from=' + summary.current.date + '&to=' + summary.current.date;
  const report = await f.expect(f.get(reportPath, f.owner));
  assert.deepEqual(
    [summary.current.cashPaidLak, summary.current.cashRefundedLak, summary.current.expectedCashLak],
    [50000, 50000, 0],
  );
  await worker.dispose();
  worker = undefined;

  const sourcePaths = (await readdir(originalState, { recursive: true }))
    .filter(path => path.endsWith('.sqlite') && basename(path) !== 'metadata.sqlite');
  assert.equal(sourcePaths.length, 1, 'one isolated operational D1 file');
  for (const path of sourcePaths) {
    const destination = join(restoredState, path);
    await mkdir(dirname(destination), { recursive: true });
    const source = new DatabaseSync(join(originalState, path), { readOnly: true });
    try {
      await backup(source, destination);
    } finally {
      source.close();
    }
    const snapshot = new DatabaseSync(destination, { readOnly: true });
    try {
      assert.equal(snapshot.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.deepEqual(snapshot.prepare('PRAGMA foreign_key_check').all(), []);
    } finally {
      snapshot.close();
    }
  }

  worker = await localApi({ state: restoredState, financialWrites: null });
  const [owner, staff] = await Promise.all(f.accounts.slice(0, 2).map(worker.login));
  const get = async (path, cookie = owner) =>
    worker.check(await worker.send('/api/v1' + path, { cookie }), 200);
  assert.deepEqual(await get(ticketPath), before);
  assert.deepEqual(await get('/business-days/closing'), summary);
  assert.deepEqual(await get(reportPath), report);
  assert.equal((await get(ticketPath, staff)).creditReceipts, undefined);
  console.log('PASS restored independent D1 snapshot, integrity checks, tenders, drawer, original receipt and linked credit note match');

  const newPost = (path, body, status, code, idempotencyKey) =>
    worker.post(path, owner, body, idempotencyKey).then(response => worker.check(response, status, code));
  const staffPost = async (path, body) => worker.check(await worker.post(path, staff, body), 201);
  assert.deepEqual(await newPost(ticketPath + '/payments', partial, 200, undefined, key), payment);
  const opened = await staffPost('/tickets', { position: 'Restore test', clientTicketId: randomUUID() });
  const { catalogVersion } = await get('/products', staff);
  const sent = await staffPost('/tickets/' + opened.id + '/orders', {
    catalogVersion, items: [{ productId: 'rice', quantity: 1 }],
  });
  const base = '/tickets/' + opened.id;
  const locked = await newPost(base + '/checkout', { expectedVersion: sent.ticketVersion }, 200);
  const tender = {
    expectedVersion: locked.version, billId: locked.bills[0].billId,
    tenders: [{ method: 'CASH', tenderedLak: 25000 }],
  };
  const disabled = 'FINANCIAL_WRITES_DISABLED';
  await newPost(base + '/payments/preview', tender, 409, disabled);
  await newPost(base + '/payments', tender, 409, disabled);
  await newPost(base + '/close', { expectedVersion: locked.version }, 409, disabled);
  await newPost(ticketPath + '/refunds', { expectedVersion: refund.version, billId, reason: 'Synthetic pause' }, 409, disabled);
  assert.equal((await get(base + '/settlement')).dueLak, 25000);
  assert.equal(await worker.db.prepare('SELECT COUNT(*) AS n FROM payment_ledger').first('n'), 3);
  assert.equal(await worker.db.prepare('SELECT COUNT(*) AS n FROM sale_receipts').first('n'), 1);
  console.log('PASS unconfigured financial writes rejected while orders and committed-key replay remain available');
} finally {
  await worker?.dispose();
  await rm(work, { recursive: true, force: true });
}
