import { expect, test } from 'bun:test';
import { kitchenTransition, nextPhase, orderItemPlan, tablePosition } from './restaurant';

test('all production phase edges are explicit, including late Owner cancellation', () => {
  const edges = new Map<string, ReturnType<typeof nextPhase>>([
    ['PENDING START', 'PREPARING'], ['PENDING VOID', 'CANCELLED'], ['PENDING REROUTE', 'PENDING'],
    ['PREPARING READY', 'READY'], ['PREPARING OWNER_VOID', 'CANCELLED'], ['READY OWNER_VOID', 'CANCELLED'],
  ]);
  for (const state of ['PENDING', 'PREPARING', 'READY', 'CANCELLED'] as const) {
    for (const action of ['START', 'READY', 'VOID', 'OWNER_VOID', 'REROUTE'] as const) {
      const expected = edges.get(`${state} ${action}`);
      if (expected) expect(nextPhase(state, action)).toBe(expected);
      else expect(() => nextPhase(state, action)).toThrow('state_conflict');
    }
  }
});

const stations = [
  { id:'kitchen', locationId:'restaurant', active:true },
  { id:'bar', locationId:'restaurant', active:true },
  { id:'cafe', locationId:'restaurant', active:false },
  { id:'resort-bar', locationId:'resort', active:true },
];
const drink = {locationId:'restaurant',productId:'drink',priceLak:20000,soldOut:false,primaryStation:'bar',categoryStation:'kitchen',fallbackStations:[]};

test('free-text label supports Lao and rejects an empty or oversized label', () => {
  expect(tablePosition(' ໂຕະຮິມນ້ຳ ')).toBe('ໂຕະຮິມນ້ຳ');
  expect(() => tablePosition('   ')).toThrow('invalid_position');
  expect(() => tablePosition('1'.repeat(81))).toThrow('invalid_position');
});
test('station override beats category and there is one unit per portion', () => {
  const item = orderItemPlan('restaurant',drink,stations,2,' ບໍ່ໃສ່ນ້ຳຕານ ');
  expect(item.destination).toBe('bar');
  expect(item.note).toBe('ບໍ່ໃສ່ນ້ຳຕານ');
  expect(item.units).toEqual([{ordinal:1,state:'PENDING'},{ordinal:2,state:'PENDING'}]);
  expect(orderItemPlan('restaurant',{...drink,primaryStation:null},stations,1,'').destination).toBe('kitchen');
});
test('fallback is explicit, location-scoped and cannot override sold-out state', () => {
  const cafe = {...drink,primaryStation:'cafe',fallbackStations:['resort-bar','bar']};
  expect(orderItemPlan('restaurant',cafe,stations,1,'').destination).toBe('bar');
  expect(() => orderItemPlan('restaurant',{...cafe,fallbackStations:['resort-bar']},stations,1,'')).toThrow('no_route');
  expect(() => orderItemPlan('restaurant',{...cafe,soldOut:true},stations,1,'')).toThrow('sold_out');
  expect(() => orderItemPlan('resort',drink,stations,1,'')).toThrow('wrong_location');
});
test('only assigned station updates; staff cancellation stops once prep starts', () => {
  const unit = {locationId:'restaurant',stationId:'kitchen',phase:'PENDING',version:2,paid:false} as const;
  const staff = {role:'STAFF',locationId:'restaurant',stationIds:[]} as const;
  const cook = {role:'PRODUCTION',locationId:'restaurant',stationIds:['kitchen']} as const;
  expect(kitchenTransition(unit,staff,'STAFF_CANCEL',2).phase).toBe('CANCELLED');
  expect(() => kitchenTransition(unit,{...cook,stationIds:['bar']},'START',2)).toThrow('forbidden');
  const started = kitchenTransition(unit,cook,'START',2);
  expect(() => kitchenTransition(started,staff,'STAFF_CANCEL',3)).toThrow('state_conflict');
  expect(() => kitchenTransition(started,cook,'READY',2)).toThrow('state_conflict');
  expect(kitchenTransition(started,cook,'READY',3).phase).toBe('READY');
});
