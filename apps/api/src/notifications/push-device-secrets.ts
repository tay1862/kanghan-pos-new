const bytes = new TextEncoder();
const toHex = (value: Uint8Array) => Array.from(value, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], (b) => Number.parseInt(b, 16));

export async function pushKey(value: string | undefined) {
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) return null;
  return crypto.subtle.importKey('raw', fromHex(value), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
export type DeviceScope = { locationId: string; actorId: string; sessionId: string; installationId: string };
const context = (scope: DeviceScope) =>
  bytes.encode(JSON.stringify([scope.locationId, scope.actorId, scope.sessionId, scope.installationId, 'push-v1']));

export async function sealToken(key: CryptoKey, scope: DeviceScope, token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: context(scope) },
    key,
    bytes.encode(token),
  );
  return `v1.${toHex(iv)}.${toHex(new Uint8Array(data))}`;
}
export async function unsealToken(key: CryptoKey, scope: DeviceScope, value: string) {
  const parts = /^v1\.([a-f0-9]{24})\.([a-f0-9]{32,512})$/.exec(value);
  if (!parts || parts[2].length % 2 !== 0) throw new Error('Invalid protected token');
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: fromHex(parts[1]),
        additionalData: context(scope),
      },
      key,
      fromHex(parts[2]),
    ),
  );
}
export async function tokenFingerprint(token: string) {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.encode(token))));
}
