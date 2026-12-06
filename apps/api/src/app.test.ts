import { expect, test } from 'bun:test';
import { healthResponse } from '@kanghan/contracts';
import { app } from './app';
test('health follows the shared contract', async () => {
  const response = await app.request('/health');
  expect(response.status).toBe(200);
  expect(healthResponse.parse(await response.json()).release).toBe('foundation');
});
test('unconfigured API rejects business mutations', async () => {
  const response = await app.request('/api/v1/tickets', { method: 'POST' });
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: { code: 'DEPENDENCY_UNAVAILABLE' } });
});
