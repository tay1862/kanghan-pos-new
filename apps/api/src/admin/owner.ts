import type { AdminAck } from '@kanghan/contracts';
import type { SqlValue } from '../auth/config';
import { type Command, type CommandPlan, guard, statement } from '../commands';

export const owner = ['OWNER'] as const;
export const ownerSession = `EXISTS(SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
  WHERE r.location_id=? AND r.user_id=? AND s.id=? AND s.expires_at>? AND r.role='OWNER')`;
export const scope = (cmd: Pick<Command, 'location' | 'actor' | 'session'>) =>
  [cmd.location, cmd.actor, cmd.session, Date.now()] as const;

export function written(cmd: Command, sql: string, ...args: SqlValue[]) {
  return [statement(cmd.db, sql, ...args), guard(cmd, 'changes()=1')];
}

export function event(
  ack: AdminAck,
  after: Record<string, unknown>,
  before?: Record<string, unknown>,
  reason?: string,
): CommandPlan['event'] {
  return {
    action: `admin.${ack.action}`,
    eventType: ack.action.startsWith('staff.') ? 'staff.changed' : 'product.updated',
    entity: ack.id,
    version: ack.version,
    body: ack,
    auditAfter: after,
    before,
    reason,
  };
}
