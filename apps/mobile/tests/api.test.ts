import { expect, test } from 'bun:test';
import { createApi, httpsOrigin, storeKey } from '../src/api';
const origin = 'https://shop.example.test';
const token = 'id.signature%3D';
test('canonical HTTPS origin only, no path, userinfo, queries, redirects or key collisions', () => {
  for (const bad of [
    '',
    'http://localhost',
    'https://foo:0',
    'https://user@host',
    'https://shop.test/..',
    `${origin}?`,
    `${origin}#`,
    `${origin}\\example.test`,
    `${origin}/api`,
    ` ${origin}`,
    `${origin}\n`,
  ]) {
    expect(() => httpsOrigin(bad)).toThrow();
  }
  expect(httpsOrigin('HTTPS://SHOP.example.test:443/')).toBe(origin);
  expect(storeKey(origin)).toMatch(/^[a-z0-9.-]+$/);
  expect(storeKey(`${origin}:8443`)).not.toBe(storeKey(origin));
});
test('requests have fixed paths, correct origin and narrowly scoped credentials', async () => {
  const requests: { url: string; init: RequestInit }[] = [];
  const api = createApi(origin, async (url, init) => {
    requests.push({ url, init });
    return Response.json({ data: { ok: true } }, { headers: { 'set-auth-token': token } });
  });
  await expect(api.login('  user  ', ' with spaces ')).resolves.toBe(token);
  await expect(api.me(token)).rejects.toMatchObject({ code: 'protocol' });
  await expect(
    api.snapshot(token, { locationId: 'a', role: 'PRODUCTION', locationName: 'x' }),
  ).rejects.toMatchObject({ code: 'protocol' });
  await api.logout(token);
  const [login, me, scope, logout] = requests;
  for (const r of requests) {
    expect(r.init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store' });
    expect(r.url).toStartWith(`${origin}/api/v1/`);
    expect(r.url).not.toContain(token);
    expect(new Headers(r.init.headers).get('X-Kanghan-Client')).toBe('mobile');
  }
  expect(login.url).toEndWith('/auth/sign-in/username');
  expect(JSON.parse(String(login.init.body))).toEqual({ username: 'user', password: ' with spaces ' });
  expect(new Headers(login.init.headers).get('authorization')).toBeNull();
  expect(new Headers(me.init.headers).get('X-Location-Id')).toBeNull();
  expect(scope.init.headers).toMatchObject({ 'X-Location-Id': 'a', 'X-Kanghan-Role': 'PRODUCTION' });
  expect(logout.init.headers).toMatchObject({ Origin: origin, Authorization: `Bearer ${token}` });
});
test('ignore unsigned JSON credential, mismatched URL or malformed payload and redact errors', async () => {
  for (const reply of [
    Response.json({ token, data: { ok: true } }),
    Response.json({ data: { ok: true } }, { headers: { 'set-auth-token': 'unsigned' } }),
    Response.json({ message: 'sensitive', data: { ok: false } }, { headers: { 'set-auth-token': token } }),
    { ...Response.json({}), status: 200, url: 'https://another.test' },
    new Response('private'),
  ]) {
    const api = createApi(origin, async () => reply as Response);
    await expect(api.login('user', 'private')).rejects.toMatchObject({ message: 'protocol' });
  }
});
test('network timeouts abort and server errors remain generic', async () => {
  const api = createApi(
    origin,
    (_, init) =>
      new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('private')));
      }),
    5,
  );
  await expect(api.me(token)).rejects.toMatchObject({ message: 'offline' });
  for (const [status, code] of [
    [401, 'invalid'],
    [403, 'denied'],
    [429, 'limited'],
    [503, 'offline'],
  ] as const) {
    const client = createApi(origin, async () => new Response('private', { status }));
    await expect(client.login('user', 'test')).rejects.toMatchObject({ message: code });
    await expect(client.me(token)).rejects.toMatchObject({ message: status === 401 ? 'expired' : code });
  }
});
