import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localApi } from './local-api.mjs';
import { notificationFixture } from './notification-fixture.mjs';

const dir = await mkdtemp(join(tmpdir(), 'kanghan-pilot-'));
const state = join(dir, 'db');
const tables = [
  'tickets',
  'order_batches',
  'order_items',
  'production_units',
  'bill_allocations',
  'command_receipts',
];
const capture = async (db) =>
  (await db.batch(tables.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`)))).map(
    ({ results }) => results,
  );

async function migrateCatalog() {
  const prior = await localApi({ state, bundle: process.argv[2] });
  let fixture, order, before, legacy;
  try {
    fixture = await notificationFixture(prior, process.argv[2] ? '0017_managed_staff.sql' : undefined);
    order = await fixture.expect(
      fixture.submit([
        { productId: 'rice', quantity: 2, note: 'ບໍ່ເຜັດ' },
        { productId: 'drink', quantity: 1 },
        { productId: 'rice', quantity: 1 },
      ]),
      201,
    );
    before = await capture(prior.db);
    legacy = await fixture.expect(fixture.get('/tickets/' + fixture.ticket.id, fixture.staff));
  } finally {
    await prior.dispose();
  }

  const api = await localApi({ state });
  try {
    if (process.argv[2]) for (const name of api.migrations.filter(n => n > '0017_managed_staff.sql')) await api.applyMigration(name);
    assert.deepEqual(await capture(api.db), before);
    const [owner, staff] = await Promise.all(fixture.accounts.slice(0, 2).map(api.login));
    const read = async (path, cookie = staff) => api.check(await api.send('/api/v1' + path, { cookie }), 200);
    const ticketPath = '/tickets/' + fixture.ticket.id;
    const plain = await read(ticketPath);
    assert.deepEqual(plain, legacy);
    const numbered = await read(ticketPath + '?ordinals=1');
    assert.deepEqual(
      numbered.portions.map((unit) => unit.unitId),
      order.items.flatMap((item) => item.unitIds),
    );
    assert.deepEqual(
      numbered.portions.map((unit) => unit.batchOrdinal),
      [1, 2, 3, 4],
    );
    const taskPath = '/stations/kitchen/tasks';
    assert((await read(taskPath, owner)).units.every((unit) => !('batchOrdinal' in unit)));
    const tasks = (suffix) => read(taskPath + suffix, owner);
    const kitchen = (await tasks('?ordinals=1')).units.sort((a, b) => a.batchOrdinal - b.batchOrdinal);
    assert.deepEqual(
      kitchen.map((unit) => [unit.batchOrdinal, unit.note]),
      [
        [1, 'ບໍ່ເຜັດ'],
        [2, 'ບໍ່ເຜັດ'],
        [4, ''],
      ],
    );
    const fourth = kitchen.at(-1);
    const context = { ticketId: fixture.ticket.id, stationId: 'kitchen' };
    const move = (action, expectedVersion) =>
      api.post('/production/units/' + fourth.id + '/' + action, owner, { context, expectedVersion });
    await api.check(await move('start', 1), 200);
    assert.equal((await tasks('?ordinals=1&status=PREPARING')).units[0].batchOrdinal, 4);
    await api.check(await move('ready', 2), 200);
    assert.equal((await tasks('?ordinals=1&status=READY')).units[0].batchOrdinal, 4);
    assert.equal((await read(ticketPath + '?ordinals=1')).itemSubtotalLak, 90000);
    console.log(
      'PASS: migration preserves populated operational rows; stable cross-station portion labels, notes and 90,000 LAK through history',
    );

    const photoPath = '/admin/entries?kind=product&search=ເຂົ້າ';
    const products = '/products';
    async function save(imageUrl, code = 200) {
      const {
        entries: [rice],
        catalogVersion,
      } = await read(photoPath + '&images=1', owner);
      const body = {
        action: 'product.save',
        id: rice.id,
        name: rice.name,
        names: {},
        categoryId: rice.categoryId,
        primaryStationId: rice.primaryStationId,
        fallbackStationIds: rice.fallbackStationIds,
        available: rice.available,
        priceLak: rice.priceLak,
        expectedCatalogVersion: catalogVersion,
        reason: 'Review menu attachment',
        imageUrl,
      };
      return api.check(
        await api.post('/admin/changes', owner, body),
        code,
        code === 400 ? 'INVALID_INPUT' : undefined,
      );
    }
    const image = 'https://media.example.test/menu/rice.jpg';
    const show = async () =>
      (await read(products + '?images=1')).products.find(({ id }) => id === 'rice').imageUrl;
    assert.equal(await show(), null);
    await save('http://media.example.test/menu/rice.jpg', 400);
    await save('https://name:secret@media.example.test/menu/rice.jpg', 400);
    await save(image);
    assert.equal(await show(), image);
    await save(undefined);
    assert.equal(await show(), image);
    assert(!('imageUrl' in (await read(photoPath, owner)).entries[0]));
    assert((await read(products)).products.every((row) => !('imageUrl' in row)));
    await save(null);
    assert.equal(await show(), null);
    const after = await capture(api.db);
    for (const index of [1, 2, 4]) assert.deepEqual(after[index], before[index]);
    console.log(
      'PASS: validated public HTTPS photo links persist through legacy edits and can be removed; legacy read shapes are preserved',
    );
  } finally {
    await api.dispose();
  }
}

async function provision() {
  const bundle = process.env.KANGHAN_RELEASE_WORKER;
  const api = await localApi({ bundle });
  try {
    for (const name of api.migrations) await api.applyMigration(name);
    const clean = await readFile(new URL('../../../../apps/api/scripts/check-empty-trial.sql', import.meta.url), 'utf8');
    const { results: areas } = await api.db.prepare(clean).all();
    assert.equal(areas.length, 24);
    assert.ok(areas.every(({ records }) => records === 0));
    if (bundle) await api.check(await api.send('/test-fixtures', { method: 'POST' }), 404, 'NOT_FOUND');
    console.log(`PASS: all ${areas.length} operational areas start empty after migrations`);
    const passwordFile = join(dir, 'owner.password');
    const out = join(dir, 'owner.sql');
    const username = 'new.' + randomUUID().slice(0, 8);
    const password = randomUUID() + randomUUID();
    await writeFile(passwordFile, password + '\n', { mode: 0o600 });
    execFileSync(
      'bun',
      [
        new URL('../../../../apps/api/scripts/provision-owner.ts', import.meta.url).pathname,
        '--business',
        "Kanghan's Kitchen",
        '--branch',
        'ສາຂາຫຼັກ',
        '--name',
        'ຜູ້ຈັດການ',
        '--username',
        username,
        '--password-file',
        passwordFile,
        '--out',
        out,
      ],
      { stdio: 'ignore' },
    );
    assert.equal((await stat(out)).mode & 0o777, 0o600);
    const sql = await readFile(out, 'utf8');
    assert(!sql.includes(password));
    await api.db.batch(
      sql
        .trim()
        .replace(/^--[^\n]*\n/, '')
        .split(';\n')
        .filter(Boolean)
        .map((query) => api.db.prepare(query)),
    );
    const cookie = await api.login({ username, password });
    const identity = await api.check(await api.send('/api/v1/me', { cookie }), 200);
    const [location] = (await api.db.prepare('SELECT id FROM business_locations').all()).results;
    const day = await api.check(
      await api.send('/api/v1/business-days/open', {
        method: 'POST',
        cookie,
        loc: location.id,
        key: randomUUID(),
        body: { openingFloatLak: 100000 },
      }),
      201,
    );
    assert.equal(identity.displayName, 'ຜູ້ຈັດການ');
    assert.ok(day.id);
    assert.equal((await api.db.prepare('SELECT name FROM organizations').first()).name, "Kanghan's Kitchen");
    console.log(
      'PASS: private Owner provisioning on an empty migrated database, sign-in and opening a business day',
    );
  } finally {
    await api.dispose();
  }
}

try {
  await migrateCatalog();
  await provision();
} finally {
  await rm(dir, { recursive: true, force: true });
}
