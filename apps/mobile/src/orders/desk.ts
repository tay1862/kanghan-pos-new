import {
  type MenuPage,
  type MenuProduct,
  createTicketInput,
  moveTicketInput,
  voidInput,
  openDayInput,
} from '@kanghan/contracts';
import { ClientError } from '../api';
import { type Basket, add, edit, empty, makeBody, reprice } from './basket';
import {
  type Change,
  type Detail,
  type MenuSearch,
  type OrdersApi,
  OrderIssue,
  type Portion,
  type Receipt,
  type Summary,
  type TicketSearch,
  type Tickets,
} from './gateway';

type Page =
  | 'home'
  | 'tickets'
  | 'new'
  | 'day'
  | 'detail'
  | 'menu'
  | 'cart'
  | 'move'
  | 'merge'
  | 'void'
  | 'confirm'
  | 'success'
  | 'discard';
type Draft = { change: Change; key: string };
export type DeskState = {
  page: Page;
  busy: boolean;
  problem?: string;
  pending?: Draft;
  duplicate?: number;
  list?: Tickets;
  query: TicketSearch;
  ticket?: Detail;
  menu?: MenuPage;
  filter: MenuSearch;
  cart: Basket;
  target?: Summary;
  unit?: Portion;
  confirm?: Change;
  success?: { action: Change['kind']; receipt: Receipt };
  needsReview?: boolean;
};
const initial = (): DeskState => ({ page: 'home', busy: false, query: {}, filter: {}, cart: empty() });
const editable = (ticket: Summary) => ticket.status === 'OPEN' || ticket.status === 'BILL_REQUESTED';
const priceIssue = (code: string) =>
  ['PRICE_CHANGED', 'PRODUCT_UNAVAILABLE', 'ROUTE_UNAVAILABLE'].includes(code);
const unique = <T extends { id: string }>(rows: T[]) => [...new Map(rows.map((r) => [r.id, r])).values()];

export class Desk {
  private state = initial();
  private listeners = new Set<() => void>();
  private disposed = false;
  constructor(
    private api: OrdersApi,
    private uuid: () => string,
    private leave: () => void,
    private denied: (code: 'expired' | 'denied') => void,
    readonly owner: boolean,
  ) {}
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  dispose() {
    this.disposed = true;
    this.state = initial();
    this.listeners.clear();
  }
  private set(next: Partial<DeskState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }
  private get blocked() {
    return this.disposed || this.state.busy || !!this.state.pending;
  }
  private visit(page: Page, next: Partial<DeskState> = {}) {
    this.set({ page, problem: undefined, duplicate: undefined, confirm: undefined, ...next });
  }
  private error(e: unknown) {
    if (this.disposed) return;
    if (e instanceof ClientError && (e.code === 'expired' || e.code === 'denied')) {
      this.denied(e.code);
      return;
    }
    const problem = e instanceof OrderIssue ? e.code : e instanceof ClientError ? e.code : 'protocol';
    this.set({ problem, needsReview: this.state.needsReview || priceIssue(problem) });
  }
  private async read(job: () => Promise<void>) {
    if (this.blocked) return;
    this.set({ busy: true, problem: undefined });
    try {
      await job();
    } catch (e) {
      this.error(e);
    } finally {
      this.set({ busy: false });
    }
  }
  home() {
    if (this.blocked) return;
    if (this.state.cart.lines.length) {
      this.visit('discard');
      return;
    }
    this.set(initial());
    this.leave();
  }
  async tickets(query: TicketSearch = {}, merge = false, more = false, create = false) {
    if (this.blocked || this.state.cart.lines.length) return;
    const previous = this.state.list;
    if (more && !previous?.nextCursor) return;
    await this.read(async () => {
      const page = await this.api.tickets({
        ...query,
        after: more ? (previous?.nextCursor ?? undefined) : undefined,
      });
      if (more && previous && previous.businessDay?.id === page.businessDay?.id)
        page.tickets = unique([...previous.tickets, ...page.tickets]);
      if (merge && this.state.ticket?.businessDayId !== page.businessDay?.id)
        throw new OrderIssue('DAY_CLOSED');
      this.visit(merge ? 'merge' : create && page.businessDay ? 'new' : 'tickets', {
        query,
        list: page,
        target: undefined,
      });
    });
  }
  create() {
    if (this.blocked) return;
    if (this.state.list?.businessDay) this.visit('new');
    else void this.tickets({}, false, false, true);
  }
  async detail(id: string, menu = false) {
    if (this.blocked || this.state.cart.lines.length) return;
    await this.read(async () => {
      const ticket = await this.api.detail(id);
      this.visit('detail', {
        ticket,
        cart: empty(),
        menu: undefined,
        filter: {},
        success: undefined,
        needsReview: false,
      });
      if (menu && editable(ticket)) {
        const products = await this.api.menu({});
        this.visit('menu', { menu: products });
      }
    });
  }
  async menu(filter: MenuSearch = {}, more = false) {
    const { ticket, menu, cart } = this.state;
    if (this.blocked || !ticket || !editable(ticket) || (more && !menu?.nextCursor)) return;
    await this.read(async () => {
      const page = await this.api.menu({
        ...filter,
        after: more ? (menu?.nextCursor ?? undefined) : undefined,
      });
      if (cart.lines.length && cart.version !== page.catalogVersion) throw new OrderIssue('PRICE_CHANGED');
      if (more && menu?.catalogVersion === page.catalogVersion)
        page.products = unique([...menu.products, ...page.products]);
      if (more && menu?.catalogVersion !== page.catalogVersion) throw new OrderIssue('PRICE_CHANGED');
      this.visit('menu', { menu: page, filter, needsReview: false });
    });
  }
  async review() {
    const { cart } = this.state;
    if (!cart.lines.length) return this.menu();
    await this.read(async () => {
      const page = await this.api.menu({ ids: [...new Set(cart.lines.map((line) => line.product.id))] });
      this.visit('cart', {
        menu: undefined,
        filter: {},
        cart: reprice(cart, page),
        needsReview: false,
        problem: 'REVIEW',
      });
    });
  }
  add(product: MenuProduct, separate = false) {
    if (this.blocked || this.state.needsReview) return;
    const { cart, menu } = this.state;
    if (!separate && !menu?.products.includes(product)) return;
    if (separate && !cart.lines.some((row) => row.product === product)) return;
    try {
      this.set({
        cart: add(cart, separate ? cart.version : (menu?.catalogVersion ?? 0), product, separate),
        problem: undefined,
      });
    } catch (e) {
      this.error(e);
    }
  }
  edit(index: number, quantity: number, note?: string) {
    if (this.blocked) return;
    try {
      const cart = edit(this.state.cart, index, quantity, note);
      this.set({ cart, problem: undefined, needsReview: cart.lines.length ? this.state.needsReview : false });
    } catch (e) {
      this.error(e);
    }
  }
  show(page: 'move' | 'cart' | 'day' | 'void', unit?: Portion) {
    if (!this.blocked) this.visit(page, { unit });
  }
  back() {
    if (this.blocked) return;
    const { page, cart, ticket, menu, confirm } = this.state;
    switch (page) {
      case 'home':
      case 'tickets':
        return this.home();
      case 'cart':
      case 'discard':
        if (menu) this.visit('menu');
        else if (cart.lines.length && page === 'discard') this.visit('cart');
        else void this.menu();
        return;
      case 'menu':
        return this.visit(cart.lines.length ? 'discard' : 'detail');
      case 'day':
      case 'new':
      case 'detail':
        return void this.tickets();
      case 'confirm':
        if (confirm?.kind === 'merge') return this.visit('merge');
        if (confirm?.kind === 'send') return this.visit('cart');
        if (confirm?.kind === 'void') return this.visit('void');
        return this.visit('detail');
      case 'success':
        return void this.follow();
      default:
        if (ticket) this.visit('detail');
    }
  }
  discard() {
    if (this.blocked || this.state.page !== 'discard') return;
    this.visit('detail', { cart: empty(), menu: undefined, filter: {}, needsReview: false });
  }
  private bad() {
    this.set({ problem: 'INVALID_INPUT' });
  }
  async openDay(text: string) {
    if (!this.owner || !/^\d+$/.test(text)) return this.bad();
    const parsed = openDayInput.safeParse({ openingFloatLak: Number(text) });
    if (!parsed.success) return this.bad();
    await this.write({ kind: 'day', body: parsed.data });
  }
  async savePosition(position: string, guests: string, guestName: string, note: string) {
    if (this.blocked) return;
    const { page, ticket, list } = this.state;
    if (page === 'move' && ticket) {
      const row = moveTicketInput.safeParse({ position, expectedVersion: ticket.version });
      if (!row.success) return this.bad();
      return this.write({ kind: 'move', ticket: ticket.id, body: row.data });
    }
    if (page !== 'new' || !list?.businessDay || (guests && !/^\d{1,3}$/.test(guests))) return this.bad();
    const row = createTicketInput.safeParse({
      clientTicketId: this.uuid(),
      position,
      businessDayId: list.businessDay.id,
      guestCount: guests ? Number(guests) : undefined,
      guestName: guestName.trim() || undefined,
      note: note.trim() || undefined,
    });
    if (!row.success) return this.bad();
    await this.write({ kind: 'create', body: row.data });
  }
  cancelDuplicate() {
    if (!this.blocked) this.set({ duplicate: undefined, confirm: undefined, problem: undefined });
  }
  async duplicate() {
    const action = this.state.confirm;
    if (this.state.duplicate && (action?.kind === 'create' || action?.kind === 'move')) {
      await this.write({ ...action, body: { ...action.body, confirmDuplicate: true } } as Change);
    }
  }
  preview(action: 'send' | 'bill' | 'void' | 'merge', target?: Summary, reason = '') {
    const { ticket, unit, cart, needsReview } = this.state;
    if (this.blocked || !ticket || !editable(ticket)) return;
    if (action === 'send') {
      if (needsReview) return;
      try {
        this.visit('confirm', {
          confirm: { kind: action, ticket: ticket.id, body: makeBody(cart, ticket.version) },
        });
      } catch (e) {
        this.error(e);
      }
    } else if (action === 'bill' && ticket.status === 'OPEN') {
      this.visit('confirm', {
        confirm: { kind: action, ticket: ticket.id, body: { expectedVersion: ticket.version } },
      });
    } else if (
      action === 'merge' &&
      target &&
      editable(target) &&
      target.id !== ticket.id &&
      target.businessDayId === ticket.businessDayId
    ) {
      this.visit('confirm', {
        target,
        confirm: {
          kind: action,
          body: {
            sourceId: ticket.id,
            sourceVersion: ticket.version,
            targetId: target.id,
            targetVersion: target.version,
          },
        },
      });
    } else if (action === 'void' && unit?.status === 'PENDING') {
      const row = voidInput.safeParse({ units: [{ id: unit.unitId, expectedVersion: unit.version }], reason });
      if (!row.success) return this.bad();
      this.visit('confirm', { confirm: { kind: action, item: unit.itemId, body: row.data } });
    }
  }
  async confirm() {
    const { page, confirm } = this.state;
    if (page === 'confirm' && confirm && !this.state.problem) await this.write(confirm);
  }
  private async write(change: Change) {
    if (this.blocked) return;
    const draft = { change, key: this.uuid() };
    await this.deliver(draft);
  }
  async retry() {
    if (this.state.pending && !this.state.busy && !this.disposed) await this.deliver(this.state.pending);
  }
  private async deliver(draft: Draft) {
    const { change, key } = draft;
    this.set({ pending: draft, busy: true, problem: undefined, duplicate: undefined });
    try {
      const receipt = await this.api.commit(change, key);
      this.visit('success', {
        success: { action: change.kind, receipt },
        cart: empty(),
        menu: undefined,
        pending: undefined,
        needsReview: false,
      });
    } catch (e) {
      if (e instanceof OrderIssue) {
        this.set({ pending: undefined });
        if (e.code === 'DUPLICATE_POSITION' && e.ticketNo) {
          this.set({ confirm: change, duplicate: e.ticketNo });
        } else {
          if (change.kind === 'send' && priceIssue(e.code)) this.visit('cart');
          this.error(e);
        }
      } else {
        // An unknown outcome keeps the exact key and request immutable until a retry confirms it.
        this.error(e);
      }
    } finally {
      this.set({ busy: false });
    }
  }
  async follow() {
    const success = this.state.success;
    if (!success) return;
    if (success.receipt.ticket) await this.detail(success.receipt.ticket, success.action === 'create');
    else await this.tickets();
  }
}
