import { Cashier } from './checkout/cashier';
import type { AdminAccess } from './admin/gateway';
import { Inbox } from './inbox/inbox';
import { Board } from './kitchen/board';
import { Desk } from './orders/desk';
import { type Assignment, type MobileIdentity, signedSession } from '@kanghan/contracts';
import { ClientError, type Overview, type Problem, type SessionApi } from './api';

export interface Vault {
  read(): Promise<string | null>;
  save(token: string): Promise<void>;
  clear(): Promise<void>;
}
export type Home = {
  page: 'home';
  identity: MobileIdentity;
  active: Assignment;
  overview: Overview;
  board?: Board;
  cashier?: Cashier;
  administration?: AdminAccess;
  showInbox?: boolean;
};
export type Screen =
  | { page: 'login'; problem?: Problem }
  | { page: 'pending' }
  | { page: 'locked'; problem: Problem }
  | { page: 'erase'; problem: 'storage' }
  | Home;

const issue = (e: unknown): Problem => (e instanceof ClientError ? e.code : 'offline');
const matches = (a: Assignment, b: Assignment) => a.locationId === b.locationId && a.role === b.role;

function restrict(data: Overview, me: MobileIdentity, active: Assignment): Overview {
  const tickets = active.role !== 'PRODUCTION';
  const units = active.role !== 'STAFF';
  return {
    ...data,
    tickets: tickets ? data.tickets : [],
    ticketsTruncated: tickets && data.ticketsTruncated,
    unitsTruncated: units && data.unitsTruncated,
    units:
      active.role === 'OWNER'
        ? data.units
        : units
          ? data.units.filter((unit) =>
              me.stations.some(
                (station) => station.locationId === active.locationId && station.stationId === unit.stationId,
              ),
            )
          : [],
  };
}

// No password or bearer belongs in React state. A later sign-out supersedes an in-flight read.
// Serialize vault operations so a slow save can never land after a subsequent erase.
export class Session {
  get hasAdmin() {
    return !!this.api.admin && this.state.page === 'home' && this.state.active.role === 'OWNER';
  }
  openAdmin = () => {
    const state = this.state;
    if (
      !this.awake || state.page !== 'home' || state.active.role !== 'OWNER' || state.administration ||
      !this.token || !this.api.admin || this.board || this.till || state.showInbox ||
      (this.desk && this.desk.snapshot().page !== 'home')
    ) return;
    const access: AdminAccess = {
      ...this.api.admin(this.token, state.active, state.identity.userId),
      uuid: this.uuid,
      live: () => this.awake && this.state.page === 'home' && this.state.administration === access,
      denied: (code) => {
        if (access.live()) void this.erase(code);
      },
    };
    this.show({ ...state, administration: access });
  };
  closeAdmin = () => {
    if (this.state.page !== 'home' || !this.state.administration) return;
    this.desk?.invalidate();
    this.show({ ...this.state, administration: undefined });
  };
  private till?: Cashier;
  private stopCheckout() {
    this.till?.dispose();
    this.till = undefined;
  }
  openCheckout = () => {
    if (
      this.state.page !== 'home' ||
      this.state.active.role !== 'OWNER' ||
      !this.token ||
      !this.api.checkout ||
      this.board ||
      this.till ||
      this.state.showInbox ||
      this.state.administration
    )
      return;
    const desk = this.desk,
      view = desk?.snapshot();
    if (
      !desk ||
      !view ||
      view.page !== 'detail' ||
      view.busy ||
      view.pending ||
      view.cart.lines.length ||
      view.cachedAt ||
      view.simulated ||
      !view.ticket?.portionCount
    )
      return;
    const id = view.ticket.id;
    const cashier = new Cashier(
      this.api.checkout(this.token, this.state.active, id),
      this.uuid,
      (home) => {
        if (this.till !== cashier || this.state.page !== 'home') return;
        this.stopCheckout();
        desk.invalidate();
        this.show({ ...this.state, cashier: undefined });
        if (home) desk.home();
        else void desk.detail(id);
      },
      (code) => {
        if (this.till === cashier) void this.erase(code);
      },
    );
    this.till = cashier;
    this.show({ ...this.state, cashier });
    void cashier.open();
  };
  private awake = true;
  private messages?: Inbox;
  get inbox() {
    return this.state.page === 'home' ? this.messages : undefined;
  }
  private stopInbox() {
    this.messages?.dispose();
    this.messages = undefined;
  }
  foreground(active: boolean) {
    if (active === this.awake) return;
    this.awake = active;
    if (!active) {
      this.desk?.foreground(false);
      this.stopInbox();
    } else void this.refresh();
  }
  private startInbox(token: string, identity: MobileIdentity, active: Assignment) {
    if (!this.awake || !this.api.inbox) return;
    const inbox = new Inbox(
      this.api.inbox(token, active, identity.userId),
      (unreadCount, snapshot) => {
        if (this.messages !== inbox || this.state.page !== 'home') return;
        if (snapshot) void this.board?.refresh(true);
        const overview = snapshot ? restrict(snapshot, identity, active) : this.state.overview;
        if (snapshot || overview.unreadCount !== unreadCount)
          this.show({ ...this.state, overview: { ...overview, unreadCount } });
      },
      () => {
        if (this.messages === inbox) void this.erase('denied');
      },
    );
    this.messages = inbox;
  }
  openInbox() {
    if (!this.messages || this.state.page !== 'home' || this.state.showInbox || this.state.administration) return;
    const station = this.board?.snapshot(),
      desk = this.desk?.snapshot();
    if (
      station &&
      (station.busy || station.pending || station.product || station.selected.length || station.review)
    )
      return;
    if (desk && (desk.page !== 'home' || desk.busy || desk.cart.lines.length || desk.pending)) return;
    this.show({ ...this.state, showInbox: true });
    void this.messages.refresh();
  }
  closeInbox() {
    if (this.state.page !== 'home' || !this.state.showInbox) return;
    this.messages?.collapse();
    this.show({ ...this.state, showInbox: false });
  }
  openNotificationTicket(id: string) {
    if (this.state.page !== 'home' || !this.state.showInbox || !this.desk || this.board) return;
    if (!this.inbox?.snapshot().detail?.tickets.some((t) => t.ticketId === id)) return;
    this.closeInbox();
    void this.desk.detail(id);
  }
  private board?: Board;
  get hasKitchen() {
    return !!this.api.kitchen && this.state.page === 'home' && this.state.active.role !== 'STAFF';
  }
  openKitchen() {
    if (
      !this.token ||
      !this.api.kitchen ||
      this.state.page !== 'home' ||
      this.state.active.role === 'STAFF' ||
      this.state.administration ||
      this.board
    )
      return;
    if (this.desk && (this.desk.snapshot().busy || this.desk.snapshot().page !== 'home')) return;
    const board = new Board(
      this.api.kitchen(this.token, this.state.active),
      this.uuid,
      () => {
        if (this.board !== board) return;
        board.dispose();
        this.board = undefined;
        void this.refresh();
      },
      (code) => {
        if (this.board === board) void this.erase(code);
      },
    );
    this.board = board;
    this.show({ ...this.state, board });
    void board.open();
  }
  private desk?: Desk;
  private deskScope?: Assignment;
  private deskUser?: string;
  get ordering() {
    return this.state.page === 'home' ? this.desk : undefined;
  }
  private resetDesk() {
    this.desk?.dispose();
    this.desk = undefined;
    this.deskScope = undefined;
    this.deskUser = undefined;
  }
  private state: Screen = { page: 'pending' };
  private token: string | null = null;
  private selected?: Assignment;
  private revision = 0;
  private queue = Promise.resolve();
  private erasing = false;
  private started = false;
  private listeners = new Set<() => void>();
  constructor(
    private api: SessionApi,
    private vault: Vault,
    readonly demo = false,
    private uuid = (): string => crypto.randomUUID(),
  ) {}
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private show(screen: Screen) {
    this.state = screen;
    for (const listener of this.listeners) listener();
  }
  private access<T>(task: () => Promise<T>) {
    const job = this.queue.then(task);
    this.queue = job.then(
      () => {},
      () => {},
    );
    return job.catch(() => {
      throw new ClientError('storage');
    });
  }
  async start() {
    if (this.started) return;
    this.started = true;
    await this.load();
  }
  async login(username: string, password: string) {
    if (this.state.page !== 'login') return;
    this.show({ page: 'pending' });
    const revision = ++this.revision;
    try {
      const token = await this.api.login(username, password);
      if (revision !== this.revision) {
        await this.api.logout(token).catch(() => {});
        return;
      }
      this.token = token;
      await this.load(true);
    } catch (e) {
      if (revision === this.revision) this.show({ page: 'login', problem: issue(e) });
    }
  }
  async refresh(next?: Assignment) {
    if (this.state.page !== 'home' && this.state.page !== 'locked') return;
    if (next) {
      if (this.state.page !== 'home' || !this.state.identity.roles.some((row) => matches(row, next))) return;
      // Drop the previous station before changing the selected role or location.
      if (this.board && !matches(this.state.active, next)) {
        this.board.dispose();
        this.board = undefined;
      }
      if (!matches(this.state.active, next)) this.stopCheckout();
      this.selected = next;
    }
    await this.load();
  }
  private async load(fresh = false) {
    this.desk?.foreground(false);
    this.stopInbox();
    const revision = ++this.revision;
    this.show({ page: 'pending' });
    try {
      const token = this.token ?? (await this.access(() => this.vault.read()));
      if (revision !== this.revision) return;
      if (token === null) {
        this.show({ page: 'login' });
        return;
      }
      if (!signedSession.safeParse(token).success) throw new ClientError('expired');
      this.token = token;
      const identity = await this.api.me(token);
      if (revision !== this.revision) return;
      if (this.deskUser && identity.userId !== this.deskUser) throw new ClientError('denied');
      const desired = this.selected;
      const active = desired ? identity.roles.find((a) => matches(a, desired)) : identity.roles[0];
      // Never silently switch to another location when a grant is withdrawn.
      if (!active) throw new ClientError('denied');
      const data = await this.api.snapshot(token, active);
      if (revision !== this.revision) return;
      const overview = restrict(data, identity, active);
      if (fresh) await this.access(() => this.vault.save(token));
      if (revision !== this.revision) return;
      if (!this.deskScope || !matches(active, this.deskScope)) this.resetDesk();
      if (!this.desk && this.api.orders && active.role !== 'PRODUCTION') {
        const desk = new Desk(
          this.api.orders(token, active),
          this.uuid,
          () => void this.refresh(),
          (code) => {
            if (this.desk === desk) void this.erase(code);
          },
          active.role === 'OWNER',
          this.api.localOrders?.(identity.userId, active),
        );
        this.desk = desk;
        this.deskScope = active;
        this.deskUser = identity.userId;
      }
      if (this.board) {
        const current = this.board.snapshot().active;
        if (
          !this.selected ||
          !matches(this.selected, active) ||
          (current &&
            active.role === 'PRODUCTION' &&
            !identity.stations.some((s) => s.locationId === active.locationId && s.stationId === current.id))
        ) {
          this.board.dispose();
          this.board = undefined;
        } else if (!this.board.snapshot().pending && !this.board.snapshot().busy) {
          // Refresh the station directory and discard stale selections on resume.
          void this.board.open();
        }
      }
      if (this.till) {
        if (active.role !== 'OWNER' || !this.selected || !matches(active, this.selected)) this.stopCheckout();
        else if (this.till.snapshot().stage !== 'receipt') void this.till.open();
      }
      this.selected = active;
      this.startInbox(token, identity, active);
      this.show({
        page: 'home',
        identity,
        active,
        overview,
        ...(this.till ? { cashier: this.till } : {}),
        ...(this.board ? { board: this.board } : {}),
      });
      this.messages?.start();
      void this.desk?.foreground(this.awake);
    } catch (e) {
      if (revision !== this.revision) return;
      const problem = issue(e);
      if (fresh || problem === 'expired' || problem === 'denied') await this.erase(problem);
      else this.show({ page: 'locked', problem });
    }
  }
  logout = () => this.erase();
  private async erase(problem?: Problem) {
    if (this.erasing) return;
    this.erasing = true;
    this.stopCheckout();
    this.stopInbox();
    this.board?.dispose();
    this.board = undefined;
    this.resetDesk();
    ++this.revision;
    this.show({ page: 'pending' });
    const token = this.token;
    // When storage couldn't be read we can clear it, but cannot prove server revocation.
    const unknownSession = token === null && problem === undefined;
    this.selected = undefined;
    const remote =
      token && problem !== 'expired'
        ? this.api.logout(token).then(
            () => true,
            () => false,
          )
        : Promise.resolve(true);
    let cleared = true;
    try {
      await this.access(() => this.vault.clear());
    } catch {
      cleared = false;
    }
    const confirmed = await remote;
    this.erasing = false;
    if (!cleared) {
      this.show({ page: 'erase', problem: 'storage' });
      return;
    }
    this.token = null;
    this.show({ page: 'login', problem: confirmed && !unknownSession ? problem : 'unconfirmed' });
  }
}
