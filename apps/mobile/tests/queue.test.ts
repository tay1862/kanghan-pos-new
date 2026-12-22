import { describe, expect, test } from 'bun:test';
import { submitOrderInput } from '@kanghan/contracts';
import { ClientError } from '../src/api';
import { archive, lockOf, orderFor, queued, type Job } from '../src/offline/archive';
import { OrderQueue, type QueueView } from '../src/offline/queue';
import { memoryStorage } from './fixtures/storage';
import { maxAge } from '../src/offline/storage';
import { add, edit, empty, makeBody } from '../src/orders/basket';
import { Desk } from '../src/orders/desk';
import { endpoint, OrderIssue, type Submission, type Receipt } from '../src/orders/gateway';
import { SampleRestaurant, sampleId } from './fixtures/orders';

async function fixture() {
  let now = Date.now();
  const storage = memoryStorage();
  const local = archive(storage, () => now);
  const role = { role: 'STAFF' as const, locationId: 'garden', locationName: 'ສວນ' };
  const shelf = local.scope('https://test.invalid', 'a', role);
  const api = new SampleRestaurant(true, sampleId);
  const menu = await api.menu({});
  const tickets = (await api.tickets({})).tickets;
  const ticket = await api.detail(tickets[1].id);
  const other = await api.detail(tickets[0].id);
  const cart = edit(add(empty(), menu.catalogVersion, menu.products[0]), 0, 2, 'ບໍ່ເຜັດ');
  const state: QueueView = { jobs: [], sent: [] };
  const denials: string[] = [];
  const writes: string[] = [];
  const post = api.commit.bind(api);
  api.commit = async (change, key) => {
    writes.push(JSON.stringify([key, change]));
    return post(change, key);
  };
  const worker = () =>
    new OrderQueue(
      api,
      shelf,
      (next) => Object.assign(state, next),
      (code) => denials.push(code),
      () => {},
      () => now,
    );
  const queue = worker();
  async function save(row = ticket): Promise<Job> {
    const command = { key: sampleId(), body: makeBody(cart, row.version, true) };
    const data = { ...orderFor(row, cart, command), dispatch: { at: now, attempts: 0, next: now } };
    await shelf.save(data);
    const saved = await shelf.draft(row.id);
    if (!saved || !queued(saved)) throw Error('Queue missing');
    return saved;
  }
  return {
    api,
    shelf,
    storage,
    role,
    local,
    worker,
    queue,
    ticket,
    other,
    cart,
    denials,
    state,
    save,
    writes,
    advance: (by: number) => {
      now += by;
    },
  };
}

describe('reviewed order queue', () => {
  test('requires ticket version in a queued request but keeps online append compatibility', async () => {
    const f = await fixture();
    const body = makeBody(f.cart, 1);
    expect(submitOrderInput.safeParse({ ...body, expectedVersion: undefined }).success).toBe(true);
    expect(submitOrderInput.safeParse({ ...body, queued: true, expectedVersion: undefined }).success).toBe(
      false,
    );
    expect(submitOrderInput.safeParse({ ...body, queued: true }).success).toBe(true);
    expect(submitOrderInput.safeParse({ ...body, queued: false }).success).toBe(false);
    const ticket = f.ticket;
    await f.api.commit({ kind: 'send', ticket: ticket.id, body }, sampleId());
    await expect(
      f.api.commit({ kind: 'send', ticket: ticket.id, body: { ...body, queued: true } }, sampleId()),
    ).rejects.toMatchObject({ code: 'TICKET_CONFLICT' });
  });
  test('ordinary drafts, manual unknown T22 commands and other scopes never auto-dispatch', async () => {
    const f = await fixture();
    await f.shelf.save(orderFor(f.ticket, f.cart));
    await f.shelf.save(
      orderFor(f.other, f.cart, { key: sampleId(), body: makeBody(f.cart, f.other.version) }),
    );
    await f.queue.foreground(true);
    expect(f.writes).toHaveLength(0);
    expect(f.state.jobs).toEqual([]);
    expect(await f.shelf.list()).toHaveLength(2);
    const job = await f.save();
    for (const scope of [
      f.local.scope('https://test.invalid', 'b', f.role),
      f.local.scope('https://test.invalid', 'a', { ...f.role, role: 'OWNER' }),
      f.local.scope('https://test.invalid', 'a', { ...f.role, locationId: 'other' }),
      f.local.scope('https://other.invalid', 'a', f.role),
    ]) {
      expect(await scope.draft(job.id)).toBeUndefined();
    }
    expect(() => f.local.scope('https://test.invalid', 'a', { ...f.role, role: 'PRODUCTION' })).toThrow();
    f.queue.foreground(false);
  });
  test('cancel returns only an unattempted job to the original draft and never duplicates a resumed order', async () => {
    const f = await fixture();
    const job = await f.save();
    await f.queue.sync({ mode: 'cancel', job });
    expect((await f.shelf.draft(job.id))?.cart).toEqual(f.cart);
    expect((await f.shelf.draft(job.id))?.command).toBeUndefined();
    await f.queue.foreground(true);
    expect(f.writes).toHaveLength(0);
    await f.save();
    await Promise.all([f.queue.sync(), f.queue.sync(), f.queue.sync()]);
    expect(f.writes).toHaveLength(1);
    expect(f.state.sent[0].total).toBe(90000);
    expect(await f.shelf.list()).toHaveLength(0);
    f.queue.foreground(false);
  });
  test('each job is versioned, immutable and never resurrected by an older writer', async () => {
    const f = await fixture();
    const job = await f.save();
    await expect(f.shelf.remove(job.id)).rejects.toThrow();
    await expect(f.shelf.save(orderFor(f.ticket, f.cart))).rejects.toThrow();
    const next = { ...job, dispatch: { ...job.dispatch, attempts: 1 } };
    await f.shelf.save(next, lockOf(job));
    await expect(f.shelf.save(job, lockOf(job))).rejects.toThrow();
    await expect(f.shelf.remove(job.id, lockOf(job))).rejects.toThrow();
    await f.shelf.remove(job.id, lockOf(next));
    await expect(f.shelf.save(job, lockOf(next))).rejects.toThrow();
    expect(await f.shelf.list()).toEqual([]);
    await expect(f.shelf.save({ ...job, dispatch: undefined })).rejects.toThrow();
    await expect(f.shelf.save({ ...job, command: undefined })).rejects.toThrow();
  });
  test('cannot enqueue a plain cart without a second confirmation, write failure keeps editable notes', async () => {
    const f = await fixture();
    const desk = new Desk(
      f.api,
      sampleId,
      () => {},
      () => {},
      false,
      f.shelf,
    );
    await desk.foreground(true);
    await desk.detail(f.ticket.id, true);
    const rice = desk.snapshot().menu?.products[0];
    if (!rice) throw Error('Expected a menu product');
    desk.add(rice);
    desk.edit(0, 1, 'ບໍ່ຫວານ');
    await f.shelf.list();
    await desk.enqueue();
    expect(f.writes).toHaveLength(0);
    desk.previewQueue();
    expect(desk.snapshot().page).toBe('queueReview');
    const write = f.storage.write;
    f.storage.write = async () => {
      throw Error('Full disk');
    };
    await desk.enqueue();
    expect(desk.snapshot()).toMatchObject({ page: 'cart', saving: 'failed', problem: 'storage' });
    expect(desk.snapshot().cart.lines[0].note).toBe('ບໍ່ຫວານ');
    expect(f.writes).toHaveLength(0);
    f.storage.write = write;
    desk.dispose();
  });
  test('offline and HTTP rate limiting during preflight preserve the retry budget', async () => {
    const f = await fixture();
    const job = await f.save();
    const original = f.api.detail.bind(f.api);
    f.api.detail = async () => {
      throw new ClientError('offline');
    };
    await f.queue.foreground(true);
    expect(f.state.fault).toBe('offline');
    f.api.detail = async () => {
      throw new ClientError('limited');
    };
    await f.queue.sync();
    expect(f.state.fault).toBe('limited');
    expect((await f.shelf.draft(job.id))?.dispatch?.attempts).toBe(0);
    expect(f.writes.length).toBe(0);
    f.api.detail = original;
    await f.queue.sync();
    expect(f.writes.length).toBe(1);
    f.queue.foreground(false);
  });
  test('pausing or changing user while preflight is in flight prevents an outgoing order', async () => {
    const f = await fixture();
    await f.save();
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    f.api.detail = async () => {
      entered.resolve();
      await gate.promise;
      return f.ticket;
    };
    const run = f.queue.foreground(true);
    await entered.promise;
    f.queue.foreground(false);
    gate.resolve();
    await run;
    expect(f.writes.length).toBe(0);
    expect(f.state.jobs[0].dispatch.attempts).toBe(0);
    f.api.detail = async () => {
      throw new ClientError('denied');
    };
    await f.queue.foreground(true);
    expect(f.denials).toEqual(['denied']);
    await f.queue.sync();
    expect(f.writes.length).toBe(0);
  });
  test('two tickets keep FIFO order and one ticket conflict cannot block another ticket', async () => {
    const f = await fixture();
    const first = await f.save();
    f.advance(10);
    await f.save(f.other);
    const reads: string[] = [];
    const original = f.api.detail.bind(f.api);
    f.api.detail = async (id) => {
      reads.push(id);
      const value = await original(id);
      return id === first.id ? { ...value, position: 'Moved' } : value;
    };
    await f.queue.foreground(true);
    expect(reads).toEqual([first.id, f.other.id]);
    expect(f.writes).toHaveLength(1);
    expect(f.state.jobs[0].dispatch.hold).toBe('ticket');
    expect(f.state.sent[0].id).toBe(f.other.id);
    await f.queue.sync({ mode: 'review', job: f.state.jobs[0] });
    const draft = await f.shelf.draft(first.id);
    expect(draft?.command).toBeUndefined();
    expect(draft?.reviewRequired).toBe(true);
    expect(draft?.cart).toEqual(f.cart);
    f.queue.foreground(false);
  });
  test('stale price, missing dish and station changes each pause the entire order', async () => {
    for (const fault of ['price', 'missing', 'station', 'unavailable']) {
      const f = await fixture();
      await f.save();
      const menu = await f.api.menu({});
      const item = menu.products[0];
      const changed = {
        ...item,
        priceLak: item.priceLak + (fault === 'price' ? 10 : 0),
        destinationStationId: fault === 'station' ? 'other' : item.destinationStationId,
        orderable: fault !== 'unavailable',
      };
      f.api.menu = async () => ({
        ...menu,
        products: fault === 'missing' ? [] : [changed],
        nextCursor: null,
      });
      await f.queue.foreground(true);
      expect(f.state.jobs[0].dispatch.hold).toBe('catalog');
      expect(f.writes.length).toBe(0);
      f.queue.foreground(false);
    }
  });
  test('expired and future-dated jobs require fresh review and do not post', async () => {
    for (const by of [maxAge, -1]) {
      const f = await fixture();
      await f.save();
      f.advance(by);
      await f.queue.foreground(true);
      expect(f.state.jobs[0].dispatch.hold).toBe('expired');
      expect(f.writes.length).toBe(0);
      f.queue.foreground(false);
    }
  });
  test('lost receipt recovers from lookup even after restart and menu changes, without POST replay', async () => {
    const f = await fixture();
    const job = await f.save();
    const post = f.api.commit;
    f.api.commit = async (change, key) => {
      await post(change, key);
      throw new ClientError('offline');
    };
    await f.queue.foreground(true);
    expect(f.state.sent.length).toBe(0);
    expect(f.writes.length).toBe(1);
    const attempted = f.state.jobs[0];
    await f.queue.sync({ mode: 'cancel', job: attempted });
    expect((await f.shelf.draft(job.id))?.command).toEqual(job.command);
    f.queue.foreground(false);
    f.advance(5000);
    f.api.menu = async () => {
      throw new OrderIssue('PRICE_CHANGED');
    };
    const restarted = f.worker();
    await restarted.foreground(true);
    expect(f.writes.length).toBe(1);
    expect(f.state.sent[0].id).toBe(job.id);
    expect(await f.shelf.list()).toEqual([]);
    restarted.foreground(false);
  });
  test('exhaustion permits receipt-only checks and a deliberate same-body retry, never a new command', async () => {
    const f = await fixture();
    const job = await f.save();
    const post = f.api.commit;
    const attempts: string[] = [];
    let reads = 0;
    f.api.lookup = async () => {
      reads++;
      return undefined;
    };
    f.api.commit = async (change, key) => {
      attempts.push(JSON.stringify({ change, key }));
      throw new ClientError('offline');
    };
    await f.queue.foreground(true);
    f.advance(4999);
    await f.queue.sync();
    expect(attempts).toHaveLength(1);
    for (const ms of [1, 15000, 30000]) {
      f.advance(ms);
      await f.queue.sync();
    }
    expect(attempts).toHaveLength(3);
    expect(new Set(attempts).size).toBe(1);
    const held = f.state.jobs[0];
    expect(held.dispatch.hold).toBe('unknown');
    await f.queue.sync();
    await f.queue.sync({ job: held, mode: 'check' });
    expect(f.state.fault).toBe('missing');
    expect(attempts).toHaveLength(3);
    expect(reads).toBe(4);
    expect((await f.shelf.draft(job.id))?.command?.key).toBe(job.command.key);
    f.api.commit = post;
    await f.queue.sync({ job: held, mode: 'retry' });
    expect(f.writes.length).toBe(1);
    expect(JSON.parse(f.writes[0])[0]).toBe(job.command.key);
    expect(f.state.sent[0].id).toBe(job.id);
    f.queue.foreground(false);
  });
  test('a possibly submitted aged job stays locked when a lookup returns no receipt', async () => {
    const f = await fixture();
    await f.save();
    let calls = 0;
    f.api.commit = async () => {
      calls++;
      throw new ClientError('offline');
    };
    await f.queue.foreground(true);
    f.advance(maxAge);
    await f.queue.sync();
    const held = f.state.jobs[0];
    expect(held.dispatch.hold).toBe('unknown');
    await f.queue.sync({ job: held, mode: 'review' });
    await f.queue.sync({ job: held, mode: 'retry' });
    expect(calls).toBe(1);
    expect((await f.shelf.list())[0].command).toBeDefined();
    f.queue.foreground(false);
  });
  test('business rejection retains notes, but mismatched keys or receipt totals stay locked', async () => {
    for (const code of ['PRICE_CHANGED', 'TICKET_MERGED', 'IDEMPOTENCY_MISMATCH', 'bad-receipt']) {
      const f = await fixture();
      const job = await f.save();
      f.api.commit = async () => {
        if (code === 'bad-receipt') return { ticket: job.id, batch: sampleId(), amount: 1 };
        throw new OrderIssue(code);
      };
      await f.queue.foreground(true);
      expect(f.state.jobs[0].dispatch.hold).toBe(
        code === 'PRICE_CHANGED' ? 'catalog' : code === 'TICKET_MERGED' ? 'ticket' : 'mismatch',
      );
      expect(f.state.sent.length).toBe(0);
      expect((await f.shelf.draft(job.id))?.cart).toEqual(f.cart);
      f.queue.foreground(false);
    }
  });
  test('read-only receipt route validates commitment, ticket, expected revision and quantities', async () => {
    const f = await fixture();
    const job = await f.save();
    const change: Submission = { kind: 'send', ticket: job.id, body: job.command.body };
    const receipt = {
      ticketId: job.id,
      batchId: sampleId(),
      ticketVersion: f.ticket.version + 1,
      totalLak: 90000,
      items: [{ id: sampleId(), stationId: 'kitchen', quantity: 2, unitIds: [sampleId(), sampleId()] }],
    };
    let reply: unknown = { state: 'COMMITTED', result: receipt };
    const api = endpoint(async (path, body, key) => {
      expect([path, body, key]).toEqual([`/commands/${job.command.key}`, undefined, undefined]);
      return reply;
    });
    const lookup = api.lookup;
    if (!lookup) throw Error('Missing receipt route');
    const read = () => lookup(change, job.command.key);
    const good: Receipt = { ticket: job.id, batch: receipt.batchId, amount: 90000 };
    expect(await read()).toEqual(good);
    for (const invalid of [
      { state: 'PENDING', result: receipt },
      { state: 'COMMITTED', result: { ...receipt, ticketId: sampleId() } },
      { state: 'COMMITTED', result: { ...receipt, ticketVersion: 50 } },
      {
        state: 'COMMITTED',
        result: { ...receipt, items: [{ ...receipt.items[0], quantity: 1, unitIds: [sampleId()] }] },
      },
    ]) {
      reply = invalid;
      await expect(read()).rejects.toThrow();
    }
  });
});
