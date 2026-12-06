import { expect, test } from 'bun:test';
import { apiOrigin,createClient } from './api';
import type { Identity } from './api';

const origin='https://kanghan.example.test';
const me:Identity={userId:'qa-user',roles:[{locationId:'branch',locationName:'QA',role:'STAFF'}],stations:[]};
test('only accepts a fixed, bare HTTPS API origin',()=>{
  expect(apiOrigin(origin)).toBe(origin);
  for (const invalid of ['http://other.example.test','https://u:p@kanghan.example.test','https://kanghan.example.test/path','https://kanghan.example.test/#hash',undefined]) {
    expect(apiOrigin(invalid)).toBeUndefined();
  }
});
test('saves only a signed credential, scopes requests and clears after revocation',async()=>{
  const values=new Map<string,string>();
  const storage={
    getItemAsync:async (key:string)=>values.get(key)??null,
    setItemAsync:async (key:string,value:string)=>{values.set(key,value);},
    deleteItemAsync:async (key:string)=>{values.delete(key);},
  };
  const seen:{path:string;headers:Headers;body:RequestInit['body']}[]=[];
  let revoked=false;
  const fetcher=(async (path:string,init:RequestInit)=>{
    expect(path.startsWith(`${origin}/api/v1/`)).toBe(true);
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    const headers=new Headers(init.headers);
    seen.push({path,headers,body:init.body});
    if(path.endsWith('/sign-in/username')) return Response.json({success:true},{headers:{'set-auth-token':'session.signature=/+'}});
    if(revoked) return Response.json({error:{code:'UNAUTHENTICATED'}},{status:401});
    return Response.json({data:me});
  }) as typeof fetch;
  const api=createClient(origin,storage,fetcher);
  expect(await api.restore()).toBeNull();
  expect(await api.login('staff','fixture-secret')).toEqual(me);
  expect([...values.values()]).toEqual(['session.signature=/+']);
  expect(seen[0].headers.get('Authorization')).toBeNull();
  expect(JSON.parse(String(seen[0].body)).username).toBe('staff');
  expect(seen[1].headers.get('Authorization')).toBe('Bearer session.signature=/+');
  expect(seen[1].headers.get('Origin')).toBe(origin);
  await api.read<Identity>('/tickets','GET',{loc:'branch'});
  expect(seen.at(-1)?.headers.get('X-Location-Id')).toBe('branch');
  await api.read('/products','GET',{loc:'branch',query:{search:'ເຂົ້າ & tea',limit:24,after:undefined}});
  expect(new URL(seen.at(-1)?.path??'').searchParams.get('search')).toBe('ເຂົ້າ & tea');
  expect(new URL(seen.at(-1)?.path??'').searchParams.get('limit')).toBe('24');
  expect(new URL(seen.at(-1)?.path??'').searchParams.has('after')).toBe(false);
  await expect(api.read('/../untrusted')).rejects.toHaveProperty('code','INVALID_PATH');
  revoked=true;
  await expect(api.read('/me')).rejects.toHaveProperty('code','UNAUTHENTICATED');
  expect(values.size).toBe(0);
});

test('logout fences old response bodies and revokes the old bearer, not the next account',async()=>{
  const values=new Map<string,string>();
  const storage={
    getItemAsync:async (k:string)=>values.get(k)??null,
    setItemAsync:async (k:string,v:string)=>{values.set(k,v);},
    deleteItemAsync:async (k:string)=>{values.delete(k);},
  };
  let signIns=0;
  let releaseOld=(response:Response)=>response;
  const body=new Promise<Response>(resolve=>{releaseOld=response=>{resolve(response);return response;};});
  let notifyBody=()=>{};
  const reading=new Promise<void>(resolve=>{notifyBody=resolve;});
  const fetcher=(async (path:string,options:RequestInit)=>{
    const auth=new Headers(options.headers).get('authorization');
    if(path.endsWith('/sign-in/username'))return Response.json({}, {headers:{'set-auth-token':`account${++signIns}.signature`}});
    if(path.endsWith('/sign-out')){
      expect(auth).toBe('Bearer account1.signature');
      return Response.json({success:true});
    }
    if(path.endsWith('/tickets')){
      const response=new Response(null,{status:401});
      response.json=async()=>{notifyBody();return (await body).json();};
      return response;
    }
    return Response.json({data:{...me,userId:auth?.includes('account2')?'second':'first'}});
  }) as typeof fetch;
  const api=createClient(origin,storage,fetcher);
  await api.login('first','fixture');
  const delayed=api.read('/tickets','GET',{userId:'first'}).catch(e=>e);
  await reading;
  expect(await api.logout()).toBe(true);
  await api.login('second','fixture');
  releaseOld(Response.json({error:{code:'UNAUTHENTICATED'}}));
  expect(await delayed).toHaveProperty('code','SCOPE_CHANGED');
  expect([...values.values()]).toEqual(['account2.signature']);
  expect(await api.read('/me','GET',{userId:'second'})).toMatchObject({userId:'second'});
});

test('a SecureStore cleanup failure does not suppress server revocation of the old session',async()=>{
  let revoked=0;
  const fetcher=(async (path:string,options:RequestInit)=>{
    if(path.endsWith('/sign-in/username'))return Response.json({}, {headers:{'set-auth-token':'qa-session.signature'}});
    if(path.endsWith('/sign-out')){
      expect(new Headers(options.headers).get('authorization')).toBe('Bearer qa-session.signature');
      revoked++;return Response.json({success:true});
    }
    return Response.json({data:me});
  }) as typeof fetch;
  const api=createClient(origin,{
    getItemAsync:async()=>null,setItemAsync:async()=>{},deleteItemAsync:async()=>{throw new Error('QA storage unavailable');},
  },fetcher);
  await api.login('staff','fixture');
  await expect(api.logout()).rejects.toHaveProperty('code','LOCAL_SIGNOUT_FAILED');
  expect(revoked).toBe(1);
  await expect(api.read('/me')).rejects.toHaveProperty('code','UNAUTHENTICATED');
});
