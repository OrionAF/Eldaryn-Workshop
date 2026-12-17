/**
 * breakdown.js - the calculator: what `count` of one item takes, down to raw materials, with the parts to
 * make on the way, hearth time, XP, rarity odds and money. Method: docs/Reference/crafting-planner.md.
 * Parts are made in whole crafts, once for the whole order, so leftovers never add up per layer.
 */
import { CRAFT_ITEMS, craftItem, isMaterial, isPart, partRecipe } from '../../game/crafting.js';
import { applyCraftXp, craftMinutes } from '../../engine/crafting/xp.js';

/** How many parts deep an item is: 0 for a material, 1 for a part made of materials only... */
const depths = new Map();
function depth(id) {
  if (!depths.has(id)) {
    const r = partRecipe(id);
    depths.set(id, r ? 1 + Math.max(0, ...r.inputs.map((i) => depth(i.key))) : 0);
  }
  return depths.get(id);
}

/** What a price is filed under: a product is worth its rarity, everything else one price. */
export const priceKey = (itemId, quality = null) => (quality ? `${itemId}:${quality}` : itemId);

/** The prices a recipe's product needs: one, or one per rarity it can come out at. `[{key, quality}]`. */
export const pricesOf = (recipe) => (recipe.quality ? [recipe.quality.base, recipe.quality.proc] : [null]).map((quality) => ({ key: priceKey(recipe.output.defId, quality), quality }));

/** Chance that at least one of `count` crafts comes out at the higher rarity. */
export const chanceOfOne = (procPct, count) => 1 - (1 - procPct / 100) ** count;
/** Crafts needed for that chance to reach `wanted` (0-1). */
export const craftsForChance = (procPct, wanted) => (procPct >= 100 ? 1 : Math.ceil(Math.log(1 - wanted) / Math.log(1 - procPct / 100) - 1e-9));

/**
 * @param {Object} recipe a visible recipe
 * @param {number} count pieces wanted
 * @param {{bellowsPct?: number, smeltPct?: number, procPct?: number, stash?: Record<string, number>,
 *   prices?: Record<string, number>, fee?: number, buyOthers?: boolean, upgraded?: boolean,
 *   income?: {items: Record<string, number>}|null, crafts?: number}} [o] `crafts` fixes how often it is crafted, whatever
 *   `count` says; `buyOthers` buys parts of other professions instead of
 *   opening them up; `upgraded` counts only pieces of the higher rarity, as an average
 */
export function breakdown(recipe, count, o = {}) {
  const { bellowsPct = 0, smeltPct = 0, procPct = 25, stash = {}, prices = {}, fee = 0.05, buyOthers = true, upgraded = false, income = null } = o;
  const wanted = Math.max(1, Math.floor(count) || 1);
  const perCraft = (r) => r.output.qty + (isPart(r.output.defId) ? smeltPct / 100 : 0);
  const crafts = o.crafts ?? (upgraded && recipe.quality ? Math.ceil(wanted / (procPct / 100) - 1e-9) : Math.ceil(wanted / perCraft(recipe) - 1e-9));

  const need = new Map();
  const ask = (r, n) => { for (const { key, qty } of r.inputs) need.set(key, (need.get(key) ?? 0) + qty * n); };
  ask(recipe, crafts);
  const steps = [{ recipe, count: crafts, made: crafts * perCraft(recipe), minutes: crafts * craftMinutes(recipe, bellowsPct) }];
  const used = {};
  const spare = {};
  // deepest part first: by the time a part is made, everything that uses it has asked for its share
  for (;;) {
    const id = [...need.keys()].filter((k) => isPart(k) && !(buyOthers && partRecipe(k)?.profession !== recipe.profession)).sort((a, b) => depth(b) - depth(a))[0];
    if (!id) break;
    const asked = need.get(id);
    need.delete(id);
    const held = Math.min(asked, stash[id] ?? 0);
    if (held > 0) used[id] = held;
    if (asked - held <= 0) continue;
    const r = partRecipe(id);
    const n = Math.ceil((asked - held) / perCraft(r) - 1e-9);
    const left = n * perCraft(r) - (asked - held);
    if (left > 1e-9) spare[id] = left;
    steps.unshift({ recipe: r, count: n, made: n * perCraft(r), minutes: n * craftMinutes(r, bellowsPct) });
    ask(r, n);
  }

  const price = (id) => (prices[id] > 0 ? prices[id] : null);
  const rows = [...need].map(([id, qty]) => {
    const held = Math.min(qty, stash[id] ?? 0);
    const perDay = income?.items?.[id] ?? 0;
    const short = qty - held;
    return { id, qty, held, short, bought: !isMaterial(id), profession: craftItem(id)?.profession ?? null, days: short === 0 ? 0 : perDay > 0 ? short / perDay : null, cost: price(id) === null ? null : price(id) * qty };
  }).sort((a, b) => Number(a.bought) - Number(b.bought) || orderOf(a.id) - orderOf(b.id));

  const minutes = {};
  for (const s of steps) minutes[s.recipe.profession] = (minutes[s.recipe.profession] ?? 0) + s.minutes;
  const unpriced = rows.filter((r) => r.cost === null).map((r) => r.id);
  return {
    crafts,
    steps,
    rows,
    stashUsed: used,
    spare,
    minutes: steps.reduce((sum, s) => sum + s.minutes, 0),
    minutesBy: minutes,
    days: rows.some((r) => !r.bought && r.days === null) ? null : Math.max(0, ...rows.map((r) => r.days ?? 0)),
    quality: recipe.quality ? { ...recipe.quality, procPct, expected: (crafts * procPct) / 100, atLeastOne: chanceOfOne(procPct, crafts) } : null,
    money: money(recipe, crafts, perCraft(recipe), { rows, unpriced, prices, procPct, fee }),
  };
}

const catalogueOrder = new Map(CRAFT_ITEMS.map((i, n) => [i.id, n]));
const orderOf = (id) => catalogueOrder.get(id) ?? CRAFT_ITEMS.length;

/** Cost, sale and profit for the order at the prices given; null where a price is missing. `known` is the cost so far. */
function money(recipe, crafts, perCraft, { rows, unpriced, prices, procPct, fee }) {
  const known = rows.reduce((sum, r) => sum + (r.cost ?? 0), 0);
  const cost = unpriced.length ? null : known;
  const at = (q) => (prices[priceKey(recipe.output.defId, q)] > 0 ? prices[priceKey(recipe.output.defId, q)] : null);
  let each = at(null);
  if (recipe.quality) {
    const base = at(recipe.quality.base);
    const proc = at(recipe.quality.proc);
    each = base === null || proc === null ? null : base * (1 - procPct / 100) + (proc * procPct) / 100;
  }
  const sale = each === null ? null : each * perCraft * crafts * (1 - fee);
  return { known, cost, sale, profit: cost === null || sale === null ? null : sale - cost, unpriced };
}

/**
 * What products sell for after the fee, at the prices given: `[[recipe, crafts]]` -> the Gold for those with every price
 * they need, and what is still without one, as `{recipe, quality}`.
 */
export function saleOf(products, o = {}) {
  const sales = products.map(([recipe, crafts]) => ({ recipe, sale: breakdown(recipe, 1, { ...o, crafts }).money.sale }));
  return { gold: sales.reduce((sum, x) => sum + (x.sale ?? 0), 0), unpriced: products.flatMap(([recipe]) => pricesOf(recipe).filter((p) => !(o.prices?.[p.key] > 0)).map((p) => ({ recipe, quality: p.quality }))) };
}

/** Skill and XP after a breakdown's own-profession crafts, made in the order listed; null when one is still locked. */
export function xpOf(steps, profession, skill, xp = 0) {
  let state = { skill, xp };
  let gained = 0;
  for (const s of steps) {
    if (s.recipe.profession !== profession) continue;
    if (s.recipe.skill > state.skill) return null;
    const next = applyCraftXp(state, s.recipe, s.count);
    gained += next.gained;
    state = next;
  }
  return { skill: state.skill, xp: state.xp, gained };
}

/** How many crafts of a recipe the stash covers, making parts of the same profession on the way. */
export function craftableFrom(recipe, stash, o = {}) {
  const fits = (n) => breakdown(recipe, 1, { ...o, crafts: n, stash }).rows.every((r) => r.short <= 0);
  if (!fits(1)) return 0;
  let lo = 1;
  let hi = 2;
  while (hi < 1e6 && fits(hi)) { lo = hi; hi *= 2; }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}
