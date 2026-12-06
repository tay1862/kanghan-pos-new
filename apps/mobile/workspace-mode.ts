import type { Identity,Role } from './api';
export type WorkspacePane='tickets'|'catalog'|'production'|'ownerCatalog';
const order:Role[]=['OWNER','STAFF','PRODUCTION'];

export function modesFor(me:Identity,location:string){
  const roles=new Set(me.roles.filter(x=>x.locationId===location).map(x=>x.role));
  return order.filter(role=>roles.has(role));
}
export function modeFor(me:Identity,location:string,preferred?:Role){
  const modes=modesFor(me,location);
  return preferred&&modes.includes(preferred)?preferred:modes[0];
}
export function openingPane(role:Role|undefined):WorkspacePane{return role==='PRODUCTION'?'production':'tickets';}
export function modePanes(role:Role|undefined,hasStations:boolean):readonly WorkspacePane[]{
  if(role==='OWNER')return hasStations?['tickets','catalog','ownerCatalog','production']:['tickets','catalog','ownerCatalog'];
  if(role==='STAFF')return ['tickets','catalog'];
  return role==='PRODUCTION'?['production']:[];
}
