import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
const mf = new Miniflare(await convertV4MiniflareOptions({
  modules:true,scriptPath:'dist/auth/src.js',compatibilityDate:'2026-12-06',
  compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'kanghan-auth-test-only'},
}));
try {
  const db = await mf.getD1Database('DB');
  const schema = await readFile(new URL('auth/schema.sql',import.meta.url),'utf8');
  await db.exec(schema.trim());
  const response = await mf.dispatchFetch('http://localhost/test',{method:'POST'});
  const data = await response.json();
  assert.equal(response.status,200,JSON.stringify(data));
  assert.deepEqual(data,{signupDenied:true,badPasswordDenied:true,login:true,logout:true});
  console.log('PASS: synthetic username login, public signup denial, bad credentials denied, session invalid after logout');
} finally { await mf.dispose(); }
