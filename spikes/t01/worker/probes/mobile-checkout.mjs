import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApi } from '../../../../apps/api/dist/local/mobile.mjs';

export async function verifyCheckout({ db, client, origin, staff, kitchen, owner, me, chef, call }) {
  const manager = client.orders(owner, me.roles[0]);
  const waiter = client.orders(staff, me.roles[1]);
  const active = await manager.tickets({});
  const id = active.tickets[0].id;
  const api = client.checkout(owner, me.roles[0], id);
  const unit = client.kitchen(kitchen, chef.roles[0]);
  const denied = { code: 'denied' };
  await assert.rejects(() => client.checkout(owner, me.roles[1], id).load(), denied);
  await assert.rejects(() => client.checkout(staff, me.roles[0], id).load(), denied);
  await assert.rejects(() => client.checkout(kitchen, chef.roles[0], id).history(), denied);
  await assert.rejects(() => waiter.tickets({ status: 'CLOSED' }), denied);
  const headers = {
    'X-Location-Id': 'restaurant',
    'X-Kanghan-Role': 'STAFF',
    Authorization: `Bearer ${owner}`,
  };
  assert.equal((await call('/tickets?status=CLOSED', headers)).status, 403);
  assert.equal((await call(`/tickets/${id}/settlement?portions=1`, headers)).status, 403);
  const old = (
    await (await call(`/tickets/${id}/settlement`, { ...headers, 'X-Kanghan-Role': 'OWNER' })).json()
  ).data;
  assert.equal('unitIds' in old.bills[0], false);
  const { sheet } = await api.load();
  const [first, last] = sheet.bills;
  assert.deepEqual(
    [sheet.version, sheet.itemSubtotalLak, sheet.paidLak, sheet.dueLak],
    [4, 65000, 20000, 45000],
  );
  assert.deepEqual(
    sheet.bills.map((b) => [b.unitIds.length, b.subtotalLak, b.dueLak]),
    [
      [2, 50000, 30000],
      [1, 15000, 15000],
    ],
  );
  const post = (kind, body, key = randomUUID()) => api.commit({ kind, body }, key);
  const cash = (tenderedLak) => ({ method: 'CASH', tenderedLak });
  const transfer = (amountLak, reference) => ({
    method: 'TRANSFER',
    amountLak,
    verifiedByOwner: true,
    reference,
  });
  const tender = (expectedVersion, billId, ...tenders) => ({ expectedVersion, billId, tenders });
  await assert.rejects(() => post('reopen', { expectedVersion: 4 }), { code: 'BILL_PROTECTED' });
  await assert.rejects(() => post('close', { expectedVersion: 4 }), { code: 'NOT_FULLY_SETTLED' });
  await assert.rejects(() => api.quote(tender(4, first.billId, transfer(30001, 'EXCESS'))), {
    code: 'TRANSFER_EXCEEDS_DUE',
  });
  console.log(
    'PASS: signed Owner sees original portions and balances after partial payment, narrowed Staff and Production denied',
  );
  const body = tender(4, first.billId, transfer(17500, 'mobile-A'), cash(20000));
  const preview = await api.quote(body);
  assert.deepEqual(
    [preview.appliedCashLak, preview.transferLak, preview.changeLak, preview.ticketDueLak],
    [12500, 17500, 7500, 15000],
  );
  assert.equal((await api.history()).entries.length, 1);
  const key = randomUUID();
  const interrupted = createApi(origin, async (url, init) => {
    const response = await fetch(url, init);
    if (url.endsWith('/payments') && response.ok) throw new Error('Lost reply');
    return response;
  }).checkout(owner, me.roles[0], id);
  await assert.rejects(() => interrupted.commit({ kind: 'payments', body }, key), { code: 'offline' });
  const mixed = await post('payments', body, key);
  assert.deepEqual(await post('payments', body, key), mixed);
  assert.equal(mixed.changeLak, 7500);
  assert.equal((await api.history()).entries.length, 2);
  await assert.rejects(() => post('payments', tender(5, last.billId, transfer(100, 'MOBILE-a'))), {
    code: 'TRANSFER_ALREADY_RECORDED',
  });
  const finish = tender(5, last.billId, cash(20000));
  const race = await Promise.allSettled([post('payments', finish), post('payments', finish)]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await api.history()).entries.length, 3);
  assert.equal((await api.load()).sheet.dueLak, 0);
  console.log(
    'PASS: preview has no side effects, 7500 LAK change, lost confirmation reconciled once, transfer reuse blocked, one winning final payment',
  );
  const challenge = async () => {
    try {
      await post('close', { expectedVersion: 6 });
    } catch (e) {
      assert.equal(e.count, 3);
      assert.match(e.confirmation, /^[a-f0-9]{64}$/);
      return e.confirmation;
    }
    throw new Error('Expected pending work warning');
  };
  const stale = await challenge();
  const item = (await unit.tasks('kitchen', {})).units[0];
  await unit.commit(
    {
      kind: 'move',
      action: 'START',
      ticketId: id,
      stationId: 'kitchen',
      units: [{ id: item.id, expectedVersion: item.version }],
    },
    randomUUID(),
  );
  await assert.rejects(() => post('close', { expectedVersion: 6, pendingConfirmation: stale }), {
    code: 'PRODUCTION_CHANGED',
  });
  const close = { expectedVersion: 6, pendingConfirmation: await challenge() };
  const closed = await post('close', close);
  assert.equal(closed.acknowledgedPending, 3);
  assert.equal((await manager.tickets({})).tickets.length, 0);
  assert.equal((await manager.tickets({ status: 'CLOSED', search: '#0001' })).tickets[0].id, id);
  assert.equal((await unit.tasks('kitchen', {})).units.length, 2);
  const refund = {
    expectedVersion: 7,
    paymentId: mixed.entryId,
    method: 'CASH',
    amountLak: 5000,
    reason: 'ຄືນຄ່າອາຫານ',
  };
  await assert.rejects(() => post('refunds', { ...refund, amountLak: 12501 }), {
    code: 'REFUND_EXCEEDS_BALANCE',
  });
  const reversal = await post('refunds', refund);
  assert.equal(reversal.refundableLak, 7500);
  await post('refunds', { ...refund, ...transfer(2500, 'return-A'), expectedVersion: 8 });
  const result = (await api.load()).sheet;
  assert.deepEqual(
    [result.status, result.dueLak, result.netLak, result.refundedLak],
    ['CLOSED', 0, 57500, 7500],
  );
  const ledger = await api.history();
  assert.equal(ledger.entries.length, 5);
  const credit = ledger.entries.find((row) => row.entryId === mixed.entryId);
  assert.deepEqual([credit.refundableCashLak, credit.refundableTransferLak], [7500, 15000]);
  assert.equal((await api.history(6)).entries.length, 2);
  console.log(
    'PASS: changed work invalidates close confirmation, closed ticket searchable, queue intact, separate cash and transfer refunds leave zero due',
  );
  const next = (
    await waiter.commit(
      {
        kind: 'create',
        body: { position: 'T21', clientTicketId: randomUUID(), businessDayId: active.businessDay.id },
      },
      randomUUID(),
    )
  ).ticket;
  const menu = await waiter.menu({});
  await waiter.commit(
    {
      kind: 'send',
      ticket: next,
      body: {
        catalogVersion: menu.catalogVersion,
        expectedVersion: 1,
        items: [{ productId: 'rice', quantity: 3, note: '' }],
      },
    },
    randomUUID(),
  );
  const second = client.checkout(owner, me.roles[0], next);
  const root = (await second.load()).sheet.bills[0];
  await second.commit({ kind: 'checkout', body: { expectedVersion: 2 } }, randomUUID());
  const groups = [root.unitIds.slice(0, 1), root.unitIds.slice(1)];
  const split = { billId: root.billId, expectedVersion: 3, groups };
  await assert.rejects(() => second.split({ ...split, groups: [groups[0], groups[0]] }), {
    code: 'INVALID_SPLIT',
  });
  const plan = await second.split(split);
  assert.deepEqual(
    plan.groups.map((b) => b.subtotalLak),
    [25000, 50000],
  );
  await second.commit({ kind: 'split', body: split }, randomUUID());
  assert.deepEqual(
    (await second.load()).sheet.bills.map((b) => b.subtotalLak),
    [25000, 50000],
  );
  await second.commit({ kind: 'reopen', body: { expectedVersion: 4 } }, randomUUID());
  assert.equal((await second.load()).sheet.bills[0].unitIds.length, 3);
  const entries = (await db.prepare('SELECT COUNT(*) AS n FROM payment_entries').first()).n;
  assert.equal(entries, 5);
  console.log(
    'PASS: lock, duplicate portion rejected, split preview and issue, unpaid reopen restores all 3 portions',
  );
  console.log(
    `EVIDENCE checkout ${JSON.stringify({ total: result.itemSubtotalLak, net: result.netLak, refund: result.refundedLak, due: result.dueLak, entries, change: mixed.changeLak, pending: closed.acknowledgedPending, split: plan.groups.map((b) => b.subtotalLak) })}`,
  );
}
