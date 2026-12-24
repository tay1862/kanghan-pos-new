import { healthResponse } from '@kanghan/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { registerAdministration } from './admin/routes';
import { authHandler, authHeaders, currentUser } from './auth/routes';
import { authFor } from './auth/config';
import { registerBilling } from './billing/routes';
import { registerProductEdits } from './catalog/price';
import { registerMenu } from './catalog/read';
import { ApiError, readReceipt, statement } from './commands';
import { type Env, err, json, uuid } from './http';
import { registerMergeRoute } from './merge';
import { registerPushDevices } from './notifications/push-devices';
import { registerRealtimeGrant, registerRealtimeUpgrade, wakeRealtime } from './notifications/realtime';
import { registerSyncRoutes } from './notifications/sync';
import { registerPayments } from './payments/routes';
import { registerProduction } from './production/routes';
import { submitOrder } from './submit-order';
import { registerDayClose } from './tickets/day-close';
import { registerTicketReads } from './tickets/read';
import { registerTicketWrites } from './tickets/write';

const app = new Hono<Env>();
app.use('*',async(c,next)=>{
  c.set('requestId',crypto.randomUUID()); c.header('X-Request-Id',c.get('requestId'));
  await next();
});
app.get('/health', c => c.json(healthResponse.parse({
  service: 'kanghan-pos', status: 'ok', release: 'foundation'
})));
app.use('/api/v1/*',async(c,next)=>{
  c.header('Cache-Control','no-store');
  await next();
});
app.use('/api/v1/*',bodyLimit({maxSize:65536,onError:c=>c.json({error:{code:'BODY_TOO_LARGE'}},413)}));
app.post("/api/v1/auth/sign-in/username",authHandler);
app.post('/api/v1/auth/sign-out',authHandler);
app.all('/api/v1/auth/*',c=>err(c,new ApiError('NOT_FOUND',404)));

registerRealtimeUpgrade(app);
app.use('/api/v1/*',async(c,next)=>{
  const auth=authFor(c.env);
  if(!auth || !c.env.DB) throw new ApiError('DEPENDENCY_UNAVAILABLE',503);
  if(c.req.method!=='GET' && c.req.header('origin')!==new URL(c.env.BETTER_AUTH_URL as string).origin) throw new ApiError('FORBIDDEN',403);
  const session=await auth.api.getSession({headers:authHeaders(c)});
  if(!session) throw new ApiError('UNAUTHENTICATED',401);
  if(c.req.header('X-Kanghan-Client')==='web' && c.req.header('X-Kanghan-Session')!==session.session.id)
    throw new ApiError('UNAUTHENTICATED',401);
  c.set('db',c.env.DB); c.set('actor',session.user.id); c.set('session',session.session.id);
  if(c.req.path!=='/api/v1/me'){
    const id=c.req.header('X-Location-Id');
    if(!id || id.length>80) throw new ApiError('LOCATION_REQUIRED',400);
    const rows=await statement(c.env.DB,`SELECT r.role,l.timezone FROM active_roles r
      JOIN business_locations l ON l.id=r.location_id WHERE r.user_id=? AND r.location_id=?`,session.user.id,id).all<{role:string;timezone:string}>();
    if(!rows.results.length) throw new ApiError('FORBIDDEN',403);
    const requestedRole=c.req.header('X-Kanghan-Role');
    const roles=rows.results.map(r=>r.role);
    if(requestedRole!==undefined && !roles.includes(requestedRole))throw new ApiError('FORBIDDEN',403);
    c.set('location',id); c.set('timezone',rows.results[0].timezone); c.set('roles',requestedRole?[requestedRole]:roles);
  }
  await next();
  const location = c.get('location');
  if (c.env.REALTIME && location && c.res.ok && c.req.method !== 'GET'
      && !c.req.path.endsWith('/preview') && !c.req.path.startsWith('/api/v1/realtime/') && !c.req.path.startsWith('/api/v1/devices')) {
    // A socket hint is optional. A missed wake is recovered by the Durable Object alarm and HTTP replay.
    const wake = wakeRealtime(c.env.REALTIME, location).catch(() => {});
    try { c.executionCtx.waitUntil(wake); } catch { await wake; }
  }
});
registerSyncRoutes(app);
registerRealtimeGrant(app);
registerPushDevices(app);
app.get('/api/v1/me',currentUser);
app.get('/api/v1/commands/:key',async c=>{
  const key=uuid.safeParse(c.req.param('key'));
  if (!key.success) throw new ApiError('INVALID_INPUT',400);
  const row = await readReceipt(
    { db: c.get('db'), location: c.get('location'), actor: c.get('actor'), key: key.data.toLowerCase() },
    true,
    c.get('roles').includes('OWNER'),
  );
  if(!row) throw new ApiError('NOT_FOUND',404);
  return json(c,{state:'COMMITTED',result:JSON.parse(row.result_json) as unknown});
});
registerMenu(app);
registerAdministration(app);
registerProductEdits(app);
registerTicketReads(app);
registerDayClose(app);
registerBilling(app);
registerPayments(app);
app.post('/api/v1/tickets/:id/orders', submitOrder);
registerTicketWrites(app);
registerProduction(app);
registerMergeRoute(app);
app.notFound(c=>err(c,new ApiError('NOT_FOUND',404)));
app.onError((e,c)=>err(c,e instanceof ApiError?e:new ApiError('DEPENDENCY_UNAVAILABLE',503)));
export default app;
