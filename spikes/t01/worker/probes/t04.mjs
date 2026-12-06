import assert from 'node:assert/strict';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const mf = new Miniflare(await convertV4MiniflareOptions({
  modules: true, scriptPath: 'probes/t04-worker.mjs', compatibilityDate: '2026-12-06'
}));
async function readWindow(after, upTo) {
  const start = performance.now();
  const res = await mf.dispatchFetch('http://localhost/', { headers: { Upgrade: 'websocket' } });
  assert.equal(res.status, 101);
  const ws = res.webSocket;
  assert.ok(ws);
  ws.accept();
  try {
    const page = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('socket timeout')), 3000);
      ws.addEventListener('message', e => { clearTimeout(timeout); resolve(JSON.parse(e.data)); }, { once: true });
    });
    ws.send(JSON.stringify({after, upTo}));
    return { items: await page, elapsed: Math.round(performance.now()-start) };
  } finally { ws.close(); }
}
try {
  const first = await readWindow(0, 2);
  const cursor = first.items.at(-1).cursor;
  const resumed = await readWindow(cursor, 4);
  assert.deepEqual(first.items.map(x => x.id), ['event-1','event-2']);
  assert.deepEqual(resumed.items.map(x => x.id), ['event-4']);
  const retried = await readWindow(cursor, 4);
  const distinct = new Set([...first.items,...resumed.items,...retried.items].map(x => x.id));
  assert.equal(distinct.size, 3);
  console.log(JSON.stringify({firstMs:first.elapsed,reconnectMs:resumed.elapsed,dedupedEvents:distinct.size,scope:'local simulated reconnect only'}));
} finally { await mf.dispose(); }
