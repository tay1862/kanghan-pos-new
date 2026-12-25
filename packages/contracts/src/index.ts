import { z } from 'zod';
export const healthResponse = z.object({
  service: z.literal('kanghan-pos'),
  status: z.literal('ok'),
  release: z.literal('foundation'),
});
export * from './mobile';
export * from './orders';
export * from './production';
export * from './notifications';
export * from './tickets';
export * from './billing';
export * from './payments';
export * from './catalog';
export * from './admin';
export * from './business-day';
export * from './discount';
export * from './modifiers';
