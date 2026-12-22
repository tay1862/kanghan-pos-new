import type { Assignment } from '@kanghan/contracts';
import type { Overview } from '../../src/api';
import type { Detail } from '../../src/orders/gateway';
import type { InboxApi, Notice } from '../../src/inbox/gateway';

type Record = { notice: Notice; ticket: Detail; stations: string[]; receipts: Map<string, string> };
const at = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();

export class SampleInbox {
  private entries: Record[] = [];
  private listeners = new Set<() => void>();
  constructor(private uuid: () => string) {}
  emit(type: Notice['type'], ticket: Detail, stations: string[], age = 0, read = false) {
    const notice = {
      id: this.uuid(),
      sequence: this.entries.length + 1,
      type,
      occurredAt: at(age),
      readAt: null,
    };
    const receipts = new Map<string, string>();
    if (read) for (const user of ['owner.test', 'staff.test', 'kitchen.test']) receipts.set(user, at(age - 1));
    this.entries.unshift({ notice, ticket, stations, receipts });
    for (const listener of this.listeners) listener();
  }
  private visible({ role }: Assignment) {
    return this.entries.filter(
      ({ notice, stations }) =>
        notice.type === 'production.ready' ||
        (role === 'OWNER' && notice.type !== 'order.submitted') ||
        (role === 'PRODUCTION' && stations.includes('kitchen')),
    );
  }
  count(user: string, scope: Assignment) {
    return this.visible(scope).filter((e) => !e.receipts.has(user)).length;
  }
  access(user: string, scope: Assignment, overview: () => Overview): InboxApi {
    const production = scope.role === 'PRODUCTION';
    const find = (row: Notice) => {
      const entry = this.visible(scope).find((e) => e.notice.id === row.id);
      if (!entry) throw new Error('Missing notice');
      return entry;
    };
    const project = (entry: Record) => ({ ...entry.notice, readAt: entry.receipts.get(user) ?? null });
    const page = async (unread: boolean, before?: number) => {
      const rows = this.visible(scope)
        .map(project)
        .filter((n) => (!unread || !n.readAt) && (before === undefined || n.sequence < before));
      return {
        notifications: rows.slice(0, 25),
        unreadCount: this.count(user, scope),
        nextCursor: rows.length > 25 ? rows[24].sequence : null,
      };
    };
    return {
      page,
      async detail(row) {
        const entry = find(row);
        const { ticket, stations } = entry;
        const stationNames = stations
          .filter((id) => !production || id === 'kitchen')
          .map((id) => (id === 'kitchen' ? 'ຄົວຫຼັກ' : 'ບານ້ຳ'));
        return {
          ...project(entry),
          tickets:
            production && !stationNames.length
              ? []
              : [
                  {
                    ticketId: production ? null : ticket.id,
                    ticketNo: ticket.ticketNo,
                    position: ticket.position,
                    stationNames,
                  },
                ],
        };
      },
      async read(row) {
        const { receipts } = find(row);
        const readAt = receipts.get(user) ?? at(0);
        receipts.set(user, readAt);
        return { id: row.id, readAt };
      },
      watch: (hooks) => {
        const refresh = async (change = false) => {
          const inbox = await page(false);
          await hooks.publish({
            scope: { locationId: scope.locationId, userId: user },
            inbox,
            cursor: this.entries.length,
            events: [],
            snapshot: change ? overview() : undefined,
          });
        };
        const listener = () => void refresh(true);
        this.listeners.add(listener);
        void refresh();
        return {
          refresh,
          dispose: () => {
            this.listeners.delete(listener);
          },
        };
      },
    };
  }
}
