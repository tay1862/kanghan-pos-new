import { expect,test } from 'bun:test';
import { checkoutDecision } from './checkout-policy';

const owner={id:'owner-a',memberships:[{locationId:'restaurant',active:true,roles:['OWNER'],stationIds:[]}] as const};
const staff={id:'staff-a',memberships:[{locationId:'restaurant',active:true,roles:['STAFF'],stationIds:[]}] as const};
const snapshot={locationId:'restaurant',ticketId:'qa-07',version:5,state:'CHECKOUT',
  settlement:{verified:true,dueLak:0},production:{pendingCount:2,revision:'kds-8'}} as const;
const warning={actorId:owner.id,locationId:'restaurant',ticketId:'qa-07',ticketVersion:5,productionRevision:'kds-8'} as const;
const close={action:'CLOSE',expectedVersion:5} as const;
test('D20 only a current, scoped Owner can lock checkout or reopen to add orders',()=>{
  const request={action:'LOCK',expectedVersion:5} as const;
  expect(checkoutDecision(staff,{...snapshot,state:'OPEN'},request)).toEqual({ok:false,code:'FORBIDDEN'});
  expect(checkoutDecision(owner,{...snapshot,locationId:'resort',state:'OPEN'},request)).toEqual({ok:false,code:'FORBIDDEN'});
  expect(checkoutDecision({...owner,memberships:[{...owner.memberships[0],active:false}]},{...snapshot,state:'OPEN'},request)).toEqual({ok:false,code:'FORBIDDEN'});
  expect(checkoutDecision(owner,{...snapshot,state:'BILL_REQUESTED'},request)).toEqual({ok:true,next:'CHECKOUT',acknowledgedPending:0});
  expect(checkoutDecision(owner,{...snapshot,version:6,state:'OPEN'},request)).toEqual({ok:false,code:'STALE_TICKET'});
  const reopen={action:'REOPEN',expectedVersion:5} as const;
  expect(checkoutDecision(owner,{...snapshot,settlement:{verified:true,dueLak:20_000}},reopen)).toEqual({ok:true,next:'OPEN',acknowledgedPending:0});
  expect(checkoutDecision(owner,snapshot,reopen)).toEqual({ok:false,code:'REOPEN_REQUIRES_LEDGER_REVIEW'});
  expect(checkoutDecision(owner,{...snapshot,settlement:{verified:false,dueLak:20_000}},reopen)).toEqual({ok:false,code:'REOPEN_REQUIRES_LEDGER_REVIEW'});
  expect(checkoutDecision(owner,{...snapshot,state:'CLOSED'},reopen)).toEqual({ok:false,code:'INVALID_TRANSITION'});
  expect(checkoutDecision(staff,snapshot,reopen)).toEqual({ok:false,code:'FORBIDDEN'});
});
test('D20 a pending kitchen warning is explicit and bound to the current Owner, location, ticket and state',()=>{
  expect(checkoutDecision(owner,snapshot,close)).toEqual({ok:false,code:'CONFIRM_PENDING_PRODUCTION',pending:2});
  expect(checkoutDecision(owner,snapshot,{...close,confirmedWarning:warning})).toEqual({ok:true,next:'CLOSED',acknowledgedPending:2});
  for(const mismatch of [{actorId:'other-owner'},{ticketId:'qa-06'},{locationId:'resort'},{ticketVersion:4},{productionRevision:'kds-7'}]){
    expect(checkoutDecision(owner,snapshot,{...close,confirmedWarning:{...warning,...mismatch}})).toEqual({ok:false,code:'CONFIRM_PENDING_PRODUCTION',pending:2});
  }
  expect(checkoutDecision(staff,snapshot,{...close,confirmedWarning:warning})).toEqual({ok:false,code:'FORBIDDEN'});
  expect(checkoutDecision(owner,{...snapshot,production:{pendingCount:0,revision:'kds-9'}},close)).toEqual({ok:true,next:'CLOSED',acknowledgedPending:0});
  expect(checkoutDecision(owner,{...snapshot,production:{pendingCount:0,revision:''}},close)).toEqual({ok:false,code:'INVALID_PRODUCTION_SNAPSHOT'});
});
test('D20 warning cannot stand in for a verified, fully paid ledger or a checkout lock',()=>{
  for(const settlement of [{verified:true,dueLak:12_000},{verified:false,dueLak:0},{verified:true,dueLak:-1}]){
    expect(checkoutDecision(owner,{...snapshot,settlement},{...close,confirmedWarning:warning})).toEqual({ok:false,code:'NOT_FULLY_SETTLED'});
  }
  expect(checkoutDecision(owner,{...snapshot,state:'OPEN'},{...close,confirmedWarning:warning})).toEqual({ok:false,code:'INVALID_TRANSITION'});
  expect(checkoutDecision(owner,{...snapshot,state:'MERGED'},close)).toEqual({ok:false,code:'INVALID_TRANSITION'});
});
