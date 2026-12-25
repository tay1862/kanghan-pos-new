import { SampleCheckout } from './checkout';
import { SampleAdministration } from './admin';
import { SampleInbox } from './inbox';
import { SampleKitchen } from './kitchen';
import { type MenuProduct, type SubmitOrder, modifiedPrice, resolveModifiers } from '@kanghan/contracts';
import type { Overview } from '../../src/api';
import {
  type Detail,
  type OrdersApi,
  type Receipt,
  type Change,
  type TicketSearch,
  type MenuSearch,
  type Tickets,
  OrderIssue,
} from '../../src/orders/gateway';

// Local examples only. The web demo works in a file viewer without a secure browser context.
let counter = 0;
export function sampleId() {
  return `18000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
}
const categories = [
  { id: 'rice', name: 'ເຂົ້າ' },
  { id: 'dish', name: 'ກັບເຂົ້າ' },
  { id: 'drink', name: 'ເຄື່ອງດື່ມ' },
];
function item(
  id: string,
  category: number,
  name: string,
  en: string,
  th: string,
  priceLak: number,
  available = true,
): MenuProduct {
  return {
    id,
    categoryId: categories[category].id,
    categoryName: categories[category].name,
    name,
    names: { lo: name, en, th },
    priceLak,
    available: available ? 1 : 0,
    orderable: available,
    destinationStationId: category === 2 ? 'bar' : 'kitchen',
    destinationStationName: category === 2 ? 'ບານ້ຳ' : 'ຄົວຫຼັກ',
  };
}
const dishes = [
  item('rice', 0, 'ເຂົ້າຜັດກຸ້ງ', 'Shrimp fried rice', 'ข้าวผัดกุ้ง', 45000),
  item('salad', 1, 'ຕຳໝາກຫຸ່ງ', 'Papaya salad', 'ส้มตำ', 30000),
  item('soup', 1, 'ແກງໜໍ່ໄມ້', 'Bamboo soup', 'แกงหน่อไม้', 40000),
  item('tea', 2, 'ຊາໝາກນາວ', 'Lime iced tea', 'ชามะนาว', 20000),
  item('larb', 1, 'ລາບໄກ່', 'Chicken larb', 'ลาบไก่', 55000),
  item('chicken', 1, 'ປີກໄກ່ທອດ', 'Fried wings', 'ปีกไก่ทอด', 50000),
  item('egg', 0, 'ເຂົ້າຜັດໄຂ່', 'Egg fried rice', 'ข้าวผัดไข่', 30000),
  item('coffee', 2, 'ກາເຟເຢັນ', 'Iced coffee', 'กาแฟเย็น', 25000),
  item('noodles', 1, 'ເຝີຊີ້ນ', 'Beef pho', 'เฝอเนื้อ', 35000),
  item('juice', 2, 'ນ້ຳໝາກກ້ຽງ', 'Orange juice', 'น้ำส้ม', 25000, false),
  item('sticky', 0, 'ເຂົ້າໜຽວ', 'Sticky rice', 'ข้าวเหนียว', 10000),
  item('beef', 1, 'ລາບຊີ້ນ', 'Beef larb', 'ลาบเนื้อ', 65000),
  item('lemon', 2, 'ນ້ຳໝາກນາວ', 'Lime soda', 'มะนาวโซดา', 18000),
  item('plain', 0, 'ເຂົ້າຈ້າວ', 'Steamed rice', 'ข้าวสวย', 10000),
];
const now = () => new Date().toISOString();
const selectable = (t: Detail) => t.status === 'OPEN' || t.status === 'BILL_REQUESTED';
function totals(ticket: Detail) {
  const live = ticket.portions.filter((u) => u.status !== 'CANCELLED');
  ticket.portionCount = live.length;
  ticket.readyCount = live.filter((u) => u.status === 'READY').length;
  ticket.itemSubtotalLak = live.reduce((sum, u) => sum + u.unitPriceLak, 0);
}
export class SampleRestaurant implements OrdersApi {
  private records: Detail[] = [];
  private dishes = dishes.slice();
  private categories = categories.slice();
  readonly administration: SampleAdministration;
  readonly inbox: SampleInbox;
  private finance: SampleCheckout;
  checkout(id: string) {
    return this.finance.access(this.find(id));
  }
  readonly kitchen = new SampleKitchen(
    () => this.current(),
    this.dishes,
    totals,
    (ticket, station) => this.inbox.emit('production.ready', ticket, [station]),
    () => this.administration.directory(),
    (dish) => this.administration.primary(dish),
  );
  private saved = new Map<string, Receipt>();
  private day: Tickets['businessDay'] = null;
  constructor(
    garden: boolean,
    private uuid: () => string,
  ) {
    this.inbox = new SampleInbox(uuid);
    this.finance = new SampleCheckout(uuid);
    this.administration = new SampleAdministration(
      uuid, this.dishes, this.categories, () => this.kitchen.version, () => ++this.kitchen.version,
      (station) => this.current().some((ticket) => ticket.portions.some((part) =>
        part.stationId === station && (part.status === 'PENDING' || part.status === 'PREPARING'))),
    );
    if (!garden) return;
    this.start();
    for (const position of ['ສວນ 5', 'ລິມນ້ຳ 12', 'ສວນ 8', 'ລະບຽງ 3'])
      this.create({ position, clientTicketId: uuid() });
    this.append(this.records[0], [{ productId: 'rice', quantity: 1, note: 'ບໍ່ໃສ່ຜັກບົ່ວ' }]);
    this.append(this.records[1], [{ productId: 'salad', quantity: 1, note: 'ເຜັດໜ້ອຍ' }]);
    this.append(this.records[2], [{ productId: 'larb', quantity: 1, note: '' }]);
    this.append(this.records[3], [{ productId: 'tea', quantity: 1, note: '' }]);
    this.records[0].status = 'BILL_REQUESTED';
    this.records[0].portions[0].status = 'PREPARING';
    this.records[2].status = 'CHECKOUT';
    this.records[2].portions[0].status = 'READY';
    this.kitchen.seed(this.records[0].portions[0], 11, 7);
    this.kitchen.seed(this.records[1].portions[0], 4);
    this.kitchen.seed(this.records[2].portions[0], 23, 20, 13);
    this.kitchen.seed(this.records[3].portions[0], 3);
    totals(this.records[2]);
    this.inbox.emit('order.submitted', this.records[2], ['kitchen'], 23, true);
    this.inbox.emit('production.rerouted', this.records[2], ['bar', 'kitchen'], 21, true);
    this.inbox.emit('production.ready', this.records[2], ['kitchen'], 13);
    this.inbox.emit('order.submitted', this.records[0], ['kitchen'], 11, true);
    this.inbox.emit('order.submitted', this.records[1], ['kitchen'], 4);
    this.inbox.emit('ticket.bill_requested', this.records[0], [], 2);
  }
  private start() {
    this.day = { id: this.uuid(), date: now().slice(0, 10), status: 'OPEN', openedAt: now() };
  }
  private create(body: Extract<Change, { kind: 'create' }>['body']) {
    if (!this.day) throw new OrderIssue('DAY_CLOSED');
    const ticket: Detail = {
      id: body.clientTicketId,
      businessDayId: this.day.id,
      position: body.position,
      version: 1,
      guestCount: body.guestCount ?? null,
      guestName: body.guestName ?? null,
      note: body.note ?? '',
      createdAt: now(),
      ticketNo: 42 + this.records.length,
      status: 'OPEN',
      itemSubtotalLak: 0,
      portionCount: 0,
      readyCount: 0,
      samePositionCount: 1,
      mergedInto: null,
      portions: [],
    };
    this.records.push(ticket);
    return ticket;
  }
  private append(row: Detail, items: SubmitOrder['items']) {
    const batch = this.uuid(),
      time = now();
    const portions = items.flatMap((line) => {
      const product = this.dishes.find((d) => d.id === line.productId);
      if (!product?.orderable) throw new OrderIssue('PRODUCT_UNAVAILABLE');
      const modifiers=resolveModifiers(product.modifierGroups ?? [],line.modifiers ?? []);
      if (!modifiers) throw new OrderIssue('INVALID_INPUT');
      const unitPriceLak=modifiedPrice(product.priceLak,modifiers);
      if (unitPriceLak===null) throw new OrderIssue('INVALID_TOTAL');
      const itemId = this.uuid();
      return Array.from({ length: line.quantity }, (_, i) => ({
        originalTicketId: row.id,
        batchId: batch,
        submittedAt: time,
        itemId,
        productId: product.id,
        name: product.name,
        names: product.names,
        categoryId: product.categoryId,
        categoryName: product.categoryName,
        quantity: line.quantity,
        unitPriceLak,
        ...(modifiers.length ? {modifiers}:{}),
        note: line.note,
        unitId: this.uuid(),
        ordinal: i + 1,
        stationId: product.destinationStationId ?? '',
        destinationStationId: product.destinationStationId ?? '',
        destinationStationName: product.destinationStationName ?? '',
        status: 'PENDING' as const,
        version: 1,
      }));
    });
    row.portions.push(...portions);
    row.version++;
    row.status = 'OPEN';
    totals(row);
    return { ticket: row.id, batch, amount: portions.reduce((n, u) => n + u.unitPriceLak, 0) };
  }
  private current() {
    return this.records.filter((t) => t.status !== 'MERGED');
  }
  private find(id: string) {
    const row = this.records.find((t) => t.id === id);
    if (!row) throw new OrderIssue('NOT_FOUND');
    return row;
  }
  overview(unreadCount = 0): Overview {
    const tickets = this.current()
      .filter((t) => t.status !== 'CLOSED')
      .map(({ id, ticketNo, position, status, version }) => ({
        id,
        ticketNo,
        position,
        status: status as Overview['tickets'][number]['status'],
        version,
      }));
    const units = this.current().flatMap((t) =>
      t.portions.flatMap((u) =>
        u.status === 'PENDING' || u.status === 'PREPARING'
          ? [
              {
                id: u.unitId,
                stationId: u.stationId,
                ticketId: t.id,
                position: t.position,
                status: u.status,
                version: u.version,
              },
            ]
          : [],
      ),
    );
    return {
      tickets: tickets.slice(0, 50),
      units: units.slice(0, 50),
      ticketsTruncated: tickets.length > 50,
      unitsTruncated: units.length > 50,
      unreadCount,
      watermark: 0,
    };
  }
  async tickets({ after = 0, search = '', status }: TicketSearch) {
    const all = this.current().filter((t) =>
      status === 'CLOSED' ? t.status === 'CLOSED' : t.status !== 'CLOSED',
    );
    const found = all.filter(
      (t) =>
        t.ticketNo > after &&
        (t.position.includes(search) || t.ticketNo === Number(search.replace(/^#/, ''))) &&
        (!status || t.status === status || (status === 'READY' && t.readyCount > 0)),
    );
    const tickets = found
      .slice(0, 20)
      .map((t) => ({ ...t, samePositionCount: all.filter((x) => x.position === t.position).length }));
    return { tickets, businessDay: this.day, nextCursor: found.length > 20 ? tickets[19].ticketNo : null };
  }
  async detail(id: string) {
    const t = this.find(id);
    return { ...t, portions: t.portions.map((u) => ({ ...u })) };
  }
  async menu({ after, search = '', category, ids }: MenuSearch) {
    const start = after ? this.dishes.findIndex((p) => p.id === after) + 1 : 0;
    const found = this.dishes
      .slice(start)
      .filter(
        (d) =>
          (!ids || ids.includes(d.id)) &&
          (!category || category === d.categoryId) &&
          Object.values(d.names).some((n) => n.toLowerCase().includes(search.trim().toLowerCase())),
      );
    return {
      categories: this.categories,
      products: found.slice(0, 12),
      catalogVersion: this.kitchen.version,
      nextCursor: found.length > 12 ? found[11].id : null,
    };
  }
  async lookup(change: Extract<Change, { kind: 'send' }>, key: string) {
    const result = this.saved.get(key);
    if (result && result.ticket !== change.ticket) throw new Error('Unexpected receipt');
    return result;
  }
  async commit(change: Change, key: string) {
    const saved = this.saved.get(key);
    if (saved) return saved;
    const result = this.apply(change);
    this.saved.set(key, result);
    if (change.kind === 'bill') this.inbox.emit('ticket.bill_requested', this.find(change.ticket), []);
    if (change.kind === 'send') {
      const ticket = this.find(change.ticket);
      const stations = new Set(
        ticket.portions.filter((u) => u.batchId === result.batch).map((u) => u.stationId),
      );
      this.inbox.emit('order.submitted', ticket, [...stations]);
    }
    return result;
  }
  private apply(change: Change): Receipt {
    if (change.kind === 'closing') throw new OrderIssue('NOT_FOUND');
    if (change.kind === 'day') {
      if (this.day) throw new OrderIssue('BUSINESS_DAY_CONFLICT');
      this.start();
      return {};
    }
    if (!this.day) throw new OrderIssue('DAY_CLOSED');
    if (change.kind === 'create' || change.kind === 'move') {
      const { position, confirmDuplicate } = change.body;
      const duplicate = this.current().find(
        (t) => t.status !== 'CLOSED' && t.position.toLowerCase() === position.toLowerCase(),
      );
      if (duplicate && !confirmDuplicate) throw new OrderIssue('DUPLICATE_POSITION', duplicate.ticketNo);
      if (change.kind === 'create') return { ticket: this.create(change.body).id };
    }
    if (change.kind === 'void') {
      const target = change.body.units[0];
      const t = this.current().find((t) => t.portions.some((u) => u.itemId === change.item));
      const u = t?.portions.find((u) => u.unitId === target.id && u.itemId === change.item);
      if (!t || !editableUnit(t, u?.status) || !u || u.version !== target.expectedVersion)
        throw new OrderIssue('STATE_CONFLICT');
      u.status = 'CANCELLED';
      this.kitchen.cancel(u);
      u.version++;
      t.version++;
      totals(t);
      return { ticket: t.id, amount: u.unitPriceLak };
    }
    const row = this.find(change.kind === 'merge' ? change.body.sourceId : change.ticket);
    if (!selectable(row)) throw new OrderIssue('TICKET_LOCKED');
    if (change.kind === 'send') {
      if (change.body.queued && change.body.expectedVersion !== row.version)
        throw new OrderIssue('TICKET_CONFLICT');
      if (change.body.catalogVersion !== this.kitchen.version) throw new OrderIssue('PRICE_CHANGED');
      return this.append(row, change.body.items);
    }
    if (change.kind === 'merge') {
      const target = this.find(change.body.targetId);
      if (
        !selectable(target) ||
        row.version !== change.body.sourceVersion ||
        target.version !== change.body.targetVersion ||
        row === target
      )
        throw new OrderIssue('TICKET_CONFLICT');
      target.portions.push(...row.portions);
      row.portions = [];
      row.mergedInto = target.id;
      row.status = 'MERGED';
      row.version++;
      target.version++;
      target.status = 'OPEN';
      totals(target);
      totals(row);
      return { ticket: target.id };
    }
    if (row.version !== change.body.expectedVersion) throw new OrderIssue('TICKET_CONFLICT');
    if (change.kind === 'move') row.position = change.body.position;
    else row.status = 'BILL_REQUESTED';
    row.version++;
    return { ticket: row.id };
  }
}
function editableUnit(row: Detail, status?: string) {
  return selectable(row) && status === 'PENDING';
}
