import type { DiscountInput } from '@kanghan/contracts';
import { allocateDiscount, discountTotal } from '@kanghan/domain';
import { ApiError, type Command, type CommandPlan, guard, statement } from '../commands';
import { describe, type BillingState, snapshotGuard } from './state';

export function discountPlan(cmd: Command, current: BillingState, input: DiscountInput): CommandPlan {
  if (current.status !== 'CHECKOUT') throw new ApiError('NOT_IN_CHECKOUT', 409);
  let discountLak: number;
  try {
    discountLak = discountTotal(current.subtotal_lak, input);
  } catch (error) {
    if (error instanceof RangeError) throw new ApiError('INVALID_DISCOUNT', 422);
    throw error;
  }
  const version = current.version + 1;
  const units = allocateDiscount(current.bills.flatMap((b) => b.units), discountLak)
    .sort((a,b) => a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0);
  const discount_json = JSON.stringify({ version, grossLak: current.subtotal_lak, discountLak, units });
  const next: BillingState = { ...current, version, discount_json };
  const body = describe(next);
  const inputValue = input.mode === 'FIXED' ? input.amountLak : input.basisPoints;
  const key = [cmd.location, current.id, version] as const;
  return {
    writes: [
      snapshotGuard(cmd, current),
      statement(cmd.db, 'UPDATE tickets SET version=? WHERE location_id=? AND id=? AND version=? AND status=\'CHECKOUT\'',
        version, cmd.location, current.id, current.version),
      guard(cmd, 'changes()=1'),
    ],
    event: {
      action: 'billing.discount', eventType: 'bill.discounted', entity: current.id, version,
      reason: input.reason, before: { ...describe(current) }, body: { ...body },
      auditAfter: { ...body, mode: input.mode, inputValue, reason: input.reason },
    },
    afterRecord: [
      statement(cmd.db, `INSERT INTO ticket_discounts(location_id,ticket_id,ticket_version,mode,input_value,gross_lak,discount_lak,reason,actor_id,command_id,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`, ...key,input.mode,inputValue,current.subtotal_lak,discountLak,input.reason,cmd.actor,cmd.key,cmd.time),
      guard(cmd,'changes()=1'),
      statement(cmd.db, `INSERT INTO ticket_discount_units(location_id,ticket_id,ticket_version,unit_id,gross_lak,discount_lak)
        SELECT ?,?,?, value->>'unitId',value->>'baseLak',value->>'discountLak' FROM json_each(?)`,...key,JSON.stringify(units)),
      guard(cmd,'changes()=?',units.length),
      snapshotGuard(cmd,next),
    ],
  };
}
