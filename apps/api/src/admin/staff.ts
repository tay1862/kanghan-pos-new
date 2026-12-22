import type { AdminAck, StaffChange } from '@kanghan/contracts';
import { authFor, type Bindings } from '../auth/config';
import { ApiError, type Command, execute, guard, statement } from '../commands';
import { event, owner, ownerSession, scope, written } from './owner';

export const staffSource = `managed_staff ms
  JOIN memberships m ON m.location_id=ms.location_id AND m.user_id=ms.user_id
  JOIN user u ON u.id=ms.user_id`;
export const managedHere = `NOT EXISTS(SELECT 1 FROM memberships other WHERE other.user_id=ms.user_id
    AND other.location_id<>ms.location_id)
  AND NOT EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=ms.user_id AND r.role='OWNER')`;
export const staffSelect = `ms.user_id AS id,u.username,u.name,m.active,ms.version,
  (SELECT json_group_array(role ORDER BY role) FROM user_roles r
    WHERE r.location_id=ms.location_id AND r.user_id=ms.user_id) AS roles,
  (SELECT json_group_array(station_id ORDER BY station_id) FROM station_assignments a
    WHERE a.location_id=ms.location_id AND a.user_id=ms.user_id) AS stationIds`;
type StaffRow = {
  id: string;
  username: string;
  name: string;
  active: number;
  version: number;
  roles: string;
  stationIds: string;
};
export const staffEntry = (row: StaffRow) => ({
  ...row,
  kind: 'staff' as const,
  active: !!row.active,
  roles: JSON.parse(row.roles) as string[],
  stationIds: JSON.parse(row.stationIds) as string[],
});
const read = (cmd: Command, id: string) =>
  statement(
    cmd.db,
    `SELECT ${staffSelect} FROM ${staffSource}
    WHERE ms.location_id=? AND ms.user_id=? AND ${managedHere}`,
    cmd.location,
    id,
  ).first<StaffRow>();
const activeStation =
  'SELECT 1 FROM stations WHERE location_id=? AND id=? AND active=1 AND archived_at IS NULL';
const safeAssignment = (
  cmd: Command,
  id: string,
  { roles, stationIds }: Pick<StaffChangeWithAssignment, 'roles' | 'stationIds'>,
  retained: string[] = [],
) => [
  ...roles.flatMap((role) =>
    written(cmd, 'INSERT INTO user_roles(location_id,user_id,role) VALUES(?,?,?)', cmd.location, id, role),
  ),
  ...stationIds.flatMap((station) => [
    ...(retained.includes(station) ? [] : [guard(cmd, `EXISTS(${activeStation})`, cmd.location, station)]),
    ...written(
      cmd,
      'INSERT INTO station_assignments(location_id,user_id,station_id) VALUES(?,?,?)',
      cmd.location,
      id,
      station,
    ),
  ]),
];
type StaffChangeWithAssignment = Extract<StaffChange, { action: 'staff.update' | 'staff.create' }>;

async function passwordHash(bindings: Bindings, password: string) {
  const auth = authFor(bindings);
  if (!auth) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
  return (await auth.$context).password.hash(password);
}

export function saveStaff(cmd: Command, data: StaffChange, bindings: Bindings) {
  // Password commands support receipt lookup only. Fingerprints contain the operation, never the password.
  const { password, ...fingerprint } = 'password' in data ? data : { ...data, password: undefined };
  return execute(
    cmd,
    owner,
    ['admin.staff', fingerprint],
    async () => {
      if (data.action === 'staff.create') {
        if (await statement(cmd.db, 'SELECT 1 FROM user WHERE username=?', data.username).first())
          throw new ApiError('STAFF_CONFLICT', 409);
        const id = crypto.randomUUID();
        const credential = await passwordHash(bindings, data.password);
        const ack: AdminAck = { id, action: data.action, version: 1 };
        return {
          writes: [
            ...written(
              cmd,
              `INSERT INTO user(id,email,name,email_verified,created_at,updated_at,username,display_username)
            VALUES(?,?,?,0,?,?,?,?)`,
              id,
              `${id}@staff.invalid`,
              data.name,
              cmd.now,
              cmd.now,
              data.username,
              data.username,
            ),
            ...written(
              cmd,
              `INSERT INTO account(id,account_id,provider_id,user_id,password,created_at,updated_at)
            VALUES(?,?,'credential',?,?,?,?)`,
              crypto.randomUUID(),
              id,
              id,
              credential,
              cmd.now,
              cmd.now,
            ),
            ...written(cmd, 'INSERT INTO memberships(location_id,user_id) VALUES(?,?)', cmd.location, id),
            ...written(cmd, 'INSERT INTO managed_staff(location_id,user_id) VALUES(?,?)', cmd.location, id),
            ...safeAssignment(cmd, id, data),
          ],
          event: event(ack, {
            id,
            username: data.username,
            name: data.name,
            active: true,
            roles: data.roles,
            stationIds: data.stationIds,
          }),
        };
      }
      const { id, expectedVersion } = data;
      const row = await read(cmd, id);
      if (!row) throw new ApiError('NOT_FOUND', 404);
      if (row.version !== expectedVersion) throw new ApiError('STAFF_CONFLICT', 409);
      const before = staffEntry(row);
      const ack: AdminAck = { id, action: data.action, version: row.version + 1 };
      const writes = [
        guard(
          cmd,
          `EXISTS(SELECT 1 FROM managed_staff ms WHERE ms.location_id=? AND ms.user_id=?
        AND ms.version=? AND ${managedHere})`,
          cmd.location,
          id,
          expectedVersion,
        ),
      ];
      if (data.action === 'staff.update') {
        writes.push(
          ...written(
            cmd,
            'UPDATE memberships SET active=? WHERE location_id=? AND user_id=?',
            Number(data.active),
            cmd.location,
            id,
          ),
          ...written(cmd, 'UPDATE user SET name=?,updated_at=? WHERE id=?', data.name, cmd.now, id),
          statement(
            cmd.db,
            'DELETE FROM station_assignments WHERE location_id=? AND user_id=?',
            cmd.location,
            id,
          ),
          guard(cmd, 'changes()=?', before.stationIds.length),
          statement(cmd.db, 'DELETE FROM user_roles WHERE location_id=? AND user_id=?', cmd.location, id),
          guard(cmd, 'changes()=?', before.roles.length),
          // A paused station must not prevent an Owner from disabling an existing account.
          ...safeAssignment(cmd, id, data, !data.active || before.active ? before.stationIds : []),
        );
      } else {
        if (data.password.toLowerCase().includes(row.username.toLowerCase()))
          throw new ApiError('INVALID_INPUT', 400);
        const credential = await passwordHash(bindings, data.password);
        writes.push(
          ...written(
            cmd,
            `UPDATE account SET password=?,updated_at=?
        WHERE account_id=? AND user_id=? AND provider_id='credential'`,
            credential,
            cmd.now,
            id,
            id,
          ),
        );
      }
      writes.push(
        ...written(
          cmd,
          'UPDATE managed_staff SET version=? WHERE location_id=? AND user_id=?',
          ack.version,
          cmd.location,
          id,
        ),
        statement(cmd.db, 'DELETE FROM session WHERE user_id=?', id),
        guard(cmd, 'NOT EXISTS(SELECT 1 FROM session WHERE user_id=?)', id),
      );
      const after =
        data.action === 'staff.update'
          ? {
              ...before,
              version: ack.version,
              name: data.name,
              active: data.active,
              roles: data.roles,
              stationIds: data.stationIds,
              sessionsRevoked: true,
            }
          : { id, version: ack.version, sessionsRevoked: true };
      return { writes, event: event(ack, after, data.action === 'staff.update' ? before : undefined) };
    },
    async () => {
      if (!(await statement(cmd.db, `SELECT 1 WHERE ${ownerSession}`, ...scope(cmd)).first()))
        return new ApiError('FORBIDDEN', 403);
      if (data.action === 'staff.create') {
        if (await statement(cmd.db, 'SELECT 1 FROM user WHERE username=?', data.username).first())
          return new ApiError('STAFF_CONFLICT', 409);
      } else {
        const row = await read(cmd, data.id);
        if (!row || row.version !== data.expectedVersion) return new ApiError('STAFF_CONFLICT', 409);
      }
      if ('stationIds' in data)
        for (const id of data.stationIds)
          if (!(await statement(cmd.db, activeStation, cmd.location, id).first()))
            return new ApiError('STAFF_STATION_UNAVAILABLE', 422);
      return new ApiError('DEPENDENCY_UNAVAILABLE', 503);
    },
    { receiptOnly: password !== undefined },
  );
}
