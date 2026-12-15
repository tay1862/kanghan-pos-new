import type { Hono } from 'hono';
import { deviceInput } from '@kanghan/contracts';
import { ApiError, statement } from '../commands';
import { input, json, uuid } from '../http';
import type { Env } from '../http';
import { pushKey, sealToken, tokenFingerprint } from './push-device-secrets';

const active = `EXISTS(SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
    WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4)`;

export function registerPushDevices(app: Hono<Env>) {
  app.post('/api/v1/devices', async (c) => {
    const key = await pushKey(c.env.PUSH_TOKEN_KEY);
    if (!key) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
    const data = await input(c, deviceInput),
      db = c.get('db');
    const scope = {
      locationId: c.get('location'),
      actorId: c.get('actor'),
      sessionId: c.get('session'),
      installationId: data.installationId,
    };
    const [cipher, digest] = await Promise.all([sealToken(key, scope, data.token), tokenFingerprint(data.token)]);
    const args = [scope.locationId, scope.actorId, scope.sessionId, Date.now(), scope.installationId] as const;
    await statement(
      db,
      `DELETE FROM push_devices WHERE token_digest=?
      AND EXISTS(SELECT 1 FROM session s WHERE s.id=push_devices.session_id AND s.expires_at<=?)`,
      digest,
      args[3],
    ).first();
    const saved = await statement(
      db,
      `INSERT INTO push_devices(id,location_id,actor_id,session_id,installation_id,platform,locale,token_digest,token_cipher,touched_at)
      SELECT ?6,?1,?2,?3,?5,?7,?8,?9,?10,?4 WHERE ${active}
      AND NOT EXISTS (SELECT 1 FROM push_devices d WHERE d.token_digest=?9 AND
        (d.actor_id<>?2 OR (d.location_id=?1 AND (d.session_id<>?3 OR d.installation_id<>?5))))
      ON CONFLICT(location_id,session_id,installation_id) DO UPDATE SET
        platform=excluded.platform,locale=excluded.locale,token_digest=excluded.token_digest,token_cipher=excluded.token_cipher,
        touched_at=excluded.touched_at,provider_invalid=0,
        device_version=push_devices.device_version+CASE WHEN push_devices.token_digest<>excluded.token_digest
          OR push_devices.platform<>excluded.platform OR push_devices.locale<>excluded.locale OR push_devices.provider_invalid=1 THEN 1 ELSE 0 END
      WHERE push_devices.revoked_by_owner=0 AND push_devices.actor_id=?2
      RETURNING id,device_version AS version`,
      ...args,
      crypto.randomUUID(),
      data.platform,
      data.locale,
      digest,
      cipher,
    ).first<{ id: string; version: number }>();
    if (!saved) throw new ApiError('DEVICE_REGISTRATION_DENIED', 409);
    return json(c, saved, 201);
  });
  app.delete('/api/v1/devices/:id', async (c) => {
    const id = uuid.safeParse(c.req.param('id'));
    if (!id.success) throw new ApiError('NOT_FOUND', 404);
    const db = c.get('db'),
      scope = [c.get('location'), c.get('actor'), c.get('session'), Date.now(), id.data] as const;
    const self = await statement(
      db,
      `DELETE FROM push_devices WHERE location_id=?1 AND actor_id=?2 AND session_id=?3 AND id=?5
      AND revoked_by_owner=0 AND ${active} RETURNING id`,
      ...scope,
    ).first<{ id: string }>();
    if (self) return json(c, { id: self.id, revoked: true });
    const owner = await statement(
      db,
      `UPDATE push_devices SET revoked_by_owner=1,token_cipher=NULL,
      device_version=device_version+CASE WHEN revoked_by_owner=0 THEN 1 ELSE 0 END
      WHERE location_id=?1 AND id=?5 AND EXISTS(SELECT 1 FROM active_roles r JOIN session s ON s.user_id=r.user_id
        WHERE r.location_id=?1 AND r.user_id=?2 AND s.id=?3 AND s.expires_at>?4 AND r.role='OWNER')
      RETURNING id`,
      ...scope,
    ).first<{ id: string }>();
    if (!owner) throw new ApiError('NOT_FOUND', 404);
    return json(c, { id: owner.id, revoked: true });
  });
}
