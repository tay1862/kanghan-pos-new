import {
  type Assignment,
  type BillSummary,
  type CloseTicketInput,
  type DiscountInput,
  discountInput,
  type PaymentInput,
  type RefundInput,
  type SettlementWithPortions,
  type SplitInput,
  billSummary,
  checkoutInput,
  closeTicketInput,
  paymentHistory,
  paymentInput,
  paymentQuote,
  paymentRecorded,
  refundInput,
  refundRecorded,
  receiptCopyInput,
  receiptCopyRecorded,
  settlementWithPortions,
  splitInput,
  splitPreview,
  ticketClosed,
  ticketDetail,
} from '@kanghan/contracts';
import { billBalance, lak, quoteTender, settlementTotals, sumLak } from '@kanghan/domain';
import { type Call, type Detail, OrderIssue } from '../orders/gateway';

export type Account = {
  ticket: Detail;
  sheet: Omit<SettlementWithPortions, 'status'> & { status: BillSummary['status'] | 'CLOSED' };
};
export type Bill = Account['sheet']['bills'][number];
export type Quote = ReturnType<typeof paymentQuote.parse>;
export type Split = ReturnType<typeof splitPreview.parse>;
export type Ledger = ReturnType<typeof paymentHistory.parse>;
export type Entry = Ledger['entries'][number];
export type Change =
  | { kind: 'checkout' | 'reopen'; body: { expectedVersion: number } }
  | { kind: 'split'; body: SplitInput }
  | { kind: 'discount'; body: DiscountInput }
  | { kind: 'payments'; body: PaymentInput }
  | { kind: 'refunds'; body: RefundInput }
  | { kind: 'close'; body: CloseTicketInput };
export type Receipt =
  | BillSummary
  | ReturnType<typeof paymentRecorded.parse>
  | ReturnType<typeof refundRecorded.parse>
  | ReturnType<typeof ticketClosed.parse>;

export class PendingWork extends Error {
  constructor(
    readonly count: number,
    readonly confirmation: string,
  ) {
    super('CONFIRM_PENDING_PRODUCTION');
  }
}
export interface CheckoutApi {
  load(): Promise<Account>;
  split(body: SplitInput): Promise<Split>;
  quote(body: PaymentInput): Promise<Quote>;
  history(before?: number): Promise<Ledger>;
  recordReceiptCopy?(receiptId: string, key: string): Promise<void>;
  commit(change: Change, key: string): Promise<Receipt>;
}
export type CheckoutFactory = (token: string, assignment: Assignment, ticketId: string) => CheckoutApi;
export const liveUnits = (ticket: Detail) => ticket.portions.filter((unit) => unit.status !== 'CANCELLED');
export const pendingCount = (ticket: Detail) =>
  liveUnits(ticket).filter((unit) => unit.status !== 'READY').length;
export function unpaid(ticket: Detail, summary: BillSummary): Account {
  const bills = summary.bills.map((b) => ({ ...b, ...billBalance(b.subtotalLak, 0, 0, false) }));
  const sheet = {
    ticketId: summary.ticketId,
    version: summary.version,
    status: summary.status,
    itemSubtotalLak: summary.itemSubtotalLak,
    ...(summary.discountLak ? { discountLak: summary.discountLak } : {}),
    pendingCount: pendingCount(ticket),
    bills,
    ...settlementTotals(bills),
  };
  return { ticket, sheet };
}

export function check(test: boolean): asserts test {
  if (!test) throw new Error('Inconsistent checkout response');
}
type Group = Pick<Bill, 'position' | 'subtotalLak' | 'unitIds' | 'grossLak' | 'discountLak'>;
export function checkPortions(ticket: Detail, groups: Group[], discountLak = 0) {
  const prices = new Map(liveUnits(ticket).map((u) => [u.unitId, u.unitPriceLak]));
  check(prices.size === ticket.portionCount);
  for (const [index, b] of groups.entries()) {
    check(b.position === index + 1 && b.unitIds.length > 0);
    const total = sumLak(
      b.unitIds.map((id) => {
        const price = prices.get(id);
        check(price !== undefined);
        prices.delete(id);
        return lak(price);
      }),
    );
    check(total === (b.grossLak ?? b.subtotalLak) && total - (b.discountLak ?? 0) === b.subtotalLak);
  }
  check(!prices.size && sumLak(groups.map((b) => lak(b.subtotalLak))) === ticket.itemSubtotalLak - discountLak
    && sumLak(groups.map((b) => lak(b.discountLak ?? 0))) === discountLak);
}
export function validateAccount(result: Account, id: string) {
  const { ticket, sheet } = result;
  if (
    ticket.id !== id ||
    sheet.ticketId !== id ||
    sheet.status !== ticket.status ||
    sheet.version !== ticket.version
  )
    throw new OrderIssue('TICKET_CONFLICT');
  check(sheet.itemSubtotalLak === ticket.itemSubtotalLak && sheet.bills.length > 0);
  check(new Set(sheet.bills.map((b) => b.billId)).size === sheet.bills.length);
  checkPortions(ticket, sheet.bills, sheet.discountLak ?? 0);
  const sums = settlementTotals(
    sheet.bills.map((b) => {
      const balance = billBalance(b.subtotalLak, b.paidLak, b.refundedLak, sheet.status === 'CLOSED');
      check(balance.netLak === b.netLak && balance.dueLak === b.dueLak);
      return balance;
    }),
  );
  check(
    sheet.paidLak === sums.paidLak &&
      sheet.refundedLak === sums.refundedLak &&
      sheet.netLak === sums.netLak &&
      sheet.dueLak === sums.dueLak,
  );
  return result;
}
export function checkQuote(sheet: Account['sheet'], input: PaymentInput, quote: Quote) {
  const bill = sheet.bills.find((b) => b.billId === input.billId);
  check(
    !!bill &&
      quote.ticketId === sheet.ticketId &&
      quote.billId === bill.billId &&
      quote.version === sheet.version,
  );
  const expected = quoteTender(bill.dueLak, input.tenders);
  for (const k of Object.keys(expected) as (keyof typeof expected)[]) check(expected[k] === quote[k]);
  check(quote.ticketDueLak === sheet.dueLak - expected.appliedLak);
}
export function checkGroups(groups: Group[], requested: string[][]) {
  check(groups.length === requested.length);
  groups.forEach((group, i) => {
    const members = new Set(requested[i]);
    check(members.size === group.unitIds.length && group.unitIds.every((id) => members.delete(id)));
  });
}

export function checkoutApi(id: string, call: Call): CheckoutApi {
  const uuid = (value: string) => {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)) throw new OrderIssue('INVALID_INPUT');
  };
  uuid(id);
  const base = `/tickets/${id}`;
  return {
    async load() {
      const ticket = ticketDetail.parse(await call(`${base}?ordinals=1`));
      if (ticket.mergedInto || ticket.status === 'CANCELLED') throw new OrderIssue('TICKET_CONFLICT');
      const result =
        ticket.status === 'CHECKOUT' || ticket.status === 'CLOSED'
          ? { ticket, sheet: settlementWithPortions.parse(await call(`${base}/settlement?portions=1`)) }
          : unpaid(ticket, billSummary.parse(await call(`${base}/bills`)));
      return validateAccount(result, id);
    },
    async recordReceiptCopy(receiptId, key) {
      uuid(key);
      const job = receiptCopyRecorded.parse(await call(`${base}/receipt-copy`, receiptCopyInput.parse({ receiptId }), key));
      check(job.receiptId === receiptId && job.jobId === key);
    },
    async split(body) {
      const result = splitPreview.parse(await call(`${base}/split/preview`, splitInput.parse(body)));
      check(result.ticketId === id && result.version === body.expectedVersion && result.billId === body.billId);
      checkGroups(result.groups, body.groups);
      return result;
    },
    async quote(body) {
      const result = paymentQuote.parse(await call(`${base}/payments/preview`, paymentInput.parse(body)));
      check(result.ticketId === id && result.version === body.expectedVersion && result.billId === body.billId);
      return result;
    },
    async history(before) {
      if (before !== undefined && (!Number.isSafeInteger(before) || before < 1))
        throw new OrderIssue('INVALID_INPUT');
      const result = paymentHistory.parse(
        await call(`${base}/payments?limit=20${before ? `&beforeVersion=${before}` : ''}`),
      );
      check(result.ticketId === id);
      let version = before ?? Number.POSITIVE_INFINITY;
      for (const row of result.entries) {
        check(row.version < version);
        version = row.version;
      }
      check(result.nextBeforeVersion === null || result.nextBeforeVersion === version);
      return result;
    },
    async commit(change, key) {
      uuid(key);
      const send = (body: object) => call(`${base}/${change.kind}`, body, key);
      const receipt =
        change.kind === 'payments'
          ? paymentRecorded.parse(await send(paymentInput.parse(change.body)))
          : change.kind === 'refunds'
            ? refundRecorded.parse(await send(refundInput.parse(change.body)))
            : change.kind === 'close'
              ? ticketClosed.parse(await send(closeTicketInput.parse(change.body)))
              : billSummary.parse(
                  await send(
                    change.kind === 'split' ? splitInput.parse(change.body) : change.kind === 'discount' ? discountInput.parse(change.body) : checkoutInput.parse(change.body),
                  ),
                );
      check(receipt.ticketId === id && receipt.version === change.body.expectedVersion + 1);
      return receipt;
    },
  };
}
