import {
  type Assignment,
  type DayBook,
  type MenuPage,
  type SalesReport,
  type SalesReportQuery,
  salesReport,
  salesReportQuery,
  billRequested,
  closeDayInput,
  closedDay,
  createTicketInput,
  dayBook,
  menuPage,
  mergeTicketsInput,
  moveTicketInput,
  openedDay,
  openDayInput,
  orderSubmitted,
  requestBillInput,
  submitOrderInput,
  ticketCreated,
  ticketDetail,
  ticketList,
  ticketMoved,
  ticketsMerged,
  voidInput,
  voidedUnits,
} from '@kanghan/contracts';

export type Tickets = ReturnType<typeof ticketList.parse>;
export type Summary = Tickets['tickets'][number];
export type Detail = ReturnType<typeof ticketDetail.parse>;
export type Portion = Detail['portions'][number];
export type Filter = 'OPEN' | 'BILL_REQUESTED' | 'CHECKOUT' | 'READY' | 'CLOSED';
export type TicketSearch = { limit?: number; after?: number; search?: string; status?: Filter; date?: string };
export type MenuSearch = { after?: string; category?: string; search?: string; ids?: string[] };
export type Change =
  | { kind: 'day'; body: ReturnType<typeof openDayInput.parse> }
  | { kind: 'closing'; body: ReturnType<typeof closeDayInput.parse> }
  | { kind: 'create'; body: ReturnType<typeof createTicketInput.parse> }
  | { kind: 'move'; ticket: string; body: ReturnType<typeof moveTicketInput.parse> }
  | { kind: 'merge'; body: ReturnType<typeof mergeTicketsInput.parse> }
  | { kind: 'bill'; ticket: string; body: ReturnType<typeof requestBillInput.parse> }
  | { kind: 'send'; ticket: string; body: ReturnType<typeof submitOrderInput.parse> }
  | { kind: 'void'; item: string; body: ReturnType<typeof voidInput.parse> };
export type Submission = Extract<Change, { kind: 'send' }>;
export type Receipt = { ticket?: string; amount?: number; batch?: string };
export interface OrdersApi {
  dayBook?(): Promise<DayBook>;
  salesReport?(query: SalesReportQuery): Promise<SalesReport>;
  tickets(query: TicketSearch): Promise<Tickets>;
  detail(id: string): Promise<Detail>;
  menu(query: MenuSearch): Promise<MenuPage>;
  lookup?(change: Submission, key: string): Promise<Receipt | undefined>;
  commit(change: Change, key: string): Promise<Receipt>;
}
export type OrdersFactory = (token: string, scope: Assignment) => OrdersApi;
export class OrderIssue extends Error {
  constructor(
    readonly code: string,
    readonly ticketNo?: number,
  ) {
    super('Order rejected');
  }
}
export type Call = (path: string, body?: object, key?: string) => Promise<unknown>;

function pathId(id: string) {
  if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id))
    throw new OrderIssue('INVALID_INPUT');
  return id;
}
function params(data: Record<string, string | number | undefined>) {
  return Object.entries(data)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
}
function orderReceipt(change: Submission, data: unknown): Receipt {
  const row = orderSubmitted.parse(data);
  if (
    row.ticketId !== change.ticket ||
    row.items.length !== change.body.items.length ||
    row.items.some((line, i) => line.quantity !== change.body.items[i].quantity) ||
    (change.body.queued && row.ticketVersion !== (change.body.expectedVersion ?? 0) + 1)
  )
    throw new Error('Invalid order receipt');
  return { ticket: row.ticketId, amount: row.totalLak, batch: row.batchId };
}

export function endpoint(call: Call): OrdersApi {
  return {
    async salesReport(query) {
      const q = salesReportQuery.parse(query);
      const report = salesReport.parse(await call(`/reports/sales?${params(q)}`));
      if (report.from !== q.from || report.to !== q.to || report.scope !== q.scope || report.dimension !== q.dimension)
        throw new Error('Mismatched sales report');
      return report;
    },
    async dayBook() {
      return dayBook.parse(await call('/business-days/closing'));
    },
    async tickets({ limit = 20, after, search, status, date }) {
      return ticketList.parse(await call(`/tickets?${params({ limit, after, search, status, date })}`));
    },
    async detail(id) {
      const result = ticketDetail.parse(await call(`/tickets/${pathId(id)}?ordinals=1`));
      if (result.id !== id) throw new OrderIssue('MISMATCH');
      return result;
    },
    async menu({ after, search, category, ids }) {
      return menuPage.parse(
        await call(
          `/products?${params({ limit: 12, after, search, category, images: ids ? undefined : 1, ids: ids ? JSON.stringify(ids) : undefined })}`,
        ),
      );
    },
    async lookup(change, key) {
      try {
        const data = (await call(`/commands/${pathId(key)}`)) as { state?: unknown; result?: unknown };
        if (data?.state !== 'COMMITTED') throw new Error('Invalid command state');
        return orderReceipt(change, data.result);
      } catch (error) {
        if (error instanceof OrderIssue && error.code === 'NOT_FOUND') return;
        throw error;
      }
    },
    async commit(change, key) {
      pathId(key);
      const send = (path: string, body: object) => call(path, body, key);
      switch (change.kind) {
        case 'day':
          openedDay.parse(await send('/business-days/open', openDayInput.parse(change.body)));
          return {};
        case 'closing': {
          const row = closedDay.parse(await send('/business-days/close', closeDayInput.parse(change.body)));
          if (
            row.id !== change.body.id ||
            row.countedCashLak !== change.body.countedCashLak ||
            row.reason !== change.body.reason
          )
            throw new Error('Invalid day closing receipt');
          return { amount: row.countedCashLak };
        }
        case 'create': {
          const row = ticketCreated.parse(await send('/tickets', createTicketInput.parse(change.body)));
          if (row.id !== change.body.clientTicketId) throw new Error('Invalid ticket receipt');
          return { ticket: row.id };
        }
        case 'move': {
          const row = ticketMoved.parse(
            await send(`/tickets/${pathId(change.ticket)}/move`, moveTicketInput.parse(change.body)),
          );
          if (row.id !== change.ticket) throw new Error('Invalid move receipt');
          return { ticket: row.id };
        }
        case 'bill': {
          const row = billRequested.parse(
            await send(`/tickets/${pathId(change.ticket)}/request-bill`, requestBillInput.parse(change.body)),
          );
          if (row.id !== change.ticket) throw new Error('Invalid bill receipt');
          return { ticket: row.id };
        }
        case 'merge': {
          const row = ticketsMerged.parse(await send('/tickets/merge', mergeTicketsInput.parse(change.body)));
          if (row.sourceId !== change.body.sourceId || row.targetId !== change.body.targetId)
            throw new Error('Invalid merge receipt');
          return { ticket: row.targetId };
        }
        case 'void': {
          const row = voidedUnits.parse(
            await send(`/order-items/${pathId(change.item)}/void`, voidInput.parse(change.body)),
          );
          if (row.itemId !== change.item) throw new Error('Invalid void receipt');
          return { ticket: row.ticketId, amount: row.voidedLak };
        }
        case 'send': {
          return orderReceipt(
            change,
            await send(`/tickets/${pathId(change.ticket)}/orders`, submitOrderInput.parse(change.body)),
          );
        }
      }
    },
  };
}
