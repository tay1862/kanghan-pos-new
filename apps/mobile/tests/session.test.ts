import { expect, test } from 'bun:test';
import type { Assignment, MobileIdentity } from '@kanghan/contracts';
import { ClientError, type Overview, type SessionApi } from '../src/api';
import { testSession } from './fixtures/session';
import { Session, type Vault } from '../src/session';

const row: Assignment = { locationId: 'a', locationName: 'ສວນ', role: 'STAFF' };
const identity: MobileIdentity = { userId: 'id', displayName: 'ດາວ', roles: [row], stations: [] };
const overview: Overview = {
  tickets: [],
  units: [],
  watermark: 0,
  unreadCount: 0,
  ticketsTruncated: false,
  unitsTruncated: false,
};
const token = 'fixture.signed';
const fail = async () => {
  throw new Error('private');
};
function fixture(saved: string | null = null) {
  const removed: string[] = [];
  const api: SessionApi = {
    async login() {
      return token;
    },
    async me() {
      return identity;
    },
    async snapshot() {
      return overview;
    },
    async logout(t) {
      removed.push(t);
    },
  };
  const vault: Vault = {
    async read() {
      return saved;
    },
    async save(t) {
      saved = t;
    },
    async clear() {
      saved = null;
    },
  };
  const session = new Session(api, vault);
  return { session, api, vault, removed, saved: () => saved };
}
test('persist only after both reads, restore with server verification and erase on expiry', async () => {
  const f = fixture();
  await f.session.start();
  f.api.snapshot = async () => {
    expect(f.saved()).toBeNull();
    return overview;
  };
  await f.session.login('staff', 'private');
  expect(f.saved()).toBe(token);
  expect(JSON.stringify(f.session.snapshot())).not.toContain(token);
  f.api.snapshot = async () => overview;
  const restored = new Session(f.api, f.vault);
  await restored.start();
  expect(restored.snapshot().page).toBe('home');
  f.api.me = async () => {
    throw new ClientError('expired');
  };
  await restored.refresh();
  expect(restored.snapshot()).toEqual({ page: 'login', problem: 'expired' });
  expect(f.saved()).toBeNull();
});
test('no automatic jump to another location when permission is lost, no invented role', async () => {
  const f = fixture(token);
  await f.session.start();
  const other = { ...row, locationId: 'b' };
  await f.session.refresh(other);
  expect(f.session.snapshot()).toMatchObject({ page: 'home', active: row });
  f.api.me = async () => ({ ...identity, roles: [other] });
  await f.session.refresh();
  expect(f.session.snapshot()).toEqual({ page: 'login', problem: 'denied' });
  expect(f.removed).toEqual([token]);
  expect(f.saved()).toBeNull();
});
test('a denied account or failed secure write revokes the newly issued session', async () => {
  for (const problem of ['storage', 'denied'] as const) {
    const f = fixture();
    await f.session.start();
    if (problem === 'storage') f.vault.save = fail;
    else f.api.me = async () => ({ ...identity, roles: [] });
    await f.session.login('x', 'private');
    expect(f.removed).toEqual([token]);
    expect(f.session.snapshot()).toEqual({ page: 'login', problem });
    expect(f.saved()).toBeNull();
  }
});
test('no cached screen on read error or offline resume, allow retry', async () => {
  const f = fixture(token);
  const read = f.vault.read;
  f.vault.read = fail;
  await f.session.start();
  expect(f.session.snapshot()).toEqual({ page: 'locked', problem: 'storage' });
  f.vault.read = read;
  await f.session.refresh();
  expect(f.session.snapshot().page).toBe('home');
  f.api.snapshot = fail;
  await f.session.refresh();
  expect(f.session.snapshot()).toEqual({ page: 'locked', problem: 'offline' });
  f.api.snapshot = async () => overview;
  await f.session.refresh();
  expect(f.session.snapshot().page).toBe('home');
});
test('offline logout warns, failed removal blocks login and can be retried', async () => {
  const f = fixture(token);
  await f.session.start();
  const clear = f.vault.clear;
  f.vault.clear = fail;
  f.api.logout = fail;
  await f.session.logout();
  expect(f.session.snapshot().page).toBe('erase');
  await f.session.login('x', 'private');
  expect(f.session.snapshot().page).toBe('erase');
  f.vault.clear = clear;
  await f.session.logout();
  expect(f.saved()).toBeNull();
  expect(f.session.snapshot()).toEqual({ page: 'login', problem: 'unconfirmed' });
});
test('a slow read cannot restore the previous identity after sign-out and re-login', async () => {
  const f = fixture(token);
  await f.session.start();
  const old = Promise.withResolvers<MobileIdentity>();
  f.api.me = () => old.promise;
  const pending = f.session.refresh();
  await f.session.logout();
  f.api.me = async () => ({ ...identity, userId: 'new' });
  await f.session.login('new', 'private');
  old.resolve(identity);
  await pending;
  expect(f.session.snapshot()).toMatchObject({ page: 'home', identity: { userId: 'new' } });
});
test('erase follows pending save, double submit cannot create two sessions', async () => {
  const f = fixture();
  await f.session.start();
  const writing = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>();
  const save = f.vault.save;
  let count = 0;
  f.api.login = async () => {
    count++;
    return token;
  };
  f.vault.save = async (t) => {
    writing.resolve();
    await resume.promise;
    await save(t);
  };
  const login = f.session.login('one', 'private');
  await f.session.login('two', 'private');
  await writing.promise;
  const logout = f.session.logout();
  resume.resolve();
  await Promise.all([login, logout]);
  expect(count).toBe(1);
  expect(f.saved()).toBeNull();
  expect(f.session.snapshot().page).toBe('login');
});
test('malformed local entry is erased before any network call', async () => {
  const f = fixture('corrupt');
  f.api.me = fail;
  await f.session.start();
  expect(f.saved()).toBeNull();
  expect(f.session.snapshot().page).toBe('login');
});
test('demo supports only its assigned branches and roles, no tickets or bar in kitchen mode', async () => {
  const session = testSession();
  await session.start();
  await session.login('kitchen.test', '');
  const kitchen = session.snapshot();
  if (kitchen.page !== 'home') throw new Error('kitchen unavailable');
  expect(kitchen.overview.tickets).toHaveLength(0);
  expect(kitchen.overview.units.map((u) => u.stationId)).toEqual(['kitchen', 'kitchen']);
  await session.logout();
  await session.login('owner.test', '');
  const owner = session.snapshot();
  if (owner.page !== 'home') throw new Error('owner unavailable');
  await session.refresh(owner.identity.roles[1]);
  expect(session.snapshot()).toMatchObject({ active: { role: 'STAFF' }, overview: { units: [] } });
  await session.refresh(owner.identity.roles[2]);
  expect(session.snapshot()).toMatchObject({
    active: { locationId: 'river' },
    overview: { tickets: [], units: [] },
  });
});
