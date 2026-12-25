import type { BillSummary, PaymentInput, RefundInput, SplitInput } from '@kanghan/contracts';
import { allocateDiscount, discountTotal, billBalance, quoteTender, settlementTotals, previewPortionSplit } from '@kanghan/domain';
import { type Detail, OrderIssue } from '../../src/orders/gateway';
import {
  type Account,
  type CheckoutApi,
  type Entry,
  type Change,
  type Receipt,
  liveUnits,
  pendingCount,
  PendingWork,
  validateAccount,
} from '../../src/checkout/gateway';

type Partition = { billId: string; unitIds: string[] };
type Sale = {
  root: string;
  children: Partition[];
  entries: Entry[];
  discounts?: Map<string, number>;
  challenge?: { work: string; code: string };
};
function requireState(valid: boolean, code = 'TICKET_CONFLICT'): asserts valid {
  if (!valid) throw new OrderIssue(code);
}

// In-memory demo only. Keep the same ticket objects as the kitchen and order screens.
export class SampleCheckout {
  private sales = new Map<string, Sale>();
  private references = new Set<string>();
  private receipts = new Map<string, { request: string; receipt: Receipt }>();
  constructor(private uuid: () => string) {}
  access(ticket: Detail): CheckoutApi {
    const sale: Sale = this.sales.get(ticket.id) ?? { root: this.uuid(), children: [], entries: [] };
    this.sales.set(ticket.id, sale);
    const account = (): Account => {
      requireState(['OPEN', 'BILL_REQUESTED', 'CHECKOUT', 'CLOSED'].includes(ticket.status));
      const units = liveUnits(ticket);
      requireState(units.length > 0, 'EMPTY_BILL');
      const prices = new Map(units.map((u) => [u.unitId, u.unitPriceLak]));
      const partitions = sale.children.length
        ? sale.children
        : [{ billId: sale.root, unitIds: [...prices.keys()] }];
      const bills = partitions.map(({ billId, unitIds }, i) => {
        const grossLak = unitIds.reduce((sum, id) => sum + (prices.get(id) ?? Number.NaN), 0);
        const discountLak = unitIds.reduce((sum,id) => sum + (sale.discounts?.get(id) ?? 0),0);
        const subtotalLak = grossLak - discountLak;
        const applied = (kind: Entry['kind']) =>
          sale.entries
            .filter((e) => e.billId === billId && e.kind === kind)
            .reduce((s, e) => s + e.cashLak + e.transferLak, 0);
        return {
          billId,
          position: i + 1,
          unitIds: [...unitIds],
          subtotalLak,
          originalCashLak: sale.entries.filter((e)=>e.billId===billId && e.kind==='PAYMENT').reduce((n,e)=>n+e.cashLak,0),
          originalTransferLak: sale.entries.filter((e)=>e.billId===billId && e.kind==='PAYMENT').reduce((n,e)=>n+e.transferLak,0),
          ...(discountLak ? { discountLak, grossLak } : {}),
          ...billBalance(subtotalLak, applied('PAYMENT'), applied('REFUND'), ticket.status === 'CLOSED'),
        };
      });
      const discountLak = bills.reduce((sum,b)=>sum+(b.discountLak??0),0);
      const sheet: Account['sheet'] = {
        ticketId: ticket.id,
        status: ticket.status as Account['sheet']['status'],
        version: ticket.version,
        itemSubtotalLak: ticket.itemSubtotalLak,
        ...(discountLak ? { discountLak } : {}),
        pendingCount: pendingCount(ticket),
        bills,
        ...settlementTotals(bills),
      };
      return validateAccount(
        { ticket: { ...ticket, portions: ticket.portions.map((u) => ({ ...u })) }, sheet },
        ticket.id,
      );
    };
    const split = (body: SplitInput) => {
      requireState(
        ticket.version === body.expectedVersion &&
          body.billId === sale.root &&
          !sale.entries.length &&
          !sale.children.length,
      );
      const plan = previewPortionSplit(
        liveUnits(ticket).map((u) => ({
          unitId: u.unitId,
          grossLak: u.unitPriceLak,
          discountLak: sale.discounts?.get(u.unitId) ?? 0,
          taxLak: 0,
          netLak: u.unitPriceLak - (sale.discounts?.get(u.unitId) ?? 0),
        })),
        body.groups,
      );
      return {
        version: ticket.version,
        billId: sale.root,
        ticketId: ticket.id,
        itemSubtotalLak: plan.original.grossLak,
        ...(plan.original.discountLak ? { discountLak: plan.original.discountLak } : {}),
        groups: plan.groups.map((g, i) => ({
          position: i + 1,
          unitIds: g.rows.map((r) => r.unitId),
          subtotalLak: g.totals.netLak,
          ...(g.totals.discountLak ? { discountLak: g.totals.discountLak, grossLak: g.totals.grossLak } : {}),
        })),
      };
    };
    const ref = (input: RefundInput | PaymentInput) => {
      const transfer = 'tenders' in input ? input.tenders.find((t) => t.method === 'TRANSFER') :
        'reference' in input ? input : undefined;
      if (!transfer || !('reference' in transfer)) return;
      requireState(!this.references.has(transfer.reference), 'TRANSFER_ALREADY_RECORDED');
      return transfer.reference;
    };
    const quote = (body: PaymentInput) => {
      const { sheet } = account();
      requireState(ticket.status === 'CHECKOUT' && ticket.version === body.expectedVersion);
      const bill = sheet.bills.find((b) => b.billId === body.billId);
      requireState(!!bill && !!bill.dueLak, 'BILL_SETTLED');
      ref(body);
      const value = quoteTender(bill.dueLak, body.tenders);
      return {
        ticketId: ticket.id,
        billId: bill.billId,
        version: ticket.version,
        ...value,
        ticketDueLak: sheet.dueLak - value.appliedLak,
      };
    };
    const apply = (change: Change): Receipt => {
      const { sheet } = account();
      requireState(ticket.version === change.body.expectedVersion);
      const version = ticket.version + 1;
      const entryId = this.uuid(),
        ticketId = ticket.id;
      const base = { version, entryId, createdAt: new Date().toISOString(), actorId: 'owner.test' };
      if (change.kind === 'payments') {
        const result = quote(change.body);
        const reference = ref(change.body);
        if (reference) this.references.add(reference);
        sale.entries.unshift({
          ...base,
          kind: 'PAYMENT',
          paymentId: null,
          billId: result.billId,
          reason: null,
          cashLak: result.appliedCashLak,
          transferLak: result.transferLak,
          tenderedLak: result.tenderedLak,
          changeLak: result.changeLak,
          refundableCashLak: result.appliedCashLak,
          refundableTransferLak: result.transferLak,
        });
        ticket.version = version;
        return { ...result, entryId, version };
      }
      if (change.kind === 'refunds') {
        const { billId, reason } = change.body;
        const bill = sheet.bills.find((b) => b.billId === billId);
        requireState(ticket.status === 'CLOSED','REFUND_REQUIRES_CLOSED');
        requireState(!!bill && !bill.refundedLak && bill.paidLak>0 && bill.paidLak===bill.subtotalLak,'REFUND_ALREADY_RECORDED');
        const cashLak = bill.originalCashLak ?? 0, transferLak = bill.originalTransferLak ?? 0;
        requireState(!transferLak || 'verifiedByOwner' in change.body,'VERIFY');
        const reference=ref(change.body);
        if(reference) this.references.add(reference);
        for(const row of sale.entries.filter((e)=>e.billId===billId && e.kind==='PAYMENT')){
          row.refundableCashLak=0; row.refundableTransferLak=0;
        }
        sale.entries.unshift({
          ...base,kind:'REFUND',billId,paymentId:null,reason,cashLak,transferLak,
          tenderedLak:0,changeLak:0,refundableCashLak:0,refundableTransferLak:0,
        });
        ticket.version=version;
        return { ticketId,version,status:'CLOSED',entryId,billId,cashLak,transferLak,
          amountLak:cashLak+transferLak,postingBusinessDayId:this.uuid(),billDueLak:0,ticketDueLak:0 };
      }
      if (change.kind === 'close') {
        requireState(ticket.status === 'CHECKOUT' && !sheet.dueLak, 'NOT_FULLY_SETTLED');
        const work = JSON.stringify(
          liveUnits(ticket)
            .filter((u) => u.status !== 'READY')
            .map((u) => [u.unitId, u.version]),
        );
        if (change.body.pendingConfirmation) {
          requireState(
            !!sheet.pendingCount &&
              sale.challenge?.work === work &&
              change.body.pendingConfirmation === sale.challenge.code,
            'PRODUCTION_CHANGED',
          );
        } else if (sheet.pendingCount) {
          sale.challenge = { work, code: this.uuid().replaceAll('-', '').repeat(2) };
          throw new PendingWork(sheet.pendingCount, sale.challenge.code);
        }
        ticket.status = 'CLOSED';
        ticket.version = version;
        return {
          ticketId,
          version,
          status: 'CLOSED',
          totalLak: ticket.itemSubtotalLak - (sheet.discountLak ?? 0),
          acknowledgedPending: sheet.pendingCount,
        };
      }
      requireState(!sale.entries.length && ticket.status !== 'CLOSED', 'BILL_PROTECTED');
      if (change.kind === 'discount') {
        requireState(ticket.status === 'CHECKOUT');
        const total = discountTotal(ticket.itemSubtotalLak,change.body);
        sale.discounts = new Map(allocateDiscount(liveUnits(ticket).map(u=>({unitId:u.unitId,baseLak:u.unitPriceLak})),total)
          .map(u=>[u.unitId,u.discountLak]));
      } else if (change.kind === 'split')
        sale.children = split(change.body).groups.map((g) => ({ billId: this.uuid(), unitIds: g.unitIds }));
      else if (change.kind === 'reopen') {
        requireState(ticket.status === 'CHECKOUT');
        sale.children = [];
        sale.discounts = undefined;
      } else requireState(ticket.status !== 'CHECKOUT');
      ticket.version = version;
      ticket.status = change.kind === 'reopen' ? 'OPEN' : 'CHECKOUT';
      const result: BillSummary = {
        ticketId,
        version,
        status: ticket.status,
        parentBillId: sale.children.length ? sale.root : null,
        itemSubtotalLak: ticket.itemSubtotalLak,
        ...(account().sheet.discountLak ? { discountLak: account().sheet.discountLak } : {}),
        bills: account().sheet.bills.map(({ billId, unitIds, position, subtotalLak, discountLak, grossLak }) => ({
          billId,
          unitIds,
          position,
          subtotalLak,
          ...(discountLak ? { discountLak, grossLak } : {}),
        })),
      };
      return result;
    };
    return {
      async load() {
        return account();
      },
      async split(input) {
        return split(input);
      },
      async quote(input) {
        return quote(input);
      },
      commit: async (change, key) => {
        const request = JSON.stringify([ticket.id, change]);
        const saved = this.receipts.get(key);
        if (saved) {
          requireState(saved.request === request, 'IDEMPOTENCY_CONFLICT');
          return saved.receipt;
        }
        const receipt = apply(change);
        this.receipts.set(key, { request, receipt });
        return receipt;
      },
      async history(before) {
        const rows = sale.entries.filter((e) => !before || e.version < before);
        return {
          ticketId: ticket.id,
          entries: rows.slice(0, 20).map((e) => ({ ...e })),
          nextBeforeVersion: rows.length > 20 ? rows[19].version : null,
        };
      },
    };
  }
}
