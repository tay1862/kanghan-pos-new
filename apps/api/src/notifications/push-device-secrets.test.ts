import { expect, test } from 'bun:test';
import { pushKey, sealToken, tokenFingerprint, unsealToken } from './push-device-secrets';

test('push credential uses authenticated ciphertext; swapping context or modifying it fails', async () => {
  expect(await pushKey(undefined)).toBeNull();
  expect(await pushKey('not-a-key')).toBeNull();
  const key = await pushKey(crypto.randomUUID().replaceAll('-', '').repeat(2));
  if (!key) throw new Error('test key');
  const scope = {
    locationId: 'qa-location',
    actorId: 'qa-account',
    sessionId: 'qa-session',
    installationId: 'qa-installation',
  };
  const token = `ExpoPushToken[${crypto.randomUUID()}]`;
  const a = await sealToken(key, scope, token);
  const b = await sealToken(key, scope, token);
  expect(a).not.toBe(b);
  expect(a).not.toContain(token);
  expect(await unsealToken(key, scope, a)).toBe(token);
  await expect(unsealToken(key, { ...scope, actorId: 'other' }, a)).rejects.toThrow();
  await expect(unsealToken(key, { ...scope, locationId: 'other' }, a)).rejects.toThrow();
  await expect(unsealToken(key, { ...scope, sessionId: 'other' }, a)).rejects.toThrow();
  await expect(unsealToken(key, scope, `${a.slice(0, -1)}${a.endsWith('a') ? 'b' : 'a'}`)).rejects.toThrow();
  expect(await tokenFingerprint(token)).toHaveLength(64);
});
