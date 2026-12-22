import { expect, test } from 'bun:test';
import { availabilityInput, availabilityPage, stationQueue } from '@kanghan/contracts';
import { ClientError } from '../src/api';
import { testSession } from './fixtures/session';
import { Board, batches, compatible, elapsed, move } from '../src/kitchen/board';
import { type Change, type StationApi, stationApi } from '../src/kitchen/gateway';
import { OrderIssue } from '../src/orders/gateway';
import { SampleRestaurant, sampleId } from './fixtures/orders';

const empty = () => {};
const fixture = () => new SampleRestaurant(true, sampleId);
const setup = (api: StationApi) => new Board(api, sampleId, empty, empty);
async function pending() {
  const db = fixture(),
    api = db.kitchen.access(true);
  const board = setup(api);
  await board.open();
  const page = board.snapshot().page;
  if (!page) throw new Error('Missing queue');
  const unit = page.units.find((u) => u.status === 'PENDING');
  if (!unit) throw new Error('No pending work');
  return { db, api, board, page, unit };
}

test('station views keep ticket, batch, notes and portion order separate; elapsed clocks never inherit another portion start', async () => {
  const { unit, page } = await pending();
  expect(stationQueue.parse(page)).toEqual(page);
  const first = { ...unit, batchOrdinal: 1 };
  const second = { ...unit, id: sampleId(), ordinal: 2, batchOrdinal: 2, status: 'PREPARING' as const };
  const note = { ...unit, id: sampleId(), itemId: sampleId(), batchOrdinal: 3, note: 'ເຜັດ' };
  const extra = { ...first, id: sampleId(), batchId: sampleId() };
  const grouped = batches([second, note, first, extra]);
  expect(grouped).toHaveLength(2);
  expect(grouped[0].rows).toEqual([first, second, note]);
  const now = Date.parse(unit.submittedAt) + 61000;
  expect(elapsed(unit, now)).toBe('01:01');
  expect(elapsed(unit, 0)).toBe('00:00');
  expect(elapsed({ ...unit, status: 'PREPARING', startedAt: new Date(now - 3200).toISOString() }, now)).toBe(
    '00:03',
  );
});

test('same ticket and status, unique IDs, 25 maximum and no cancellation or served action', async () => {
  const { unit } = await pending();
  const all = Array.from({ length: 25 }, () => ({ ...unit, id: sampleId() }));
  const change = move('kitchen', all);
  expect(change.action).toBe('START');
  expect(change.units).toHaveLength(25);
  for (const rows of [
    [],
    [...all, unit],
    [unit, unit],
    [unit, { ...all[0], ticketId: sampleId() }],
    [{ ...unit, status: 'CANCELLED' as const }],
  ])
    expect(() => move('kitchen', rows)).toThrow(OrderIssue);
  expect(compatible(unit, { ...unit, status: 'PREPARING' })).toBe(false);
});

test('polling pauses for selection and review; changing stations clears rows and resume keeps the active station', async () => {
  const { board, unit, page } = await pending();
  board.selectBatch([unit]);
  board.toggle(page.units.find((u) => u.status === 'PREPARING') ?? unit);
  expect(board.snapshot().selected).toEqual([unit]);
  await board.switchStation('bar');
  expect(board.snapshot().active?.id).toBe('kitchen');
  board.review();
  await board.refresh(true);
  expect(board.snapshot().page).toBe(page);
  board.back();
  board.back();
  await board.refresh(true);
  expect(board.snapshot().page).not.toBe(page);
  await board.single(unit);
  expect(board.snapshot().page?.counts.pending).toBe(1);
  await board.switchStation('bar');
  expect(board.snapshot().page?.units).toHaveLength(1);
  await board.open();
  expect(board.snapshot().active?.id).toBe('bar');
});

test('lost response freezes the exact command, retries once, and never submits against a different station', async () => {
  const { api } = await pending();
  const sent: { change: Change; key: string }[] = [];
  const board = setup({
    ...api,
    async commit(change, key) {
      sent.push({ change, key });
      await api.commit(change, key);
      if (sent.length === 1) throw new ClientError('offline');
    },
  });
  await board.open();
  const unit = board.snapshot().page?.units[0];
  if (!unit) throw new Error();
  await Promise.all([board.single(unit), board.single(unit)]);
  expect(sent).toHaveLength(1);
  await board.switchStation('bar');
  expect(board.snapshot().active?.id).toBe('kitchen');
  expect(board.snapshot().pending).toEqual(sent[0]);
  await Promise.all([board.retry(), board.retry()]);
  expect(sent).toEqual([sent[0], sent[0]]);
  expect(board.snapshot().pending).toBeUndefined();
  expect(board.snapshot().page?.units.some((u) => u.id === unit.id && u.version === unit.version)).toBe(false);
});

test('after a verified write, a failed read needs a refresh, never a second write', async () => {
  const { api } = await pending();
  let writes = 0;
  let fail = false;
  const board = setup({
    ...api,
    async commit(action, key) {
      writes++;
      await api.commit(action, key);
      fail = true;
    },
    async tasks(id, q) {
      if (fail) throw new ClientError('offline');
      return api.tasks(id, q);
    },
  });
  await board.open();
  const unit = board.snapshot().page?.units[0];
  if (!unit) throw new Error();
  await board.single(unit);
  expect(board.snapshot().pending).toBeUndefined();
  expect(board.snapshot().problem).toBe('offline');
  expect(board.snapshot().success).toBeTruthy();
  await board.retry();
  fail = false;
  await board.refresh();
  expect(writes).toBe(1);
  expect(board.snapshot().problem).toBeUndefined();
});

test('late or missing receipts and wrong station are rejected', async () => {
  const { page, unit } = await pending();
  const input = move('kitchen', [unit]);
  await expect(stationApi(async () => page).tasks('bar', {})).rejects.toThrow();
  await expect(stationApi(async () => page).tasks('kitchen', { status: 'READY' })).rejects.toThrow();
  for (const override of [{ id: sampleId() }, { stationId: 'bar' }, { version: 1 }, { status: 'READY' }]) {
    const api = stationApi(async () => ({
      id: unit.id,
      stationId: 'kitchen',
      version: 2,
      status: 'PREPARING',
      ...override,
    }));
    await expect(api.commit(input, sampleId())).rejects.toThrow();
  }
  await expect(stationApi(async () => page).products('..', {})).rejects.toThrow();
});

test('availability requires readable reasons, rejects stale edits and isolates primary stations and branches', async () => {
  const { db, board } = await pending();
  const other = fixture();
  await board.change('stock');
  const snapshot = board.snapshot().stock;
  if (!snapshot) throw new Error();
  expect(availabilityPage.parse(snapshot)).toEqual(snapshot);
  expect(snapshot.products.every((row) => !('priceLak' in row))).toBe(true);
  expect(snapshot.products.some((row) => row.id === 'tea')).toBe(false);
  const row = snapshot.products[0];
  const body = { stationId: 'kitchen', available: false, expectedCatalogVersion: 1 };
  for (const reason of ['', ' ', '\u200b', '\n\u0000', 'ກ'.repeat(251)])
    expect(availabilityInput.safeParse({ ...body, reason }).success).toBe(false);
  board.edit(row);
  await board.save(' ');
  expect(board.snapshot().problem).toBe('REASON');
  await board.save('ກຸ້ງໝົດ');
  expect(board.snapshot().success).toBe('sold');
  const query = { ids: [row.id] };
  expect((await db.menu(query)).products[0].orderable).toBe(false);
  expect((await other.menu(query)).products[0].orderable).toBe(true);
  const old = db.kitchen.access(true);
  await expect(
    old.commit(
      { kind: 'stock', productId: row.id, body: { ...body, reason: 'stale', available: true } },
      sampleId(),
    ),
  ).rejects.toThrow(OrderIssue);
  expect(board.snapshot().stock?.catalogVersion).toBe(2);
});

test('paging keeps filters, suppresses duplicate keys and rejects a menu version change between pages', async () => {
  const { api } = await pending();
  const board = setup({
    ...api,
    tasks: (id, q) => api.tasks(id, { ...q, limit: 1 }),
    products: (id, q) => api.products(id, { ...q, limit: 1 }),
  });
  await board.open();
  expect(board.snapshot().page?.units).toHaveLength(1);
  await board.more();
  expect(board.snapshot().page?.units).toHaveLength(2);
  const snapshot = board.snapshot();
  await board.refresh(true);
  expect(board.snapshot()).toBe(snapshot);
  await board.change('stock');
  await board.filter({ search: 'rice' });
  await board.more();
  expect(board.snapshot().stock?.products).toHaveLength(2);
  await api.commit(
    {
      kind: 'stock',
      productId: 'rice',
      body: { stationId: 'kitchen', reason: 'sold', available: false, expectedCatalogVersion: 1 },
    },
    sampleId(),
  );
  await board.more();
  expect(board.snapshot().problem).toBe('AVAILABILITY_CONFLICT');
  await board.refresh();
  expect(board.snapshot().stock?.catalogVersion).toBe(2);
});

test('unauthorized responses erase work, and disposed boards ignore delayed station reads', async () => {
  const { api } = await pending();
  let denied = '';
  const board = new Board(
    {
      ...api,
      async tasks() {
        throw new ClientError('denied');
      },
    },
    sampleId,
    empty,
    (code) => {
      denied = code;
      board.dispose();
    },
  );
  await board.open();
  expect(denied).toBe('denied');
  expect(board.snapshot().active).toBeUndefined();
  const old = setup(api);
  const pendingRead = old.open();
  old.dispose();
  await pendingRead;
  expect(old.snapshot().page).toBeUndefined();
  expect(old.snapshot().stations).toEqual([]);
});

test('station access is removed at logout and when an owner switches to staff', async () => {
  const session = testSession();
  await session.start();
  await session.login('owner.test', '');
  session.openKitchen();
  const home = session.snapshot();
  if (home.page !== 'home' || !home.board) throw new Error('Missing board');
  await session.refresh(home.identity.roles[2]);
  expect('board' in session.snapshot()).toBe(false);
  expect(home.board.snapshot().page).toBeUndefined();
  await session.refresh(home.identity.roles[0]);
  session.openKitchen();
  const second = session.snapshot();
  if (second.page !== 'home' || !second.board) throw new Error('Missing owner board');
  await session.refresh(home.identity.roles[1]);
  expect(second.board.snapshot().page).toBeUndefined();
  expect(session.hasKitchen).toBe(false);
  expect(home.board.snapshot().page).toBeUndefined();
  session.openKitchen();
  expect('board' in session.snapshot()).toBe(false);
  await session.logout();
  await session.login('kitchen.test', '');
  expect(session.hasKitchen).toBe(true);
  expect(session.ordering).toBeUndefined();
  await session.logout();
  expect(session.hasKitchen).toBe(false);
});
