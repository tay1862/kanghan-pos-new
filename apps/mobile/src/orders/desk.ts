import type { ModifierSelection } from '@kanghan/contracts';
import { OrderQueue, type QueueView } from '../offline/queue';
import { maxAge } from '../offline/storage';
import { orderFor, queued, type DraftRecord, type Job, type Shelf } from '../offline/archive';
import { OrderReads, type Page as PageResult } from '../offline/reads';
import {
  type DayBook,
  type SalesReportQuery,
  closeDayInput,
  type MenuPage,
  type MenuProduct,
  createTicketInput,
  moveTicketInput,
  voidInput,
  openDayInput,
} from '@kanghan/contracts';
import { ClientError } from '../api';
import { type Basket, add, edit, editModifiers, empty, makeBody, reprice, splitOne } from './basket';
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
  | 'closing'
  | 'detail'
  | 'menu'
  | 'cart'
  | 'move'
  | 'merge'
  | 'void'
  | 'queueReview'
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
  dayBook?: DayBook;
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
  cachedAt?: number;
  checkDraft?: boolean;
  drafts?: DraftRecord[];
  outbox?: QueueView;
  record?: DraftRecord;
  savedAt?: number;
  saving?: 'writing' | 'saved' | 'failed';
  cacheFailed?: boolean;
};
const initial = (): DeskState => ({ page: 'home', busy: false, query: {}, filter: {}, cart: empty() });
const older = (a?: number, b?: number) => (a && b ? Math.min(a, b) : (a ?? b));
const editable = (ticket: Summary) => ticket.status === 'OPEN' || ticket.status === 'BILL_REQUESTED';
const priceIssue = (code: string) =>
  ['PRICE_CHANGED', 'PRODUCT_UNAVAILABLE', 'ROUTE_UNAVAILABLE'].includes(code);
const unique = <T extends { id: string }>(rows: T[]) => [...new Map(rows.map((r) => [r.id, r])).values()];

export class Desk {
  private state = initial();
  private listeners = new Set<() => void>();
  private disposed = false;
  private foregrounded = false;
  private readonly queue?: OrderQueue;
  constructor(
    private api: OrdersApi,
    private uuid: () => string,
    private leave: () => void,
    private denied: (code: 'expired' | 'denied') => void,
    readonly owner: boolean,
    readonly shelf?: Shelf,
  ) {
    this.reads = new OrderReads(api, shelf);
    if (shelf)
      this.queue = new OrderQueue(
        api,
        shelf,
        (outbox) => this.set({ outbox }),
        denied,
        () => {
          if (this.disposed) return;
          this.invalidate();
          if (this.foregrounded && this.state.page === 'tickets' && !this.blocked)
            void this.tickets(this.state.query);
        },
      );
  }
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  dispose() {
    this.disposed = true;
    this.foreground(false);
    this.invalidate();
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
    this.set({
      problem,
      needsReview: this.state.needsReview || priceIssue(problem),
      checkDraft:
        this.state.checkDraft ||
        (!this.state.pending && problem === 'offline' && !!this.state.cart.lines.length),
    });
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
    if (this.state.saving === 'failed') return this.set({ problem: 'storage' });
    this.state = { ...initial(), outbox: this.state.outbox };
    this.set({});
    this.leave();
  }
  private saveRevision = 0;
  private lastSave: Promise<void> = Promise.resolve();
  private readonly reads: OrderReads;

  invalidate() {
    void this.reads.invalidate()?.catch(() => this.set({ cacheFailed: true }));
  }
  private get stale() {
    return !!(this.state.cachedAt || this.state.checkDraft);
  }
  // A slow write for the previous line or ticket may never replace a newer save indicator.
  private persist(cart: Basket) {
    const { ticket } = this.state;
    if (!ticket || !this.shelf || this.disposed) return;
    const revision = ++this.saveRevision;
    this.set({ saving: 'writing' });
    const finished = cart.lines.length
      ? this.shelf.save({ ...orderFor(ticket, cart), reviewRequired: this.state.record?.reviewRequired })
      : this.shelf.remove(ticket.id);
    this.lastSave = finished
      .then((saved) => {
        if (this.saveRevision === revision)
          this.set({ saving: saved ? 'saved' : undefined, savedAt: saved || undefined });
      })
      .catch(() => {
        if (this.saveRevision === revision) this.set({ saving: 'failed' });
      });
  }
  saveAgain() {
    if (!this.blocked && this.state.saving === 'failed') this.persist(this.state.cart);
  }
  async park() {
    if (this.blocked || !this.shelf || !this.state.cart.lines.length) return;
    this.set({ busy: true });
    await this.lastSave;
    if (this.disposed) return;
    if (this.state.saving === 'failed') return this.set({ busy: false });
    this.visit('tickets', {
      busy: false,
      cart: empty(),
      menu: undefined,
      ticket: undefined,
      record: undefined,
      filter: {},
      saving: undefined,
      checkDraft: false,
      needsReview: false,
    });
    await this.tickets();
  }
  foreground(active: boolean) {
    this.foregrounded = active && !this.disposed;
    return this.queue?.foreground(this.foregrounded);
  }
  syncQueue() {
    if (!this.disposed && this.foregrounded) return this.queue?.sync();
  }
  async manageJob(job: Job, mode: 'check' | 'retry' | 'cancel' | 'review') {
    if (!this.queue || this.blocked || this.state.page !== 'tickets' || !this.foregrounded) return;
    this.set({ busy: true });
    await this.queue.sync({ job, mode });
    this.set({ busy: false });
    if (this.disposed) return;
    if (mode === 'review' && !this.state.outbox?.jobs.some((row) => row.id === job.id)) {
      await this.detail(job.id);
      if (this.state.record?.reviewRequired) await this.review();
    } else if (mode === 'cancel' || mode === 'retry' || mode === 'check')
      await this.tickets(this.state.query);
  }
  get canQueue() {
    const { ticket, cart, needsReview, record, cachedAt, checkDraft, problem, saving } = this.state;
    if (
      !this.shelf ||
      !this.queue ||
      !ticket ||
      !editable(ticket) ||
      ticket.mergedInto ||
      !cart.lines.length ||
      needsReview ||
      record?.reviewRequired ||
      saving === 'failed'
    )
      return false;
    if (cachedAt && (Date.now() < cachedAt || Date.now() - cachedAt >= maxAge)) return false;
    return !!(cachedAt || problem === 'offline' || !checkDraft);
  }
  previewQueue() {
    const { ticket, cart, page } = this.state;
    if (this.blocked || !this.canQueue || !ticket || !['cart', 'menu'].includes(page)) return;
    try {
      const body = makeBody(cart, ticket.version, true);
      this.visit('queueReview', { confirm: { kind: 'send', ticket: ticket.id, body } });
    } catch (e) {
      this.error(e);
    }
  }
  async enqueue() {
    const { ticket, cart, confirm, page, cachedAt } = this.state;
    if (
      this.blocked ||
      page !== 'queueReview' ||
      !ticket ||
      !this.shelf ||
      !this.queue ||
      confirm?.kind !== 'send' ||
      !confirm.body.queued ||
      confirm.ticket !== ticket.id ||
      this.state.record?.reviewRequired ||
      !this.foregrounded
    )
      return;
    this.set({ busy: true });
    await this.lastSave;
    if (this.disposed) return;
    const at = Date.now();
    if (
      !this.foregrounded ||
      this.state.saving === 'failed' ||
      (cachedAt && (at < cachedAt || at - cachedAt >= maxAge))
    ) {
      this.set({ busy: false });
      this.visit('cart');
      this.expirePages(at);
      return;
    }
    try {
      const command = { key: this.uuid(), body: confirm.body };
      await this.shelf.save({ ...orderFor(ticket, cart, command), dispatch: { at, attempts: 0, next: at } });
    } catch {
      this.visit('cart', { busy: false, saving: 'failed', problem: 'storage' });
      return;
    }
    if (this.disposed) return;
    this.saveRevision++;
    this.visit('tickets', {
      ticket: undefined,
      record: undefined,
      menu: undefined,
      cart: empty(),
      filter: {},
      busy: false,
      checkDraft: false,
      saving: undefined,
      needsReview: false,
      success: undefined,
    });
    await this.queue.sync();
    if (!this.disposed && this.state.page === 'tickets') await this.tickets();
  }
  expirePages(now: number) {
    const { cachedAt, cart, record, ticket, savedAt } = this.state;
    if (this.blocked || !cachedAt || (now >= cachedAt && now - cachedAt < maxAge)) return;
    // Expiration must never silently erase an unsent basket, including one still being saved.
    if (cart.lines.length) {
      const draft = ticket
        ? { ...orderFor(ticket, cart), reviewRequired: record?.reviewRequired, saved: savedAt ?? now }
        : record;
      this.visit('cart', {
        list: undefined,
        ticket: undefined,
        menu: undefined,
        record: draft,
        cachedAt: undefined,
        checkDraft: true,
        needsReview: false,
      });
    } else
      this.visit('tickets', {
        list: undefined,
        ticket: undefined,
        menu: undefined,
        cachedAt: undefined,
        checkDraft: false,
      });
  }
  refreshPage() {
    const { page, query, ticket, cart } = this.state;
    if (cart.lines.length) return this.review();
    if (page === 'tickets') return this.tickets(query);
    if (page === 'menu' && ticket) return this.detail(ticket.id, true);
    if (ticket) return this.detail(ticket.id);
  }
  private restore(record: DraftRecord, ticket?: Detail, cachedAt?: number) {
    const { command } = record;
    const pending: Draft | undefined = command
      ? { key: command.key, change: { kind: 'send', ticket: record.id, body: command.body } }
      : undefined;
    this.visit('cart', {
      ticket,
      record,
      cart: record.cart,
      savedAt: record.saved,
      saving: 'saved',
      checkDraft: true,
      cachedAt,
      needsReview: false,
      menu: undefined,
      filter: {},
      success: undefined,
      pending,
      problem: pending ? 'UNKNOWN' : undefined,
    });
  }
  async dashboardTickets() {
    try {
      return await this.api.tickets({ limit: 50 });
    } catch (error) {
      if (error instanceof ClientError && (error.code === 'expired' || error.code === 'denied'))
        this.error(error);
      throw error;
    }
  }
  get canReadSalesReport() {
    return this.owner && !!this.api.salesReport;
  }
  async readSalesReport(query: SalesReportQuery) {
    if (this.disposed || !this.owner || this.state.page !== 'closing' || !this.api.salesReport)
      throw new OrderIssue('FORBIDDEN');
    try {
      return await this.api.salesReport(query);
    } catch (e) {
      // Report reads do not change the day-close form or block review. A
      // revoked session still requires the same global authorization recovery.
      if (e instanceof ClientError && (e.code === 'expired' || e.code === 'denied')) this.error(e);
      throw e;
    }
  }
  async closing() {
    if (!this.owner || !this.api.dayBook || this.blocked || this.state.cart.lines.length) return;
    this.visit('closing', { ticket: undefined, cachedAt: undefined, dayBook: undefined, needsReview: false });
    await this.read(async () => {
      const drafts = await this.shelf?.list();
      this.set({ dayBook: await this.api.dayBook?.(), drafts });
    });
  }

  async closeDay(counted: string, reason: string, queuesReconciled: boolean) {
    const { dayBook, page, outbox } = this.state;
    const day = dayBook?.current;
    if (
      !this.owner ||
      page !== 'closing' ||
      !day ||
      !queuesReconciled ||
      day.openTickets ||
      day.pendingPortions ||
      outbox?.jobs.some((job) => job.day === day.id)
    )
      return;
    if (!/^\d+$/.test(counted)) return this.bad();
    // The local shelf may change after review. Recheck it immediately before close.
    try {
      const drafts = await this.shelf?.list();
      if (drafts?.some((draft) => draft.day === day.id)) {
        this.set({ drafts });
        return;
      }
    } catch {
      this.set({ problem: 'storage' });
      return;
    }
    if (this.blocked || this.state.dayBook?.current?.id !== day.id ||
      this.state.dayBook.current.revision !== day.revision || this.state.page !== 'closing') return;
    const parsed = closeDayInput.safeParse({
      id: day.id,
      expectedRevision: day.revision,
      countedCashLak: Number(counted),
      queuesReconciled,
      reason: reason.trim() || undefined,
    });
    if (!parsed.success) return this.bad();
    await this.write({ kind: 'closing', body: parsed.data });
  }
  async tickets(query: TicketSearch = {}, merge = false, more = false, create = false) {
    if (this.blocked || this.state.cart.lines.length || (merge && this.stale)) return;
    const previous = this.state.list;
    if (more && !previous?.nextCursor) return;
    await this.read(async () => {
      const drafts = await this.shelf
        ?.list()
        .then((rows) => rows.filter((row) => !queued(row)))
        .catch(() => {
          this.set({ cacheFailed: true });
          return [];
        });
      if (this.disposed) return;
      const request = { ...query, after: more ? (previous?.nextCursor ?? undefined) : undefined };
      let result: PageResult<Tickets>;
      try {
        result = await this.reads.tickets(request, merge);
      } catch (e) {
        if (!merge && !more && e instanceof ClientError && ['offline', 'storage'].includes(e.code)) {
          this.visit('tickets', {
            drafts,
            query,
            list: undefined,
            cachedAt: undefined,
            ticket: undefined,
            checkDraft: false,
          });
        }
        throw e;
      }
      const page = result.value;
      const append = more && previous &&
        (query.status === 'CLOSED' || previous.businessDay?.id === page.businessDay?.id);
      // Closed-ticket history spans dates. Its globally increasing ticket-number
      // cursor is independent of which business day happens to be open today.
      if (append) page.tickets = unique([...previous.tickets, ...page.tickets]);
      if (merge && this.state.ticket?.businessDayId !== page.businessDay?.id)
        throw new OrderIssue('DAY_CLOSED');
      const cachedAt = older(append ? this.state.cachedAt : undefined, result.cachedAt);
      this.visit(merge ? 'merge' : create && page.businessDay && !cachedAt ? 'new' : 'tickets', {
        query,
        list: page,
        drafts,
        target: undefined,
        cachedAt,
        checkDraft: false,
        cacheFailed: result.cacheFailed || this.state.cacheFailed,
        ...(!merge
          ? { ticket: undefined, menu: undefined, record: undefined, saving: undefined, needsReview: false }
          : {}),
      });
    });
  }
  create() {
    if (this.blocked || this.stale) return;
    if (this.state.list?.businessDay) this.visit('new');
    else void this.tickets({}, false, false, true);
  }
  async detail(id: string, menu = false) {
    if (this.blocked || this.state.cart.lines.length) return;
    await this.read(async () => {
      const record = await this.shelf?.draft(id).catch(() => {
        throw new ClientError('storage');
      });
      if (this.disposed) return;
      if (record && queued(record)) {
        this.visit('tickets', { ticket: undefined, menu: undefined });
        await this.syncQueue();
        return;
      }
      if (record?.command) return this.restore(record);
      let result: PageResult<Detail>;
      try {
        result = await this.reads.detail(id);
      } catch (e) {
        if (
          record &&
          ((e instanceof ClientError && e.code === 'offline') ||
            (e instanceof OrderIssue && e.code === 'NOT_FOUND'))
        )
          return this.restore(record);
        throw e;
      }
      const { value: ticket, cachedAt } = result;
      if (this.disposed) return;
      if (ticket.id !== id) throw new OrderIssue('MISMATCH');
      if (record)
        return this.restore(
          record,
          editable(ticket) && !ticket.mergedInto && record.day === ticket.businessDayId ? ticket : undefined,
          cachedAt,
        );
      this.visit('detail', {
        ticket,
        cart: empty(),
        menu: undefined,
        filter: {},
        success: undefined,
        needsReview: false,
        checkDraft: false,
        record: undefined,
        savedAt: undefined,
        saving: undefined,
        cachedAt,
        cacheFailed: result.cacheFailed,
      });
      if (menu && editable(ticket)) {
        const products = await this.reads.menu({});
        this.visit('menu', {
          menu: products.value,
          cachedAt: older(cachedAt, products.cachedAt),
          cacheFailed: products.cacheFailed || result.cacheFailed,
        });
      }
    });
  }
  async menu(filter: MenuSearch = {}, more = false) {
    const { ticket, menu, cart } = this.state;
    if (this.blocked || !ticket || !editable(ticket) || (more && !menu?.nextCursor)) return;
    await this.read(async () => {
      const result = await this.reads.menu({
        ...filter,
        after: more ? (menu?.nextCursor ?? undefined) : undefined,
      });
      const page = result.value;
      if (cart.lines.length && cart.version !== page.catalogVersion) throw new OrderIssue('PRICE_CHANGED');
      if (more && menu?.catalogVersion === page.catalogVersion)
        page.products = unique([...menu.products, ...page.products]);
      if (more && menu?.catalogVersion !== page.catalogVersion) throw new OrderIssue('PRICE_CHANGED');
      const cachedAt = older(this.state.cachedAt, result.cachedAt);
      this.visit('menu', {
        menu: page,
        filter,
        needsReview: false,
        cachedAt,
        checkDraft: this.state.checkDraft || !!(cart.lines.length && cachedAt),
        cacheFailed: this.state.cacheFailed || result.cacheFailed,
      });
    });
  }
  async review() {
    const { cart, record, ticket } = this.state;
    if (!cart.lines.length) return this.menu();
    const id = ticket?.id ?? record?.id;
    if (!id) return;
    await this.read(async () => {
      // Fresh detail and an explicit list of every product. Cached pages never authorize a write.
      const current = await this.api.detail(id);
      if (
        current.id !== id ||
        !editable(current) ||
        current.mergedInto ||
        current.businessDayId !== (ticket?.businessDayId ?? record?.day)
      )
        throw new OrderIssue('TICKET_CONFLICT');
      if (this.disposed) return;
      const ids = [...new Set(cart.lines.map((line) => line.product.id))];
      const page = await this.api.menu({ ids });
      if (
        page.nextCursor ||
        page.products.some((p) => !ids.includes(p.id)) ||
        new Set(page.products.map((p) => p.id)).size !== page.products.length
      )
        throw new ClientError('protocol');
      const next = reprice(cart, page);
      this.visit('cart', {
        ticket: current,
        record: undefined,
        menu: undefined,
        filter: {},
        cart: next,
        needsReview: false,
        cachedAt: undefined,
        checkDraft: false,
        problem: 'REVIEW',
      });
      this.persist(next);
    });
  }
  add(product: MenuProduct, separate = false, modifiers: ModifierSelection = []) {
    if (
      this.blocked ||
      this.state.needsReview ||
      !this.state.ticket ||
      !['cart', 'menu'].includes(this.state.page)
    )
      return;
    const { cart, menu } = this.state;
    if (!separate && !menu?.products.includes(product)) return;
    if (separate && !cart.lines.some((row) => row.product === product)) return;
    try {
      const next = add(cart, separate ? cart.version : (menu?.catalogVersion ?? 0), product, separate, modifiers);
      this.set({ cart: next, problem: undefined, checkDraft: this.stale });
      this.persist(next);
    } catch (e) {
      this.error(e);
    }
  }
  edit(index: number, quantity: number, note?: string) {
    if (this.blocked || !this.state.ticket || !['cart', 'menu'].includes(this.state.page)) return;
    try {
      const cart = edit(this.state.cart, index, quantity, note);
      this.set({
        cart,
        problem: undefined,
        needsReview: cart.lines.length ? this.state.needsReview : false,
        checkDraft: !!cart.lines.length && this.stale,
        record: cart.lines.length ? this.state.record : undefined,
      });
      this.persist(cart);
    } catch (e) {
      this.error(e);
    }
  }
  editModifiers(index: number, modifiers: ModifierSelection) {
    if (this.blocked || !this.state.ticket || !['cart', 'menu'].includes(this.state.page)) return;
    try {
      const cart = editModifiers(this.state.cart, index, modifiers);
      this.set({ cart, problem: undefined, checkDraft: this.stale });
      this.persist(cart);
    } catch (error) {
      this.error(error);
    }
  }
  splitPortion(lineId: number) {
    if (this.blocked || !this.state.ticket || !['cart', 'menu'].includes(this.state.page)) return;
    try {
      const { cart, id } = splitOne(this.state.cart, lineId);
      this.set({ cart, problem: undefined, checkDraft: this.stale });
      this.persist(cart);
      return id;
    } catch (error) {
      this.error(error);
    }
  }
  show(page: 'move' | 'cart' | 'day' | 'void', unit?: Portion) {
    if (!this.blocked && (page === 'cart' || !this.stale)) this.visit(page, { unit });
  }
  back() {
    if (this.blocked) return;
    const { page, cart, ticket, menu, confirm } = this.state;
    switch (page) {
      case 'home':
      case 'tickets':
      case 'closing':
        return this.home();
      case 'cart':
      case 'discard':
        if (page === 'cart' && !ticket && cart.lines.length) this.visit('discard');
        else if (menu) this.visit('menu');
        else if (cart.lines.length && page === 'discard') this.visit('cart');
        else void this.menu();
        return;
      case 'menu':
        return this.visit(cart.lines.length ? 'discard' : 'detail');
      case 'day':
      case 'new':
      case 'detail':
        return void this.tickets(this.state.query.status === 'CLOSED' ? this.state.query : {});
      case 'queueReview':
        return this.visit('cart');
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
    const { ticket, record } = this.state;
    const id = ticket?.id ?? record?.id;
    const done = () => {
      this.saveRevision++;
      this.visit('detail', {
        cart: empty(),
        menu: undefined,
        filter: {},
        needsReview: false,
        checkDraft: false,
        record: undefined,
        saving: undefined,
        savedAt: undefined,
        busy: false,
      });
      if (!ticket) void this.tickets();
    };
    if (!this.shelf || !id) return done();
    this.set({ busy: true });
    const removing = this.shelf.remove(id);
    return removing.then(done, () => this.set({ saving: 'failed', busy: false, problem: 'storage' }));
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
    if (this.blocked || this.stale || !ticket || !editable(ticket)) return;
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
      const row = voidInput.safeParse({
        units: [{ id: unit.unitId, expectedVersion: unit.version }],
        reason,
      });
      if (!row.success) return this.bad();
      this.visit('confirm', { confirm: { kind: action, item: unit.itemId, body: row.data } });
    }
  }
  async confirm() {
    const { page, confirm } = this.state;
    if (page === 'confirm' && confirm && !this.state.problem) await this.write(confirm);
  }
  private async write(change: Change) {
    if (this.blocked || this.stale) return;
    const draft = { change, key: this.uuid() };
    await this.deliver(draft, true);
  }
  async retry() {
    if (this.state.pending && !this.state.busy && !this.disposed) await this.deliver(this.state.pending);
  }
  private async deliver(draft: Draft, first = false) {
    const { change, key } = draft;
    this.set({ pending: draft, busy: true, problem: undefined, duplicate: undefined });
    try {
      const { ticket, cart } = this.state;
      if (first && this.shelf && change.kind === 'send') {
        try {
          if (!ticket || ticket.id !== change.ticket) throw Error('Mismatched ticket');
          await this.shelf.save(orderFor(ticket, cart, { key, body: change.body }));
        } catch {
          this.visit('cart', { pending: undefined, saving: 'failed', problem: 'storage' });
          return;
        }
        if (this.disposed) return;
      }
      const receipt = await this.api.commit(change, key);
      if (change.kind === 'send' && this.shelf) {
        if (receipt.ticket !== change.ticket || !receipt.batch) throw new ClientError('protocol');
        await this.shelf.remove(change.ticket, key).catch(() => this.set({ cacheFailed: true }));
      }
      this.saveRevision++;
      this.invalidate();
      this.visit('success', {
        success: { action: change.kind, receipt },
        ...(change.kind === 'closing' ? { list: undefined } : {}),
        record: undefined,
        saving: undefined,
        checkDraft: false,
        cachedAt: undefined,
        cart: empty(),
        menu: undefined,
        pending: undefined,
        needsReview: false,
      });
    } catch (e) {
      if (e instanceof OrderIssue) {
        if (this.shelf && change.kind === 'send') {
          const { ticket, cart, record } = this.state;
          const order = record
            ? { ...record, cart, command: undefined }
            : ticket
              ? orderFor(ticket, cart)
              : undefined;
          if (!order || e.code === 'IDEMPOTENCY_MISMATCH') return this.set({ problem: 'UNKNOWN' });
          try {
            const savedAt = await this.shelf.save(order, key);
            this.visit('cart', { savedAt, saving: 'saved', pending: undefined, checkDraft: true });
          } catch {
            return this.set({ problem: 'storage' });
          }
        }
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
    if (success.action === 'closing') await this.closing();
    else if (success.receipt.ticket) await this.detail(success.receipt.ticket, success.action === 'create');
    else await this.tickets();
  }
}
