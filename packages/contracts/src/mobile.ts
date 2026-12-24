import { z } from 'zod';

export const venueRole = z.enum(['OWNER', 'STAFF', 'PRODUCTION']);
export type VenueRole = z.infer<typeof venueRole>;
const id = z.string().min(1).max(80);
const name = z.string().trim().min(1).max(256);
export const mobileIdentity = z.strictObject({
  userId: id,
  displayName: name,
  roles: z.array(z.strictObject({ locationId: id.regex(/^[!-~]+$/), locationName: name, role: venueRole })),
  stations: z.array(z.strictObject({ locationId: id, stationId: id, stationName: name })),
});
export const mobileSignIn = z.strictObject({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
});
export const mobileAck = z.strictObject({ ok: z.literal(true) });
// A browser must present its cookie as well as this public session identifier.
export const browserSessionId = id.regex(/^[a-z0-9_-]+$/i);
export const browserSignIn = z.strictObject({ sessionId: browserSessionId });
// Better Auth owns signature verification. Reject malformed or unsigned credentials before storage.
export const signedSession = z
  .string()
  .max(512)
  .regex(/^[-a-z0-9_%+/=]+\.[-a-z0-9_%+/=]+$/i);
export type MobileIdentity = z.infer<typeof mobileIdentity>;
export type Assignment = MobileIdentity['roles'][number];
