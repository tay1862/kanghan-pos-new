import {expect,test} from 'bun:test';
import {allocateProportionally,quoteTender,refundable} from './tenders';
import {lak} from './index';

test('mixed settlement applies no more cash than due and reports change once',()=>{
  expect(quoteTender(300000,[{method:'TRANSFER',amountLak:200000,verifiedByOwner:true},{method:'CASH',tenderedLak:120000}]))
    .toEqual({appliedLak:lak(300000),transferLak:lak(200000),appliedCashLak:lak(100000),tenderedLak:lak(120000),changeLak:lak(20000),remainingLak:lak(0),settled:true});
});
test('partial payment leaves separate remainder and zero change',()=>{
  expect(quoteTender(350000,[{method:'CASH',tenderedLak:50000}])).toMatchObject({remainingLak:300000,changeLak:0,settled:false});
});
test('invalid, duplicate, unverified and excess tenders are rejected',()=>{
  expect(()=>quoteTender(300000,[{method:'TRANSFER',amountLak:350000,verifiedByOwner:true}])).toThrow('payment_exceeds_due');
  expect(()=>quoteTender(300000,[{method:'TRANSFER',amountLak:100000,verifiedByOwner:false}])).toThrow('unverified_transfer');
  expect(()=>quoteTender(10,[{method:'CASH',tenderedLak:1},{method:'CASH',tenderedLak:2}])).toThrow('invalid_tender');
  expect(()=>quoteTender(10,[{method:'CASH',tenderedLak:0.2}])).toThrow();
  expect(()=>quoteTender(10,[{method:'CASH',tenderedLak:0}])).toThrow('invalid_cash');
});
test('stable whole-Kip allocation conserves totals and handles multiplication beyond number precision',()=>{
  const equal=[{id:'b',baseLak:7},{id:'a',baseLak:7},{id:'c',baseLak:7}];
  expect([...allocateProportionally(2,equal,true)]).toEqual([['a',lak(1)],['b',lak(1)],['c',lak(0)]]);
  expect(allocateProportionally(2,[...equal].reverse(),true)).toEqual(allocateProportionally(2,equal,true));
  const max=Number.MAX_SAFE_INTEGER;
  const large=allocateProportionally(max,[{id:'big',baseLak:max-3},{id:'small',baseLak:3}],true);
  expect([...large.values()].reduce((a,b)=>a+b,0)).toBe(max);
  expect(()=>allocateProportionally(22,equal,true)).toThrow('allocation_exceeds_base');
});
test('refund quote is capped by actual credit remaining',()=>{
  expect(refundable(30000,[15000],10000)).toBe(lak(5000));
  expect(()=>refundable(30000,[15000,10000],10000)).toThrow('refund_exceeds_balance');
});
