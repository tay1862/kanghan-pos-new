import { z } from 'zod';

const id = z.string().trim().min(1).max(80).refine(value => !/[\p{Cc}]/u.test(value));
const name = z.string().trim().min(1).max(120).refine(value => !/[\p{Cc}]/u.test(value));
const priceLak = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const option = z.strictObject({ id, name, priceLak });
const group = z.strictObject({
  id, name,
  minSelections: z.number().int().min(0).max(8),
  maxSelections: z.number().int().min(1).max(8),
  options: z.array(option).min(1).max(12),
}).refine(g => g.minSelections <= g.maxSelections && g.maxSelections <= g.options.length
  && new Set(g.options.map(o => o.id)).size === g.options.length);
export const modifierGroups = z.array(group).max(6).refine(groups =>
  new Set(groups.map(g => g.id)).size === groups.length);
export const modifierSelection = z.array(z.strictObject({ groupId: id, optionId: id })).max(48)
  .refine(rows => new Set(rows.map(row => JSON.stringify([row.groupId, row.optionId]))).size === rows.length);
export const modifierSnapshot = z.array(z.strictObject({
  groupId: id, groupName: name, optionId: id, optionName: name, priceLak,
})).max(48);
export type ModifierGroup = z.infer<typeof group>;
export type ModifierSelection = z.infer<typeof modifierSelection>;
export type ModifierSnapshot = z.infer<typeof modifierSnapshot>;

/** One resolver on both sides: selection is by IDs only, names/prices always come from the reviewed catalog.
 * Preserve configured ordering rather than client order; reject missing, excessive, duplicate or foreign options.
 * Return null for an invalid choice (not an empty selection). */
export function resolveModifiers(groups: ModifierGroup[], selections: ModifierSelection): ModifierSnapshot | null {
  const parsed = modifierSelection.safeParse(selections);
  if (!parsed.success) return null;
  const resolved: ModifierSnapshot = [];
  for (const g of groups) {
    const selected = selections.filter(row => row.groupId === g.id);
    if (selected.length < g.minSelections || selected.length > g.maxSelections) return null;
    for (const o of g.options) if (selected.some(row => row.optionId === o.id)) {
      resolved.push({ groupId: g.id, groupName: g.name, optionId: o.id, optionName: o.name, priceLak: o.priceLak });
    }
  }
  return resolved.length === selections.length ? resolved : null;
}
export function modifiedPrice(baseLak: number, selected: ModifierSnapshot) {
  const total = selected.reduce((sum, option) => sum + option.priceLak, baseLak);
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

// If every legal combination can be priced safely, even the most expensive selection must fit.
export function validModifierPrices(baseLak: number, groups: ModifierGroup[]) {
  let total = baseLak;
  if (!Number.isSafeInteger(total) || total < 0) return false;
  for (const group of groups) {
    for (const option of [...group.options].sort((a,b)=>b.priceLak-a.priceLak).slice(0,group.maxSelections)) {
      total += option.priceLak;
      if (!Number.isSafeInteger(total)) return false;
    }
  }
  return true;
}
