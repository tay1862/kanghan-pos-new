import { expect, test } from 'bun:test';
import { allows } from './access';
const staff = { locationId:'restaurant',active:true,roles:['STAFF','PRODUCTION'],stationIds:['kitchen'] } as const;
const owner = { locationId:'resort',active:true,roles:['OWNER'],stationIds:[] } as const;
test('multi-role applies only to the assigned location and station', () => {
  expect(allows([staff], 'ADD_ORDER',{locationId:'restaurant'})).toBe(true);
  expect(allows([staff], 'UPDATE_PRODUCTION',{locationId:'restaurant',stationId:'kitchen'})).toBe(true);
  expect(allows([staff], 'UPDATE_PRODUCTION',{locationId:'restaurant',stationId:'bar'})).toBe(false);
  expect(allows([staff], 'VIEW_TICKET',{locationId:'resort'})).toBe(false);
  expect(allows([{...staff,active:false}], 'ADD_ORDER',{locationId:'restaurant'})).toBe(false);
});
test('finance authority cannot spill across locations', () => {
  expect(allows([staff,owner], 'TAKE_PAYMENT',{locationId:'restaurant'})).toBe(false);
  expect(allows([staff,owner], 'REFUND',{locationId:'restaurant'})).toBe(false);
  expect(allows([staff,owner], 'SPLIT_BILL',{locationId:'restaurant'})).toBe(false);
  expect(allows([staff,owner], 'TAKE_PAYMENT',{locationId:'resort'})).toBe(true);
});
