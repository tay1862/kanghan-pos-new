import { type Assignment, menuProduct, modifierSelection, modifierSnapshot, submitOrderInput, ticketPosition } from '@kanghan/contracts';
import { z } from 'zod';
import { amount, count, makeBody, type Basket } from '../orders/basket';
import type { Detail } from '../orders/gateway';
import { maxAge, type Row, type Storage } from './storage';

const positive = z.number().int().positive();
const cartSchema = z.object({
  version: positive,
  lines: z
    .array(
      z.object({
        id: positive,
        product: menuProduct,
        quantity: positive.max(30),
        note: z.string().max(250),
        previousPrice: z.number().int().nonnegative().optional(),
        modifiers: modifierSelection.optional(),
        modifierSnapshot: modifierSnapshot.optional(),
      }),
    )
    .min(1)
    .max(12),
});
export const maxAttempts = 3;
const dispatch = z.strictObject({
  at: positive,
  attempts: z.number().int().min(0).max(maxAttempts),
  next: positive,
  hold: z.enum(['ticket', 'catalog', 'expired', 'unknown', 'mismatch']).optional(),
});
const schema = z.object({
  id: z.uuid(),
  day: z.string().min(1).max(80),
  position: ticketPosition,
  no: positive,
  cart: cartSchema,
  dispatch: dispatch.optional(),
  reviewRequired: z.literal(true).optional(),
  command: z.object({ key: z.uuid(), body: submitOrderInput }).optional(),
});
export type SavedOrder = z.infer<typeof schema>;
export type DraftRecord = SavedOrder & { saved: number };
export type Job = DraftRecord & {
  command: NonNullable<SavedOrder['command']>;
  dispatch: z.infer<typeof dispatch>;
};
export function queued(row: DraftRecord): row is Job {
  return !!row.command && !!row.dispatch;
}
// Compare the saved attempt and state as well as the key. An obsolete worker cannot unlock a newer attempt.
export function lockOf(row: SavedOrder) {
  const { dispatch: job, command } = row;
  if (!command) return '';
  return job ? [command.key, job.attempts, job.hold ?? ''].join('/') : command.key;
}
export type LocalFactory = (user: string, role: Assignment) => Shelf;
export type Shelf = {
  list(): Promise<DraftRecord[]>;
  draft(id: string): Promise<DraftRecord | undefined>;
  save(order: SavedOrder, unlock?: string): Promise<number>;
  remove(id: string, unlock?: string): Promise<void>;
  read<T>(key: string, decode: (input: unknown) => T): Promise<{ value: T; saved: number } | undefined>;
  cache(key: string, value: unknown): Promise<void>;
  clear(): Promise<void>;
};
export function orderFor(ticket: Detail, cart: Basket, command?: SavedOrder['command']): SavedOrder {
  return {
    id: ticket.id,
    day: ticket.businessDayId,
    position: ticket.position,
    no: ticket.ticketNo,
    cart,
    command,
  };
}
function checked(input: unknown) {
  const draft = schema.parse(input);
  const { cart, command } = draft;
  amount(cart);
  if (count(cart) > 30 || new Set(cart.lines.map((l) => l.id)).size !== cart.lines.length)
    throw Error('Invalid order size');
  if (!!draft.dispatch !== !!command?.body.queued || (draft.reviewRequired && command))
    throw Error('Invalid queued order');
  if (draft.dispatch && draft.dispatch.next < draft.dispatch.at) throw Error('Invalid schedule');
  if (command) {
    const { body } = command;
    if (
      !body.expectedVersion ||
      JSON.stringify(makeBody(cart, body.expectedVersion, body.queued)) !== JSON.stringify(body)
    )
      throw Error('Original command mismatch');
  }
  return draft;
}
function decodeDraft(row: Row): DraftRecord {
  const order = checked(JSON.parse(row.value));
  if (
    order.id !== row.name ||
    lockOf(order) !== row.lock ||
    !Number.isSafeInteger(row.saved) ||
    row.saved < 1
  )
    throw Error('Invalid order identity');
  return { ...order, saved: row.saved };
}

export function archive(storage: Storage, clock: () => number = Date.now) {
  // Serialize edits, removals, receipt locks and reads even across role changes or a quick sign-out/sign-in.
  let tail = Promise.resolve();
  const serial = <T>(job: () => Promise<T>) => {
    const result = tail.then(job);
    tail = result.then(
      () => {},
      () => {},
    );
    return result;
  };
  return {
    scope(origin: string, user: string, assignment: Assignment): Shelf {
      const { locationId, role } = assignment;
      if (!origin || !user || !locationId || !['OWNER', 'STAFF'].includes(role))
        throw Error('Invalid order scope');
      const scope = JSON.stringify([origin, user, locationId, role]);
      return {
        list: () => serial(async () => (await storage.get(scope, 'draft')).map(decodeDraft)),
        draft: (id) =>
          serial(async () => {
            const [row] = await storage.get(scope, 'draft', id);
            return row ? decodeDraft(row) : undefined;
          }),
        save: (order, unlock = '') =>
          serial(async () => {
            const draft = checked(order);
            const saved = clock();
            await storage.write(
              scope,
              'draft',
              { name: draft.id, value: JSON.stringify(draft), saved, lock: lockOf(draft) },
              unlock,
            );
            return saved;
          }),
        remove: (id, unlock = '') => serial(() => storage.remove(scope, id, unlock)),
        read: <T>(key: string, decode: (v: unknown) => T) =>
          serial(async () => {
            const [row] = await storage.get(scope, 'page', key);
            if (!row || row.name !== key || row.lock || !Number.isSafeInteger(row.saved) || row.saved < 1)
              return;
            const age = clock() - row.saved;
            if (age < 0 || age >= maxAge) return;
            return { value: decode(JSON.parse(row.value)), saved: row.saved };
          }),
        cache: (name, value) =>
          serial(() =>
            storage.write(
              scope,
              'page',
              { name, value: JSON.stringify(value), lock: '', saved: clock() },
              '',
            ),
          ),
        clear: () => serial(() => storage.clear(scope)),
      };
    },
  };
}
export type Archive = ReturnType<typeof archive>;
