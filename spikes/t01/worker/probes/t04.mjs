import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const FOREGROUND_SAMPLES = 40;
const RECONNECT_SAMPLES = 10;
const TIMEOUT_MS = 10_000;

function listen(socket, type) {
  return once(socket, type, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then(([event]) => event);
}

async function receive(socket) {
  const message = await listen(socket, 'message');
  return { observedAt: performance.now(), frame: JSON.parse(message.data) };
}

function summarize(samples) {
  const sorted = samples.toSorted((left, right) => left - right);
  const round = (value) => Math.round(value * 1000) / 1000;
  return {
    count: sorted.length,
    p50Ms: round(sorted[Math.ceil(sorted.length * 0.50) - 1]),
    p95Ms: round(sorted[Math.ceil(sorted.length * 0.95) - 1]),
    maxMs: round(sorted.at(-1)),
  };
}

const certDirectory = await mkdtemp(join(tmpdir(), 'kanghan-t04-wss-'));
const defaultCAs = getCACertificates('default');
const sockets = new Set();
let worker;
try {
  const keyFile = join(certDirectory, 'key.pem');
  const certFile = join(certDirectory, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
    '-keyout', keyFile, '-out', certFile,
  ], { stdio: 'ignore' });
  const [httpsKey, httpsCert] = await Promise.all([
    readFile(keyFile, 'utf8'),
    readFile(certFile, 'utf8'),
  ]);
  setDefaultCACertificates([...defaultCAs, httpsCert]);
  worker = new Miniflare(await convertV4MiniflareOptions({
    modules: true,
    scriptPath: 'probes/t04-worker.mjs',
    compatibilityDate: '2026-12-06',
    host: '127.0.0.1',
    port: 0,
    https: true,
    httpsKey,
    httpsCert,
    durableObjects: { WSS_FIXTURE: 'T04SocketFixture' },
  }));
  const endpoint = new URL(await worker.ready);
  assert.equal(endpoint.protocol, 'https:');
  assert.equal(endpoint.hostname, '127.0.0.1');

  async function request(path, method = 'GET') {
    const result = await fetch(new URL(path, endpoint), {
      method,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!result.ok) {
      const detail = (await result.text()).trim().slice(0, 420);
      throw new Error(`${method} ${path} returned ${result.status}: ${detail}`);
    }
    return result.json();
  }

  async function connect(after) {
    const address = new URL('/realtime', endpoint);
    address.protocol = 'wss:';
    address.searchParams.set('after', String(after));
    const socket = new WebSocket(address);
    sockets.add(socket);
    socket.addEventListener('close', () => sockets.delete(socket), { once: true });
    return { socket, ...(await receive(socket)) };
  }

  const expected = [];
  let foreignPublished = 0;
  async function publish(scope) {
    const event = await request(`/fixture/${scope}`, 'POST');
    if (scope === 'shop') expected.push(event.id);
    else foreignPublished += 1;
    return event;
  }

  const seen = new Set();
  let cursor = 0;
  let duplicates = 0;
  function apply(frame) {
    const newIds = [];
    for (const item of frame.items) {
      assert.equal(item.location, 'demo-shop');
      if (seen.has(item.id)) {
        duplicates += 1;
        continue;
      }
      assert.ok(item.cursor > cursor, 'new event must advance the cursor');
      seen.add(item.id);
      newIds.push(item.id);
      cursor = item.cursor;
    }
    cursor = Math.max(cursor, frame.cursor);
    return newIds;
  }

  const initial = await publish('shop');
  await publish('resort');
  assert.deepEqual(apply(await request('/snapshot')), [initial.id]);
  const gap = await publish('shop');
  let connection = await connect(cursor);
  assert.deepEqual(apply(connection.frame), [gap.id]);

  const foreground = [];
  for (let index = 0; index < FOREGROUND_SAMPLES; index += 1) {
    const arrival = receive(connection.socket);
    const startedAt = performance.now();
    const [event, delivery] = await Promise.all([publish('shop'), arrival]);
    assert.deepEqual(apply(delivery.frame), [event.id]);
    foreground.push(delivery.observedAt - startedAt);
  }

  const reconnect = [];
  for (let index = 0; index < RECONNECT_SAMPLES; index += 1) {
    const closed = listen(connection.socket, 'close');
    await request('/fixture/disconnect', 'POST');
    assert.equal((await closed).code, 4001);

    const missed = [await publish('shop')];
    await publish('resort');
    missed.push(await publish('shop'));
    const checkpoint = cursor;
    const startedAt = performance.now();
    connection = await connect(checkpoint);
    assert.deepEqual(apply(connection.frame), missed.map(({ id }) => id));
    reconnect.push(connection.observedAt - startedAt);

    if (index === 0) {
      const retry = await connect(checkpoint);
      assert.deepEqual(retry.frame.items, missed);
      assert.deepEqual(apply(retry.frame), []);
      const retryClosed = listen(retry.socket, 'close');
      retry.socket.close();
      await retryClosed;
    }
  }

  const finalSnapshot = await request('/snapshot');
  assert.deepEqual([...seen], expected);
  assert.deepEqual(finalSnapshot.items.map(({ id }) => id), expected);
  assert.equal(cursor, finalSnapshot.cursor);
  assert.equal(duplicates, 2);

  console.log(JSON.stringify({
    environment: 'local Miniflare, synthetic events, verified TLS loopback',
    foregroundPublishToFrame: summarize(foreground),
    reconnectToReplayFrame: summarize(reconnect),
    snapshotGapRecovered: 1,
    forcedDisconnects: RECONNECT_SAMPLES,
    expectedShopEvents: expected.length,
    uniqueShopEvents: seen.size,
    duplicatesSuppressed: duplicates,
    foreignEventsPublished: foreignPublished,
    foreignEventsReceived: 0,
  }, null, 2));
} finally {
  for (const socket of sockets) socket.close();
  if (worker) await worker.dispose();
  setDefaultCACertificates(defaultCAs);
  await rm(certDirectory, { recursive: true, force: true });
}
