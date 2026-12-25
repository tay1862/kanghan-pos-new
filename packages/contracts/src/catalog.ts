import { modifierGroups } from './modifiers.ts';
import { z } from 'zod';

const key = z.string().min(1).max(80);
const positive = z.number().int().positive();
export const productImage = z.url({ protocol: /^https$/ }).max(2048).refine((value) => {
  try {
    const parsed = new URL(value);
    return value.startsWith('https://') && !parsed.username && !parsed.password && !!parsed.hostname;
  } catch {
    return false;
  }
});
export const catalogQuery = z.strictObject({
  after: z.string().max(80).default(''),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  category: key.optional(),
  search: z
    .string()
    .trim()
    .max(80)
    .refine((value) => !/[\p{Cc}]/u.test(value))
    .default(''),
  ids: z.string().max(6000).optional().describe('JSON array of up to twelve product IDs to recheck a cart.'),
  images: z.literal('1').optional(),
});
export const cartIds = z.array(key).min(1).max(12);
export const menuProduct = z.object({
  id: key,
  name: z.string(),
  names: z.record(z.string(), z.string()),
  version: positive.optional(),
  primaryStationId: key.nullable().optional(),
  fallbackStationIds: z.array(key).optional(),
  imageUrl: productImage.nullable().optional(),
  modifierGroups: modifierGroups.optional(),
  categoryId: key,
  categoryName: z.string(),
  priceLak: z.number().int().nonnegative(),
  available: z.union([z.literal(0), z.literal(1)]),
  orderable: z.boolean(),
  destinationStationId: key.nullable(),
  destinationStationName: z.string().nullable(),
});
export const menuPage = z.object({
  catalogVersion: positive,
  categories: z.array(z.object({ id: key, name: z.string() })),
  products: z.array(menuProduct).max(100),
  nextCursor: key.nullable(),
});
export type MenuPage = z.infer<typeof menuPage>;
export type MenuProduct = z.infer<typeof menuProduct>;
