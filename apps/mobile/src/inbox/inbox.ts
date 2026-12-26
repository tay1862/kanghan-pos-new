import { authorizationLost, type Feed } from '../../notification-sync';
import type { Overview } from '../api';
import type { Context, InboxApi, Notice, Page, Stream } from './gateway';

export type InboxState = {
  page?: Page;
  unreadOnly: boolean;
  history: number[];
  selected?: Notice;
  detail?: Context;
  loading: boolean;
  reading: boolean;
  updating: boolean;
  error?: 'detail' | 'read' | 'page';
  live: boolean;
  offline: boolean;
  storageFailed: boolean;
  latestNewOrder?: number;
};

function empty(): InboxState {
  return {
    unreadOnly: false,
    history: [],
    loading: false,
    reading: false,
    updating: false,
    live: false,
    offline: false,
    storageFailed: false,
  };
}

// All rows are transient. A different account, role or branch gets a new instance.
export class Inbox {
  private state = empty();
  private listeners = new Set<() => void>();
  private stream?: Stream;
  private disposed = false;
  private view = 0;
  private selection = 0;
  private retryList?: { unreadOnly: boolean; history: number[] };
  constructor(
    private api: InboxApi,
    private changed: (count: number, snapshot?: Overview) => void,
    private revoked: () => void,
  ) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<InboxState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  start() {
    if (this.disposed || this.stream) return;
    this.stream = this.api.watch({
      connected: (live) => this.set({ live }),
      failed: () => this.set({ offline: true }),
      storageFailed: () => this.set({ storageFailed: true }),
      revoked: () => this.deny(),
      publish: (feed) => this.accept(feed),
    });
  }
  dispose() {
    this.disposed = true;
    this.stream?.dispose();
    this.listeners.clear();
    this.state = empty();
    this.retryList = undefined;
    this.view++;
    this.selection++;
  }
  private deny() {
    if (this.disposed) return;
    this.dispose();
    this.revoked();
  }
  private replace(page: Page, snapshot?: Overview) {
    const old = this.state.selected;
    const selected = page.notifications.find((n) => n.id === old?.id);
    const detail =
      selected && this.state.detail ? { ...this.state.detail, readAt: selected.readAt } : undefined;
    if (!selected) this.selection++;
    this.set({
      page,
      selected,
      detail,
      offline: false,
      loading: !!selected && this.state.loading,
      error: this.retryList ? 'page' : selected && !selected.readAt ? this.state.error : undefined,
    });
    this.changed(page.unreadCount, snapshot);
  }
  private async accept(feed: Feed) {
    if (this.disposed) return;
    const order = feed.inbox.notifications.find(row => row.type === 'order.submitted' && row.readAt === null);
    const latestNewOrder = Math.max(this.state.latestNewOrder ?? 0, order?.sequence ?? 0);
    if (latestNewOrder !== this.state.latestNewOrder) this.set({ latestNewOrder });
    const { unreadOnly, history, updating, reading } = this.state;
    if (updating || reading) {
      // The explicit request owns the list until its response arrives.
      if (feed.snapshot) this.changed(this.state.page?.unreadCount ?? feed.inbox.unreadCount, feed.snapshot);
      return;
    }
    const view = this.view;
    const page = unreadOnly || history.length ? await this.api.page(unreadOnly, history.at(-1)) : feed.inbox;
    if (this.disposed) return;
    if (view !== this.view) {
      if (feed.snapshot) this.changed(this.state.page?.unreadCount ?? feed.inbox.unreadCount, feed.snapshot);
      return;
    }
    this.replace(page, feed.snapshot);
    // A ticket may move or a station grant may change without changing this notice's id.
    const selected = this.state.selected;
    if (!selected || !this.state.detail) return;
    const revision = this.selection;
    try {
      const detail = await this.api.detail(selected);
      if (revision === this.selection && view === this.view) this.set({ detail });
    } catch (e) {
      if (authorizationLost(e)) this.deny();
      else if (revision === this.selection && view === this.view)
        this.set({ detail: undefined, error: 'detail' });
    }
  }
  async refresh() {
    if (this.disposed || this.state.updating || this.state.reading) return;
    if (this.retryList) return this.list(this.retryList.unreadOnly, this.retryList.history);
    await this.stream?.refresh();
  }
  async list(unreadOnly: boolean, history: number[] = []) {
    if (this.disposed || this.state.updating || this.state.reading) return;
    const view = ++this.view;
    this.retryList = undefined;
    this.collapse();
    this.set({ updating: true, error: undefined });
    try {
      const page = await this.api.page(unreadOnly, history.at(-1));
      if (view !== this.view) return;
      this.set({ unreadOnly, history });
      this.replace(page);
    } catch (e) {
      if (authorizationLost(e)) this.deny();
      else if (view === this.view) {
        this.retryList = { unreadOnly, history };
        this.set({ error: 'page' });
      }
    } finally {
      if (view === this.view) this.set({ updating: false });
    }
  }
  collapse() {
    this.selection++;
    this.retryList = undefined;
    this.set({ selected: undefined, detail: undefined, loading: false, error: undefined });
  }
  async select(row: Notice) {
    if (
      this.disposed ||
      this.state.reading ||
      this.state.updating ||
      !this.state.page?.notifications.includes(row)
    )
      return;
    this.retryList = undefined;
    const revision = ++this.selection;
    this.set({ selected: row, loading: true, detail: undefined, error: undefined });
    try {
      const detail = await this.api.detail(row);
      if (revision !== this.selection) return;
      this.set({ detail });
      if (detail.readAt !== row.readAt) void this.refresh();
    } catch (e) {
      if (authorizationLost(e)) this.deny();
      else if (revision === this.selection) this.set({ error: 'detail' });
    } finally {
      if (revision === this.selection) this.set({ loading: false });
    }
  }
  async acknowledge() {
    const { selected, reading, detail, updating } = this.state;
    if (this.disposed || !selected || selected.readAt || reading || updating || !detail) return;
    this.set({ reading: true, error: undefined });
    this.view++;
    try {
      const ack = await this.api.read(selected);
      const { page, unreadOnly } = this.state;
      if (!page || this.disposed) return;
      if (ack.id !== selected.id) throw new Error('Mismatched acknowledgement');
      const notifications = page.notifications.map((n) => (n.id === ack.id ? { ...n, readAt: ack.readAt } : n));
      this.replace({
        ...page,
        unreadCount: Math.max(0, page.unreadCount - 1),
        notifications: unreadOnly ? notifications.filter((n) => !n.readAt) : notifications,
      });
    } catch (e) {
      if (authorizationLost(e)) this.deny();
      else this.set({ error: 'read' });
    } finally {
      this.set({ reading: false });
    }
    await this.refresh();
  }
}
