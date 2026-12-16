import type { Assignment, VenueRole } from '@kanghan/contracts';
import { ClientError, type Overview, type SessionApi } from './api';
import { Session } from './session';

const profiles = {
  OWNER: { username: 'owner.demo', name: 'ມະນີ', roles: ['OWNER', 'STAFF'] },
  STAFF: { username: 'staff.demo', name: 'ດາວ', roles: ['STAFF'] },
  PRODUCTION: { username: 'kitchen.demo', name: 'ຄຳຫຼ້າ', roles: ['PRODUCTION'] },
} as const;
export const sampleName = (role: VenueRole) => profiles[role].username;
function overview(): Overview {
  return {
    watermark: 0,
    unreadCount: 2,
    ticketsTruncated: false,
    unitsTruncated: false,
    tickets: [
      { id: 't1', ticketNo: 42, position: 'ສວນ 5', status: 'BILL_REQUESTED', version: 3 },
      { id: 't2', ticketNo: 43, position: 'ລິມນ້ຳ 12', status: 'OPEN', version: 2 },
      { id: 't3', ticketNo: 44, position: 'ສວນ 8', status: 'CHECKOUT', version: 3 },
      { id: 't4', ticketNo: 45, position: 'ລະບຽງ 3', status: 'OPEN', version: 1 },
    ],
    units: [
      { id: 'u1', ticketId: 't1', position: 'ສວນ 5', stationId: 'kitchen', status: 'PREPARING', version: 2 },
      { id: 'u2', ticketId: 't2', position: 'ລິມນ້ຳ 12', stationId: 'kitchen', status: 'PENDING', version: 1 },
      { id: 'u3', ticketId: 't4', position: 'ລະບຽງ 3', stationId: 'bar', status: 'PENDING', version: 1 },
    ],
  };
}

// Preview data lives only in this process, with no HTTP client or device storage.
export function createDemo() {
  const api: SessionApi = {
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
    async snapshot(_, active) {
      if (active.locationId === 'river') return { ...overview(), unreadCount: 0, tickets: [], units: [] };
      return overview();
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
  );
}
