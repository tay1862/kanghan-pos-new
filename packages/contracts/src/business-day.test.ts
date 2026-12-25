import { describe, expect, test } from 'bun:test';
import { dayReview, salesReportQuery } from './business-day';

describe('sales report contract', () => {
  test('accepts same-day or 31 dates but rejects invalid, reversed and excessive ranges and arbitrary scope', () => {
    expect(salesReportQuery.parse({ from: '2026-12-01', to: '2026-12-31' }).scope).toBe('LOCATION');
    expect(salesReportQuery.parse({ from: '2026-12-25', to: '2026-12-25', scope: 'AUTHORIZED', dimension: 'STATION' }).dimension).toBe('STATION');
    for (const input of [
      {from:'2026-12-01',to:'2027-01-01'},
      {from:'2026-12-02',to:'2026-12-01'},
      {from:'2026-02-29',to:'2026-03-01'},
      {from:'2026-12-01',to:'2026-12-01',scope:'ALL'},
      {from:'2026-12-01',to:'2026-12-01',scope:'AUTHORIZED',locationId:'other'},
    ]) expect(salesReportQuery.safeParse(input).success).toBe(false);
  });
  test('negative expected drawer is reportable after posting a refund from a previous day',()=>{
    expect(dayReview.parse({
      id:'day',date:'2026-12-25',openingFloatLak:10000,cashPaidLak:0,cashRefundedLak:25000,
      transferPaidLak:0,transferRefundedLak:0,expectedCashLak:-15000,closedTickets:0,
      revision:1,openTickets:0,emptyTickets:0,pendingPortions:0,
    }).expectedCashLak).toBe(-15000);
  });
});
