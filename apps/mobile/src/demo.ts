import { archive } from './offline/archive';
import { adminReceipts } from './admin/gateway';
import { memoryStorage } from './offline/storage';
import { SampleRestaurant, sampleId } from './orders/sample';
import type { Assignment, VenueRole } from '@kanghan/contracts';
import { ClientError, type SessionApi } from './api';
import { Session } from './session';

const profiles = {
  OWNER: { username: 'owner.demo', name: 'ມະນີ', roles: ['OWNER', 'STAFF'] },
  STAFF: { username: 'staff.demo', name: 'ດາວ', roles: ['STAFF'] },
  PRODUCTION: { username: 'kitchen.demo', name: 'ຄຳຫຼ້າ', roles: ['PRODUCTION'] },
} as const;
export const sampleName = (role: VenueRole) => profiles[role].username;
// Preview data lives only in this process, with no HTTP client or device storage.
export function createDemo(uuid = sampleId) {
  const restaurant = new SampleRestaurant(true, uuid),
    river = new SampleRestaurant(false, uuid);
  const venue = (active: Assignment) => (active.locationId === 'river' ? river : restaurant);
  const storage = memoryStorage();
  const local = archive(storage, Date.now, true);
  const receipts = adminReceipts(storage);
  const api: SessionApi = {
    admin: (user, active) => {
      if (user !== profiles.OWNER.username || active.role !== 'OWNER') throw new ClientError('denied');
      return { api: venue(active).administration.api(), receipts: receipts('demo', user, active.locationId) };
    },
    localOrders: (user, role) => local.scope('demo', user, role),
    async login(username) {
      if (!Object.values(profiles).some((p) => p.username === username)) throw new ClientError('invalid');
      return username;
    },
    async me(username) {
      const account = Object.values(profiles).find((p) => p.username === username);
      if (!account) throw new ClientError('expired');
      const locationId = 'garden';
      const roles: Assignment[] = account.roles.map((role) => ({
        role,
        locationId,
        locationName: 'ກັງຫັນ · ສວນນ້ຳ',
      }));
      if (account === profiles.OWNER)
        roles.push({ role: 'OWNER', locationId: 'river', locationName: 'ກັງຫັນ · ລິມຂອງ' });
      const stations =
        account === profiles.PRODUCTION ? [{ locationId, stationId: 'kitchen', stationName: 'ຄົວຫຼັກ' }] : [];
      return { userId: username, displayName: account.name, roles, stations };
    },
    checkout: (user, active, id) => {
      if (user !== profiles.OWNER.username || active.role !== 'OWNER') throw new ClientError('denied');
      return venue(active).checkout(id);
    },
    kitchen: (_, active) => venue(active).kitchen.access(active.role === 'OWNER'),
    orders: (_, active) => venue(active),
    inbox: (user, active) => venue(active).inbox.access(user, active, () => venue(active).overview()),
    async snapshot(user, active) {
      return venue(active).overview(venue(active).inbox.count(user, active));
    },
    async logout() {},
  };
  return new Session(
    api,
    {
      async read() {
        return null;
      },
      async save() {},
      async clear() {},
    },
    true,
    uuid,
  );
}
