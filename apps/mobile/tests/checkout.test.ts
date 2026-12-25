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
test('receipt requires an immutable issued snapshot and ignores later refunds and menu prices', async () => {
  const { c, api } = await fixture();
  const location = 'New location name';
  const make = (account: Account) => receiptHtml({ account, location, locale: 'en' });
  const open = await api.load();
  expect(() => make(open)).toThrow('Print requires a closed ticket');
  await cash(c);
  await commit(c);
  c.begin('close');
  await c.confirm();
  await c.confirm(true);
  const account = await api.load();
  expect(() => make(account)).toThrow(); // no fabricated historical document
  const name = 'Rice <with greens>';
  account.ticket.originalReceipt = {
    receiptId: sampleId(), ticketId: account.ticket.id, ticketNo: account.ticket.ticketNo,
    position: account.ticket.position, locationName: 'Kanghan & <Shop>',
    businessDate: '2026-12-06', issuedAt: '2026-12-06T12:00:00.000Z',
    grossLak: 45000, discountLak: 0, totalLak: 45000,
    cashLak: 25000, transferLak: 20000, tenderedLak: 30000, changeLak: 5000, priorRefundLak: 0,
    lines: [
      { name, names: { en: name }, quantity: 1, unitPriceLak: 20000, modifiers: [] },
      { name, names: { en: name }, quantity: 1, unitPriceLak: 25000, modifiers: [] },
    ],
  };
  const html = make(account);
  expect(html).toContain('Kanghan &amp; &lt;Shop&gt;');
  expect(html).toContain('1 × Rice &lt;with greens&gt;</td><td>20,000 ₭');
  expect(html).toContain('1 × Rice &lt;with greens&gt;</td><td>25,000 ₭');
  expect(html).toContain('Net received</td><td>45,000 ₭');
  expect(html).toContain('Change</td><td>5,000 ₭');
  expect(html).toContain('Transfer</td><td>20,000 ₭');
  expect(html).toContain('COPY');
  account.ticket.portions[0].name = 'New menu name';
  account.ticket.portions[0].unitPriceLak = 60000;
  account.sheet.netLak = 0; account.sheet.refundedLak = 45000;
  expect(make(account)).toBe(html);
  account.ticket.originalReceipt.grossLak++;
  expect(() => make(account)).toThrow();
});
test('selected bill receipt and linked refund credit render separately', async () => {
  const { c, api } = await fixture();
  await cash(c); await commit(c); c.begin('close'); await c.confirm(); await c.confirm(true);
  const account=await api.load(), ticket=account.ticket, billId=sampleId(), creditId=sampleId();
  ticket.billReceipts=[{
    receiptId:billId,billId,billPosition:2,ticketId:ticket.id,ticketNo:ticket.ticketNo,position:ticket.position,
    locationName:'Kanghan',businessDate:'2026-12-06',issuedAt:'2026-12-06T12:00:00.000Z',
    grossLak:45000,discountLak:5000,totalLak:40000,cashLak:25000,transferLak:15000,
    tenderedLak:30000,changeLak:5000,priorRefundLak:0,
    lines:[{name:'Rice',names:{en:'Rice'},quantity:1,unitPriceLak:45000,modifiers:[]}],
  }];
  ticket.creditReceipts=[{
    receiptId:creditId,originalReceiptId:billId,billId,billPosition:2,ticketId:ticket.id,ticketNo:ticket.ticketNo,
    position:ticket.position,locationName:'Kanghan',businessDate:'2026-12-07',originalBusinessDate:'2026-12-06',
    issuedAt:'2026-12-07T10:00:00.000Z',cashLak:25000,transferLak:15000,totalLak:40000,reason:'Returned & corrected',
  }];
  const bill=receiptHtml({account,location:'Kanghan',locale:'en',documentId:billId});
  expect(bill).toContain('Bill 2'); expect(bill).toContain('40,000 ₭'); expect(bill).toContain('Discount');
  expect(bill).not.toContain(creditId);
  const credit=receiptHtml({account,location:'Kanghan',locale:'en',documentId:creditId});
  expect(credit).toContain('Refund credit note'); expect(credit).toContain(creditId); expect(credit).toContain(billId);
  expect(credit).toContain('−40,000 ₭'); expect(credit).toContain('Returned &amp; corrected');
  expect(credit).toContain('2026-12-07'); expect(credit).not.toContain('Gross subtotal');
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
test('refund cannot be initiated before close, even after paying in full', async () => {
  const { c } = await fixture();
  await mixed(c);
  await c.ledger();
  c.refund(0);
  expect(c.snapshot().stage).toBe('history');
  expect(c.snapshot().account?.sheet.refundedLak).toBe(0);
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
  c.refund(0);
  c.edit({ reference:'RTN-21', reason:'ຄືນເງິນ' });
  c.previewRefund();
  expect(c.snapshot().error).toBe('VERIFY');
  c.edit({ checked: true });
  c.previewRefund();
  await commit(c);
  expect(c.snapshot().account?.sheet).toMatchObject({
    status: 'CLOSED',
    netLak: 0,
    refundedLak: 45000,
    dueLak: 0,
    pendingCount: 1,
  });
  await c.ledger();
  c.refund(0);
  expect(c.snapshot().stage).toBe('history');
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

test('discount review is exact, rejects malformed inputs, and locks after payment', async () => {
  const { c, api } = await fixture();
  c.begin('discount');
  c.selectDiscount('PERCENT');
  c.edit({ discount: '12.5' });
  c.previewDiscount();
  expect(c.snapshot().error).toBe('DISCOUNT_REASON');
  c.edit({ reason: 'QA promotion', discount: '100.01' });
  c.previewDiscount();
  expect(c.snapshot().error).toBe('INVALID_DISCOUNT');
  c.edit({ discount: '12.5' });
  c.previewDiscount();
  expect(c.snapshot().stage).toBe('review');
  expect(c.snapshot().review?.change.body).toMatchObject({ mode: 'PERCENT', basisPoints: 1250 });
  await commit(c);
  const account = await api.load();
  expect(account.sheet.itemSubtotalLak).toBe(45000);
  expect(account.sheet.discountLak).toBe(5625);
  expect(account.sheet.dueLak).toBe(39375);
  c.begin('discount');
  c.edit({ discount: '5000', reason: 'QA fixed promotion' });
  c.previewDiscount();
  await commit(c);
  expect(c.snapshot().account?.sheet.dueLak).toBe(40000);
  await cash(c, '10000');
  await commit(c);
  c.begin('discount');
  expect(c.snapshot().stage).toBe('overview');
});
