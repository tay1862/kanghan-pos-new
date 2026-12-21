import { menuPage, ticketDetail, ticketList } from '@kanghan/contracts';
import { ClientError } from '../api';
import type { MenuSearch, OrdersApi, TicketSearch } from '../orders/gateway';
import type { Shelf } from './archive';

export type Page<T> = { value: T; cachedAt?: number; cacheFailed?: boolean };
export class OrderReads {
  private generation = 0;
  disconnected = false;
  constructor(
    private api: OrdersApi,
    private shelf?: Shelf,
  ) {}
  invalidate() {
    this.generation++;
    return this.shelf?.clear();
  }
  live<T>(job: () => Promise<T>): Promise<T> {
    if (this.disconnected) throw new ClientError('offline');
    return job();
  }
  private async read<T>(
    key: string,
    query: () => Promise<T>,
    parse: (v: unknown) => T,
    redact: (v: T) => T,
    allowed = true,
  ): Promise<Page<T>> {
    const generation = this.generation;
    let value: T;
    try {
      value = await this.live(query);
    } catch (e) {
      // Authentication failures, stale writes and invalid responses must never fall back to local data.
      if (
        !this.shelf ||
        !allowed ||
        !(e instanceof ClientError) ||
        e.code !== 'offline' ||
        generation !== this.generation
      )
        throw e;
      const copy = await this.shelf.read(key, parse).catch(() => {
        throw new ClientError('storage');
      });
      if (!copy || generation !== this.generation) throw e;
      return { value: copy.value, cachedAt: copy.saved };
    }
    if (!allowed || !this.shelf || generation !== this.generation) return { value };
    try {
      await this.shelf.cache(key, redact(parse(value)));
    } catch {
      return { value, cacheFailed: true };
    }
    return { value };
  }
  tickets(q: TicketSearch, merge = false) {
    return this.read(
      JSON.stringify(['tickets', q.after, q.status, q.search ?? '']),
      () => this.api.tickets(q),
      (v) => ticketList.parse(v),
      (page) => ({ ...page, tickets: page.tickets.map((row) => ({ ...row, note: '', guestName: null })) }),
      !merge && q.status !== 'CLOSED',
    );
  }
  detail(id: string, allowCache = true) {
    return this.read(
      JSON.stringify(['detail', id]),
      () => this.api.detail(id),
      (v) => {
        const data = ticketDetail.parse(v);
        if (data.id !== id) throw Error('Ticket identity mismatch');
        return data;
      },
      (row) => ({
        ...row,
        guestName: null,
        note: '',
        moveHistory: undefined,
        portions: row.portions.map((unit) => ({ ...unit, note: '' })),
      }),
      allowCache,
    );
  }
  menu(q: MenuSearch) {
    return this.read(
      JSON.stringify(['menu', q.after, q.category, q.search ?? '']),
      () => this.api.menu(q),
      (v) => menuPage.parse(v),
      (v) => v,
      !q.ids,
    );
  }
}
