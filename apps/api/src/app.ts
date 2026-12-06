import { healthResponse } from '@kanghan/contracts';
import { Hono } from 'hono';

const app = new Hono();
app.get('/health', c => c.json(healthResponse.parse({
  service: 'kanghan-pos', status: 'ok', release: 'foundation'
})));
app.notFound(c => c.json({ error: { code: 'not_found' } }, 404));
export default app;
