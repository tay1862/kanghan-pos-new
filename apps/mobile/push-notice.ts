import { Failure } from './api';
import type { Client } from './api';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function pushNoticeId(data:unknown){
  if(!data||typeof data!=='object')return undefined;
  const id=(data as {noticeId?:unknown}).noticeId;
  return typeof id==='string'&&uuid.test(id)?id:undefined;
}
export function validProjectId(value:string|undefined){return value&&uuid.test(value)?value:undefined;}

export async function resolvePushNotice(api:Pick<Client,'read'>,data:unknown,activeLocation:string,locations:string[],userId:string,current:()=>boolean){
  const id=pushNoticeId(data);
  if(!id)return;
  const authorized=[...new Set(locations)];
  const candidates=authorized.includes(activeLocation)?[activeLocation,...authorized.filter(x=>x!==activeLocation)]:authorized;
  for(const loc of candidates.slice(0,8)){
    if(!current())return;
    try{
      const detail:{id:string}=await api.read<{id:string}>(`/notifications/${id}`,'GET',{loc,userId});
      if(!current())return;
      if(detail.id===id)return {id,loc};
    }catch(e){
      if(!(e instanceof Failure)||!['FORBIDDEN','NOT_FOUND'].includes(e.code))return;
    }
  }
  return undefined;
}
