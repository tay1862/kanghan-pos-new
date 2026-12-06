import { expect,test } from 'bun:test';
import { createClient } from './api';
import type { Client } from './api';
import { createRealtime } from './realtime';

const grant={protocol:'kanghan.realtime.v1',grant:'a'.repeat(64),expiresAt:Date.now()+30000};
const flush=async()=>{await Promise.resolve();await Promise.resolve();};
const address='wss://qa.example.test/api/v1/realtime';
test('socket endpoint stays at the fixed HTTPS API origin without a query credential',()=>{
  const client=createClient('https://qa.example.test',{
    getItemAsync:async()=>null,setItemAsync:async()=>{},deleteItemAsync:async()=>{},
  });
  expect(client.realtimeAddress()).toBe(address);
});
test('socket grants are scoped and only a strict refresh hint triggers REST replay',async()=>{
  const reads:unknown[][]=[],opens:unknown[][]=[];
  let replay=0,closes=0;
  type Connection=Pick<WebSocket,'onopen'|'onmessage'|'onclose'|'onerror'|'close'>;
  const ws:Connection={onopen:null,onmessage:null,onclose:null,onerror:null,close:()=>{closes++;}};
  const api:Pick<Client,'read'|'realtimeAddress'>={
    read:async<T>(...args:unknown[])=>{reads.push(args);return grant as T;},
    realtimeAddress:()=>address,
  };
  const realtime=createRealtime(api,'restaurant','actor',()=>{replay++;},(...args)=>{opens.push(args);return ws;});
  try{
    realtime.foreground(true);await flush();
    expect(reads).toEqual([['/realtime/grant','POST',{loc:'restaurant',userId:'actor'}]]);
    expect(opens).toEqual([[address,[grant.protocol,`grant.${grant.grant}`]]]);
    const openHandler=ws.onopen;
    openHandler?.call(ws as WebSocket,new Event('open'));
    const message=ws.onmessage;
    message?.call(ws as WebSocket,new MessageEvent('message',{data:'{"type":"refresh","payload":"never trust"}'}));
    message?.call(ws as WebSocket,new MessageEvent('message',{data:'{"type":"refresh"}'}));
    expect(replay).toBe(2);
    message?.call(ws as WebSocket,new MessageEvent('message',{data:'{"type":"revoked"}'}));
    expect(closes).toBe(1);
    expect(replay).toBe(3);
    realtime.foreground(false);
    realtime.foreground(true);
    await flush();
    expect(reads).toHaveLength(1);
    message?.call(ws as WebSocket,new MessageEvent('message',{data:'{"type":"refresh"}'}));
    expect(replay).toBe(3);
  }finally{realtime.dispose();}
});
test('a grant returned after sign-out or location change never opens a stale socket',async()=>{
  let resolve:(value:unknown)=>void=()=>{};
  const response=new Promise(r=>{resolve=r;});
  let opens=0;
  const realtime=createRealtime({
    read:async<T>()=>(await response) as T,realtimeAddress:()=>address,
  },'restaurant','actor',()=>{},()=>{opens++;throw new Error('stale');});
  realtime.foreground(true);
  realtime.dispose();
  resolve(grant);
  await flush();
  expect(opens).toBe(0);
});
