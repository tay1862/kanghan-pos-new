import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { httpsOrigin } from '../src/api';

const root = resolve(process.argv[2] ?? 'dist');
const origin = httpsOrigin(process.env.EXPO_PUBLIC_KANGHAN_API_ORIGIN ?? '');
const metadata = await Bun.file(resolve(root, 'metadata.json')).json();
const forbidden = [
  'createDemo',
  'demo-owner',
  'demo-staff',
  'owner@kanghan.test',
  'Try offline',
  'Kanghan POS Preview',
];
for (const platform of ['android', 'ios']) {
  const path = metadata.fileMetadata[platform].bundle;
  const bundle = await readFile(resolve(root, path));
  assert.ok(bundle.includes(origin.replace(/^https:\/\//, '')), `${platform} is missing the configured host`);
  assert.ok((await readdir(resolve(root, '_expo/static/js', platform))).includes(path.split('/').at(-1)));
  for (const fixture of forbidden) {
    assert.ok(!bundle.includes(fixture), `${platform} includes a retired test application label`);
  }
}
console.log('Android and iOS exports contain the configured host and pass the retired label check.');
