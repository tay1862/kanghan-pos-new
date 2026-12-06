import { expect,test } from 'bun:test';
import { app } from './app';
import { stagingSmoke } from './staging-smoke';

const stage='https://kanghan-api-staging.synthetic-account.workers.dev';
test('never fetches when the endpoint is unapproved, not staging, or uses a path',async()=>{
  const never=async()=>{throw new Error('unexpected fetch');};
  const prod=stage.replace('-staging','-live');
  expect(await stagingSmoke(stage,undefined,never)).toEqual(['ORIGIN_NOT_APPROVED']);
  expect(await stagingSmoke(prod,prod,never)).toEqual(['ORIGIN_NOT_APPROVED']);
  const withPath=`${stage}/abc`;
  expect(await stagingSmoke(withPath,withPath,never)).toEqual(['ORIGIN_NOT_APPROVED']);
});

test('real unbound application returns healthy liveness but still fails auth readiness',async()=>{
  const local=async(url:string,init:RequestInit)=>app.fetch(new Request(url,init),{});
  expect(await stagingSmoke(stage,stage,local)).toEqual(['AUTH_DEPENDENCY_UNAVAILABLE']);
});

test('only checks health and anonymous access without cookies, redirects, or mutations',async()=>{
  const paths:string[]=[];
  const request=async(url:string,init:RequestInit)=>{
    expect(init.method).toBe('GET');expect(init.credentials).toBe('omit');expect(init.redirect).toBe('error');
    expect(new Headers(init.headers).has('authorization')).toBe(false);
    const path=new URL(url).pathname;paths.push(path);
    return path==='/health'?
      Response.json({service:'kanghan-pos',status:'ok',release:'foundation'}):
      Response.json({error:{code:'UNAUTHENTICATED'}},{status:401,headers:{'cache-control':'no-store'}});
  };
  expect(await stagingSmoke(stage,stage,request)).toEqual([]);
  expect(paths).toEqual(['/health','/api/v1/me']);
  expect(await stagingSmoke(stage,stage,async()=>new Response(null,{status:302}))).toEqual(['NETWORK_OR_REDIRECT']);
  expect(await stagingSmoke(stage,stage,async()=>Response.json({public:true}))).toEqual(['HEALTH_NOT_READY','ANONYMOUS_ACCESS_NOT_DENIED']);
});
