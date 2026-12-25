// Seed with an optional prior Worker before testing sessions, orders or the station queue.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setDefaultCACertificates } from 'node:tls';
import { createApi } from '../../../../apps/api/dist/local/mobile.mjs';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const orders = process.argv[2] === '--orders';
const stationTest = process.argv[2] === '--kitchen';
const inboxTest = process.argv[2] === '--inbox';
const checkoutTest = process.argv[2] === '--checkout';
const queueTest = process.argv[2] === '--queue';
const draftsTest = process.argv[2] === '--drafts';
const seedBundle = queueTest || draftsTest || orders || stationTest || inboxTest || checkoutTest ? process.argv[3] : process.argv[2];
const dir = await mkdtemp(join(tmpdir(), 'kanghan-mobile-'));
const state = join(dir, 'db');
const tables = [
  'tickets',
  'order_batches',
  'order_items',
  'production_units',
  'bills',
  'bill_allocations',
  'payment_entries',
  'command_receipts',
  'audit_logs',
  'outbox_events',
  'notifications',
  'push_delivery_jobs',
];
async function capture(db) {
  return (await db.batch(tables.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`)))).map(
    (r) => r.results,
  );
}
async function seed() {
  const api = await localApi({ bundle: seedBundle, state });
  try {
    const f = await notificationFixture(api, seedBundle ? '0016_payment_ledger.sql' : '9999');
    const order = await f.expect(
      f.submit([
        { productId: 'rice', quantity: 2 },
        { productId: 'drink', quantity: 1 },
      ]),
      201,
    );
    const path = `/tickets/${f.ticket.id}`;
    const bill = await f.expect(f.get(`${path}/bills`, f.owner));
    const ids = order.items.flatMap((item) => item.unitIds);
    const split = await f.expect(
      api.post(`${path}/split`, f.owner, {
        billId: bill.bills[0].billId,
        expectedVersion: 2,
        groups: [ids.slice(0, 2), ids.slice(2)],
      }),
    );
    await f.expect(
      api.post(`${path}/payments`, f.owner, {
        billId: split.bills[0].billId,
        expectedVersion: 3,
        tenders: [{ method: 'CASH', tenderedLak: 20000 }],
      }),
    );
    return { accounts: f.accounts, before: await capture(api.db) };
  } finally {
    await api.dispose();
  }
}
async function loopback() {
  const files = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      files[0],
      '-out',
      files[1],
    ],
    { stdio: 'ignore' },
  );
  const [key, cert] = await Promise.all(files.map((file) => readFile(file, 'utf8')));
  setDefaultCACertificates([cert]);
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return localApi({ state, realtime: inboxTest, tls: { key, cert, port } });
}
let api;
try {
  const { accounts, before } = await seed();
  api = await loopback();
  if(seedBundle) for(const migration of api.migrations.filter(m=>m>'0016_payment_ledger.sql')) await api.applyMigration(migration);
  const { db, endpoint } = api;
  const { origin } = endpoint;
  assert.equal(endpoint.protocol, 'https:');
  assert.equal(endpoint.hostname, '127.0.0.1');
  const call = (path, headers = {}, body) =>
    fetch(`${origin}/api/v1${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
    });
  const client = createApi(origin, async (url, init) => {
    const res = await fetch(url, init);
    assert.ok(!res.headers.has('set-cookie'));
    assert.match(res.headers.get('cache-control') ?? '', /no-store/);
    if (url.endsWith('/username') && res.ok) {
      const json = await res.clone().json();
      assert.deepEqual(Object.keys(json).sort(), ['data', 'requestId']);
      assert.deepEqual(json.data, { ok: true });
    }
    return res;
  });
  const login = (i) => client.login(accounts[i].username, accounts[i].password);
  const credentials = { username: accounts[0].username, password: accounts[0].password };
  const route = '/auth/sign-in/username';
  assert.equal((await call(route, { origin: 'https://elsewhere.test' }, credentials)).status, 403);
  await assert.rejects(() => client.login(credentials.username, randomUUID()), { code: 'invalid' });
  const browser = await call(route, {}, credentials);
  assert.equal(browser.status, 200);
  assert.ok(!browser.headers.has('set-auth-token'));
  const cookie = browser.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  assert.ok(cookie.includes('Secure-'));
  const [owner, staff, kitchen, bar] = await Promise.all(accounts.map((_, i) => login(i)));
  const headers = { Cookie: cookie };
  assert.equal((await call('/me', headers)).status, 200);
  for (const token of [staff.split('.')[0], `${staff}X`, 'not-signed']) {
    assert.equal((await call('/me', { ...headers, Authorization: `Bearer ${token}` })).status, 401);
  }
  assert.equal((await call('/me', { ...headers, 'X-Kanghan-Client': 'mobile' })).status, 401);
  console.log(
    'PASS: local TLS sign-in, cookie separation, wrong origin, invalid login, unsigned and tampered bearer rejected',
  );
  const me = await client.me(owner);
  assert.deepEqual(
    me.roles.map((r) => r.role),
    ['OWNER', 'STAFF'],
  );
  assert.equal(me.displayName, accounts[0].username);
  assert.equal(me.roles[0].locationName, 'Synthetic Shop');
  const all = await client.snapshot(owner, me.roles[0]);
  assert.equal(all.tickets.length, 1);
  assert.equal(all.units.length, 3);
  assert.equal((await client.snapshot(owner, me.roles[1])).units.length, 0);
  assert.equal((await client.snapshot(staff, me.roles[1])).tickets.length, 1);
  await assert.rejects(() => client.snapshot(staff, me.roles[0]), { code: 'denied' });
  await assert.rejects(() => client.snapshot(staff, { ...me.roles[1], locationId: 'other' }), {
    code: 'denied',
  });
  const chef = await client.me(kitchen);
  assert.equal(chef.stations[0].stationName, 'ຄົວ');
  const work = await client.snapshot(kitchen, chef.roles[0]);
  assert.equal(work.tickets.length, 0);
  assert.deepEqual(
    work.units.map((x) => x.stationId),
    ['kitchen', 'kitchen'],
  );
  const multi = await client.me(bar);
  assert.deepEqual(
    multi.roles.map((x) => x.locationId),
    ['other', 'restaurant'],
  );
  assert.equal((await client.snapshot(bar, multi.roles[0])).units.length, 0);
  assert.equal((await client.snapshot(bar, multi.roles[1])).units.length, 1);
  console.log('PASS: owner, staff and production, role narrowing, station routing and cross-location denial');
  if(queueTest) {
    assert.deepEqual(await capture(db),before);
    console.log(seedBundle ? 'PASS: T22 → T23 preserved all rows in 12 operational tables before queued orders' : 'PASS: T23 restart preserved existing operational rows');
    const { verifyQueue }=await import('./mobile-queue.mjs');
    await verifyQueue({dir,db,client,origin,staff,seedBundle});
    assert.deepEqual((await capture(db))[6],before[6]);
    console.log('PASS: existing payment ledger unchanged after queue recovery');
  } else if(draftsTest) {
    assert.deepEqual(await capture(db),before);
    console.log(seedBundle ? 'PASS: T21 → T22 preserved all rows in 12 operational tables before local drafts' : 'PASS: T22 restart preserved existing operational rows');
    const { verifyDrafts }=await import('./mobile-drafts.mjs');
    await verifyDrafts({dir,db,client,origin,staff});
    assert.deepEqual((await capture(db))[6],before[6]);
    console.log('PASS: existing payment ledger unchanged after draft recovery');
  } else if(checkoutTest) {
    assert.deepEqual(await capture(db), before);
    console.log(seedBundle
      ? 'PASS: T20 → T21 preserved all rows in 12 operational tables before settlement'
      : 'PASS: T21 restart preserved existing operational rows');
    const { verifyCheckout } = await import('./mobile-checkout.mjs');
    await verifyCheckout({db,client,origin,staff,kitchen,owner,me,chef,call});
    assert.deepEqual((await capture(db))[6][0], before[6][0]);
    console.log('PASS: original partial payment remains unchanged after settlement and refunds');
  } else if (inboxTest) {
    assert.deepEqual(await capture(db), before);
    console.log(seedBundle
      ? 'PASS: T19 → T20 preserved all rows in 12 operational tables before inbox writes'
      : 'PASS: T20 restart preserved existing operational rows');
    const { verifyInbox } = await import('./mobile-inbox.mjs');
    await verifyInbox({ db, client, origin, staff, kitchen, bar, owner, me, chef, multi, call });
    assert.deepEqual((await capture(db))[6], before[6]);
    console.log('PASS: the original payment ledger remains byte-for-byte unchanged after inbox activity');
  } else if (stationTest) {
    assert.deepEqual(await capture(db), before);
    console.log(
      seedBundle
        ? 'PASS: T18 → T19 preserved all rows in 12 operational tables before kitchen writes'
        : 'PASS: T19 restart preserved existing operational rows',
    );
    const { verifyKitchen } = await import('./mobile-kitchen.mjs');
    await verifyKitchen({ db, client, origin, staff, kitchen, bar, owner, me, chef, multi, call });
    assert.deepEqual((await capture(db))[6], before[6]);
    console.log('PASS: the original payment ledger remains byte-for-byte unchanged after kitchen work');
  } else if (orders) {
    assert.deepEqual(await capture(db), before);
    console.log(
      seedBundle
        ? 'PASS: T17 → T18 preserved all rows in 12 operational tables before mobile writes'
        : 'PASS: T18 restart preserved existing operational rows',
    );
    const { verifyOrdering } = await import('./mobile-orders.mjs');
    await verifyOrdering({ db, client, origin, staff, kitchen, owner, me, chef, call });
    assert.deepEqual((await capture(db))[6], before[6]);
    console.log('PASS: the original payment ledger remains byte-for-byte unchanged after new orders');
  } else {
    await db.prepare('UPDATE memberships SET active=0 WHERE user_id=?').bind(accounts[2].id).run();
    assert.deepEqual((await client.me(kitchen)).stations, []);
    assert.deepEqual((await client.me(kitchen)).roles, []);
    await assert.rejects(() => client.snapshot(kitchen, chef.roles[0]), { code: 'denied' });
    await client.logout(staff);
    await assert.rejects(() => client.me(staff), { code: 'expired' });
    await db.prepare('UPDATE session SET expires_at=1 WHERE user_id=?').bind(accounts[3].id).run();
    await assert.rejects(() => client.me(bar), { code: 'expired' });
    await client.logout(owner);
    await client.logout(kitchen);
    assert.equal((await call('/me', headers)).status, 200);
    assert.deepEqual(await capture(db), before);
    console.log('PASS: revoked membership, server sign-out, expiry and independent cookie session');
    console.log(
      `PASS: ${process.argv[2] ? 'T16 → T17' : 'T17 restart'} preserved all rows in 12 operational tables including split and partial cash payment`,
    );
    console.log(
      `EVIDENCE mobile ${JSON.stringify({
        accounts: accounts.length,
        locations: multi.roles.length,
        ownerUnits: all.units.length,
        kitchenUnits: work.units.length,
        tickets: all.tickets.length,
        unchangedTables: tables.length,
        ledgerRows: before[6].length,
      })}`,
    );
  }
} finally {
  await api?.dispose();
  await rm(dir, { recursive: true, force: true });
}
