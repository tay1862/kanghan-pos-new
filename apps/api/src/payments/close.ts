import { type CloseTicketInput, ticketClosed } from '@kanghan/contracts';
import { ApiError, type Command, type CommandPlan, guard, statement } from '../commands';
import { type Account, settlementGuard } from './state';

// A client cannot replace the warning with a boolean. The confirmation is
// tied to the person, session, location and current kitchen work.
async function warning(c: Command, state: Account, secret: string) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    bytes.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const message = JSON.stringify([
    'checkout.pending.v1',
    c.location,
    c.actor,
    c.session,
    state.row.id,
    state.row.version,
    state.row.pending,
  ]);
  const signature = await crypto.subtle.sign('HMAC', key, bytes.encode(message));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function closePlan(
  c: Command,
  state: Account,
  input: CloseTicketInput,
  secret: string,
): Promise<CommandPlan> {
  const { row, summary, balances } = state;
  if (summary.status !== 'CHECKOUT') throw new ApiError('TICKET_CLOSED', 409);
  if (summary.dueLak !== 0) throw new ApiError('NOT_FULLY_SETTLED', 409);
  const pendingCount = summary.pendingCount;
  const confirmation = pendingCount ? await warning(c, state, secret) : undefined;
  if (input.pendingConfirmation !== undefined && input.pendingConfirmation !== confirmation)
    throw new ApiError('PRODUCTION_CHANGED', 409);
  if (confirmation && !input.pendingConfirmation)
    throw new ApiError('CONFIRM_PENDING_PRODUCTION', 409, { pendingCount, pendingConfirmation: confirmation });

  const version = row.version + 1;
  const body = ticketClosed.parse({
    ticketId: row.id,
    status: 'CLOSED',
    version,
    totalLak: row.subtotal_lak - (summary.discountLak ?? 0),
    acknowledgedPending: pendingCount,
  });
  return {
    writes: [
      settlementGuard(c, state, true),
      statement(
        c.db,
        "UPDATE bills SET status='PAID' WHERE location_id=? AND ticket_id=? AND status='OPEN'",
        c.location,
        row.id,
      ),
      guard(c, 'changes()=?', balances.length),
      statement(
        c.db,
        "UPDATE tickets SET status='CLOSED',version=? WHERE location_id=? AND id=? AND version=? AND status='CHECKOUT'",
        version,
        c.location,
        row.id,
        row.version,
      ),
      guard(c, 'changes()=1'),
    ],
    event: {
      action: 'billing.close',
      eventType: 'ticket.closed',
      entity: row.id,
      version,
      body,
      before: { version: row.version, ticketDueLak: summary.dueLak, pending: JSON.parse(row.pending) },
    },
    afterRecord: [settlementGuard(c, state, true, balances)],
  };
}
