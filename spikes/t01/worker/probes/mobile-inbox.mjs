import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createApi } from '../../../../apps/api/dist/local/mobile.mjs';

async function until(check, reason) {
  for (let i = 0; i < 220; i++) {
    if (check()) return;
    await delay(50);
  }
  throw new Error(reason);
}

export async function verifyInbox({ db, client, origin, staff, kitchen, bar, owner, me, chef, multi, call }) {
  const waiter = await client.me(staff);
  const front = client.inbox(staff, waiter.roles[0], waiter.userId);
  const manager = client.inbox(owner, me.roles[0], me.userId);
  const restricted = client.inbox(owner, me.roles[1], me.userId);
  const cook = client.inbox(kitchen, chef.roles[0], chef.userId);
  const drinks = client.inbox(bar, multi.roles[1], multi.userId);
  const outside = client.inbox(bar, multi.roles[0], multi.userId);
  const seed = (await cook.page(true)).notifications[0];
  assert.equal(seed.type, 'order.submitted');
  const context = await cook.detail(seed);
  assert.equal(context.tickets[0].ticketId, null);
  assert.deepEqual(context.tickets[0].stationNames, ['ຄົວ']);
  assert.equal((await drinks.detail(seed)).tickets[0].stationNames.length, 1);
  assert.equal((await manager.page(false)).unreadCount, 0);
  assert.equal((await front.page(false)).unreadCount, 0);
  await assert.rejects(() => outside.read(seed), { code: 'NOT_FOUND' });
  await assert.rejects(() => front.detail(seed), { code: 'NOT_FOUND' });
  await assert.rejects(() => client.inbox(staff, me.roles[0], waiter.userId).page(false), { code: 'denied' });
  const ack = await cook.read(seed);
  assert.deepEqual(await cook.read(seed), ack);
  assert.equal((await cook.page(true)).notifications.length, 0);
  assert.equal((await drinks.page(true)).unreadCount, 1);
  console.log('PASS: station-only details, account read receipt, role and location restrictions');

  const station = client.kitchen(kitchen, chef.roles[0]);
  const order = client.orders(staff, waiter.roles[0]);
  const change = async (action) => {
    const rows = (await station.tasks('kitchen', {})).units;
    assert.equal(rows.length, 2);
    const body = {
      kind: 'move',
      stationId: 'kitchen',
      ticketId: rows[0].ticketId,
      action,
      units: rows.map((u) => ({ id: u.id, expectedVersion: u.version })),
    };
    const key = randomUUID();
    await station.commit(body, key);
    await station.commit(body, key);
  };
  let checkpoint;
  const saved = [];
  const paths = [];
  const connected = [];
  const received = [];
  let revoked = false;
  const api = createApi(
    origin,
    (url, init) => {
      paths.push(new URL(url).pathname.replace('/api/v1', '') + new URL(url).search);
      return fetch(url, init);
    },
    12000,
    {
      scoped(base, user, active) {
        assert.equal(base, origin);
        assert.equal(user, waiter.userId);
        assert.deepEqual(active, waiter.roles[0]);
        return {
          async restore() {
            return checkpoint;
          },
          async save(n) {
            checkpoint = n;
            saved.push(n);
          },
        };
      },
    },
  );
  const start = () =>
    api.inbox(staff, waiter.roles[0], waiter.userId).watch({
      connected: (ok) => connected.push(ok),
      revoked: () => {
        revoked = true;
      },
      publish: (feed) => {
        received.push(feed);
      },
    });
  let stream = start();
  try {
    await until(
      () => connected.includes(true) && saved.length,
      'Live TLS connection or first snapshot missing',
    );
    await stream.refresh();
    await change('START');
    await until(
      () => received.some((f) => f.events.some((e) => e.type === 'production.started')),
      'No Start hint',
    );
    await change('READY');
    await until(() => received.some((f) => f.inbox.unreadCount === 1), 'No Ready hint');
    const latest = received.find((f) => f.inbox.unreadCount === 1);
    assert.equal(latest.inbox.notifications.length, 1);
    const ready = latest.inbox.notifications[0];
    assert.equal(ready.type, 'production.ready');
    assert.equal(latest.snapshot.units.length, 0);
    assert.equal((await front.detail(ready)).tickets[0].ticketNo, 1);
    assert.deepEqual((await drinks.detail(ready)).tickets, []);
    assert.equal((await cook.detail(ready)).tickets[0].ticketId, null);
    assert.equal((await outside.page(false)).notifications.length, 0);
    const accounts = [front, manager, cook, drinks];
    const recipients = (await Promise.all(accounts.map((x) => x.page(true)))).filter((p) =>
      p.notifications.some((n) => n.id === ready.id),
    ).length;
    assert.equal(recipients, 4);
    const result = await front.read(ready);
    assert.deepEqual(await front.read(ready), result);
    await stream.refresh();
    assert.equal(received.at(-1).inbox.unreadCount, 0);
    assert.equal((await manager.page(true)).unreadCount, 1);
    assert.deepEqual(
      (await cook.page(false, ready.sequence)).notifications.map((n) => n.id),
      [seed.id],
    );
    console.log(
      'PASS: signed mobile WSS Start and Ready hints, one bulk notice per account, station redaction, paging and read isolation',
    );
    stream.dispose();
    const last = checkpoint;
    const day = (await order.tickets({})).businessDay.id;
    const ticket = (
      await order.commit(
        { kind: 'create', body: { clientTicketId: randomUUID(), position: 'T20', businessDayId: day } },
        randomUUID(),
      )
    ).ticket;
    const version = (await station.products('kitchen', {})).catalogVersion;
    await order.commit(
      {
        kind: 'send',
        ticket,
        body: {
          catalogVersion: version,
          expectedVersion: 1,
          items: [{ productId: 'rice', quantity: 1, note: '' }],
        },
      },
      randomUUID(),
    );
    await order.commit(
      { kind: 'bill', ticket, body: { expectedVersion: (await order.detail(ticket)).version } },
      randomUUID(),
    );
    const bill = (await manager.page(true)).notifications[0];
    assert.equal(bill.type, 'ticket.bill_requested');
    assert.equal((await manager.detail(bill)).tickets[0].ticketId, ticket);
    assert.equal((await restricted.page(true)).unreadCount, 1);
    assert.equal((await client.snapshot(owner, me.roles[1])).unreadCount, 1);
    await assert.rejects(() => restricted.read(bill), { code: 'NOT_FOUND' });
    await assert.rejects(() => restricted.detail(bill), { code: 'NOT_FOUND' });
    const headers = {
      Authorization: `Bearer ${owner}`,
      'X-Kanghan-Role': 'STAFF',
      'X-Location-Id': 'restaurant',
    };
    const response = await call(`/sync/events?after=${last}`, headers);
    assert.equal(response.status, 200);
    assert.equal(
      (await response.json()).data.events.some((e) => e.eventId === bill.id),
      false,
    );
    assert.equal((await call('/notifications', { ...headers, 'X-Kanghan-Role': 'guest' })).status, 403);
    await restricted.read(ready);
    assert.equal((await manager.page(true)).unreadCount, 1);
    await manager.read(bill);
    assert.equal((await manager.page(true)).unreadCount, 0);
    console.log('PASS: multi-role account cannot see or acknowledge Owner bill as Staff, shared Ready receipt');
    paths.length = 0;
    stream = start();
    await until(() => checkpoint > last && connected.filter(Boolean).length === 2, 'Reconnect missed backlog');
    assert.ok(paths.includes(`/sync/events?after=${last}&limit=100`));
    assert.equal(received.flatMap((f) => f.events).filter((e) => e.type === 'production.ready').length, 1);
    assert.equal(received.flatMap((f) => f.events).filter((e) => e.type === 'ticket.bill_requested').length, 0);
    assert.ok(received.some((f) => f.snapshot?.tickets.some((t) => t.id === ticket)));
    await db
      .prepare('UPDATE memberships SET active=0 WHERE user_id=? AND location_id=?')
      .bind(waiter.userId, 'restaurant')
      .run();
    await stream.refresh();
    assert.ok(revoked);
    const count = paths.length;
    await stream.refresh();
    assert.equal(paths.length, count);
    console.log(
      'PASS: restored cursor after offline gap, dashboard caught up, no duplicate Ready, membership removal stops foreground work',
    );
    console.log(
      `EVIDENCE inbox ${JSON.stringify({ recipients, bulkPortions: 2, staffBillNotices: 0, ownerBillNotices: 1, stationTicketIds: 0, connections: connected.filter(Boolean).length, revoked })}`,
    );
  } finally {
    stream.dispose();
  }
}
