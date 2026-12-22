import {
  type Assignment,
  type ProductionPhase,
  type ProductionAction,
  type ProductionTarget,
  stationQueue,
  productionStations,
  availabilityPage,
  availabilityInput,
  availabilityChanged,
  transitionInput,
  transitionedUnit,
  bulkTransitionInput,
  bulkTransitioned,
} from '@kanghan/contracts';
import { OrderIssue } from '../orders/gateway';

export type Station = ReturnType<typeof productionStations.parse>[number];
export type Page = ReturnType<typeof stationQueue.parse>;
export type Unit = Page['units'][number];
export type Stock = ReturnType<typeof availabilityPage.parse>;
export type Product = Stock['products'][number];
export type Range = '24h' | '7d' | 'all';
export type Query = {
  status?: ProductionPhase;
  window?: Range;
  search?: string;
  after?: string;
  limit?: number;
};
export type StockQuery = Pick<Query, 'search' | 'after' | 'limit'>;
export type Move = {
  kind: 'move';
  stationId: string;
  ticketId: string;
  action: ProductionAction;
  units: ProductionTarget[];
};
export type Change =
  | Move
  | { kind: 'stock'; productId: string; body: ReturnType<typeof availabilityInput.parse> };
export interface StationApi {
  stations(): Promise<Station[]>;
  tasks(id: string, query: Query): Promise<Page>;
  products(id: string, query: StockQuery): Promise<Stock>;
  commit(change: Change, key: string): Promise<void>;
}
export type StationFactory = (token: string, scope: Assignment) => StationApi;
type Request = (path: string, body?: object, key?: string, method?: 'POST' | 'PATCH') => Promise<unknown>;
function segment(id: string) {
  if (!id || id === '.' || id === '..' || /[\p{Cc}/]/u.test(id)) throw new OrderIssue('INVALID_INPUT');
  return encodeURIComponent(id);
}
function params(query: Query & { ordinals?: '1' }) {
  return Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
}
function match(verified: boolean) {
  if (!verified) throw new Error('Unverified station response');
}
export function stationApi(call: Request): StationApi {
  return {
    async stations() {
      return productionStations.parse(await call('/production/stations'));
    },
    async tasks(id, q) {
      const result = stationQueue.parse(
        await call(`/stations/${segment(id)}/tasks?${params({ limit: 40, ordinals: '1', ...q })}`),
      );
      match(
        result.station.id === id &&
          result.units.every((u) =>
            q.status ? u.status === q.status : u.status === 'PENDING' || u.status === 'PREPARING',
          ),
      );
      return result;
    },
    async products(id, q) {
      const result = availabilityPage.parse(
        await call(`/stations/${segment(id)}/availability?${params({ limit: 24, ...q })}`),
      );
      match(result.stationId === id);
      return result;
    },
    async commit(change, key) {
      if (change.kind === 'stock') {
        const { productId, body } = change;
        const result = availabilityChanged.parse(
          await call(
            `/products/${segment(productId)}/availability`,
            availabilityInput.parse(body),
            key,
            'PATCH',
          ),
        );
        match(
          result.stationId === body.stationId &&
            result.productId === productId &&
            result.available === body.available &&
            result.catalogVersion === body.expectedCatalogVersion + 1,
        );
        return;
      }
      const { stationId, ticketId, action, units } = change;
      const context = { ticketId, stationId };
      const bulk = bulkTransitionInput.parse({ action, units, context });
      const data =
        units.length === 1
          ? [
              transitionedUnit.parse(
                await call(
                  `/production/units/${segment(units[0].id)}/${action.toLowerCase()}`,
                  transitionInput.parse({ expectedVersion: units[0].expectedVersion, context }),
                  key,
                ),
              ),
            ]
          : bulkTransitioned.parse(await call('/production/units/bulk', bulk, key)).units;
      match(
        data.length === units.length &&
          data.every(
            (row, i) =>
              row.stationId === stationId &&
              row.id === units[i].id &&
              row.version === units[i].expectedVersion + 1 &&
              row.status === (action === 'START' ? 'PREPARING' : 'READY'),
          ),
      );
    },
  };
}
