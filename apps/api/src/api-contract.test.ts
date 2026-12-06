import { expect,test } from 'bun:test';
import { app } from './app';
import { generateContract } from './api-contract';

test('OpenAPI inventory exactly covers current implemented routes and does not advertise gated finance',()=>{
  const spec=generateContract(app.routes);
  const actual=app.routes.filter(r=>['GET','POST','PATCH','DELETE'].includes(r.method)&&
    (r.path==='/health'||r.path.startsWith('/api/v1/')));
  const count=Object.values(spec.paths).flatMap(b=>Object.values(b)).length;
  expect(count).toBe(new Set(actual.map(x=>`${x.method} ${x.path}`)).size);
  expect(spec.paths['/api/v1/bills/{id}/payments']).toBeUndefined();
  expect(spec.paths['/api/v1/tickets/{id}/checkout']).toBeUndefined();
  expect(spec.paths['/api/v1/staff'].post['x-role-allowlist']).toEqual(['OWNER']);
  const order=spec.paths['/api/v1/tickets/{id}/orders'].post;
  expect(order['x-role-allowlist']).toEqual(['OWNER','STAFF']);
  expect(order.parameters.map(p=>p.name)).toEqual(['id','X-Location-Id','Origin','Idempotency-Key']);
  expect(spec.paths['/api/v1/realtime'].get.security).toEqual([{realtimeGrant:[]}]);
  expect(spec.paths['/api/v1/realtime'].get.responses['101']).toBeDefined();
  expect(spec.paths['/api/v1/me'].get.parameters).toEqual([]);
});
test('contract catches added or removed routes rather than dropping them silently',()=>{
  expect(()=>generateContract([...app.routes,{method:'GET',path:'/api/v1/qa-unreviewed'}])).toThrow('missing from contract');
  expect(()=>generateContract(app.routes.filter(x=>x.path!=='/api/v1/me'))).toThrow('Stale contract');
});
