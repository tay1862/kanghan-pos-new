import {
  adminChange,
  type AdminAck,
  type AdminChange,
  type AdminEntry,
  type MenuProduct,
} from '@kanghan/contracts';
import { OrderIssue } from '../../src/orders/gateway';
import type { CategoryEntry, StationEntry } from '../../src/admin/catalog-form';
import type { AdminApi } from '../../src/admin/gateway';

type Product = Extract<AdminEntry, { kind: 'product' }>;
type Staff = Extract<AdminEntry, { kind: 'staff' }>;

export class SampleAdministration {
  private stations: StationEntry[] = [
    { kind: 'station', id: 'kitchen', code: 'kitchen', name: 'ຄົວຫຼັກ', active: true, version: 1 },
    { kind: 'station', id: 'bar', code: 'bar', name: 'ບານ້ຳ', active: true, version: 1 },
  ];
  private categories: CategoryEntry[];
  private products: Product[];
  private staff: Staff[] = [
    {
      kind: 'staff',
      id: '24000000-0000-4000-8000-000000000001',
      username: 'staff.test',
      name: 'ດາວ',
      active: true,
      version: 1,
      roles: ['STAFF'],
      stationIds: [],
    },
    {
      kind: 'staff',
      id: '24000000-0000-4000-8000-000000000002',
      username: 'kitchen.test',
      name: 'ຄຳຫຼ້າ',
      active: true,
      version: 1,
      roles: ['PRODUCTION'],
      stationIds: ['kitchen'],
    },
  ];
  private receipts = new Map<string, AdminAck>();
  constructor(
    private uuid: () => string,
    private menu: MenuProduct[],
    private categoriesInMenu: { id: string; name: string }[],
    private version: () => number,
    private bump: () => number,
    private working: (id: string) => boolean,
  ) {
    this.categories = categoriesInMenu.map((row, i) => ({
      ...row,
      kind: 'category',
      defaultStationId: row.id === 'drink' ? 'bar' : 'kitchen',
      sortOrder: i,
      archivedAt: null,
      version: 1,
    }));
    this.products = menu.map((row) => ({
      ...row,
      kind: 'product',
      primaryStationId: null,
      fallbackStationIds: [],
      destinationName: row.destinationStationName,
      available: !!row.available,
      archivedAt: null,
      version: 1,
    }));
  }
  directory() {
    return this.stations.filter((station) => station.active).map(({ id, name }) => ({ id, name }));
  }
  primary(product: MenuProduct) {
    return (
      product.primaryStationId ??
      this.categories.find((category) => category.id === product.categoryId)?.defaultStationId ??
      null
    );
  }
  private update<T extends AdminEntry>(rows: T[], next: T) {
    const index = rows.findIndex((item) => item.id === next.id);
    if (index < 0) rows.push(next);
    else rows[index] = next;
  }
  private refreshMenu() {
    const categories = this.categories
      .filter((row) => !row.archivedAt)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const stations = this.directory();
    const dishes: MenuProduct[] = [];
    for (const dish of this.products) {
      const category = categories.find((row) => row.id === dish.categoryId);
      if (dish.archivedAt || !category) continue;
      dish.categoryName = category.name;
      const target = [dish.primaryStationId ?? category.defaultStationId, ...dish.fallbackStationIds]
        .map((id) => stations.find((station) => station.id === id))
        .find(Boolean);
      dish.destinationName = target?.name ?? null;
      dishes.push({
        ...dish,
        available: dish.available ? 1 : 0,
        orderable: !!target && dish.available,
        categoryName: category.name,
        destinationStationId: target?.id ?? null,
        destinationStationName: target?.name ?? null,
      });
    }
    this.menu.splice(0, this.menu.length, ...dishes);
    this.categoriesInMenu.splice(
      0,
      this.categoriesInMenu.length,
      ...categories.map(({ id, name }) => ({ id, name })),
    );
  }
  private latest() {
    for (const dish of this.products) {
      const current = this.menu.find((row) => row.id === dish.id);
      if (current) dish.available = !!current.available;
    }
  }
  api(): AdminApi {
    return {
      list: async (kind, { after = '', search = '', limit = 30 } = {}) => {
        this.latest();
        const rows = {
          product: this.products,
          station: this.stations,
          category: this.categories,
          staff: this.staff,
        }[kind];
        const filtered = rows
          .filter(
            (entry) =>
              entry.id > after &&
              (
                entry.name +
                ('username' in entry ? ` ${entry.username}` : '') +
                ('names' in entry ? ` ${Object.values(entry.names).join(' ')}` : '')
              )
                .toLowerCase()
                .includes(search.toLowerCase()),
          )
          .sort((a, b) => (a.id < b.id ? -1 : 1));
        const entries = filtered.slice(0, limit);
        return {
          kind,
          entries,
          nextCursor: filtered.length > limit ? (entries.at(-1)?.id ?? null) : null,
          catalogVersion: this.version(),
        };
      },
      lookup: async (key) => this.receipts.get(key) ?? null,
      change: async (input, key) => {
        const data = adminChange.parse(input);
        const past = this.receipts.get(key);
        if (past) throw new OrderIssue('RECEIPT_REQUIRED');
        this.latest();
        const result = this.apply(data);
        this.receipts.set(key, result);
        return result;
      },
    };
  }
  private apply(data: AdminChange): AdminAck {
    const action = data.action;
    const id = ('id' in data ? data.id : undefined) ?? this.uuid();
    const staff = this.staff.find((row) => row.id === id);
    if (action === 'staff.create' || action === 'staff.update' || action === 'staff.reset') {
      if (action === 'staff.create' && this.staff.some((row) => row.username === data.username))
        throw new OrderIssue('STAFF_CONFLICT');
      if (action !== 'staff.create' && staff?.version !== data.expectedVersion)
        throw new OrderIssue('STAFF_CONFLICT');
      if (
        'stationIds' in data &&
        data.stationIds.some((key) => !this.stations.some((row) => row.id === key && row.active))
      )
        throw new OrderIssue('STAFF_STATION_UNAVAILABLE');
      const version = (staff?.version ?? 0) + 1;
      if (action === 'staff.create')
        this.update(this.staff, {
          kind: 'staff',
          id,
          version,
          username: data.username,
          name: data.name,
          roles: data.roles,
          stationIds: data.stationIds,
          active: true,
        });
      else if (staff)
        this.update(
          this.staff,
          action === 'staff.reset'
            ? { ...staff, version }
            : {
                ...staff,
                version,
                name: data.name,
                active: data.active,
                roles: data.roles,
                stationIds: data.stationIds,
              },
        );
      return { id, version, action };
    }
    if (data.expectedCatalogVersion !== this.version()) throw new OrderIssue('CATALOG_CONFLICT');
    const timestamp = new Date().toISOString();
    const category = this.categories.find((row) => row.id === id);
    const product = this.products.find((row) => row.id === id);
    if (action === 'station.save') {
      if (!data.active && this.working(id)) throw new OrderIssue('STATION_HAS_WORK');
      if (this.stations.some((station) => station.id !== id && station.code === data.code))
        throw new OrderIssue('CATALOG_CONFLICT');
      const old = this.stations.find((row) => row.id === id);
      this.update(this.stations, {
        kind: 'station',
        id,
        name: data.name,
        code: data.code,
        active: data.active,
        version: (old?.version ?? 0) + 1,
      });
    } else if (action === 'category.save') {
      if (
        data.defaultStationId &&
        data.defaultStationId !== category?.defaultStationId &&
        !this.stations.some((row) => row.active && row.id === data.defaultStationId)
      )
        throw new OrderIssue('ROUTE_UNAVAILABLE');
      if (
        category &&
        data.defaultStationId !== category.defaultStationId &&
        this.products.some(
          (row) =>
            row.categoryId === id &&
            !row.archivedAt &&
            !row.primaryStationId &&
            (!data.defaultStationId || row.fallbackStationIds.includes(data.defaultStationId)),
        )
      )
        throw new OrderIssue('ROUTE_UNAVAILABLE');
      this.update(this.categories, {
        kind: 'category',
        id,
        name: data.name,
        sortOrder: data.sortOrder,
        defaultStationId: data.defaultStationId,
        archivedAt: null,
        version: (category?.version ?? 0) + 1,
      });
    } else if (action === 'category.archive') {
      if (!category || category.archivedAt) throw new OrderIssue('NOT_FOUND');
      if (this.products.some((row) => row.categoryId === id && !row.archivedAt))
        throw new OrderIssue('CATEGORY_IN_USE');
      this.update(this.categories, { ...category, version: category.version + 1, archivedAt: timestamp });
    } else if (action === 'product.archive') {
      if (!product || product.archivedAt) throw new OrderIssue('NOT_FOUND');
      this.update(this.products, { ...product, version: product.version + 1, archivedAt: timestamp });
    } else {
      const group = this.categories.find((row) => row.id === data.categoryId && !row.archivedAt);
      if (!group) throw new OrderIssue('NOT_FOUND');
      const main = data.primaryStationId ?? group.defaultStationId;
      const routes = [main, ...data.fallbackStationIds].map((key) =>
        this.stations.find((row) => row.id === key),
      );
      if (
        !main ||
        data.fallbackStationIds.includes(main) ||
        routes.some((route) => !route) ||
        (data.available && !routes.some((route) => route?.active))
      )
        throw new OrderIssue('ROUTE_UNAVAILABLE');
      this.update(this.products, {
        kind: 'product',
        id,
        name: data.name,
        names: {
          lo: data.name,
          ...(data.names.th ? { th: data.names.th } : {}),
          ...(data.names.en ? { en: data.names.en } : {}),
        },
        categoryId: group.id,
        categoryName: group.name,
        primaryStationId: data.primaryStationId,
        fallbackStationIds: data.fallbackStationIds,
        destinationName: null,
        version: (product?.version ?? 0) + 1,
        priceLak: data.priceLak,
        modifierGroups: data.modifierGroups ?? product?.modifierGroups,
        available: data.available,
        archivedAt: null,
      });
    }
    this.refreshMenu();
    return { id, version: this.bump(), action };
  }
}
