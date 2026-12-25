import { modifierGroups } from './modifiers.ts';
import { z } from 'zod';
import { productImage } from './catalog.ts';

const id = z.string().min(1).max(80);
const version = z.number().int().positive();
const previousVersion = version.max(Number.MAX_SAFE_INTEGER - 1);
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !/[\p{Cc}]/u.test(value));
const stationCode = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/i);
const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_.]{2,29}$/);
const password = z
  .string()
  .min(12)
  .max(128)
  .refine((value) => {
    const folded = value.toLowerCase().replace(/[^a-z0-9]/g, '');
    return (
      new TextEncoder().encode(value).length <= 256 &&
      !/^(?:password|letmein|qwerty|iloveyou|changeme|admin|kanghan)\d*$/.test(folded) &&
      !/^([a-z0-9])\1+$/.test(folded) &&
      !/^(1234567890)+(123456789)?$/.test(folded)
    );
  });
const roles = z
  .array(z.enum(['STAFF', 'PRODUCTION']))
  .min(1)
  .max(2);
const uniqueIds = (limit: number) =>
  z
    .array(id)
    .max(limit)
    .refine((ids) => new Set(ids).size === ids.length);
const staffFields = {
  name: label.max(80),
  roles,
  stationIds: uniqueIds(24),
};
const validAssignment = (value: { roles: string[]; stationIds: string[] }) =>
  new Set(value.roles).size === value.roles.length &&
  value.roles.includes('PRODUCTION') === value.stationIds.length > 0;
const price = z.number().int().nonnegative();
const sortOrder = z.number().int().min(0).max(9999);
const archived = z.iso.datetime().nullable();
const translations = z.record(z.string().max(40), z.string().max(120));

export const adminKind = z.enum(['product', 'category', 'station', 'staff']);
const catalogChange = {
  expectedCatalogVersion: previousVersion,
  reason: z.string().trim().min(1).max(250),
};
const actions = [
  'station.save',
  'category.save',
  'category.archive',
  'product.save',
  'product.archive',
  'staff.create',
  'staff.update',
  'staff.reset',
] as const;
export const adminAction = z.enum(actions);
export const adminChange = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('station.save'),
    id: id.nullable(),
    code: stationCode,
    name: label,
    active: z.boolean(),
    ...catalogChange,
  }),
  z.strictObject({
    action: z.literal('category.save'),
    id: id.nullable(),
    name: label,
    defaultStationId: id.nullable(),
    sortOrder,
    ...catalogChange,
  }),
  z.strictObject({ action: z.literal('category.archive'), id, ...catalogChange }),
  z.strictObject({
    action: z.literal('product.save'),
    id: id.nullable(),
    name: label,
    names: z.strictObject({ th: label.optional(), en: label.optional() }),
    categoryId: id,
    priceLak: price,
    imageUrl: productImage.nullable().optional(),
    modifierGroups: modifierGroups.optional(),
    primaryStationId: id.nullable(),
    fallbackStationIds: uniqueIds(8),
    available: z.boolean(),
    ...catalogChange,
  }),
  z.strictObject({ action: z.literal('product.archive'), id, ...catalogChange }),
  z
    .strictObject({
      action: z.literal('staff.create'),
      username,
      password,
      ...staffFields,
    })
    .refine((value) => validAssignment(value) && !value.password.toLowerCase().includes(value.username)),
  z
    .strictObject({
      action: z.literal('staff.update'),
      id: z.uuid(),
      expectedVersion: previousVersion,
      active: z.boolean(),
      ...staffFields,
    })
    .refine(validAssignment),
  z.strictObject({
    action: z.literal('staff.reset'),
    id: z.uuid(),
    expectedVersion: previousVersion,
    password,
  }),
]);

export const adminQuery = z.strictObject({
  images: z.literal('1').optional().describe('Include the public photo URL for products.'),
  kind: adminKind,
  after: z.string().max(80).default(''),
  search: z.string().trim().max(80).default(''),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
export const adminEntry = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('station'),
    id,
    version,
    name: z.string(),
    code: z.string(),
    active: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('category'),
    id,
    version,
    name: z.string(),
    defaultStationId: id.nullable(),
    sortOrder,
    archivedAt: archived,
  }),
  z.strictObject({
    kind: z.literal('product'),
    id,
    version,
    name: z.string(),
    names: translations,
    categoryId: id,
    categoryName: z.string(),
    priceLak: price,
    imageUrl: productImage.nullable().optional(),
    modifierGroups: modifierGroups.optional(),
    primaryStationId: id.nullable(),
    fallbackStationIds: uniqueIds(8),
    destinationName: z.string().nullable(),
    available: z.boolean(),
    archivedAt: archived,
  }),
  z.strictObject({
    kind: z.literal('staff'),
    id: z.uuid(),
    version,
    username,
    active: z.boolean(),
    ...staffFields,
  }),
]);
export const adminPage = z.strictObject({
  kind: adminKind,
  catalogVersion: version,
  entries: z.array(adminEntry).max(50),
  nextCursor: id.nullable(),
});
export const adminAck = z.strictObject({
  action: adminAction,
  id,
  version,
});
export const adminReceipt = z.strictObject({ state: z.literal('COMMITTED'), result: adminAck });

export type AdminKind = z.infer<typeof adminKind>;
export type AdminChange = z.infer<typeof adminChange>;
export type AdminEntry = z.infer<typeof adminEntry>;
export type AdminPage = z.infer<typeof adminPage>;
export type AdminAck = z.infer<typeof adminAck>;
export type CatalogChange = Exclude<AdminChange, { action: `staff.${string}` }>;
export type StaffChange = Extract<AdminChange, { action: `staff.${string}` }>;
