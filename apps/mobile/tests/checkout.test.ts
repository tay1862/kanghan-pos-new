import { expect, test } from 'bun:test';
import { ClientError } from '../src/api';
import { amount, Cashier } from '../src/checkout/cashier';
import {
  type Account,
  type Change,
  type CheckoutApi,
  checkoutApi,
  validateAccount,
} from '../src/checkout/gateway';
import { receiptHtml } from '../src/checkout/receipt-html';
import { testSession } from './fixtures/session';
import { SampleRestaurant, sampleId } from './fixtures/orders';

const till = (api: CheckoutApi) =>
  new Cashier(
    api,
    sampleId,
    () => {},
    () => {},
  );
async function fixture(lock = true) {
  const db = new SampleRestaurant(true, sampleId);
  const ticket = (await db.tickets({})).tickets[0];
  const api = db.checkout(ticket.id);
  const c = till(api);
  await c.open();
  if (lock) {
    c.begin('checkout');
    await commit(c);
  }
  return { db, ticket, api, c };
}
async function commit(c: Cashier) {
  await c.confirm();
  expect(c.snapshot().stage).toBe('receipt');
  expect(c.snapshot().pending).toBeUndefined();
  await c.open();
}
async function cash(c: Cashier, value = '45000') {
  c.pay(0);
  c.edit({ cash: value });
  await c.previewPayment();
  expect(c.snapshot().stage).toBe('review');
}
async function mixed(c: Cashier) {
  c.pay(0);
  c.method('MIXED');
  c.edit({ cash: '30,000', transfer: '20,000', reference: 'sale-001' });
  c.edit({ checked: true });
  await c.previewPayment();
  expect(c.snapshot().review?.quote).toMatchObject({
    changeLak: 5000,
    appliedCashLak: 25000,
    transferLak: 20000,
  });
  await commit(c);
}
test('whole kip in Lao, Thai and Latin digits, unambiguous thousands only', () => {
  for (const s of ['໕໐,໐໐໐', '๕๐๐๐๐', ' 50,000 ', '50000']) expect(amount(s)).toBe(50000);
  for (const s of ['-50', '0', '1e3', '9,00', '1 000', '1.50', '45,000.00', '9007199254740992'])
    expect(amount(s)).toBe(0);
});
test('account must match the ticket, portions, prices, payments and balances', async () => {
  const { api, ticket } = await fixture();
  for (const mutate of [
    (a: Account) => a.sheet.version++,
    (a: Account) => a.sheet.dueLak--,
    (a: Account) => a.sheet.bills[0].netLak++,
    (a: Account) => a.sheet.bills[0].unitIds.push(a.ticket.portions[0].unitId),
    (a: Account) => a.ticket.portions[0].unitPriceLak++,
  ]) {
    const a = await api.load();
    mutate(a);
    expect(() => validateAccount(a, ticket.id)).toThrow();
  }
});
test('receipt uses settled totals, retains price changes, and leaves private data off the page', async () => {
  const { c, api } = await fixture();
  const location = 'Kanghan & <Shop>';
  const make = (account: Account) => receiptHtml({ account, location, locale: 'en' });
  const open = await api.load();
  expect(() => make(open)).toThrow('Print requires a closed ticket');
  await cash(c);
  await commit(c);
  c.begin('close');
  await c.confirm();
  await c.confirm(true);
  const account = await api.load();
  const first = account.ticket.portions[0];
  const name = 'Rice <with greens>';
  account.ticket.portions = [
    { ...first, unitPriceLak: 20000, note: 'private guest note', names: { ...first.names, en: name } },
    { ...first, unitId: sampleId(), unitPriceLak: 25000, names: { ...first.names, en: name } },
    { ...first, unitId: sampleId(), status: 'CANCELLED', names: { ...first.names, en: 'Voided dish' } },
  ];
  expect(make(account)).toContain('Kanghan &amp; &lt;Shop&gt;');
  expect(make(account)).toContain('1 × Rice &lt;with greens&gt;</td><td>20,000 ₭');
  expect(make(account)).toContain('1 × Rice &lt;with greens&gt;</td><td>25,000 ₭');
  expect(make(account)).toContain('Net received</td><td>45,000 ₭');
  expect(make(account)).not.toMatch(/private guest note|Voided dish/);
  account.sheet.itemSubtotalLak++;
  expect(() => make(account)).toThrow('Receipt items do not match the settled amount');
});
test('no transfer without verification, changing the details clears it and overpayment is blocked', async () => {
  const { c } = await fixture();
  c.pay(0);
  c.method('TRANSFER');
  c.edit({ reference: 'txn-101', transfer: '45000' });
  await c.previewPayment();
  expect(c.snapshot().error).toBe('VERIFY');
  c.edit({ checked: true });
  c.edit({ reference: 'txn-102' });
  expect(c.snapshot().form.checked).toBe(false);
  c.edit({ checked: true });
  c.edit({ transfer: '45001' });
  expect(c.snapshot().form.checked).toBe(false);
  await c.previewPayment();
  expect(c.snapshot().error).toBe('TRANSFER_EXCEEDS_DUE');
  c.method('CASH');
  expect(c.snapshot().form.reference).toBe('');
});
test('one split destination per portion, no empty groups, totals conserved, unpaid reopen merges the bills', async () => {
  const { db } = await fixture(false);
  const ticket = (await db.tickets({})).tickets[1];
  await db.commit(
    {
      kind: 'send',
      ticket: ticket.id,
      body: {
        expectedVersion: ticket.version,
        catalogVersion: 1,
        items: [{ productId: 'tea', quantity: 2, note: '' }],
      },
    },
    sampleId(),
  );
  const c = till(db.checkout(ticket.id));
  await c.open();
  c.begin('split');
  c.resize(3);
  c.assign(2);
  c.assign(2);
  await c.previewSplit();
  expect(c.snapshot().error).toBe('INVALID_SPLIT');
  c.choose(1);
  c.assign(1);
  await c.previewSplit();
  expect(c.snapshot().review?.plan?.groups.map((g) => g.unitIds.length)).toEqual([1, 1, 1]);
  const total = c.snapshot().account?.sheet.itemSubtotalLak;
  await commit(c);
  expect(c.snapshot().account?.sheet.bills).toHaveLength(3);
  expect(c.snapshot().account?.sheet.dueLak).toBe(total);
  c.begin('reopen');
  await commit(c);
  expect(c.snapshot().account?.sheet.bills).toHaveLength(1);
  expect(c.snapshot().account?.sheet.dueLak).toBe(total);
});
test('partial transfer locks reopening, duplicate reference is case insensitive and no premature closure', async () => {
  const { c } = await fixture();
  for (const reference of ['TX-21', 'tx-21']) {
    c.pay(0);
    c.method('TRANSFER');
    c.edit({ reference, transfer: '12000' });
    c.edit({ checked: true });
    await c.previewPayment();
    if (reference === 'TX-21') {
      await commit(c);
      c.begin('reopen');
      c.begin('close');
      expect(c.snapshot().stage).toBe('overview');
      expect(c.snapshot().account?.sheet.dueLak).toBe(33000);
    } else expect(c.snapshot().error).toBe('TRANSFER_ALREADY_RECORDED');
  }
});
test('only credited cash can be refunded and pre-close corrections restore the balance due', async () => {
  const { c } = await fixture();
  await mixed(c);
  await c.ledger();
  const row = c.snapshot().history?.entries[0];
  if (!row) throw Error('Missing payment');
  c.refund(row, 'CASH');
  c.edit({ cash: '25001' });
  c.previewRefund();
  expect(c.snapshot().error).toBe('CREDIT');
  c.edit({ cash: '5000' });
  c.previewRefund();
  expect(c.snapshot().error).toBe('REASON');
  c.edit({ reason: 'ຄືນເງິນ' });
  c.previewRefund();
  await commit(c);
  expect(c.snapshot().account?.sheet).toMatchObject({
    dueLak: 5000,
    paidLak: 45000,
    refundedLak: 5000,
    netLak: 40000,
  });
  await c.ledger();
  expect(c.snapshot().history?.entries[1]).toMatchObject({
    refundableCashLak: 20000,
    refundableTransferLak: 20000,
  });
});
test('a second tap on close cannot accept the kitchen warning, post-close refund creates no debt', async () => {
  const { c, db } = await fixture();
  await mixed(c);
  c.begin('close');
  await c.confirm();
  expect(c.snapshot().review?.warning).toBe(1);
  await c.confirm();
  expect(c.snapshot().stage).toBe('review');
  await c.confirm(true);
  expect(c.snapshot().stage).toBe('receipt');
  await c.open();
  expect((await db.tickets({ status: 'CLOSED' })).tickets).toHaveLength(1);
  await c.ledger();
  const row = c.snapshot().history?.entries[0];
  if (!row) throw Error('Missing payment');
  c.refund(row, 'TRANSFER');
  c.edit({ transfer: '20000', reference: 'RTN-21', reason: 'ຄືນເງິນ' });
  c.previewRefund();
  expect(c.snapshot().error).toBe('VERIFY');
  c.edit({ checked: true });
  c.previewRefund();
  await commit(c);
  expect(c.snapshot().account?.sheet).toMatchObject({
    status: 'CLOSED',
    netLak: 25000,
    dueLak: 0,
    pendingCount: 1,
  });
});
test('unknown result holds the original request and key across double taps and retry', async () => {
  const { api } = await fixture();
  const attempts: { key: string; change: Change }[] = [];
  const c = till({
    ...api,
    async commit(change, key) {
      attempts.push({ key, change: structuredClone(change) });
      const receipt = await api.commit(change, key);
      if (attempts.length === 1) throw new ClientError('offline');
      return receipt;
    },
  });
  await c.open();
  await cash(c);
  await Promise.all([c.confirm(), c.confirm()]);
  expect(c.snapshot().error).toBe('UNKNOWN');
  c.back();
  c.edit({ cash: '99999' });
  await c.open();
  await c.confirm();
  expect(attempts).toHaveLength(1);
  await Promise.all([c.retry(), c.retry()]);
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  expect(c.snapshot().stage).toBe('receipt');
  expect((await api.history()).entries).toHaveLength(1);
});
test('conflicting payment forces a new balance before a replacement payment', async () => {
  const { api, c } = await fixture();
  const other = till(api);
  await other.open();
  await cash(c);
  await cash(other, '10000');
  await commit(other);
  await c.confirm();
  expect(c.snapshot().stage).toBe('reload');
  await c.open();
  expect(c.snapshot().account?.sheet.dueLak).toBe(35000);
  expect(c.snapshot().form.cash).toBe('');
});
test('incorrect preview cannot reach confirmation, malformed receipt never claims success', async () => {
  const { api } = await fixture();
  let wrong = true;
  const c = till({
    ...api,
    async quote(body) {
      const q = await api.quote(body);
      return wrong ? { ...q, changeLak: q.changeLak + 1 } : q;
    },
    async commit(change, key) {
      return { ...(await api.commit(change, key)), ticketId: sampleId() };
    },
  });
  await c.open();
  c.pay(0);
  c.edit({ cash: '50000' });
  await c.previewPayment();
  expect(c.snapshot()).toMatchObject({ error: 'protocol', stage: 'pay' });
  wrong = false;
  await c.previewPayment();
  await c.confirm();
  expect(c.snapshot().error).toBe('UNKNOWN');
  expect(c.snapshot().receipt).toBeUndefined();
  expect(c.snapshot().pending).toBeDefined();
});
test('history follows a strictly decreasing cursor and does not append duplicate pages', async () => {
  const { api, c, ticket } = await fixture();
  for (let i = 0; i < 21; i++) {
    await cash(c, '1000');
    await commit(c);
  }
  await c.ledger();
  expect(c.snapshot().history?.entries).toHaveLength(20);
  const cursor = c.snapshot().history?.nextBeforeVersion;
  if (!cursor) throw Error('Missing next ledger page');
  await c.ledger(true);
  await c.ledger(true);
  expect(new Set(c.snapshot().history?.entries.map((r) => r.entryId)).size).toBe(21);
  const wrong = checkoutApi(ticket.id, async () => api.history());
  await expect(wrong.history(cursor)).rejects.toThrow();
});
test('late reads after disposal cannot reveal the previous account', async () => {
  const { api } = await fixture();
  const result = Promise.withResolvers<Account>();
  const c = till({ ...api, load: () => result.promise });
  const reading = c.open();
  c.dispose();
  result.resolve(await api.load());
  await reading;
  expect(c.snapshot().account).toBeUndefined();
});
test('expired credentials trigger immediate session clearing', async () => {
  const { api } = await fixture();
  let reason = '';
  const c = new Cashier(
    {
      ...api,
      async commit() {
        throw new ClientError('expired');
      },
    },
    sampleId,
    () => {},
    (code) => {
      reason = code;
      c.dispose();
    },
  );
  await c.open();
  await cash(c);
  await c.confirm();
  expect(reason).toBe('expired');
  expect(c.snapshot().account).toBeUndefined();
  expect(c.snapshot().pending).toBeUndefined();
});
test('checkout is restricted to an Owner with an active ticket and disposed at sign-out', async () => {
  const session = testSession();
  await session.start();
  for (const username of ['staff.test', 'owner.test']) {
    await session.login(username, '');
    const desk = session.ordering;
    if (!desk) throw Error('Missing order desk');
    await desk.tickets();
    await desk.detail(desk.snapshot().list?.tickets[0].id ?? '');
    session.openCheckout();
    const home = session.snapshot();
    if (home.page !== 'home') throw Error('Missing role');
    const c = home.cashier;
    expect(!!c).toBe(username === 'owner.test');
    await session.logout();
    expect(c?.snapshot().account).toBeUndefined();
  }
});
