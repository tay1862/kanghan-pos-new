// Use a local HTTPS Worker and disposable D1 data for browser layout and workflow checks.
// Seed with an optional prior Worker before testing sessions, orders or the station queue.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const dir = await mkdtemp(join(tmpdir(), 'kanghan-ui-'));
const state = join(dir, 'db');
const out = process.argv[2];
assert(out, 'Supply an output directory for screenshots.');
async function seed() {
  const api = await localApi({ state });
  try {
    const f = await notificationFixture(api);
    await f.expect(f.submit([{ productId: 'rice', quantity: 2 }]), 201);
    await api.db.batch([
      f.sql("UPDATE business_locations SET name='ສາຂາຫຼັກ' WHERE id='restaurant'"),
      f.sql(`INSERT INTO business_locations(id,organization_id,name)
        SELECT 'trial-clean',organization_id,'ສາຂາລອງໃຊ້' FROM business_locations WHERE id='restaurant'`),
      f.sql("INSERT INTO memberships(location_id,user_id) VALUES('trial-clean',?)", f.ownerId),
      f.sql("INSERT INTO user_roles(location_id,user_id,role) VALUES('trial-clean',?,'OWNER')", f.ownerId),
    ]);
    return f.accounts;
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
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return localApi({ state, realtime: true, tls: { key, cert, port } });
}
let api;
try {
  const accounts = await seed();
  api = await loopback();

  const { db, endpoint } = api;
  const { origin } = endpoint;
  assert.equal(endpoint.protocol, 'https:');
  assert.equal(endpoint.hostname, '127.0.0.1');
  const more = Array.from({ length: 26 }, (_, i) =>
    db
      .prepare(
        "INSERT INTO products(location_id,id,category_id,name,names_json,price_lak,primary_station_id) VALUES('restaurant',?,'food',?,?,?,'kitchen')",
      )
      .bind(
        'zz-plate' + i,
        'ຈານ ' + (i + 1),
        JSON.stringify({ en: 'Dish ' + (i + 1), th: 'อาหาร ' + (i + 1) }),
        18000 + i * 1000,
      ),
  );
  await db.batch(more);
  const html = join(dir, 'signed-ui.html');
  execFileSync(
    'bun',
    [new URL('../../../../apps/mobile/tests/build-web-ui-check.ts', import.meta.url).pathname, html],
    { stdio: 'inherit' },
  );
  const { spawn } = await import('node:child_process');
  const script = new URL('pilot-ui.py', import.meta.url).pathname;
  const child = spawn('python3', [script, html, out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((resolve, reject) => {
    child.on('exit', resolve);
    child.on('error', reject);
  });
  child.stdin.end(JSON.stringify([origin, await readFile(join(dir, 'cert.pem'), 'utf8'), accounts]));
  assert.equal(await done, 0);
} finally {
  await api?.dispose();
  await rm(dir, { recursive: true, force: true });
}
