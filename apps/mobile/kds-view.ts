import type { Unit } from './api';

type Item={id:string;name:string;note:string;units:Unit[]};
type Batch={id:string;ticketId:string;ticketNo:number;position:string;submittedAt:string;items:Item[]};

export function groupKds(rows:readonly Unit[]):Batch[]{
  const batches=new Map<string,Batch>();
  for(const unit of rows){
    const id=JSON.stringify([unit.ticketId,unit.batchId]);
    let batch=batches.get(id);
    if(!batch){
      batch={id,ticketId:unit.ticketId,ticketNo:unit.ticketNo,position:unit.position,submittedAt:unit.submittedAt,items:[]};
      batches.set(id,batch);
    }
    const item=batch.items.find(x=>x.id===unit.itemId);
    if(item)item.units.push(unit);
    else batch.items.push({id:unit.itemId,name:unit.name,note:unit.note,units:[unit]});
  }
  for(const batch of batches.values())for(const item of batch.items)item.units.sort((a,b)=>a.ordinal-b.ordinal);
  return [...batches.values()];
}

export function unitElapsed(unit:Pick<Unit,'status'|'submittedAt'|'startedAt'>,at:number){
  if(!['PENDING','PREPARING'].includes(unit.status))return undefined;
  const parsed=Date.parse(unit.status==='PREPARING'?unit.startedAt??unit.submittedAt:unit.submittedAt);
  if(!Number.isFinite(parsed)||!Number.isFinite(at))return undefined;
  const seconds=Math.max(0,Math.floor((at-parsed)/1000));
  return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
}
