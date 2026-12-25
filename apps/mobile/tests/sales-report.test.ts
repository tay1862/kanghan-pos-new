import { expect, test } from 'bun:test';
import { type SalesAmounts, salesReport } from '@kanghan/contracts';
import { salesCsv } from '../src/orders/sales-report-format';

test('daily CSV preserves warehouse separation, signed negative outflow and prevents spreadsheet formula injection',()=>{
  const totals:SalesAmounts={
    grossSalesLak:0,discountLak:0,netSalesLak:0,cashPaidLak:0,cashRefundedLak:50000,
    transferPaidLak:0,transferRefundedLak:0,closedTickets:0,settledBills:0,paymentEntries:0,refundEntries:1,
    outstandingLak:0,
  };
  const report=salesReport.parse({
    from:'2026-12-25',to:'2026-12-25',scope:'LOCATION',dimension:'PRODUCT',taxStatus:'NOT_CONFIGURED',totals,
    locations:[{locationId:'restaurant',locationName:'=cmd("bad")',totals}],
    days:[{...totals,locationId:'restaurant',id:'day',date:'2026-12-25',status:'OPEN',source:'POSTED_LEDGER',
      openingFloatLak:10000,expectedCashLak:-40000,countedCashLak:null,varianceLak:null,closedAt:null,ledgerMatchesClosure:null}],
    breakdown:[],breakdownTruncated:false,
  });
  const actual=salesCsv(report);
  expect(actual.startsWith('\uFEFF')).toBe(true);
  expect(actual).toContain('"\'=cmd(""bad"")","restaurant","2026-12-25"');
  expect(actual).toContain(',-50000,-50000,10000,-40000,');
  expect(actual).not.toContain('"=cmd');
});
