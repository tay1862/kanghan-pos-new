export type Role='OWNER'|'STAFF'|'PRODUCTION';
export type Identity={
  userId:string;
  displayName?:string;
  roles:{locationId:string;locationName:string;role:Role}[];
  stations:{locationId:string;stationId:string;stationName:string}[];
};
export type Ticket={id:string;ticketNo:number;position:string;status:string;version:number};
export type TicketSummary=Ticket&{guestCount:number|null;createdAt:string;readyCount:number;itemSubtotalLak:number};
export type Detail=Ticket&{guestCount:number|null;note:string;itemSubtotalLak:number;portions:{unitId:string;itemId:string;version:number;name:string;ordinal:number;status:string;batchId:string;stationName:string;submittedAt:string}[]};
export type Catalog={catalogVersion:number;products:{id:string;name:string;priceLak:number;available:number;stationName?:string|null}[]};
export type Unit={id:string;ticketId:string;ticketNo:number;batchId:string;itemId:string;ordinal:number;submittedAt:string;
  startedAt:string|null;finishedAt:string|null;position:string;name:string;status:string;version:number;note:string};
export class Failure extends Error{
  constructor(readonly code:string){super(code);}
}
export function apiOrigin(raw:string|undefined){
  if(!raw) return undefined;
  try{
    const url=new URL(raw);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/') return undefined;
    return url.origin;
  }catch{return undefined;}
}
type Storage={
  getItemAsync(key:string):Promise<string|null>;
  setItemAsync(key:string,value:string):Promise<void>;
  deleteItemAsync(key:string):Promise<void>;
};
type Payload={body?:object;loc?:string;key?:string;userId?:string;query?:Record<string,string|number|undefined>};
const signed=(session:string|null)=>session!==null && session.length<512 && /^[-a-z0-9_%+/=]+\.[-a-z0-9_%+/=]+$/i.test(session);
export function createClient(origin:string,store:Storage,fetcher=fetch){
  if(apiOrigin(origin)!==origin) throw new Failure('INVALID_ORIGIN');
  const slot=`kanghan.session.${Array.from(origin,x=>x.charCodeAt(0).toString(16).padStart(2,'0')).join('')}`;
  let token:string|null=null;
  let actor:string|null=null;
  let sessionEpoch=0;
  const send=async (path:string,method:string,args:Payload={},bearer=token)=>{
    if(!/^\/[a-z0-9/_-]+(?:\?[a-zA-Z0-9=&_-]+)?$/i.test(path)) throw new Failure('INVALID_PATH');
    const {body,key,loc,query}=args;
    if(query && path.includes('?')) throw new Failure('INVALID_PATH');
    const params=Object.entries(query??{}).filter(([,value])=>value!==undefined)
      .map(([key,value])=>`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`).join('&');
    const abort=new AbortController();
    const timer=setTimeout(()=>abort.abort(),12_000);
    try{
      return await fetcher(`${origin}/api/v1${path}${params?`?${params}`:''}`,{method,credentials:'omit',redirect:'error',signal:abort.signal,
        headers:{Origin:origin,Accept:'application/json',...(bearer?{Authorization:`Bearer ${bearer}`}:{}),
          ...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{}),...(loc?{'X-Location-Id':loc}:{})},
        ...(body?{body:JSON.stringify(body)}:{}),});
    }catch{throw new Failure('NETWORK');}
    finally{clearTimeout(timer);}
  };
  const clear=async()=>{sessionEpoch++;token=null;actor=null;await store.deleteItemAsync(slot);};
  const read=async <T>(path:string,method='GET',args:Payload={}):Promise<T>=>{
    if(!token) throw new Failure('UNAUTHENTICATED');
    if(args.userId && actor!==args.userId) throw new Failure('SCOPE_CHANGED');
    const sessionAtDispatch=sessionEpoch;
    const res=await send(path,method,args);
    if(sessionAtDispatch!==sessionEpoch) throw new Failure('SCOPE_CHANGED');
    const result=await res.json().catch(()=>null) as {data?:T;error?:{code?:string}}|null;
    if(sessionAtDispatch!==sessionEpoch) throw new Failure('SCOPE_CHANGED');
    if(!res.ok){
      if(res.status===401){await clear();throw new Failure('UNAUTHENTICATED');}
      throw new Failure(result?.error?.code??'UNAVAILABLE');
    }
    if(result?.data===undefined) throw new Failure('UNAVAILABLE');
    return result.data;
  };
  return {
    read,
    realtimeAddress:()=>`wss://${new URL(origin).host}/api/v1/realtime`,
    async restore(){
      const saved=await store.getItemAsync(slot);
      if(!signed(saved)) return null;
      sessionEpoch++;token=saved;actor=null;
      const me=await read<Identity>('/me');
      actor=me.userId;
      return me;
    },
    async login(username:string,password:string){
      const res=await send('/auth/sign-in/username','POST',{body:{username,password}},null);
      if(!res.ok) throw new Failure(res.status===429?'RATE_LIMIT':res.status>=500?'UNAVAILABLE':'BAD_LOGIN');
      const session=res.headers.get('set-auth-token');
      if(!session || !signed(session)) throw new Failure('UNAVAILABLE');
      sessionEpoch++;token=session;actor=null;
      try{
        const me=await read<Identity>('/me');
        if(!me.roles.length) throw new Failure('FORBIDDEN');
        await store.setItemAsync(slot,session);
        actor=me.userId;
        return me;
      }catch(e){
        try{if(token) await send('/auth/sign-out','POST');}catch{/* local clear takes priority */}
        await clear();
        throw e;
      }
    },
    async logout(){
      const previous=token;
      // Quarantine pending sends immediately even if the server cannot be reached.
      const local=clear();
      const remote=previous?send('/auth/sign-out','POST',{},previous).then(result=>result.ok,()=>false):Promise.resolve(true);
      const [deleted,server]=await Promise.allSettled([local,remote]);
      if(deleted.status==='rejected')throw new Failure('LOCAL_SIGNOUT_FAILED');
      return server.status==='fulfilled'&&server.value;
    },
  };
}
export type Client=ReturnType<typeof createClient>;
