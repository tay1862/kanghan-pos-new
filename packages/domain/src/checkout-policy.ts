import { allows } from './access';
import type { Membership } from './access';

type State='OPEN'|'BILL_REQUESTED'|'CHECKOUT'|'CLOSED'|'MERGED'|'CANCELLED';
type Snapshot={
  locationId:string;ticketId:string;version:number;state:State;
  settlement:{verified:boolean;dueLak:number};
  production:{pendingCount:number;revision:string};
};
type Actor={id:string;memberships:readonly Membership[]};
/** This is a server-validated warning acknowledgement, not a raw client boolean. */
type ConfirmedWarning={
  actorId:string;locationId:string;ticketId:string;ticketVersion:number;productionRevision:string;
};
type Request={
  action:'LOCK'|'REOPEN'|'CLOSE';expectedVersion:number;
  confirmedWarning?:ConfirmedWarning;
};
type ErrorCode='FORBIDDEN'|'STALE_TICKET'|'INVALID_TRANSITION'|'REOPEN_REQUIRES_LEDGER_REVIEW'|'NOT_FULLY_SETTLED'|'INVALID_PRODUCTION_SNAPSHOT'|'CONFIRM_PENDING_PRODUCTION';
type Decision={ok:false;code:ErrorCode;pending?:number}|
  {ok:true;next:'CHECKOUT'|'OPEN'|'CLOSED';acknowledgedPending:number};

/**
 * D20 only. Use server-side membership, current ticket, ledger and production data.
 * A real write must recheck this entire snapshot atomically, preserve kitchen work, and audit an acknowledged warning.
 * This helper does not lock a database, change tender/receipt records or implement a checkout endpoint.
 */
export function checkoutDecision(actor:Actor,current:Snapshot,request:Request):Decision{
  if(!allows(actor.memberships,'MANAGE_CHECKOUT',{locationId:current.locationId}))
    return {ok:false,code:'FORBIDDEN'};
  if(!Number.isSafeInteger(current.version)||current.version<1||current.version!==request.expectedVersion)
    return {ok:false,code:'STALE_TICKET'};
  if(request.action==='LOCK'){
    return current.state==='OPEN'||current.state==='BILL_REQUESTED'?
      {ok:true,next:'CHECKOUT',acknowledgedPending:0}:{ok:false,code:'INVALID_TRANSITION'};
  }
  if(current.state!=='CHECKOUT')return {ok:false,code:'INVALID_TRANSITION'};
  if(request.action==='REOPEN'){
    const due=current.settlement.dueLak;
    // Partial/unpaid ticket only. Assigning new orders once everything is already paid needs a separate policy.
    return current.settlement.verified&&Number.isSafeInteger(due)&&due>0?
      {ok:true,next:'OPEN',acknowledgedPending:0}:{ok:false,code:'REOPEN_REQUIRES_LEDGER_REVIEW'};
  }
  if(!current.settlement.verified||current.settlement.dueLak!==0)return {ok:false,code:'NOT_FULLY_SETTLED'};
  const pending=current.production.pendingCount;
  if(!Number.isSafeInteger(pending)||pending<0||!current.production.revision)
    return {ok:false,code:'INVALID_PRODUCTION_SNAPSHOT'};
  if(pending===0)return {ok:true,next:'CLOSED',acknowledgedPending:0};
  const warning=request.confirmedWarning;
  if(!warning||warning.actorId!==actor.id||warning.locationId!==current.locationId||warning.ticketId!==current.ticketId||
    warning.ticketVersion!==current.version||warning.productionRevision!==current.production.revision)
    return {ok:false,code:'CONFIRM_PENDING_PRODUCTION',pending};
  return {ok:true,next:'CLOSED',acknowledgedPending:pending};
}
