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
