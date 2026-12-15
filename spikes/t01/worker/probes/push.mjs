// Exercise the bundled delivery worker against local D1. No network transport is used.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { runPushBatch } from '../../../../apps/api/dist/local/dispatch.mjs';
import { deviceSaved, deviceRevoked } from '../../../../packages/contracts/src/notifications.ts';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const pushKey = randomBytes(32).toString('hex');
const api = await localApi({ pushKey });
try {
  const { expect, kitchen, staff, owner, kitchenId, submit, sql, inbox, read } = await notificationFixture(api);
  const { db, post, send } = api;
  const registration = { platform: 'android', locale: 'lo', installationId: randomUUID(), token: 'ExpoPushToken[' + randomUUID() + ']' };
  const register = (actor, patch = {}) => post('/devices', actor, { ...registration, ...patch });
  const revoke = (actor, id) => send('/api/v1/devices/' + id, { method: 'DELETE', cookie: actor });
  const saved = deviceSaved.parse(await expect(register(kitchen), 201));
  assert.deepEqual(await expect(register(kitchen), 201), saved);
  await expect(register(staff), 409, 'DEVICE_REGISTRATION_DENIED');
  await expect(register(staff, { token: 'invalid' }), 400, 'INVALID_INPUT');
  await expect(revoke(staff, saved.id), 404);
  const stored = await sql('SELECT * FROM push_devices').first();
  assert.equal(JSON.stringify(stored).includes(registration.token), false);
  assert.match(stored.token_cipher, /^v1\./);
  assert.equal(stored.token_digest.length, 64);
  assert.equal(stored.actor_id, kitchenId);
  console.log('PASS: device registration, encrypted token, repeated opt-in, conflicting account and unauthorized removal');

  const env = { DB: db, PUSH_TOKEN_KEY: pushKey, PUSH_SEND_ENABLED: 'true', EXPO_PUSH_ACCESS_TOKEN: randomUUID() };
  const providerId = randomUUID();
  const sent = [];
  let clock = Date.now();
  let reply = 'accepted';
  const transport = async (url, options) => {
    const body = JSON.parse(options.body);
    sent.push({ url, body });
    if (url.endsWith('/getReceipts')) return Response.json({ data: { [providerId]: { status: 'ok' } } });
    if (reply === 'retry') return new Response(null, { status: 429 });
    if (reply === 'gone') return Response.json({ data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }] });
    return Response.json({ data: [{ status: 'ok', id: providerId }] });
  };
  const tick = (patch = {}) => runPushBatch({ ...env, ...patch }, transport, () => clock);
  const job = async () => sql('SELECT * FROM push_delivery_jobs ORDER BY id DESC LIMIT 1').first();
  async function produce() {
    await expect(submit(), 201);
    const top = (await inbox(kitchen)).notifications[0];
    const latest = await job();
    assert.equal(top.id, latest.event_id);
    assert.equal(latest.state, 'QUEUED');
    clock = Math.max(Date.now(), latest.next_at);
    return top.id;
  }
  const firstId = await produce();
  await tick({ PUSH_SEND_ENABLED: 'false' });
  await tick({ EXPO_PUSH_ACCESS_TOKEN: undefined });
  assert.equal(sent.length, 0);
  await Promise.all([tick(), tick(), tick()]);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].url.endsWith('/send'));
  const message = sent[0].body[0];
  assert.deepEqual(message.data, { noticeId: firstId });
  assert.equal(message.collapseId, firstId);
  assert.equal(message.channelId, 'kitchen-orders');
  assert.ok(message.body.includes('ແຈ້ງເຕືອນ'));
  assert.equal(JSON.stringify(message).includes('ສວນ'), false);
  assert.equal(JSON.stringify(message).includes('private'), false);
  assert.equal((await job()).state, 'ACCEPTED');
  assert.equal((await job()).attempts, 1);
  clock = (await job()).next_at;
  await tick();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1].body.ids, [providerId]);
  assert.equal((await job()).state, 'PROVIDER_ACK');
  console.log('PASS: default off, one send across three concurrent dispatchers, minimal Lao message and separate provider receipt');

  await produce();
  reply = 'retry';
  await tick();
  const retry = await job();
  assert.equal(retry.state, 'QUEUED');
  assert.ok(retry.next_at > clock);
  await tick();
  assert.equal(sent.length, 3);
  for (let i = 0; i < 3; i++) {
    clock = (await job()).next_at;
    await tick();
  }
  assert.equal((await job()).attempts, 4);
  assert.equal((await job()).failure_code, 'retry-exhausted');
  assert.equal((await job()).state, 'DROPPED');
  const exhausted = sent.length;
  await produce();
  clock += 601000;
  await tick();
  assert.equal((await job()).state, 'DROPPED');
  assert.equal(sent.length, exhausted);
  console.log('PASS: simulated 429 uses bounded backoff, stops after four attempts and suppresses expired deliveries');

  const alreadyRead = await produce();
  await read(kitchen, alreadyRead);
  await tick();
  assert.equal((await job()).state, 'DROPPED');
  await produce();
  await sql('DELETE FROM station_assignments WHERE user_id=?', kitchenId).run();
  await tick();
  assert.equal((await job()).state, 'DROPPED');
  assert.equal(sent.length, exhausted);
  await sql("INSERT INTO station_assignments(location_id,user_id,station_id) VALUES('restaurant',?,'kitchen')", kitchenId).run();
  await produce();
  registration.token = 'ExpoPushToken[' + randomUUID() + ']';
  const changed = deviceSaved.parse(await expect(register(kitchen), 201));
  assert.equal(changed.version, 2);
  await tick();
  assert.equal(sent.length, exhausted);
  assert.equal((await job()).state, 'DROPPED');
  console.log('PASS: previously read notices, revoked station scope and old device versions are suppressed before send');

  await produce();
  reply = 'gone';
  await tick();
  assert.equal((await job()).failure_code, 'invalid-token');
  assert.equal((await sql('SELECT token_cipher FROM push_devices').first()).token_cipher, null);
  registration.token = 'ExpoPushToken[' + randomUUID() + ']';
  await expect(register(kitchen), 201);
  await produce();
  deviceRevoked.parse(await expect(revoke(owner, saved.id)));
  await tick();
  assert.equal((await job()).state, 'DROPPED');
  await expect(register(kitchen), 409, 'DEVICE_REGISTRATION_DENIED');
  assert.equal(sent.length, exhausted + 1);
  console.log('PASS: simulated invalid token is erased, Owner revocation blocks pending work and re-registration');

  registration.installationId = randomUUID();
  registration.token = 'ExpoPushToken[' + randomUUID() + ']';
  const fresh = await expect(register(kitchen, { platform: 'ios' }), 201);
  const jobCounts = async () => (await db.batch(['order_batches','outbox_events','notifications','push_delivery_jobs','command_receipts']
    .map(t => sql('SELECT COUNT(*) AS n FROM ' + t)))).map(r => r.results[0].n);
  const before = await jobCounts();
  await sql('CREATE TRIGGER qa_drop_job BEFORE INSERT ON push_delivery_jobs BEGIN SELECT RAISE(IGNORE); END').run();
  await expect(submit(), 503, 'DEPENDENCY_UNAVAILABLE');
  assert.deepEqual(await jobCounts(), before);
  await sql('DROP TRIGGER qa_drop_job').run();
  await produce();
  deviceRevoked.parse(await expect(revoke(kitchen, fresh.id)));
  assert.equal(await sql('SELECT id FROM push_delivery_jobs WHERE device_id=?', fresh.id).first(), null);
  await expect(register(kitchen), 201);
  await produce();
  const notices = (await inbox(kitchen)).notifications.length;
  assert.ok((await post('/auth/sign-out', kitchen, {})).ok);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM push_devices').first()).n, 0);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM push_delivery_jobs').first()).n, 0);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM notifications WHERE recipient_id=?', kitchenId).first()).n, notices);
  assert.deepEqual((await sql('PRAGMA foreign_key_check').all()).results, []);
  console.log('PASS: silent job omission rolls back the order, opt-out and sign-out clear pending deliveries while preserving inbox');
} finally {
  await api.dispose();
}
