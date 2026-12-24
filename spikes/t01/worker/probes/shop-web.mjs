// Exercise the exported Expo web app and local Worker through one real HTTPS origin.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localApi, loopbackTls } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const dir = await mkdtemp(join(tmpdir(), 'kanghan-web-'));
const state = join(dir, 'db');
let api;
try {
  api = await localApi({ state });
  const { accounts } = await notificationFixture(api);
  await api.dispose();
  api = undefined;
  const assets = fileURLToPath(new URL('../../../../apps/mobile/dist-web/', import.meta.url));
  api = await localApi({ state, assets, realtime: true, tls: await loopbackTls(dir) });
  const child = spawn('python3', [fileURLToPath(new URL('shop-web.py', import.meta.url))], {
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  const status = new Promise((resolve, reject) => {
    child.on('exit', resolve);
    child.on('error', reject);
  });
  child.stdin.end(JSON.stringify([api.endpoint.origin, accounts]));
  assert.equal(await status, 0);
  const counts = await api.db.prepare('SELECT COUNT(*) AS n FROM payment_entries').first('n');
  assert.equal(counts, 1, 'One recorded payment');
} finally {
  await api?.dispose();
  await rm(dir, { recursive: true, force: true });
}
