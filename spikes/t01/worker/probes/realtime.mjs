import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import WebSocket from 'ws';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { socketGrant } from '../../../../packages/contracts/src/notifications.ts';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const dir = await mkdtemp(join(tmpdir(), 'kanghan-t14-'));
const sockets = new Set();
function listen(ws, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WSS ' + type + ' wait failed, socket state ' + ws.readyState)), 15000);
    const cleanup = () => { clearTimeout(timer); ws.removeEventListener('error', onError); };
    const onError = () => { cleanup(); reject(new Error('WSS transport error')); };
    ws.addEventListener('error', onError, { once: true });
    ws.addEventListener(type, event => { cleanup(); resolve(event); }, { once: true });
  });
}
async function hint(ws) {
  const event = await listen(ws, 'message');
  assert.equal(event.data, '{"type":"refresh"}');
  return performance.now();
}
const timings = [];
let api;
try {
  const files = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',files[0],'-out',files[1]], { stdio: 'ignore' });
  const [key, cert] = await Promise.all(files.map(file => readFile(file, 'utf8')));
  api = await localApi({ realtime: true, tls: { key, cert } });
  const address = new URL('/api/v1/realtime', api.endpoint);
  assert.equal(address.protocol, 'https:');
  assert.equal(address.hostname, '127.0.0.1');
  address.protocol = 'wss:';
  const { expect, sql, kitchen, kitchenId, staff, owner, submit, page, snapshot, inbox, read } = await notificationFixture(api);
  async function grant(actor = kitchen) {
    return socketGrant.parse(await expect(api.post('/realtime/grant', actor, {}), 201));
  }
  const protocols = g => [g.protocol, 'grant.' + g.grant];
  const handshake = (g, origin = 'http://localhost', search = '') =>
    api.dispatch('http://localhost/api/v1/realtime' + search, { headers: {
      origin, Upgrade: 'websocket', 'Sec-WebSocket-Protocol': protocols(g).join(', '),
    } });
  async function connect(g) {
    // Bound TLS teardown after the peer sends a close frame. A missing close frame
    // would report 1006 and cannot satisfy the authenticated 4003 check below.
    const ws = new WebSocket(address, protocols(g), { ca: cert, closeTimeout: 2000 });
    sockets.add(ws);
    ws.addEventListener('close', () => sockets.delete(ws), { once: true });
    await listen(ws, 'open');
    assert.equal(ws.protocol, 'kanghan.realtime.v1');
    return ws;
  }
  await expect(api.post('/realtime/grant', undefined, {}), 401);
  const old = await grant();
  const ticket = await grant();
  const data = await sql('SELECT digest FROM realtime_grants').all();
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].digest === ticket.grant, false);
  assert.equal((await handshake(old)).status, 401);
  assert.equal((await handshake(ticket, 'https://invalid.test')).status, 403);
  assert.equal((await handshake(ticket, 'http://localhost', '?session=bad')).status, 400);
  await sql('UPDATE realtime_grants SET expires_at=1').run();
  assert.equal((await handshake(ticket)).status, 401);
  console.log('PASS: short-lived hashed grants, replacement, expiry, invalid origins and URL credentials rejected');

  const opening = await grant();
  const ws = await connect(opening);
  await hint(ws);
  assert.equal((await handshake(opening)).status, 401);
  let cursor = (await snapshot(kitchen)).watermark;
  const seen = new Set();
  async function drain() {
    const incoming = [];
    for (;;) {
      const result = await page(kitchen, cursor, 2);
      assert.equal(result.resyncRequired, false);
      for (const event of result.events) {
        assert.ok(event.sequence > cursor && !seen.has(event.eventId));
        seen.add(event.eventId);
        incoming.push(event);
      }
      cursor = result.nextCursor;
      if (!result.hasMore) return incoming;
    }
  }
  for (let i = 0; i < 5; i++) {
    const receipt = hint(ws);
    const start = performance.now();
    await expect(submit(), 201);
    const end = await receipt;
    const changes = await drain();
    assert.deepEqual(changes.map(e => e.type), ['order.submitted']);
    timings.push(Math.round(end - start));
  }
  console.log('PASS: actual loopback WSS upgrade, one-use grant, five live refresh hints without business data, exact HTTP replay');
  const closed = listen(ws, 'close');
  ws.close(1000);
  await closed;

  const before = cursor;
  for (let i = 0; i < 5; i++) await expect(submit(), 201);
  const resumed = await connect(await grant());
  await hint(resumed);
  const missing = await drain();
  assert.equal(missing.length, 5);
  assert.deepEqual(await drain(), []);
  assert.equal(seen.size, 10);
  assert.equal((await inbox(kitchen)).unreadCount, 10);
  assert.equal((await inbox(staff)).unreadCount, 0);
  assert.equal((await inbox(owner)).unreadCount, 0);
  console.log('EVIDENCE WSS', JSON.stringify({ protocol:'wss', liveMs:timings, offlineFrom:before, resumedAt:cursor,
    recovered:missing.length, unique:seen.size, duplicates:0 }));
  console.log('PASS: after disconnect five orders recover over three windows with zero duplicates');

  const readHint = hint(resumed);
  await read(kitchen, missing[0].eventId);
  await readHint;
  console.log('PASS: read acknowledgement triggers a same-account count refresh');
  assert.equal((await snapshot(kitchen)).unreadCount, 9);
  const revokedAt = performance.now();
  const revoked = listen(resumed, 'message').then(frame => ({ data: frame.data, ms: performance.now() - revokedAt }));
  const close = listen(resumed, 'close');
  await sql("UPDATE memberships SET active=0 WHERE location_id='restaurant' AND user_id=?", kitchenId).run();
  await expect(submit(), 201);
  const [frame, ended] = await Promise.all([revoked, close]);
  assert.equal(frame.data, '{"type":"revoked"}');
  assert.equal(ended.code, 4003);
  assert.equal(ended.wasClean, true);
  assert.equal(resumed.readyState, WebSocket.CLOSED);
  console.log('EVIDENCE REVOKE', JSON.stringify({ revokedMs: Math.round(frame.ms), closeMs: Math.round(performance.now() - revokedAt),
    code: ended.code, exchangedCloseFrames: ended.wasClean }));
  await expect(api.post('/realtime/grant', kitchen, {}), 403);
  console.log('PASS: read hints synchronize counts and membership revocation terminates a live socket');
} finally {
  for (const ws of sockets) ws.close();
  await api?.dispose();
  await rm(dir, { recursive: true, force: true });
}
