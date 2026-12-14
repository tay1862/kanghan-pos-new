import { lak } from './money';

type RuleCode = 'invalid_position'|'wrong_location'|'sold_out'|'no_route'|'invalid_order'|'state_conflict'|'forbidden';
export class RuleError extends Error {
  constructor(readonly code: RuleCode) { super(code); }
}
export function tablePosition(value: string) {
  const position = value.trim();
  const points = [...position];
  const containsControl = points.some(char => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  });
  if (!position || points.length > 80 || containsControl) {
    throw new RuleError('invalid_position');
  }
  return position;
}

export type Station = Readonly<{ id: string; locationId: string; active: boolean }>;
export type ProductRouting = Readonly<{
  locationId: string; productId: string; priceLak: number; soldOut: boolean;
  primaryStation: string | null; categoryStation: string | null; fallbackStations: readonly string[];
}>;

export function orderItemPlan(locationId: string, product: ProductRouting, stations: readonly Station[], qty: number, rawNote: string) {
  if (product.locationId !== locationId) throw new RuleError('wrong_location');
  if (product.soldOut) throw new RuleError('sold_out');
  const note = rawNote.trim();
  if (!Number.isInteger(qty) || qty < 1 || qty > 99 || [...note].length > 250) throw new RuleError('invalid_order');
  const primary = product.primaryStation ?? product.categoryStation;
  if (!primary) throw new RuleError('no_route');
  const sameLocation = new Map(stations.filter(s => s.locationId === locationId).map(s => [s.id,s]));
  const destination = [primary, ...product.fallbackStations].find(id => sameLocation.get(id)?.active);
  if (!destination) throw new RuleError('no_route');
  return {
    productId: product.productId, unitPriceLak: lak(product.priceLak), quantity: qty,
    destination, note, units: Array.from({length:qty}, (_, i) => ({ordinal:i+1, state:'PENDING' as const}))
  };
}

type Phase = 'PENDING'|'PREPARING'|'READY'|'CANCELLED';
export type ProductionStep = 'START'|'READY'|'VOID'|'OWNER_VOID'|'REROUTE';

export function nextPhase(phase: Phase, step: ProductionStep): Phase {
  if (phase === 'PENDING') {
    if (step === 'START') return 'PREPARING';
    if (step === 'VOID') return 'CANCELLED';
    if (step === 'REROUTE') return 'PENDING';
  }
  if (phase === 'PREPARING' && step === 'READY') return 'READY';
  if (step === 'OWNER_VOID' && (phase === 'PREPARING' || phase === 'READY')) return 'CANCELLED';
  throw new RuleError('state_conflict');
}

type Unit = Readonly<{ locationId: string; stationId: string; phase: Phase; version: number; paid: boolean }>;
type Actor = Readonly<{ role:'OWNER'|'STAFF'|'PRODUCTION'; locationId:string; stationIds:readonly string[] }>;
export function kitchenTransition(unit: Unit, actor: Actor, action:'START'|'READY'|'STAFF_CANCEL', expectedVersion: number): Unit {
  if (unit.locationId !== actor.locationId) throw new RuleError('wrong_location');
  if (action === 'STAFF_CANCEL') {
    if (actor.role !== 'STAFF' && actor.role !== 'OWNER') throw new RuleError('forbidden');
  } else if (actor.role !== 'OWNER' && (actor.role !== 'PRODUCTION' || !actor.stationIds.includes(unit.stationId))) {
    throw new RuleError('forbidden');
  }
  if (unit.version !== expectedVersion || !Number.isSafeInteger(unit.version + 1)
    || (action === 'STAFF_CANCEL' && unit.paid)) throw new RuleError('state_conflict');
  return { ...unit, phase: nextPhase(unit.phase, action === 'STAFF_CANCEL' ? 'VOID' : action), version: unit.version + 1 };
}
