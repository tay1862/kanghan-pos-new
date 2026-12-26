// Restaurant rush-hour check. Uses only the fixture Worker and disposable D1.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const stages = [
  { name: 'steady', orders: 192, clients: 8 },
  { name: 'busy', orders: 384, clients: 16 },
  { name: 'rush', orders: 480, clients: 32 },
  { name: 'shared-ticket', orders: 32, clients: 16 },
];
const count = 96;
const portionsPerOrder = 4;
const basketLak = 95000;
const items = [
  { productId: 'rice', quantity: 1, note: 'ບໍ່ເຜັດ' },
  { productId: 'rice', quantity: 1 },
  { productId: 'drink', quantity: 1 },
  { productId: 'coffee', quantity: 1 },
];

async function parallel(total, concurrency, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let i = next++; i < total; i = next++) await work(i);
    }),
  );
}

const round = (n) => Math.round(n * 10) / 10;
function latency(samples) {
  const ordered = [...samples].sort((a, b) => a - b);
  const percentile = (fraction) => round(ordered[Math.ceil(ordered.length * fraction) - 1]);
  return { requests: samples.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99) };
}

const api = await localApi({ realtime: true, bundle: process.argv[2] });
try {
  const { owner, staff, kitchen, bar, get, expect, create, accounts, sql, snapshot } = await notificationFixture(api);
  const staffSessions = [staff, ...(await Promise.all(Array.from({ length: 3 }, () => api.login(accounts[1]))))];
  const { catalogVersion } = await expect(get('/products', staff));
  const tickets = Array(count);
  await parallel(count, 8, async (i) => {
    tickets[i] = await create(`Rush table ${String(i + 1).padStart(3, '0')}`);
  });
  const expected = new Map(tickets.map((ticket) => [ticket.id, 0]));
  assert.equal(new Set(tickets.map((ticket) => ticket.ticketNo)).size, count);

  async function order(ticket, client, repeat = false) {
    const key = randomUUID();
    const send = () =>
      expect(
        api.post(`/tickets/${ticket.id}/orders`, client, { catalogVersion, items, expectedVersion: ticket.version }, key),
        201,
      );
    const started = performance.now();
    const result = await send();
    const elapsed = performance.now() - started;
    assert.equal(result.ticketId, ticket.id);
    assert.equal(result.totalLak, basketLak);
    assert.deepEqual(result.items.map((line) => line.stationId), ['kitchen', 'kitchen', 'bar', 'cafe']);
    assert.equal(new Set(result.items.flatMap((line) => line.unitIds)).size, portionsPerOrder);
    if (repeat) assert.deepEqual(await send(), result);
    expected.set(ticket.id, expected.get(ticket.id) + 1);
    return elapsed;
  }

  for (const ticket of tickets.slice(0, 24)) await order(ticket, staff);
  const probes = [
    () => expect(get('/tickets?limit=50', staff)),
    () => expect(get('/stations/kitchen/tasks?limit=100&ordinals=1', kitchen)),
    () => snapshot(owner),
    () => expect(get('/notifications?limit=24', bar)),
  ];
  const measurements = [];
  for (const stage of stages) {
    const writes = [];
    const reads = [];
    let repeats = 0;
    const started = performance.now();
    await parallel(stage.orders, stage.clients, async (i) => {
      const ticket = stage.name === 'shared-ticket' ? tickets[0] : tickets[i % count];
      const repeat = i % 24 === 0;
      writes.push(await order(ticket, staffSessions[i % staffSessions.length], repeat));
      if (repeat) repeats++;
      if (i % 8 === 0) {
        const readStart = performance.now();
        await probes[(i / 8) % probes.length]();
        reads.push(performance.now() - readStart);
      }
    });
    const seconds = (performance.now() - started) / 1000;
    const measurement = {
      ...stage,
      seconds: round(seconds),
      ordersPerSecond: round(stage.orders / seconds),
      writes: latency(writes),
      reads: latency(reads),
      repeatedSameKey: repeats,
    };
    measurements.push(measurement);
    console.log('PASS workload', JSON.stringify(measurement));
  }

  const total = [...expected.values()].reduce((sum, orders) => sum + orders, 0);
  let after = 0;
  const verified = new Set();
  for (;;) {
    const page = await expect(get(`/tickets?after=${after}&limit=20`, staff));
    for (const ticket of page.tickets) {
      if (!expected.has(ticket.id)) continue;
      const orders = expected.get(ticket.id);
      assert.equal(ticket.version, orders + 1);
      assert.equal(ticket.portionCount, orders * portionsPerOrder);
      assert.equal(ticket.itemSubtotalLak, orders * basketLak);
      assert.ok(!verified.has(ticket.id));
      verified.add(ticket.id);
    }
    if (page.nextCursor === null) break;
    assert.ok(page.nextCursor > after);
    after = page.nextCursor;
  }
  assert.equal(verified.size, count);
  const board = await expect(get('/stations/kitchen/tasks?limit=100&ordinals=1', kitchen));
  assert.equal(board.counts.pending, total * 2);
  assert.equal(board.units.length, 100);
  assert.ok(board.nextCursor);
  const more = await expect(get(`/stations/kitchen/tasks?limit=100&ordinals=1&after=${encodeURIComponent(board.nextCursor)}`, kitchen));
  assert.equal(new Set([...board.units, ...more.units].map((unit) => unit.id)).size, 200);
  assert.equal((await snapshot(staff)).ticketsTruncated, true);

  const totals = await sql(`SELECT COUNT(*) AS portions, SUM(a.base_lak) AS lak, COUNT(DISTINCT b.id) AS orders,
    COUNT(DISTINCT b.ticket_id) AS tickets, COUNT(a.unit_id) AS allocations
    FROM order_batches b JOIN order_items i ON i.location_id=b.location_id AND i.batch_id=b.id
    JOIN production_units u ON u.location_id=i.location_id AND u.item_id=i.id
    LEFT JOIN bill_allocations a ON a.location_id=u.location_id AND a.unit_id=u.id AND a.active=1
    WHERE b.location_id='restaurant'`).first();
  assert.deepEqual(totals, {
    portions: total * portionsPerOrder,
    lak: total * basketLak,
    orders: total,
    tickets: count,
    allocations: total * portionsPerOrder,
  });
  const matching = await sql(`SELECT COUNT(*) AS records, COUNT(DISTINCT b.id) AS orders FROM order_batches b
    JOIN command_receipts c ON c.location_id=b.location_id AND c.actor_id=b.actor_id AND c.command_id=b.command_id
    JOIN audit_logs a ON a.location_id=b.location_id AND a.actor_id=b.actor_id AND a.command_id=b.command_id
    JOIN outbox_events e ON e.location_id=b.location_id AND e.command_actor_id=b.actor_id AND e.correlation_id=b.command_id
    WHERE b.location_id='restaurant' AND a.action='order.submit' AND e.event_type='order.submitted'`).first();
  assert.deepEqual(matching, { records: total, orders: total });

  const settle = async (i) => {
    const ticket = tickets[i + 1];
    const base = `/tickets/${ticket.id}`;
    const bill = await expect(api.post(`${base}/checkout`, owner, { expectedVersion: expected.get(ticket.id) + 1 }));
    const tenderedLak = expected.get(ticket.id) * basketLak;
    const payment = {
      expectedVersion: bill.version,
      billId: bill.bills[0].billId,
      tenders: [{ method: 'CASH', tenderedLak }],
    };
    const key = randomUUID();
    const pay = () => expect(api.post(`${base}/payments`, owner, payment, key));
    const receipt = await pay();
    assert.equal(receipt.appliedLak, tenderedLak);
    assert.equal(receipt.changeLak, 0);
    assert.equal(receipt.ticketDueLak, 0);
    assert.deepEqual(await pay(), receipt);
    const history = await expect(get(`${base}/payments`, owner));
    assert.equal(history.entries.length, 1);
    assert.equal(history.entries[0].entryId, receipt.entryId);
  };
  const settled = 8;
  await parallel(settled, 4, settle);
  assert.deepEqual((await sql('PRAGMA foreign_key_check').all()).results, []);
  assert.equal((await sql('SELECT COUNT(*) AS n FROM command_guard').first()).n, 0);

  console.log('PASS reconciled', JSON.stringify({
    ...totals, settled, repeatPayments: settled, firstTicketOrders: expected.get(tickets[0].id),
    measuredOrders: measurements.reduce((sum, stage) => sum + stage.orders, 0),
    repeatedOrders: measurements.reduce((sum, stage) => sum + stage.repeatedSameKey, 0),
  }));
} finally {
  await api.dispose();
}
