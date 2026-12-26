import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const app = new URL('../../../../apps/api/', import.meta.url);

export async function loopbackTls(dir) {
  const files = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', files[0], '-out', files[1],
  ], { stdio: 'ignore' });
  const [key, cert] = await Promise.all(files.map(file => readFile(file, 'utf8')));
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return { key, cert, port };
}

export async function localApi({ bundle = new URL('dist/local/local-test-worker.js', app), state, realtime, tls, pushKey, assets, financialWrites = 'true' } = {}) {
  const migrations = (await readdir(new URL('migrations/', app))).filter(name => name.endsWith('.sql')).sort();
  const mf = new Miniflare(await convertV4MiniflareOptions({
    modules: true,
    script: await readFile(bundle, 'utf8'),
    compatibilityDate: '2026-12-06',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: { DB: 'kanghan-synthetic-api' },
    ...(realtime ? { durableObjects: { REALTIME: 'LocationRealtime' } } : {}),
    ...(tls ? { host: '127.0.0.1', port: tls.port ?? 0, https: true, httpsKey: tls.key, httpsCert: tls.cert } : {}),
    ...(assets ? { assets: {
      directory: assets, routerConfig: { has_user_worker: true }, run_worker_first: ['/api/*', '/health'],
    } } : {}),
    ...(state ? { resourcePersistencePath: state } : {}),
    bindings: { BETTER_AUTH_SECRET: randomUUID() + randomUUID(), BETTER_AUTH_URL: tls?.port ? `https://127.0.0.1:${tls.port}` : 'http://localhost',
      ...(financialWrites === null ? {} : { FINANCIAL_WRITES_ENABLED: financialWrites }),
      ...(pushKey ? { PUSH_TOKEN_KEY: pushKey } : {}) },
  }));
  const db = await mf.getD1Database('DB');

  async function applyMigration(name) {
    const sql = await readFile(new URL('migrations/' + name, app), 'utf8');
    const statements = [];
    let current = '';
    for (const line of sql.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('--')) continue;
      current += line + '\n';
      if (trimmed.endsWith(';')) {
        statements.push(db.prepare(current));
        current = '';
      }
    }
    assert.equal(current, '', `unterminated SQL in ${name}`);
    await db.batch(statements);
  }

  function send(path, { method = 'GET', cookie, key, body, loc = 'restaurant', origin = 'http://localhost', ip = '192.0.2.1' } = {}) {
    return mf.dispatchFetch('http://localhost' + path, {
      method,
      headers: {
        origin, 'X-Location-Id': loc, 'CF-Connecting-IP': ip,
        ...(cookie ? { cookie } : {}), ...(key ? { 'Idempotency-Key': key } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }

  async function check(response, status, code) {
    const body = await response.json();
    assert.equal(response.status, status, `HTTP ${response.status} (${body.error?.code ?? 'no error code'})`);
    if (code) assert.equal(body.error.code, code);
    return body.data;
  }

  async function login({ username, password }) {
    const response = await send('/api/v1/auth/sign-in/username', { method: 'POST', body: { username, password } });
    assert.equal(response.status, 200, 'fixture username login');
    return response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ');
  }

  const post = (path, cookie, body, key = randomUUID(), extra = {}) =>
    send('/api/v1' + path, { method: 'POST', cookie, body, key, ...extra });
  return { db, migrations, applyMigration, send, check, login, post, dispose: () => mf.dispose(),
    endpoint: await mf.ready, dispatch: (url, init) => mf.dispatchFetch(url, init) };
}
