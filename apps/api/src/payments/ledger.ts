import {
  type PaymentInput,
  paymentQuote,
  paymentRecorded,
  type RefundInput,
  refundRecorded,
} from '@kanghan/contracts';
import { quoteTender } from '@kanghan/domain';
import { ApiError, type Command, type CommandPlan, commandHash, guard, statement } from '../commands';
import { type Account, settlementGuard } from './state';

type Entry = {
  entryId: string;
  billId: string;
  cash: number;
  transfer: number;
  tendered: number;
  digest: string | null;
  source: string | null;
  reason: string | null;
};

async function transferDigest(c: Pick<Command, 'db' | 'location'>, reference?: string) {
  if (!reference) return null;
  const digest = await commandHash(['transfer', c.location, reference]);
  const exists = await statement(
    c.db,
    'SELECT 1 FROM payment_ledger WHERE location_id=? AND transfer_digest=?',
    c.location,
    digest,
  ).first();
  if (exists) throw new ApiError('TRANSFER_ALREADY_RECORDED', 409);
  return digest;
}

export async function quote(c: Pick<Command, 'db' | 'location'>, state: Account, input: PaymentInput) {
  const { summary } = state;
  if (summary.status !== 'CHECKOUT') throw new ApiError('TICKET_CLOSED', 409);
  const bill = summary.bills.find((b) => b.billId === input.billId);
  if (!bill) throw new ApiError('BILL_CONFLICT', 409);
  if (!bill.dueLak) throw new ApiError('BILL_SETTLED', 409);
  let result: ReturnType<typeof quoteTender>;
  try {
    result = quoteTender(bill.dueLak, input.tenders);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new ApiError(
      error.message === 'payment_exceeds_due' ? 'TRANSFER_EXCEEDS_DUE' : 'INVALID_TENDER',
      422,
    );
  }
  if (!Number.isSafeInteger(summary.paidLak + result.appliedLak)) throw new ApiError('INVALID_TOTAL', 422);
  const transfer = input.tenders.find((t) => t.method === 'TRANSFER');
  const digest = await transferDigest(c, transfer?.reference);
  return {
    digest,
    preview: paymentQuote.parse({
      ticketId: summary.ticketId,
      version: summary.version,
      billId: bill.billId,
      ...result,
      ticketDueLak: summary.dueLak - result.appliedLak,
    }),
  };
}

function append(c: Command, state: Account, entry: Entry, body: Record<string, unknown>): CommandPlan {
  const { row, summary, balances } = state;
  const { entryId, billId, cash, transfer, tendered, digest, source, reason } = entry;
  const kind = source ? 'REFUND' : 'PAYMENT';
  const amount = cash + transfer;
  const version = row.version + 1;
  const after = balances.map((b) =>
    b.billId !== billId
      ? b
      : {
          ...b,
          paidLak: b.paidLak + (source ? 0 : amount),
          refundedLak: b.refundedLak + (source ? amount : 0),
        },
  );
  const bill = summary.bills.find((b) => b.billId === billId);
  if (!bill) throw new ApiError('BILL_CONFLICT', 409);
  return {
    writes: [
      settlementGuard(c, state, false),
      statement(
        c.db,
        'UPDATE tickets SET version=? WHERE location_id=? AND id=? AND version=?',
        version,
        c.location,
        row.id,
        row.version,
      ),
      guard(c, 'changes()=1'),
    ],
    event: {
      action: source ? 'billing.refund' : 'billing.payment',
      eventType: source ? 'payment.refunded' : 'payment.recorded',
      version,
      entity: row.id,
      body,
      reason: reason ?? undefined,
      before: { version: row.version, bill, ticketDueLak: summary.dueLak },
    },
    afterRecord: [
      statement(
        c.db,
        `INSERT INTO payment_entries(location_id,id,ticket_id,business_day_id,bill_id,ticket_version,
        kind,cash_lak,transfer_lak,tendered_lak,transfer_digest,refund_of,reason,actor_id,command_id,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        c.location,
        entryId,
        row.id,
        row.business_day_id,
        billId,
        version,
        kind,
        cash,
        transfer,
        tendered,
        digest,
        source,
        reason,
        c.actor,
        c.key,
        c.time,
      ),
      guard(c, 'changes()=1'),
      settlementGuard(c, state, false, after),
    ],
  };
}

export async function paymentPlan(c: Command, state: Account, input: PaymentInput) {
  const { preview, digest } = await quote(c, state, input);
  const body = paymentRecorded.parse({
    ...preview,
    entryId: crypto.randomUUID(),
    version: preview.version + 1,
  });
  return append(
    c,
    state,
    {
      entryId: body.entryId,
      billId: body.billId,
      cash: body.appliedCashLak,
      transfer: body.transferLak,
      tendered: body.tenderedLak,
      digest,
      source: null,
      reason: null,
    },
    body,
  );
}

export async function refundPlan(c: Command, state: Account, input: RefundInput): Promise<CommandPlan> {
  const { row, summary, balances } = state;
  const { billId, reason } = input;
  if (summary.status !== 'CLOSED') throw new ApiError('REFUND_REQUIRES_CLOSED', 409);
  const bill = summary.bills.find((b) => b.billId === billId);
  if (!bill) throw new ApiError('BILL_CONFLICT', 409);
  // Legacy partial reversals are retained for audit, but never automatically
  // refunded again. Owner must reconcile those records manually.
  if (bill.refundedLak) throw new ApiError('REFUND_ALREADY_RECORDED', 409);
  if (!bill.paidLak || bill.paidLak !== bill.subtotalLak)
    throw new ApiError('NOT_FULLY_SETTLED', 409);
  // A new full reversal must link to the genuine original bill receipt.
  // Historical sales without safe issuance evidence require reconciliation.
  const issued = await statement(c.db, 'SELECT 1 FROM bill_receipts WHERE location_id=? AND ticket_id=? AND bill_id=?',
    c.location,row.id,billId).first();
  if (!issued) throw new ApiError('BILL_INCONSISTENT',409);
  const postingDay = await statement(c.db,
    "SELECT id FROM business_days WHERE location_id=? AND status='OPEN'", c.location).first<{id:string}>();
  if (!postingDay) throw new ApiError('DAY_CLOSED', 409);
  const cash = bill.originalCashLak ?? 0, transfer = bill.originalTransferLak ?? 0;
  if (cash + transfer !== bill.paidLak) throw new ApiError('BILL_INCONSISTENT', 409);
  if (transfer && !('verifiedByOwner' in input)) throw new ApiError('VERIFY', 422);
  if (!transfer && 'verifiedByOwner' in input) throw new ApiError('INVALID_INPUT', 400);
  const digest = await transferDigest(c, 'reference' in input ? input.reference : undefined);
  const amountLak = cash + transfer;
  const version = row.version + 1;
  const body = refundRecorded.parse({
    ticketId: row.id, version, status: 'CLOSED', entryId: crypto.randomUUID(), billId,
    cashLak: cash, transferLak: transfer, amountLak, postingBusinessDayId: postingDay.id,
    billDueLak: 0, ticketDueLak: 0,
  });
  return {
    writes: [
      settlementGuard(c,state,false,undefined,postingDay.id),
      statement(c.db, 'UPDATE tickets SET version=? WHERE location_id=? AND id=? AND version=?',
        version,c.location,row.id,row.version),
      guard(c,'changes()=1'),
    ],
    event: {
      action:'billing.refund', eventType:'payment.refunded', version, entity:row.id,
      body, reason, before:{version:row.version,bill,ticketDueLak:0},
    },
    afterRecord: [
      statement(c.db, `INSERT INTO full_bill_refunds(location_id,id,ticket_id,business_day_id,bill_id,ticket_version,
        cash_lak,transfer_lak,transfer_digest,reason,actor_id,command_id,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        c.location,body.entryId,row.id,postingDay.id,billId,version,cash,transfer,digest,reason,c.actor,c.key,c.time),
      guard(c,'changes()=1'),
      settlementGuard(c,state,false,balances.map((b)=>b.billId===billId?({...b,refundedLak:amountLak}):b),postingDay.id),
    ],
  };
}
