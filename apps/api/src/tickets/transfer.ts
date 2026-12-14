import { ApiError, type Command, guard, statement } from '../commands';
import { mergedTicketError } from './redirect';

export type TransferState = {
  id: string; ticket_no: number; status: string; position: string; version: number;
  business_day_id: string; day_status: string; bill_count: number; protected_bill: number;
};

export const stateFields = 'id,ticket_no,status,position,version,business_day_id,day_status,bill_count,protected_bill';

export function readTransferState(cmd: Command, id: string) {
  return statement(cmd.db, `SELECT ${stateFields} FROM ticket_transfer_state WHERE location_id=? AND id=?`,
    cmd.location, id).first<TransferState>();
}

export async function transferConflict(cmd: Command, row: TransferState, expectedVersion: number) {
  if (row.status === 'MERGED') return mergedTicketError(cmd, row.id);
  if (row.day_status !== 'OPEN') return new ApiError('DAY_CLOSED', 409);
  if (row.status === 'CHECKOUT') return new ApiError('TICKET_LOCKED', 409);
  if (row.status !== 'OPEN' && row.status !== 'BILL_REQUESTED') return new ApiError('TICKET_CONFLICT', 409);
  if (row.protected_bill || row.bill_count > 1) return new ApiError('BILL_PROTECTED', 409);
  if (row.version !== expectedVersion || !Number.isSafeInteger(row.version + 1)) return new ApiError('TICKET_CONFLICT', 409);
}

// Repeat the snapshot checks under D1's write transaction, including changes that do not bump the version.
export function transferGuard(cmd: Command, row: TransferState) {
  return guard(cmd, `EXISTS(SELECT 1 FROM ticket_transfer_state WHERE location_id=? AND id=? AND version=?
    AND business_day_id=? AND day_status='OPEN' AND status=? AND status IN ('OPEN','BILL_REQUESTED')
    AND position=? AND protected_bill=0 AND bill_count=? AND bill_count<=1)`,
    cmd.location, row.id, row.version, row.business_day_id, row.status, row.position, row.bill_count);
}
