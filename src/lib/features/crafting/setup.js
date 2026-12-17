// features/crafting/setup.js - the Professions page's per-device state: which guide is open, the planner's goal, the market
// prices typed in, and the setup of a visitor without a character. Pure. Kept in the UI key (uiState.js `crafting`).
import { cleanCrafting } from '../../model/crafting.js';
import { CRAFT_ITEMS, CRAFT_PATHS, RECIPES, SKILL_CAP } from '../../game/crafting.js';
import { GOALS } from './program.js';
import { priceKey, pricesOf } from './breakdown.js';

/** Everything that can have a price: materials and parts once, a product per rarity. */
const PRICE_KEYS = new Set([
  ...CRAFT_ITEMS.map((i) => priceKey(i.id)),
  ...RECIPES.flatMap((r) => pricesOf(r).map((p) => p.key)),
]);

export const defaultCraftingSetup = () => ({ path: null, goal: 'days', target: SKILL_CAP, market: false, prices: {}, recipe: null, draft: cleanCrafting(null) });

/** Any value -> a valid setup; a field that is missing or invalid keeps its default. */
export function normaliseCraftingSetup(raw) {
  const out = defaultCraftingSetup();
  if (!raw || typeof raw !== 'object') return out;
  if (CRAFT_PATHS.some((p) => p.id === raw.path)) out.path = raw.path;
  if (GOALS.includes(raw.goal)) out.goal = raw.goal;
  if (Number.isInteger(raw.target) && raw.target >= 2 && raw.target <= SKILL_CAP) out.target = raw.target;
  out.market = raw.market === true;
  if (raw.prices && typeof raw.prices === 'object') {
    for (const [k, v] of Object.entries(raw.prices)) if (PRICE_KEYS.has(k) && Number.isFinite(v) && v > 0) out.prices[k] = v;
  }
  if (RECIPES.some((r) => r.id === raw.recipe)) out.recipe = raw.recipe;
  out.draft = cleanCrafting(raw.draft);
  return out;
}
