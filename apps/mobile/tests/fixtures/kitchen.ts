import type { MenuProduct } from '@kanghan/contracts';
import { ClientError } from '../../src/api';
import { type Detail, OrderIssue, type Portion } from '../../src/orders/gateway';
import type { Change, Query, StationApi, Unit } from '../../src/kitchen/gateway';

const kitchen = { id: 'kitchen', name: 'ຄົວຫຼັກ' },
  bar = { id: 'bar', name: 'ບານ້ຳ' };
type Times = { startedAt: string | null; finishedAt: string | null };
const stamp = () => new Date().toISOString();

// The offline demo uses the same ticket objects as the staff view, including moves and merges.
export class SampleKitchen {
  version = 1;
  private times = new Map<string, Times>();
  private receipts = new Map<string, string>();
  constructor(
    private tickets: () => Detail[],
    private dishes: MenuProduct[],
    private totals: (ticket: Detail) => void,
    private ready?: (ticket: Detail, station: string) => void,
    private directory = () => [kitchen, bar],
    private primary = (product: MenuProduct) => product.destinationStationId,
  ) {}
  seed(u: Portion, age: number, started?: number, finished?: number) {
    const before = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
    u.submittedAt = before(age);
    u.version = finished ? 3 : started ? 2 : 1;
    this.times.set(u.unitId, {
      startedAt: started ? before(started) : null,
      finishedAt: finished ? before(finished) : null,
    });
  }
  cancel(u: Portion) {
    this.times.set(u.unitId, { startedAt: null, finishedAt: stamp() });
  }
  private units(id: string): Unit[] {
    return this.tickets().flatMap((ticket) =>
      ticket.portions
        .filter((u) => u.stationId === id)
        .map((u) => ({
          id: u.unitId,
          ordinal: u.ordinal,
          status: u.status,
          version: u.version,
          name: u.name,
          note: u.note,
          ...(u.modifiers?.length ? { modifierLabels: u.modifiers.map(m => m.groupName + ": " + m.optionName) } : {}),
          itemId: u.itemId,
          batchId: u.batchId,
          ticketId: ticket.id,
          ticketNo: ticket.ticketNo,
          position: ticket.position,
          submittedAt: u.submittedAt,
          ...(this.times.get(u.unitId) ?? { startedAt: null, finishedAt: null }),
        })),
    );
  }
  private list(id: string, { search = '', window, status, after, limit = 40 }: Query) {
    const rows = this.units(id);
    const asOf = Date.now();
    const history = status === 'READY' || status === 'CANCELLED';
    const since = window === '24h' ? asOf - 86400000 : window === '7d' ? asOf - 604800000 : 0;
    const sortTime = (u: Unit) => Date.parse(history ? (u.finishedAt ?? u.submittedAt) : u.submittedAt);
    const matches = rows
      .filter(
        (u) =>
          (status ? u.status === status : ['PENDING', 'PREPARING'].includes(u.status)) &&
          (!history || sortTime(u) >= since) &&
          (!search ||
            u.position.toLowerCase().includes(search.toLowerCase()) ||
            Number(search.replace(/^#/, '')) === u.ticketNo),
      )
      .sort((a, b) => (sortTime(a) - sortTime(b)) * (history ? -1 : 1) || a.id.localeCompare(b.id));
    const start = after ? matches.findIndex((u) => u.id === after) + 1 : 0;
    return {
      asOf,
      counts: {
        pending: rows.filter((u) => u.status === 'PENDING').length,
        preparing: rows.filter((u) => u.status === 'PREPARING').length,
      },
      units: matches.slice(start, start + limit),
      nextCursor: matches.length > start + limit ? matches[start + limit - 1].id : null,
    };
  }
  private apply(change: Change) {
    if (change.kind === 'stock') {
      const { stationId, available, expectedCatalogVersion, reason } = change.body;
      const i = this.dishes.findIndex((p) => p.id === change.productId && this.primary(p) === stationId);
      if (
        i < 0 ||
        !reason.trim() ||
        expectedCatalogVersion !== this.version ||
        !!this.dishes[i].available === available
      )
        throw new OrderIssue('AVAILABILITY_CONFLICT');
      this.dishes[i] = { ...this.dishes[i], available: available ? 1 : 0, orderable: available };
      this.version++;
      return;
    }
    const ticket = this.tickets().find((t) => t.id === change.ticketId);
    const start = change.action === 'START';
    if (
      !ticket ||
      change.units.length > 25 ||
      !change.units.length ||
      new Set(change.units.map((u) => u.id)).size !== change.units.length
    )
      throw new OrderIssue('STATE_CONFLICT');
    const parts = change.units.map((row) => {
      const part = ticket.portions.find((u) => u.unitId === row.id);
      if (
        !part ||
        part.stationId !== change.stationId ||
        part.version !== row.expectedVersion ||
        part.status !== (start ? 'PENDING' : 'PREPARING')
      )
        throw new OrderIssue('STATE_CONFLICT');
      return part;
    });
    const time = stamp();
    for (const part of parts) {
      part.status = start ? 'PREPARING' : 'READY';
      part.version++;
      this.times.set(part.unitId, {
        startedAt: start ? time : (this.times.get(part.unitId)?.startedAt ?? null),
        finishedAt: start ? null : time,
      });
    }
    this.totals(ticket);
    if (!start) this.ready?.(ticket, change.stationId);
  }
  access(owner: boolean): StationApi {
    const stations = () => this.directory().filter((station) => owner || station.id === 'kitchen');
    const get = (id: string) => {
      const station = stations().find((s) => s.id === id);
      if (!station) throw new ClientError('denied');
      return station;
    };
    return {
      stations: async () => stations(),
      tasks: async (id, query) => ({ station: get(id), ...this.list(id, query) }),
      products: async (id, { search = '', after, limit = 24 }) => {
        get(id);
        const matches = this.dishes.filter(
          (p) =>
            this.primary(p) === id &&
            Object.values(p.names).some((n) => n.toLowerCase().includes(search.toLowerCase())),
        );
        const start = after ? matches.findIndex((p) => p.id === after) + 1 : 0;
        return {
          stationId: id,
          catalogVersion: this.version,
          products: matches
            .slice(start, start + limit)
            .map(({ id, name, names, available }) => ({ id, name, names, available: !!available })),
          nextCursor: matches.length > start + limit ? matches[start + limit - 1].id : null,
        };
      },
      commit: async (change, key) => {
        get(change.kind === 'move' ? change.stationId : change.body.stationId);
        const prior = this.receipts.get(key);
        if (prior && prior !== JSON.stringify(change)) throw new OrderIssue('IDEMPOTENCY_MISMATCH');
        if (prior) return;
        this.apply(change);
        this.receipts.set(key, JSON.stringify(change));
      },
    };
  }
}
