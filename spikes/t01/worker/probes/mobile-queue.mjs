import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import * as current from '../../../../apps/api/dist/local/local-client.mjs';

export async function verifyQueue({ dir, db, client, origin, staff, seedBundle }) {
  const identity = await client.me(staff);
  const role = identity.roles.find((r) => r.role === 'STAFF' && r.locationId === 'restaurant');
  const orders = client.orders(staff, role);
  const day = (await orders.tickets({})).businessDay.id;
  async function create(position) {
    const result = await orders.commit(
      { kind: 'create', body: { clientTicketId: randomUUID(), businessDayId: day, position } },
      randomUUID(),
    );
    return result.ticket;
  }
  const first = await create('ສາລາ 23');
  const second = await create('ສາລາ 24');
  const dbPath = join(dir, 'order-queue.db');
  const sent = [],
    lookups = [];
  let online = true,
    lose = true,
    race;
  const transport = async (url, init) => {
    if (url.endsWith('/orders'))
      sent.push({ key: init.headers['Idempotency-Key'], body: JSON.parse(init.body) });
    if (!online) throw Error('Offline');
    if (url.includes('/commands/')) lookups.push(url.split('/').at(-1));
    if (url.endsWith('/orders') && race) {
      const before = race;
      race = undefined;
      await before();
    }
    const reply = await fetch(url, init);
    if (lose && url.endsWith('/orders') && reply.ok) {
      await reply.text();
      lose = false;
      throw Error('Receipt lost after commit');
    }
    return reply;
  };
  function open(code = current) {
    const file = new DatabaseSync(dbPath);
    const local = code.archive(
      code.sqliteStorage(async () => ({
        async execAsync(sql) {
          file.exec(sql);
        },
        async getAllAsync(sql, ...args) {
          return file.prepare(sql).all(...args);
        },
        async runAsync(sql, ...args) {
          return file.prepare(sql).run(...args);
        },
      })),
    );
    const api = code.createApi(origin, transport, 12000, undefined, local);
    const shelf = api.localOrders(identity.userId, role);
    const desk = new code.Desk(
      api.orders(staff, role),
      randomUUID,
      () => {},
      () => assert.fail('Unexpected denial'),
      false,
      shelf,
    );
    return {
      desk,
      shelf,
      file,
      close() {
        desk.dispose();
        file.close();
      },
    };
  }
  const prior = seedBundle ? await import(join(dirname(seedBundle), 'local-client.mjs')) : current;
  let app = open(prior);
  try {
    // Populate a real T22 draft and cached pages without copying the new format into the previous client.
    await app.desk.tickets();
    await app.desk.detail(first, true);
    const rice = app.desk.snapshot().menu.products.find((p) => p.id === 'rice');
    app.desk.add(rice);
    app.desk.edit(0, 2, 'ບໍ່ເຜັດ');
    app.desk.add(rice, true);
    app.desk.edit(1, 1, 'ເຜັດໜ້ອຍ');
    await app.desk.park();
    app.file.close();
    app = open();
    await app.desk.foreground(true);
    assert.equal(sent.length, 0);
    assert.equal((await app.shelf.list()).length, 1);
    assert.equal(app.desk.snapshot().outbox.jobs.length, 0);
    online = false;
    await app.desk.tickets();
    await app.desk.detail(first);
    assert.ok(app.desk.snapshot().cachedAt);
    app.desk.previewQueue();
    assert.equal(app.desk.snapshot().page, 'queueReview');
    assert.equal(sent.length, 0);
    await Promise.all([app.desk.enqueue(), app.desk.enqueue()]);
    const queued = await app.shelf.draft(first);
    assert.equal(queued.dispatch.attempts, 0);
    assert.equal(queued.command.body.queued, true);
    assert.deepEqual(
      queued.command.body.items.map((line) => [line.note, line.quantity]),
      [
        ['ບໍ່ເຜັດ', 2],
        ['ເຜັດໜ້ອຍ', 1],
      ],
    );
    assert.equal(sent.length, 0);
    assert.equal((await orders.detail(first)).itemSubtotalLak, 0);
    assert.ok(!JSON.stringify(app.file.prepare('SELECT * FROM order_local_v1').all()).includes(staff));
    console.log(
      'PASS: previous draft remains unsent, cached review and double confirmation freeze one immutable job, no offline order request',
    );
    app.close();
    app = open();
    online = true;
    await Promise.all([app.desk.foreground(true), app.desk.syncQueue()]);
    const attempted = await app.shelf.draft(first);
    assert.deepEqual(attempted.command, queued.command);
    assert.equal(attempted.dispatch.attempts, 1);
    assert.equal(app.desk.snapshot().outbox.sent.length, 0);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], queued.command);
    assert.equal((await orders.detail(first)).itemSubtotalLak, 75000);
    await assert.rejects(app.shelf.remove(first));
    console.log(
      'PASS: after SQLite reopen, a real HTTPS commit with its reply lost is still pending on the device',
    );
    app.close();
    app = open();
    await sleep(Math.max(0, attempted.dispatch.next - Date.now()) + 10);
    await app.desk.foreground(true);
    assert.deepEqual(lookups, [queued.command.key]);
    assert.equal(sent.length, 1);
    assert.equal(await app.shelf.draft(first), undefined);
    assert.equal(app.desk.snapshot().outbox.sent[0].total, 75000);
    const accepted = await orders.detail(first);
    assert.equal(accepted.portions.length, 3);
    assert.equal(new Set(accepted.portions.map((x) => x.batchId)).size, 1);
    assert.equal(accepted.portions[0].batchId, app.desk.snapshot().outbox.sent[0].batch);
    console.log(
      'PASS: GET receipt on another reopen, no duplicate POST, exactly one 75000 LAK batch with three portions',
    );
    await app.desk.tickets();
    await app.desk.detail(second, true);
    online = false;
    await app.desk.menu();
    app.desk.add(app.desk.snapshot().menu.products.find((p) => p.id === 'rice'));
    app.desk.edit(0, 1, 'ແຍກແຈ່ວ');
    app.desk.previewQueue();
    await app.desk.enqueue();
    const old = await app.shelf.draft(second);
    assert.equal(old.dispatch.attempts, 0);
    app.desk.foreground(false);
    await db
      .prepare("UPDATE products SET price_lak=26000 WHERE id='rice' AND location_id='restaurant'")
      .run();
    online = true;
    await app.desk.syncQueue();
    assert.equal((await app.shelf.draft(second)).dispatch.hold, undefined);
    await app.desk.foreground(true);
    const stale = app.desk.snapshot().outbox.jobs[0];
    assert.equal(stale.dispatch.hold, 'catalog');
    assert.equal(sent.length, 1);
    await app.desk.manageJob(stale, 'review');
    const updated = app.desk.snapshot().cart.lines[0];
    assert.deepEqual(
      [updated.previousPrice, updated.product.priceLak, updated.note],
      [25000, 26000, 'ແຍກແຈ່ວ'],
    );
    assert.equal(sent.length, 1);
    assert.equal((await app.shelf.draft(second)).command, undefined);
    console.log(
      'PASS: inactive queue paused, stale catalog stopped before POST, live review changed 25000 to 26000 LAK and retained the note',
    );
    // A concurrent move after the preliminary checks must still be caught in the D1 transaction.
    const detail = await orders.detail(second);
    race = () =>
      orders.commit(
        { kind: 'move', ticket: second, body: { expectedVersion: detail.version, position: 'ສາລາ 25' } },
        randomUUID(),
      );
    app.desk.previewQueue();
    await app.desk.enqueue();
    const blocked = await app.shelf.draft(second);
    assert.equal(blocked.dispatch.hold, 'ticket');
    assert.equal(sent.length, 2);
    assert.notEqual(sent[1].key, old.command.key);
    const moved = await orders.detail(second);
    assert.equal(moved.position, 'ສາລາ 25');
    assert.equal(moved.itemSubtotalLak, 0);
    assert.equal(moved.portions.length, 0);
    console.log(
      'PASS: a ticket move between preflight and POST prevented the stale append, no kitchen or billing side effects',
    );
    await app.desk.manageJob(blocked, 'review');
    assert.equal(app.desk.snapshot().ticket.position, moved.position);
    app.desk.preview('send');
    await app.desk.confirm();
    assert.equal(app.desk.snapshot().page, 'success');
    assert.equal(sent.length, 3);
    assert.notEqual(sent[1].key, sent[2].key);
    assert.equal((await orders.detail(second)).itemSubtotalLak, 26000);
    assert.equal((await app.shelf.list()).length, 0);
    assert.equal(app.file.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    console.log(
      'PASS: new confirmation after review submits the corrected order once, with a fresh key and empty queue',
    );
    console.log(
      'EVIDENCE queue ' +
        JSON.stringify({
          reopens: 3,
          offlineWrites: 0,
          firstPosts: 1,
          lookups: lookups.length,
          portions: 3,
          batches: 1,
          totalLak: 75000,
          priceBefore: 25000,
          priceAfter: 26000,
          moveRejected: true,
          remaining: 0,
        }),
    );
  } finally {
    app.close();
  }
}
