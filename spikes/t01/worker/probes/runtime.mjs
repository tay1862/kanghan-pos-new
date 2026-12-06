import assert from 'node:assert/strict';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

export async function withLocalWorker(run) {
  const config = await convertV4MiniflareOptions({
    modules: true,
    scriptPath: 'dist/index.js',
    compatibilityDate: '2026-12-06',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: { DB: 'kanghan-synthetic-probe' },
  });
  const worker = new Miniflare(config);
  try { return await run(worker); }
  finally { await worker.dispose(); }
}

if (process.argv[1]?.endsWith('/runtime.mjs')) {
  await withLocalWorker(async (worker) => {
    for (const [path, expected] of [
      ['/health', { status: 'ok', scope: 'T01-local' }],
      ['/compat', { database: true, usernamePlugin: true }],
    ]) {
      const response = await worker.dispatchFetch('http://localhost' + path);
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.deepEqual(body, expected);
      console.log(response.status, path, JSON.stringify(body));
    }
  });
}
