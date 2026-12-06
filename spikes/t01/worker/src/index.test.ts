import { expect, test } from 'bun:test';
import { app } from './index';

test('health labels the fixture and needs no account or database', async () => {
  const response = await app.request('/health');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok', scope: 'T01-local' });
});
test('spike exposes no sign-up or payment route', async () => {
  for (const route of ['/api/auth/sign-up/email','/api/payments']) {
    expect((await app.request(route, { method:'POST' })).status).toBe(404);
  }
});
