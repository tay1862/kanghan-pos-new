import { ClientError } from '../api';
import { amount, count, orderable } from '../orders/basket';
import { OrderIssue, type OrdersApi, type Receipt, type Submission } from '../orders/gateway';
import { type Job, type Shelf, lockOf, maxAttempts, queued } from './archive';
import { maxAge } from './storage';

type Hold = NonNullable<Job['dispatch']['hold']>;
type Ack = Pick<Job, 'id' | 'no' | 'position'> & { total: number; portions: number; batch: string };
export type QueueView = {
  jobs: Job[];
  sent: Ack[];
  current?: string;
  fault?: 'storage' | 'offline' | 'limited' | 'protocol' | 'missing';
};
type Request = { mode: 'check' | 'retry' | 'cancel' | 'review'; job: Job };
const wait = [5000, 15000, 30000];
const conflicts = new Set([
  'NOT_FOUND',
  'TICKET_CONFLICT',
  'TICKET_LOCKED',
  'TICKET_MERGED',
  'DAY_CLOSED',
  'BILL_PROTECTED',
]);
const catalog = new Set(['PRICE_CHANGED', 'PRODUCT_UNAVAILABLE', 'ROUTE_UNAVAILABLE', 'INVALID_TOTAL']);
const expired = (job: Job, now: number) => now < job.dispatch.at || now - job.dispatch.at >= maxAge;
export const canRestore = (job: Job) => ['ticket', 'catalog', 'expired'].includes(job.dispatch.hold ?? '');

// One foreground worker per authenticated desk. The disk record is authoritative across relaunches.
// It is never inferred from an ordinary draft or an interrupted T22 manual submission.
export class OrderQueue {
  private timer?: ReturnType<typeof setTimeout>;
  private active = false;
  private generation = 0;
  private run?: Promise<void>;
  private again = false;
  private view: QueueView = { jobs: [], sent: [] };
  private delay = 0;
  constructor(
    private api: OrdersApi,
    private shelf: Shelf,
    private update: (state: QueueView) => void,
    private denied: (code: 'denied' | 'expired') => void,
    private acknowledged: () => void,
    private clock: () => number = Date.now,
  ) {}

  private show(change: Partial<QueueView>) {
    this.view = { ...this.view, ...change };
    this.update(this.view);
  }
  private async load() {
    const jobs = (await this.shelf.list())
      .filter(queued)
      .sort((a, b) => a.dispatch.at - b.dispatch.at || a.id.localeCompare(b.id));
    this.show({ jobs });
    return jobs;
  }
  foreground(active: boolean) {
    clearTimeout(this.timer);
    this.generation++;
    this.active = active;
    if (active) return this.sync();
  }
  private schedule() {
    clearTimeout(this.timer);
    if (!this.active) return;
    const due = this.view.jobs.filter((j) => !j.dispatch.hold).map((j) => j.dispatch.next);
    if (!due.length && this.view.fault !== 'storage') return;
    const ms = this.delay || (due.length ? Math.max(1000, Math.min(...due) - this.clock()) : 30000);
    this.timer = setTimeout(() => void this.sync(), Math.min(60000, ms));
  }

  // Serialize timer ticks, reconnects and user actions. Coalesce a wakeup while another pass finishes.
  sync(request?: Request) {
    if (this.run) {
      if (!request) this.again = true;
      return this.run;
    }
    clearTimeout(this.timer);
    this.run = this.process(this.generation, request)
      .catch((e) => {
        if (e instanceof ClientError && (e.code === 'denied' || e.code === 'expired')) {
          this.foreground(false);
          this.denied(e.code);
          return;
        }
        this.delay = Math.min(60000, this.delay ? this.delay * 2 : 5000);
        this.show({
          fault:
            e instanceof ClientError
              ? e.code === 'limited'
                ? 'limited'
                : e.code === 'offline'
                  ? 'offline'
                  : 'protocol'
              : 'storage',
        });
      })
      .finally(() => {
        this.run = undefined;
        this.show({ current: undefined });
        if (this.again && this.active) {
          this.again = false;
          void this.sync();
        } else this.schedule();
      });
    return this.run;
  }
  private async process(epoch: number, request?: Request) {
    const live = () => this.active && epoch === this.generation;
    const jobs = await this.load();
    if (epoch !== this.generation) return;
    this.show({ fault: undefined });
    for (const job of jobs) {
      if (epoch !== this.generation) return;
      const { hold, attempts, next } = job.dispatch;
      if (request) {
        if (job.id !== request.job.id || lockOf(job) !== lockOf(request.job)) continue;
        if (request.mode === 'cancel' || request.mode === 'review') {
          const review = request.mode === 'review';
          if (review ? !canRestore(job) : !!attempts || !!hold) return;
          await this.shelf.save(
            { ...job, command: undefined, dispatch: undefined, reviewRequired: review ? true : undefined },
            lockOf(job),
          );
          await this.load();
          return;
        }
        if (hold !== 'unknown' || !attempts) return;
      } else if (hold || (next > this.clock() && !expired(job, this.clock()))) continue;
      if (!live()) return;
      this.show({ current: job.id });
      await this.deliver(job, live, request?.mode === 'retry' ? 'retry' : request ? 'check' : undefined);
      await this.load();
      if (request) break;
    }
    this.delay = 0;
  }

  private async hold(job: Job, hold: Hold) {
    await this.shelf.save({ ...job, dispatch: { ...job.dispatch, hold } }, lockOf(job));
  }
  private async accept(job: Job, receipt: Receipt) {
    if (receipt.ticket !== job.id || !receipt.batch || receipt.amount !== amount(job.cart)) {
      return this.hold(job, 'mismatch');
    }
    await this.shelf.remove(job.id, lockOf(job));
    const ack = {
      id: job.id,
      no: job.no,
      position: job.position,
      total: receipt.amount,
      portions: count(job.cart),
      batch: receipt.batch,
    };
    this.show({ sent: [ack, ...this.view.sent.filter((s) => s.id !== job.id)].slice(0, 5) });
    this.acknowledged();
  }

  // Only the first attempt may be unlocked from a local preflight. After a possible POST,
  // an absent receipt cannot establish rejection. Only a response to the same command can.
  private async inspect(job: Job, live: () => boolean): Promise<Hold | undefined> {
    const ticket = await this.api.detail(job.id);
    if (!live()) return;
    if (
      ticket.id !== job.id ||
      ticket.businessDayId !== job.day ||
      ticket.position !== job.position ||
      ticket.ticketNo !== job.no ||
      ticket.version !== job.command.body.expectedVersion ||
      ticket.mergedInto ||
      !['OPEN', 'BILL_REQUESTED'].includes(ticket.status)
    )
      return 'ticket';
    const ids = [...new Set(job.cart.lines.map((l) => l.product.id))];
    const menu = await this.api.menu({ ids });
    if (
      menu.nextCursor ||
      menu.catalogVersion !== job.cart.version ||
      menu.products.length !== ids.length ||
      job.cart.lines.some(({ product }) => {
        const item = menu.products.find((p) => p.id === product.id);
        return (
          !item ||
          !orderable(item) ||
          item.priceLak !== product.priceLak ||
          JSON.stringify(item.modifierGroups ?? []) !== JSON.stringify(product.modifierGroups ?? []) ||
          item.destinationStationId !== product.destinationStationId
        );
      })
    )
      return 'catalog';
  }

  private async deliver(job: Job, live: () => boolean, mode?: 'check' | 'retry') {
    const { command, dispatch } = job;
    const change: Submission = { kind: 'send', ticket: job.id, body: command.body };
    let posted = false;
    try {
      if (dispatch.attempts) {
        if (!this.api.lookup) return this.hold(job, 'unknown');
        const receipt = await this.api.lookup(change, command.key);
        if (!live()) return;
        if (receipt) return this.accept(job, receipt);
        if (
          mode === 'check' ||
          expired(job, this.clock()) ||
          (dispatch.attempts >= maxAttempts && mode !== 'retry')
        ) {
          await this.hold(job, 'unknown');
          if (mode) this.show({ fault: 'missing' });
          return;
        }
      } else {
        if (expired(job, this.clock())) return this.hold(job, 'expired');
        const problem = await this.inspect(job, live);
        if (!live()) return;
        if (problem) return this.hold(job, problem);
      }
      if (!live()) return;
      const now = this.clock();
      if (expired(job, now)) return this.hold(job, dispatch.attempts ? 'unknown' : 'expired');
      const attempts = Math.min(maxAttempts, dispatch.attempts + 1);
      const sending = { ...job, dispatch: { at: dispatch.at, attempts, next: now + wait[attempts - 1] } };
      // Persist the attempt before crossing the network boundary, including for manual retries.
      await this.shelf.save(sending, lockOf(job));
      job = sending;
      if (!live()) return;
      this.show({ jobs: this.view.jobs.map((j) => (j.id === job.id ? job : j)) });
      posted = true;
      const receipt = await this.api.commit(change, command.key);
      return this.accept(job, receipt);
    } catch (error) {
      if (!live()) return;
      if (error instanceof OrderIssue && (posted || !dispatch.attempts)) {
        if (catalog.has(error.code)) return this.hold(job, 'catalog');
        if (conflicts.has(error.code)) return this.hold(job, 'ticket');
        return this.hold(job, 'mismatch');
      }
      if (posted) await this.load();
      if (error instanceof ClientError && ['expired', 'denied', 'offline', 'limited'].includes(error.code))
        throw error;
      if (posted || dispatch.attempts) return this.hold(job, 'unknown');
      throw error;
    }
  }
}
