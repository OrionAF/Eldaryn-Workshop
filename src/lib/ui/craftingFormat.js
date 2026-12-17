// ui/craftingFormat.js - how the Professions page writes times, days, counts and lists. Pure.
import { formatFlat, formatNumber } from '../format.js';
import { itemName, qualityName, recipeName } from '../game/crafting.js';

/** Hearth time: "40 min", "6 h 40 min", "12.5 days". */
export function formatMinutes(minutes) {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  if (m < 2880) return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
  return `${formatNumber(m / 1440, 1)} days`;
}

/** Days until something is done: "under a day", "1 day", "4.5 days", "312 days". */
export function formatDays(days) {
  if (days < 0.95) return 'under a day';
  const d = days < 9.95 ? formatNumber(days, 1) : formatFlat(days);
  return `${d} ${d === '1' ? 'day' : 'days'}`;
}

/** A material count for shopping: rounded up, never "0" for something needed. */
export const formatCount = (n) => formatFlat(Math.ceil(n - 1e-6));

export const joinNames = (names, word = 'and') => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1)}`);
export const namesOf = (ids, word) => joinNames(ids.map(itemName), word);

/** Who crafts on a path, for a sentence: "an Armorsmith", "a Weaponsmith", and plain "Artificing". */
export const makerName = (path) => (path.specialization ? `${/^[AEIOU]/.test(path.name) ? 'an' : 'a'} ${path.name}` : path.name);

/** Full batches and the rest: "29 batches of 100, then 1". Empty when it fits in one. */
export function batchText(count, size) {
  if (count <= size) return '';
  const full = Math.floor(count / size);
  const rest = count % size;
  return `${formatFlat(full)} ${full === 1 ? 'batch' : 'batches'} of ${size}${rest ? `, then ${rest}` : ''}`;
}

/** What a recipe makes at one rarity: "Epic Amethyst"; the plain name where it has none. */
export const productName = (recipe, quality) => (quality ? `${qualityName(quality)} ${itemName(recipe.output.defId)}` : itemName(recipe.output.defId));

/** `[{recipe, quality}]` as a list with a product's rarities together: "Amethyst (Rare, Epic)". */
export function productNames(list) {
  const by = new Map();
  for (const { recipe, quality } of list) {
    const name = itemName(recipe.output.defId);
    by.set(name, [...(by.get(name) ?? []), ...(quality ? [qualityName(quality)] : [])]);
  }
  return [...by].map(([name, q]) => (q.length ? `${name} (${q.join(', ')})` : name));
}

/** A recipe's name without its family member, for the ones that come as a set: "Permanent Seals", "Precision Jewels". */
const familyName = (r) => (r.roll === 'seal' ? `${recipeName(r).replace(/ (War|Guardian|Vital|Arcane) Seal$/, '')} Seals` : r.roll === 'gem_precision' ? 'Precision Jewels' : recipeName(r));

/** Names for a list of recipes, a set counted once: "Iron Frame, Common Temporary Seals". */
export const recipeNames = (recipes) => [...new Set(recipes.map(familyName))];
/** The same with the skill each opens at: "Iron Frame (30)". */
export const recipeNamesWithSkill = (recipes) => [...new Set(recipes.map((r) => `${familyName(r)} (${r.skill})`))];
