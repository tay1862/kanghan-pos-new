// Exercise the exported Expo web app and local Worker through one real HTTPS origin.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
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
  const tls = await loopbackTls(dir);
  const key = new X509Certificate(tls.cert).publicKey.export({ type: 'spki', format: 'der' });
  const certificatePin = createHash('sha256').update(key).digest('base64');
  api = await localApi({ state, assets, realtime: true, tls });
  const child = spawn('python3', [fileURLToPath(new URL('modifiers-web.py', import.meta.url))], {
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  const status = new Promise((resolve, reject) => {
    child.on('exit', resolve);
    child.on('error', reject);
  });
  child.stdin.end(JSON.stringify([api.endpoint.origin, accounts, certificatePin]));
  assert.equal(await status, 0);
  const counts = await api.db.prepare('SELECT COUNT(*) AS n FROM payment_entries').first('n');
  assert.equal(counts, 0, 'No recorded payment');
  const rows=await api.db.prepare('SELECT unit_price_lak,modifier_snapshot,note FROM order_items ORDER BY unit_price_lak').all();
  assert.deepEqual(rows.results.map(r=>r.unit_price_lak),[26000,30000]);
  assert.equal(rows.results[1].note,'ບໍ່ເຜັດ');
  assert.equal(JSON.parse(rows.results[0].modifier_snapshot)[0].optionName,'ແຈ່ວ');
  assert.equal(JSON.parse(rows.results[1].modifier_snapshot)[0].optionName,'ໄຂ່');
} finally {
  await api?.dispose();
  await rm(dir, { recursive: true, force: true });
}
