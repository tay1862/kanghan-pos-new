import { paymentInput, refundInput, splitInput } from '@kanghan/contracts';
import { quoteTender } from '@kanghan/domain';
import { ClientError } from '../api';
import { OrderIssue } from '../orders/gateway';
import {
  type Account,
  type CheckoutApi,
  type Change,
  type Entry,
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
type Form = { cash: string; transfer: string; reference: string; checked: boolean; reason: string };
type Review = { change: Change; quote?: Quote; plan?: Split; warning?: number };
type Stage = 'overview' | 'pay' | 'split' | 'history' | 'refund' | 'review' | 'receipt' | 'reload';
export type CashierState = {
  stage: Stage;
  busy: boolean;
  account?: Account;
  error?: string;
  form: Form;
  mode: Method | 'MIXED';
  bill: number;
  groups: number[];
  parts: number;
  destination: number;
  review?: Review;
  receipt?: Receipt;
  action?: Change['kind'];
  history?: Ledger;
  source?: Entry;
  pending?: { key: string; change: Change };
};
const blank = (): Form => ({ cash: '', transfer: '', reference: '', checked: false, reason: '' });
const initial = (): CashierState => ({
  stage: 'overview',
  busy: false,
  form: blank(),
  mode: 'CASH',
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
export const credit = (entry: Entry, method: Method) =>
  method === 'CASH' ? entry.refundableCashLak : entry.refundableTransferLak;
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
  'IDEMPOTENCY_CONFLICT',
]);
const stageFor = (kind: Change['kind']): Stage =>
  kind === 'payments' ? 'pay' : kind === 'refunds' ? 'refund' : kind === 'split' ? 'split' : 'overview';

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
      this.set({ stage: 'history', error: undefined, form: blank(), source: undefined });
      return;
    }
    this.replace({ ...initial(), account: s.account });
  }
  home() {
    if (!this.blocked) this.leave(true);
  }
  begin(action: 'checkout' | 'reopen' | 'close' | 'split') {
    const { account, stage } = this.state;
    if (this.blocked || !account || stage !== 'overview') return;
    const { sheet, ticket } = account;
    if (sheet.status === 'CLOSED') return;
    if (action === 'close') {
      if (sheet.status !== 'CHECKOUT' || sheet.dueLak !== 0) return;
    } else if (sheet.paidLak) return;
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
      checkPortions(ticket, plan.groups);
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
    if (this.blocked || !['pay', 'refund'].includes(this.state.stage)) return;
    const form = { ...this.state.form, ...patch };
    if (patch.reference !== undefined || patch.transfer !== undefined || patch.cash !== undefined)
      form.checked = false;
    this.set({ form, error: undefined });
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
  refund(source: Entry, method: Method) {
    const { stage, history, account } = this.state;
    if (
      this.blocked ||
      stage !== 'history' ||
      !history?.entries.includes(source) ||
      source.kind !== 'PAYMENT' ||
      !credit(source, method) ||
      !account
    )
      return;
    const bill = account.sheet.bills.findIndex((b) => b.billId === source.billId);
    if (bill < 0) return;
    this.set({ stage: 'refund', source, bill, form: blank(), mode: method, error: undefined });
  }
  previewRefund() {
    const { form, source, mode, account, stage } = this.state;
    if (this.blocked || stage !== 'refund' || !account || !source || mode === 'MIXED') return;
    const amountLak = amount(mode === 'CASH' ? form.cash : form.transfer);
    if (!amountLak || amountLak > credit(source, mode)) return this.set({ error: 'CREDIT' });
    if (!form.reason.trim()) return this.set({ error: 'REASON' });
    if (mode === 'TRANSFER' && !form.checked) return this.set({ error: 'VERIFY' });
    const parsed = refundInput.safeParse({
      expectedVersion: account.sheet.version,
      paymentId: source.entryId,
      method: mode,
      amountLak,
      reason: form.reason,
      ...(mode === 'TRANSFER' ? { reference: form.reference, verifiedByOwner: form.checked } : {}),
    });
    if (!parsed.success) return this.set({ error: mode === 'TRANSFER' ? 'REFERENCE' : 'REASON' });
    this.review({ change: { kind: 'refunds', body: parsed.data } });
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
    const { account, source, review } = this.state;
    check(!!account && receipt.ticketId === account.ticket.id && receipt.version === account.sheet.version + 1);
    const { sheet, ticket } = account;
    switch (change.kind) {
      case 'payments':
        check('appliedLak' in receipt);
        checkQuote(sheet, change.body, { ...receipt, version: sheet.version });
        break;
      case 'refunds': {
        check('refundableLak' in receipt && !!source);
        const { paymentId, amountLak, method } = change.body;
        const delta = sheet.status === 'CLOSED' ? 0 : amountLak;
        check(
          receipt.paymentId === paymentId &&
            receipt.method === method &&
            receipt.amountLak === amountLak &&
            receipt.billId === source.billId &&
            receipt.status === sheet.status &&
            receipt.ticketDueLak === sheet.dueLak + delta &&
            receipt.billDueLak === sheet.bills[this.state.bill].dueLak + delta &&
            receipt.refundableLak === credit(source, method) - amountLak,
        );
        break;
      }
      case 'close':
        check(
          'totalLak' in receipt &&
            receipt.totalLak === sheet.itemSubtotalLak &&
            receipt.acknowledgedPending === (review?.warning ?? 0),
        );
        break;
      default:
        check(
          'bills' in receipt &&
            receipt.itemSubtotalLak === sheet.itemSubtotalLak &&
            receipt.status === (change.kind === 'reopen' ? 'OPEN' : 'CHECKOUT'),
        );
        checkPortions(ticket, receipt.bills);
        if (change.kind === 'split') checkGroups(receipt.bills, change.body.groups);
        else check(receipt.bills.length === 1);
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
