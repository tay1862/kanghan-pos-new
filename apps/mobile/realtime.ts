import { Failure } from './api';
import type { Client } from './api';

const protocol='kanghan.realtime.v1';
type Socket=Pick<WebSocket,'onopen'|'onmessage'|'onclose'|'onerror'|'close'>;
type Open=(url:string,protocols:string[])=>Socket;
type Grant={protocol:string;grant:string;expiresAt:number};

export function createRealtime(api:Pick<Client,'read'|'realtimeAddress'>,locationId:string,userId:string,
  changed:()=>void,open:Open=(url,protocols)=>new WebSocket(url,protocols)){
  let active=false,closed=false,authorized=true,generation=0,backoff=1000;
  let socket:Socket|undefined;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const cancel=()=>{if(timer!==undefined){clearTimeout(timer);timer=undefined;}};
  function disconnect(){
    cancel();
    const old=socket;socket=undefined;
    if(old){
      old.onopen=null;old.onmessage=null;old.onclose=null;old.onerror=null;
      try{old.close();}catch{/* already closed */}
    }
  }
  function revoke(){authorized=false;disconnect();changed();}
  const current=(id:number)=>active&&!closed&&authorized&&generation===id;
  function retry(id:number){
    if(!current(id))return;
    disconnect();
    const next=++generation;
    const delay=backoff+Math.floor(Math.random()*250);
    backoff=Math.min(backoff*2,60000);
    timer=setTimeout(()=>{timer=undefined;void connect(next);},delay);
  }
  async function connect(id:number){
    if(!current(id))return;
    try{
      const grant=await api.read<Grant>('/realtime/grant','POST',{loc:locationId,userId});
      if(!current(id))return;
      if(grant.protocol!==protocol||!/^[a-f0-9]{64}$/.test(grant.grant)||!Number.isSafeInteger(grant.expiresAt)){
        retry(id);return;
      }
      const ws=open(api.realtimeAddress(),[protocol,`grant.${grant.grant}`]);
      socket=ws;
      timer=setTimeout(()=>retry(id),12000);
      ws.onopen=()=>{
        if(!current(id)||socket!==ws)return;
        cancel();backoff=1000;
        // Always replay from the local cursor, including commits before upgrade.
        changed();
      };
      ws.onmessage=event=>{
        if(!current(id)||socket!==ws)return;
        if(event.data==='{"type":"refresh"}')changed();
        else if(event.data==='{"type":"revoked"}')revoke();
      };
      ws.onclose=event=>{if(socket===ws){if(event.code===4003)revoke();else retry(id);}};
      ws.onerror=()=>{if(socket===ws)retry(id);};
    }catch(error){
      if(!current(id))return;
      if(error instanceof Failure&&['UNAUTHENTICATED','FORBIDDEN','SCOPE_CHANGED'].includes(error.code)){
        revoke();
      }else retry(id);
    }
  }
  return {
    foreground(value:boolean){
      if(closed||active===value)return;
      active=value;
      const id=++generation;
      if(value){backoff=1000;void connect(id);}
      else disconnect();
    },
    dispose(){closed=true;generation++;disconnect();},
  };
}
