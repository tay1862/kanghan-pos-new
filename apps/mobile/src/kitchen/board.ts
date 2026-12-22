import { availabilityInput, type ProductionPhase } from '@kanghan/contracts';
import { ClientError } from '../api';
import { OrderIssue } from '../orders/gateway';
import type { Change, Move, Page, Product, Range, Station, StationApi, Stock, Unit } from './gateway';

export type View = 'queue' | 'history' | 'stock';
export type Filters = { view: View; status?: ProductionPhase; search: string; window: Range };
const initialFilters = (): Filters => ({ view: 'queue', search: '', window: '24h' });
type Draft = { key: string; change: Change };
export type BoardState = {
  stations: Station[];
  active?: Station;
  filters: Filters;
  page?: Page;
  stock?: Stock;
  busy: boolean;
  selected: Unit[];
  review?: Move;
  product?: Product;
  pending?: Draft;
  problem?: string;
  success?: 'START' | 'READY' | 'sold' | 'restored';
  readAt: number;
  paged: boolean;
};
const initial = (): BoardState => ({
  stations: [],
  filters: initialFilters(),
  busy: false,
  selected: [],
  readAt: 0,
  paged: false,
});
const unique = <T extends { id: string }>(rows: T[]) => [...new Map(rows.map((row) => [row.id, row])).values()];
export function compatible(a: Unit, b: Unit) {
  return (
    a.ticketId === b.ticketId && a.status === b.status && (a.status === 'PENDING' || a.status === 'PREPARING')
  );
}
export function move(stationId: string, rows: Unit[]): Move {
  const first = rows[0];
  if (
    !first ||
    rows.length > 25 ||
    unique(rows).length !== rows.length ||
    !rows.every((u) => compatible(first, u))
  )
    throw new OrderIssue('INVALID_INPUT');
  return {
    kind: 'move',
    action: first.status === 'PENDING' ? 'START' : 'READY',
    stationId,
    ticketId: first.ticketId,
    units: rows.map((u) => ({ id: u.id, expectedVersion: u.version })),
  };
}
export function elapsed(unit: Unit, now: number) {
  const start = Date.parse(
    unit.status === 'PREPARING' ? (unit.startedAt ?? unit.submittedAt) : unit.submittedAt,
  );
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
export function batches(units: Unit[]) {
  const result = new Map<string, Unit[]>();
  for (const unit of units) {
    const key = JSON.stringify([unit.ticketId, unit.batchId]);
    const rows = result.get(key) ?? [];
    rows.push(unit);
    result.set(key, rows);
  }
  return [...result].map(([id, rows]) => {
    if (rows.every((row) => row.batchOrdinal !== undefined)) {
      return { id, rows: rows.sort((a, b) => (a.batchOrdinal ?? 0) - (b.batchOrdinal ?? 0)) };
    }
    const groups = new Map<string, Unit[]>();
    for (const row of rows) {
      const siblings = groups.get(row.itemId) ?? [];
      siblings.push(row);
      groups.set(row.itemId, siblings);
    }
    return { id, rows: [...groups.values()].flatMap((group) => group.sort((a, b) => a.ordinal - b.ordinal)) };
  });
}
export class Board {
  private state = initial();
  private listeners = new Set<() => void>();
  private disposed = false;
  constructor(
    private api: StationApi,
    private uuid: () => string,
    private leave: () => void,
    private denied: (code: 'expired' | 'denied') => void,
  ) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(next: Partial<BoardState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }
  dispose() {
    this.disposed = true;
    this.state = initial();
    this.listeners.clear();
  }
  private get blocked() {
    return this.disposed || this.state.busy || !!this.state.pending;
  }
  private get locked() {
    return this.blocked || !!this.state.product || !!this.state.selected.length;
  }
  private error(e: unknown) {
    if (this.disposed) return;
    if (e instanceof ClientError && (e.code === 'denied' || e.code === 'expired')) {
      this.denied(e.code);
      return;
    }
    const problem = e instanceof OrderIssue || e instanceof ClientError ? e.code : 'protocol';
    this.set({ problem });
  }
  back() {
    if (this.blocked) return;
    if (this.state.review) this.set({ review: undefined });
    else if (this.state.product || this.state.selected.length)
      this.set({ product: undefined, selected: [], problem: undefined });
    else this.leave();
  }
  async open() {
    if (this.blocked) return;
    const selectedStation = this.state.active?.id;
    this.set({
      ...initial(),
      busy: true,
      active: undefined,
      page: undefined,
      stock: undefined,
      problem: undefined,
      success: undefined,
      product: undefined,
      review: undefined,
    });
    try {
      const stations = await this.api.stations();
      if (this.disposed) return;
      const active = stations.find((station) => station.id === selectedStation) ?? stations[0];
      this.set({ stations, active });
      if (stations.length) await this.load(false);
    } catch (e) {
      this.error(e);
    } finally {
      this.set({ busy: false });
    }
  }
  async switchStation(id: string) {
    if (this.locked) return;
    const active = this.state.stations.find((s) => s.id === id);
    if (!active || active.id === this.state.active?.id) return;
    this.set({ active });
    await this.read(initialFilters());
  }
  async change(view: View) {
    if (this.locked || view === this.state.filters.view) return;
    await this.read({ ...initialFilters(), view, status: view === 'history' ? 'READY' : undefined });
  }
  async filter(patch: Partial<Omit<Filters, 'view'>>) {
    if (this.locked) return;
    await this.read({ ...this.state.filters, ...patch });
  }
  async refresh(automatic = false) {
    const s = this.state;
    if (this.locked || (automatic && (s.filters.view !== 'queue' || s.paged || s.problem))) return;
    if (!s.active) return this.open();
    await this.read(s.filters, false, automatic);
  }
  async more() {
    if (this.locked || !(this.state.page?.nextCursor || this.state.stock?.nextCursor)) return;
    await this.read(this.state.filters, true);
  }
  private async read(filters: Filters, more = false, quiet = false) {
    this.set({
      filters,
      busy: true,
      problem: undefined,
      success: undefined,
      ...(more || quiet ? {} : { page: undefined, stock: undefined, paged: false }),
    });
    try {
      await this.load(more);
    } catch (e) {
      this.error(e);
    } finally {
      this.set({ busy: false });
    }
  }
  private async load(more: boolean) {
    const { active, filters, stock, page } = this.state;
    if (!active || this.disposed) return;
    const { search, status, window, view } = filters;
    if (view === 'stock') {
      const next = await this.api.products(active.id, {
        search,
        after: more ? (stock?.nextCursor ?? undefined) : undefined,
      });
      if (more && stock) {
        if (stock.catalogVersion !== next.catalogVersion) throw new OrderIssue('AVAILABILITY_CONFLICT');
        next.products = unique([...stock.products, ...next.products]);
      }
      this.set({ stock: next, readAt: Date.now(), paged: more });
    } else {
      const next = await this.api.tasks(active.id, {
        status,
        search,
        window: view === 'history' ? window : undefined,
        after: more ? (page?.nextCursor ?? undefined) : undefined,
      });
      if (more && page) next.units = unique([...page.units, ...next.units]);
      this.set({ page: next, readAt: Date.now(), paged: more });
    }
  }
  private live(u: Unit) {
    return (
      !this.blocked &&
      !this.state.problem &&
      !this.state.review &&
      this.state.filters.view === 'queue' &&
      this.state.page?.units.includes(u) &&
      (u.status === 'PENDING' || u.status === 'PREPARING')
    );
  }
  toggle(u: Unit) {
    if (!this.live(u)) return;
    const { selected } = this.state;
    if (selected.includes(u)) this.set({ selected: selected.filter((x) => x !== u) });
    else if (selected.length < 25 && (!selected.length || compatible(selected[0], u)))
      this.set({ selected: [...selected, u] });
  }
  selectBatch(rows: Unit[]) {
    if (this.locked || !rows.length || !rows.every((u) => this.live(u) && compatible(rows[0], u))) return;
    this.set({ selected: unique(rows).slice(0, 25) });
  }
  review() {
    const { selected, active } = this.state;
    if (this.blocked || !active || !selected.length || !selected.every((u) => this.live(u))) return;
    this.set({ review: move(active.id, selected) });
  }
  async single(unit: Unit) {
    const { active, selected } = this.state;
    if (this.live(unit) && active && !selected.length) await this.send(move(active.id, [unit]));
  }
  async confirm() {
    if (this.state.review && !this.blocked) await this.send(this.state.review);
  }
  edit(product: Product) {
    if (!this.locked && !this.state.problem && this.state.stock?.products.includes(product))
      this.set({ product, success: undefined });
  }
  async save(reason: string) {
    const { product, stock } = this.state;
    if (!product || !stock || this.blocked) return;
    const body = availabilityInput.safeParse({
      reason,
      stationId: stock.stationId,
      expectedCatalogVersion: stock.catalogVersion,
      available: !product.available,
    });
    if (!body.success) {
      this.set({ problem: 'REASON' });
      return;
    }
    await this.send({ kind: 'stock', productId: product.id, body: body.data });
  }
  async retry() {
    if (!this.state.busy && this.state.pending && !this.disposed)
      await this.send(this.state.pending.change, this.state.pending.key);
  }
  private async send(change: Change, key = this.uuid()) {
    this.set({ pending: { change, key }, busy: true, problem: undefined, success: undefined });
    try {
      await this.api.commit(change, key);
      if (this.disposed) return;
      this.set({
        pending: undefined,
        selected: [],
        review: undefined,
        product: undefined,
        page: undefined,
        stock: undefined,
        paged: false,
        success: change.kind === 'move' ? change.action : change.body.available ? 'restored' : 'sold',
      });
      // A failed refresh after a confirmed mutation must never replay the mutation.
      await this.load(false);
    } catch (e) {
      if (e instanceof OrderIssue)
        this.set({ pending: undefined, product: undefined, review: undefined, selected: [] });
      this.error(e);
    } finally {
      this.set({ busy: false });
    }
  }
}
