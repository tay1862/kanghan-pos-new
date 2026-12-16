import { z } from 'zod';
export const healthResponse = z.object({
  service: z.literal('kanghan-pos'),
  status: z.literal('ok'),
  release: z.literal('foundation'),
});
export const venueRole = z.enum(['OWNER', 'STAFF', 'PRODUCTION']);
export type VenueRole = z.infer<typeof venueRole>;
export * from './orders';
export * from './production';
export * from './notifications';
export * from './tickets';
export * from './billing';
export * from './payments';
