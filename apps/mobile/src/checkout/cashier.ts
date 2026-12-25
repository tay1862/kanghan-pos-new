import { discountInput, paymentInput, refundInput, splitInput } from '@kanghan/contracts';
import { discountTotal, quoteTender } from '@kanghan/domain';
import { ClientError } from '../api';
import { OrderIssue } from '../orders/gateway';
import {
  type Account,
  type CheckoutApi,
  type Change,
  type Ledger,
  type Quote,
  type Split,
  type Receipt,
  check,
  checkGroups,
  checkPortions,
  checkQuote,
  liveUnits,
  PendingWork,
} from './gateway';

type Method = 'CASH' | 'TRANSFER';
type Form = { cash: string; transfer: string; reference: string; checked: boolean; reason: string; discount: string };
type Review = { change: Change; quote?: Quote; plan?: Split; warning?: number };
type Stage = 'overview' | 'pay' | 'discount' | 'split' | 'history' | 'refund' | 'review' | 'receipt' | 'reload';
export type CashierState = {
  stage: Stage;
  busy: boolean;
  account?: Account;
  error?: string;
  form: Form;
  mode: Method | 'MIXED';
  discountMode: 'FIXED' | 'PERCENT';
  bill: number;
  groups: number[];
  parts: number;
  destination: number;
  review?: Review;
  receipt?: Receipt;
  action?: Change['kind'];
  history?: Ledger;
  pending?: { key: string; change: Change };
};
const blank = (): Form => ({ cash: '', transfer: '', reference: '', checked: false, reason: '', discount: '' });
const initial = (): CashierState => ({
  stage: 'overview',
  busy: false,
  form: blank(),
  mode: 'CASH',
  discountMode: 'FIXED',
  bill: 0,
  groups: [],
  parts: 2,
  destination: 1,
});
export function amount(input: string) {
  const digits = input.trim().replace(/[໐-໙๐-๙]/g, (c) => String(c.charCodeAt(0) % 16));
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(digits)) return 0;
  const value = Number(digits.replaceAll(',', ''));
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}
export function cashPreview(s: CashierState) {
  const bill = s.account?.sheet.bills[s.bill];
  if (!bill) return;
  const cash = s.mode !== 'TRANSFER' ? amount(s.form.cash) : 0;
  const transfer = s.mode !== 'CASH' ? amount(s.form.transfer) : 0;
  if ((s.mode !== 'TRANSFER' && !cash) || (s.mode !== 'CASH' && !transfer)) return;
  try {
    return quoteTender(bill.dueLak, [
      ...(cash ? [{ method: 'CASH' as const, tenderedLak: cash }] : []),
      ...(transfer
        ? [{ method: 'TRANSFER' as const, amountLak: transfer, verifiedByOwner: s.form.checked }]
        : []),
    ]);
  } catch {
    return;
  }
}
// Aggregate original tender is server-provided and independent of paginated history.
export function refundableBill(account: Account | undefined, index: number) {
  const bill = account?.sheet.bills[index];
  if (account?.sheet.status !== 'CLOSED' || !bill || bill.refundedLak ||
      !bill.paidLak || bill.paidLak !== bill.subtotalLak ||
      (bill.originalCashLak ?? 0) + (bill.originalTransferLak ?? 0) !== bill.paidLak) return;
  return bill;
}
const conflict = new Set([
  'BILL_INCONSISTENT',
  'BILL_PROTECTED',
  'BILL_SETTLED',
  'BILL_CONFLICT',
  'TICKET_CONFLICT',
  'TICKET_LOCKED',
  'TICKET_MERGED',
  'TICKET_CLOSED',
  'DAY_CLOSED',
  'NOT_IN_CHECKOUT',
  'NOT_FULLY_SETTLED',
  'NOT_FOUND',
  'PRODUCTION_CHANGED',
  'REFUND_EXCEEDS_BALANCE',
  'REFUND_ALREADY_RECORDED',
  'REFUND_REQUIRES_CLOSED',
  'IDEMPOTENCY_CONFLICT',
]);
const stageFor = (kind: Change['kind']): Stage =>
  kind === 'payments' ? 'pay' : kind === 'refunds' ? 'refund' : kind === 'split' ? 'split' : kind === 'discount' ? 'discount' : 'overview';

export class Cashier {
  private state = initial();
  private disposed = false;
  private listeners = new Set<() => void>();
  constructor(
    private api: CheckoutApi,
    private uuid: () => string,
    private leave: (home: boolean) => void,
    private revoked: (code: 'denied' | 'expired') => void,
  ) {}
  private printKey?: { key: string; receiptId: string };
  private printBusy = false;
  async recordReceiptCopy(receiptId: string) {
    const ticket = this.state.account?.ticket;
    const documentIds = [ticket?.originalReceipt?.receiptId, ...(ticket?.billReceipts ?? []).map(r => r.receiptId),
      ...(ticket?.creditReceipts ?? []).map(r => r.receiptId)];
    if (this.disposed || this.printBusy || this.blocked || ticket?.status !== 'CLOSED' ||
        !documentIds.includes(receiptId) || !this.api.recordReceiptCopy)
      throw new Error('Receipt copy unavailable');
    // Preserve the key on an uncertain response. Only a confirmed audit
    // permits opening the system print dialog; payment is not touched.
    if (this.printKey?.receiptId !== receiptId) this.printKey = { key: this.uuid(), receiptId };
    this.printBusy = true;
    try {
      await this.api.recordReceiptCopy(receiptId, this.printKey.key);
      this.printKey = undefined;
      if (this.disposed) throw new Error('Receipt copy unavailable');
    } finally { this.printBusy = false; }
  }
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  dispose() {
    this.disposed = true;
    this.state = initial();
    this.listeners.clear();
  }
  private set(patch: Partial<CashierState>) {
    this.replace({ ...this.state, ...patch });
  }
  private replace(value: CashierState) {
    if (this.disposed) return;
    this.state = value;
    for (const fn of this.listeners) fn();
  }
  private get blocked() {
    return this.disposed || this.state.busy || !!this.state.pending;
  }
  private error(e: unknown) {
    if (this.disposed) return;
    if (e instanceof ClientError && (e.code === 'denied' || e.code === 'expired')) return this.revoked(e.code);
    const error = e instanceof ClientError || e instanceof OrderIssue ? e.code : 'protocol';
    if (conflict.has(error) || !this.state.account) this.replace({ ...initial(), stage: 'reload', error });
    else this.set({ error });
  }
  private async read(fn: () => Promise<void>) {
    if (this.blocked) return;
    this.set({ busy: true, error: undefined });
    try {
      await fn();
    } catch (e) {
      this.error(e);
    } finally {
      this.set({ busy: false });
    }
  }
  async open() {
    await this.read(async () => {
      const account = await this.api.load();
      this.replace({ ...initial(), account });
    });
  }
  back() {
    if (this.blocked) return;
    const s = this.state;
    if (s.stage === 'review' && s.review) {
      this.set({ stage: stageFor(s.review.change.kind), review: undefined, error: undefined });
      return;
    }
    if (s.stage === 'receipt') return void this.open();
    if (s.stage === 'overview' || s.stage === 'reload') return this.leave(false);
    if (s.stage === 'refund') {
      this.set({ stage: 'history', error: undefined, form: blank() });
      return;
    }
    this.replace({ ...initial(), account: s.account });
  }
  home() {
    if (!this.blocked) this.leave(true);
  }
  begin(action: 'checkout' | 'reopen' | 'close' | 'split' | 'discount') {
    const { account, stage } = this.state;
    if (this.blocked || !account || stage !== 'overview') return;
    const { sheet, ticket } = account;
    if (sheet.status === 'CLOSED') return;
    if (action === 'close') {
      if (sheet.status !== 'CHECKOUT' || sheet.dueLak !== 0) return;
    } else if (sheet.paidLak) return;
    if (action === 'discount') {
      if (sheet.status !== 'CHECKOUT') return;
      this.set({ stage: 'discount', discountMode: 'FIXED', form: blank(), error: undefined });
      return;
    }
    if (action === 'split') {
      if (sheet.bills.length !== 1 || liveUnits(ticket).length < 2) return;
      this.set({
        stage: 'split',
        parts: 2,
        destination: 1,
        groups: liveUnits(ticket).map(() => 0),
        error: undefined,
      });
      return;
    }
    if (
      (action === 'reopen' && sheet.status !== 'CHECKOUT') ||
      (action === 'checkout' && sheet.status === 'CHECKOUT')
    )
      return;
    this.review({ change: { kind: action, body: { expectedVersion: sheet.version } } });
  }
  choose(destination: number) {
    if (
      this.blocked ||
      this.state.stage !== 'split' ||
      !Number.isInteger(destination) ||
      destination < 0 ||
      destination >= this.state.parts
    )
      return;
    this.set({ destination });
  }
  resize(parts: number) {
    const s = this.state;
    if (
      this.blocked ||
      s.stage !== 'split' ||
      !Number.isInteger(parts) ||
      parts < 2 ||
      parts > Math.min(999, s.groups.length)
    )
      return;
    this.set({
      parts,
      destination: parts - 1,
      groups: s.groups.map((v) => (v < parts ? v : 0)),
      error: undefined,
    });
  }
  assign(i: number) {
    const { groups, destination, stage } = this.state;
    if (this.blocked || stage !== 'split' || groups[i] === undefined) return;
    this.set({ groups: groups.map((v, k) => (k === i ? destination : v)), error: undefined });
  }
  async previewSplit() {
    const { account, stage, groups, parts } = this.state;
    if (this.blocked || stage !== 'split' || !account) return;
    const { sheet, ticket } = account;
    const split = Array.from({ length: parts }, (): string[] => []);
    for (const [i, u] of liveUnits(ticket).entries()) split[groups[i]].push(u.unitId);
    if (split.some((g) => !g.length)) return this.set({ error: 'INVALID_SPLIT' });
    const body = splitInput.parse({
      expectedVersion: sheet.version,
      billId: sheet.bills[0].billId,
      groups: split,
    });
    await this.read(async () => {
      const plan = await this.api.split(body);
      check(plan.itemSubtotalLak === sheet.itemSubtotalLak);
      checkGroups(plan.groups, split);
      check((plan.discountLak ?? 0) === (sheet.discountLak ?? 0));
      checkPortions(ticket, plan.groups, sheet.discountLak ?? 0);
      this.review({ change: { kind: 'split', body }, plan });
    });
  }
  pay(index: number) {
    const { stage, account } = this.state;
    if (
      this.blocked ||
      stage !== 'overview' ||
      account?.sheet.status !== 'CHECKOUT' ||
      !account.sheet.bills[index]?.dueLak
    )
      return;
    this.set({ stage: 'pay', mode: 'CASH', bill: index, form: blank(), error: undefined });
  }
  method(mode: CashierState['mode']) {
    if (this.blocked || this.state.stage !== 'pay' || mode === this.state.mode) return;
    this.set({ mode, form: blank(), error: undefined });
  }
  edit(patch: Partial<Form>) {
    if (this.blocked || !['pay', 'refund', 'discount'].includes(this.state.stage)) return;
    const form = { ...this.state.form, ...patch };
    if (patch.reference !== undefined || patch.transfer !== undefined || patch.cash !== undefined)
      form.checked = false;
    this.set({ form, error: undefined });
  }
  selectDiscount(mode: CashierState['discountMode']) {
    if (this.blocked || this.state.stage !== 'discount') return;
    this.set({ discountMode: mode, form: { ...this.state.form, discount: '' }, error: undefined });
  }
  previewDiscount() {
    const { stage, account, form, discountMode } = this.state;
    if (this.blocked || stage !== 'discount' || !account || account.sheet.paidLak) return;
    const digits = form.discount.trim().replace(/[໐-໙๐-๙]/g, (c) => String(c.charCodeAt(0) % 16));
    // Explicit zero removes a previous discount; empty or invalid input never does.
    const valid = discountMode === 'FIXED'
      ? /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(digits)
      : /^\d{1,3}(?:\.\d{1,2})?$/.test(digits);
    if (!valid) return this.set({ error: 'INVALID_DISCOUNT' });
    const percent = digits.split('.');
    const value = discountMode === 'FIXED'
      ? Number(digits.replaceAll(',', ''))
      : Number(percent[0]) * 100 + Number((percent[1] ?? '').padEnd(2, '0'));
    if (!form.reason.trim()) return this.set({ error: 'DISCOUNT_REASON' });
    const parsed = discountInput.safeParse({
      expectedVersion: account.sheet.version, reason: form.reason,
      ...(discountMode === 'FIXED' ? { mode: 'FIXED', amountLak: value } : { mode: 'PERCENT', basisPoints: value }),
    });
    if (!parsed.success) return this.set({ error: 'INVALID_DISCOUNT' });
    try {
      discountTotal(account.sheet.itemSubtotalLak, parsed.data);
      this.review({ change: { kind: 'discount', body: parsed.data } });
    } catch {
      this.set({ error: 'INVALID_DISCOUNT' });
    }
  }
  async previewPayment() {
    const s = this.state;
    if (this.blocked || s.stage !== 'pay' || !s.account) return;
    const { sheet } = s.account;
    const bill = sheet.bills[s.bill];
    const { mode, form } = s;
    const transfer = amount(form.transfer),
      cash = amount(form.cash);
    if (mode !== 'CASH') {
      if (transfer > bill.dueLak) return this.set({ error: 'TRANSFER_EXCEEDS_DUE' });
      if (!form.checked || !form.reference.trim()) return this.set({ error: 'VERIFY' });
    }
    if (!cashPreview(s)) return this.set({ error: 'INVALID_TENDER' });
    const parsed = paymentInput.safeParse({
      billId: bill.billId,
      expectedVersion: sheet.version,
      tenders: [
        ...(mode !== 'CASH'
          ? [
              {
                method: 'TRANSFER',
                amountLak: transfer,
                reference: form.reference,
                verifiedByOwner: form.checked,
              },
            ]
          : []),
        ...(mode !== 'TRANSFER' ? [{ method: 'CASH', tenderedLak: cash }] : []),
      ],
    });
    if (!parsed.success) return this.set({ error: 'REFERENCE' });
    await this.read(async () => {
      const quote = await this.api.quote(parsed.data);
      checkQuote(sheet, parsed.data, quote);
      this.review({ change: { kind: 'payments', body: parsed.data }, quote });
    });
  }
  async ledger(more = false) {
    const { account, history, stage } = this.state;
    if (
      !account ||
      this.blocked ||
      !['overview', 'history'].includes(stage) ||
      (more && !history?.nextBeforeVersion)
    )
      return;
    await this.read(async () => {
      const page = await this.api.history(more ? (history?.nextBeforeVersion ?? undefined) : undefined);
      if (
        page.entries.some(
          (row) =>
            row.version > account.sheet.version || !account.sheet.bills.some((b) => b.billId === row.billId),
        )
      )
        throw new OrderIssue('TICKET_CONFLICT');
      this.set({
        stage: 'history',
        history: { ...page, entries: [...(more ? (history?.entries ?? []) : []), ...page.entries] },
      });
    });
  }
  refund(index: number) {
    const { stage, account } = this.state;
    if (this.blocked || stage !== 'history' || !refundableBill(account,index)) return;
    this.set({ stage:'refund', bill:index, form:blank(), error:undefined });
  }
  previewRefund() {
    const { form, account, stage, bill: index } = this.state;
    const bill = refundableBill(account,index);
    if (this.blocked || stage !== 'refund' || !account || !bill) return;
    if (!form.reason.trim()) return this.set({ error: 'REASON' });
    if (bill.originalTransferLak && (!form.checked || !form.reference.trim()))
      return this.set({ error: 'VERIFY' });
    const parsed = refundInput.safeParse({
      expectedVersion: account.sheet.version,
      billId: bill.billId,
      reason: form.reason,
      ...(bill.originalTransferLak ? { reference:form.reference,verifiedByOwner:form.checked } : {}),
    });
    if (!parsed.success) return this.set({error:bill.originalTransferLak?'REFERENCE':'REASON'});
    this.review({ change:{kind:'refunds',body:parsed.data} });
  }
  private review(review: Review) {
    this.set({ stage: 'review', review, error: undefined });
  }
  async confirm(acknowledged = false) {
    const { review, stage } = this.state;
    if (this.blocked || !review || stage !== 'review' || !!review.warning !== acknowledged) return;
    await this.send({ change: review.change, key: this.uuid() });
  }
  async retry() {
    if (!this.disposed && !this.state.busy && this.state.pending) await this.send(this.state.pending);
  }
  private verify(receipt: Receipt, change: Change) {
    const { account, review } = this.state;
    check(!!account && receipt.ticketId === account.ticket.id && receipt.version === account.sheet.version + 1);
    const { sheet, ticket } = account;
    switch (change.kind) {
      case 'payments':
        check('appliedLak' in receipt);
        checkQuote(sheet, change.body, { ...receipt, version: sheet.version });
        break;
      case 'refunds': {
        const bill = refundableBill(account, this.state.bill);
        check('postingBusinessDayId' in receipt && !!bill);
        check(receipt.billId === change.body.billId && receipt.billId === bill.billId &&
          receipt.status === 'CLOSED' && receipt.cashLak === (bill.originalCashLak ?? 0) &&
          receipt.transferLak === (bill.originalTransferLak ?? 0) && receipt.amountLak === bill.paidLak &&
          receipt.ticketDueLak === 0 && receipt.billDueLak === 0);
        break;
      }
      case 'close':
        check(
          'totalLak' in receipt &&
            receipt.totalLak === sheet.itemSubtotalLak - (sheet.discountLak ?? 0) &&
            receipt.acknowledgedPending === (review?.warning ?? 0),
        );
        break;
      default: {
        check(
          'bills' in receipt &&
            receipt.itemSubtotalLak === sheet.itemSubtotalLak &&
            receipt.status === (change.kind === 'reopen' ? 'OPEN' : 'CHECKOUT'),
        );
        const expectedDiscount = change.kind === 'discount' ? discountTotal(sheet.itemSubtotalLak, change.body)
          : change.kind === 'reopen' ? 0 : sheet.discountLak ?? 0;
        check((receipt.discountLak ?? 0) === expectedDiscount);
        checkPortions(ticket, receipt.bills, expectedDiscount);
        if (change.kind === 'discount') {
          checkGroups(receipt.bills, sheet.bills.map((b) => b.unitIds));
          check(receipt.bills.every((b, i) => b.billId === sheet.bills[i].billId));
        } else if (change.kind === 'split') checkGroups(receipt.bills, change.body.groups);
        else check(receipt.bills.length === 1);
      }
    }
  }
  private async send(pending: { key: string; change: Change }) {
    const { change, key } = pending;
    this.set({ pending, busy: true, error: undefined });
    try {
      const receipt = await this.api.commit(change, key);
      if (this.disposed) return;
      this.verify(receipt, change);
      this.replace({ ...initial(), stage: 'receipt', action: change.kind, receipt });
    } catch (e) {
      if (this.disposed) return;
      if (e instanceof PendingWork && change.kind === 'close' && !change.body.pendingConfirmation) {
        this.set({
          pending: undefined,
          review: {
            change: { kind: 'close', body: { ...change.body, pendingConfirmation: e.confirmation } },
            warning: e.count,
          },
        });
      } else if (e instanceof OrderIssue) {
        this.set({
          pending: undefined,
          stage: stageFor(change.kind),
          review: undefined,
          form: { ...this.state.form, checked: false },
        });
        this.error(e);
      } else if (e instanceof ClientError && (e.code === 'expired' || e.code === 'denied'))
        this.revoked(e.code);
      // A lost or malformed success response can represent a committed sale. Only replay the original command.
      else this.set({ error: 'UNKNOWN' });
    } finally {
      this.set({ busy: false });
    }
  }
}
