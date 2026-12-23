/**
 * program.js - the skill planner's linear programme: which recipes a path can level on, and how often to craft each in
 * each band of skill. Method: docs/Reference/crafting-planner.md. `route.js` turns the fractions into whole crafts.
 */
import { XP_FADE, isMaterial, isPart, recipesOf } from '../../game/crafting.js';
import { craftMinutes, craftXp, daysUntilSkill, totalXpAt } from '../../engine/crafting/xp.js';
import { solveMin } from '../../search/simplex.js';

export const DAY = 1440;
/**
 * What the average day a skill point is reached weighs against the last day: enough to choose, between two routes that
 * end together, the one that does not sit on a low skill while parts pile up.
 */
export const EARLY = 0.03;
/** The fewest rounds a route that waits for drops or Gold is planned in, where its skills allow. */
const FINE = 12;
export const GOALS = ['days', 'time', 'gold'];
/** Materials too rare to plan a levelling route around; they are used only when the player prices them. */
export const PRECIOUS = new Set(['binding_essence', 'astral_shard']);

const classKey = (r) => `${r.skill}|${r.baseXp}|${r.minutes}|${r.inputs.map((i) => `${i.key}:${i.qty}`).join(',')}`;

/** Own recipes with the interchangeable ones (the four seals, gem pairs) merged: `[{recipe, same: [ids]}]`. */
export function recipeClasses(profession, specialization) {
  const out = new Map();
  for (const r of recipesOf(profession, specialization)) {
    const k = isPart(r.output.defId) ? r.id : classKey(r);
    if (out.has(k)) out.get(k).same.push(r.id);
    else out.set(k, { recipe: r, same: [r.id] });
  }
  return [...out.values()];
}

/** The materials levelling a path can take: those of every recipe that needs no other profession's part and nothing precious. */
export function routeMaterials(profession, specialization) {
  const recipes = recipesOf(profession, specialization);
  const own = new Set(recipes.map((r) => r.output.defId));
  const keys = recipes.filter((r) => r.inputs.every(({ key }) => own.has(key) || (isMaterial(key) && !PRECIOUS.has(key)))).flatMap((r) => r.inputs.map((i) => i.key));
  return [...new Set(keys)].filter(isMaterial);
}

/**
 * Skill bands from `from` to `to` in which every recipe's XP is constant: `[{lo, hi, xp}]`. The ones that take most XP
 * are cut further until there are `atLeast`: each is a round in which to craft what has dropped or can be paid for.
 */
export function skillBands(recipes, from, xp, to, atLeast = 0) {
  const cuts = new Set([from, to]);
  for (const r of recipes) for (const { minDiff } of XP_FADE) {
    const s = r.skill + minDiff;
    if (s > from && s < to) cuts.add(s);
  }
  const edges = [...cuts].sort((a, b) => a - b);
  while (edges.length <= atLeast) {
    const wide = edges.slice(1).map((hi, i) => ({ i, hi, lo: edges[i], size: hi - edges[i] > 1 ? totalXpAt(hi) - totalXpAt(edges[i]) : 0 })).reduce((a, b) => (b.size > a.size ? b : a));
    if (!wide.size) break;
    edges.splice(wide.i + 1, 0, Math.ceil((wide.lo + wide.hi) / 2));
  }
  return edges.slice(0, -1).map((lo, i) => ({ lo, hi: edges[i + 1], xp: totalXpAt(edges[i + 1]) - totalXpAt(lo, i === 0 ? xp : 0) }));
}

/** The plan's fixed inputs, from a setup: see `planRoute`. */
export function context(input) {
  const { profession, specialization = null, goal = 'days', hearths = 1, bellowsPct = 0, smeltPct = 0, stash = {}, income = { items: {}, gold: 0 }, prices = {}, market = false, fee = 0.05, now = null } = input;
  const classes = recipeClasses(profession, specialization);
  const own = new Set(classes.filter((c) => isPart(c.recipe.output.defId)).map((c) => c.recipe.output.defId));
  const price = (id) => (prices[id] > 0 ? prices[id] : null);
  const canBuy = (id) => price(id) !== null && (goal === 'gold' || market);
  // a recipe is out when an input can be neither made, gathered nor bought
  const drops = (key) => isMaterial(key) && (goal === 'time' || (goal === 'days' && (income.items[key] ?? 0) > 0));
  const usable = (r) => r.inputs.every(({ key }) => own.has(key) || canBuy(key) || (stash[key] ?? 0) > 0 || (drops(key) && !PRECIOUS.has(key)));
  return {
    input, goal, hearths, specialization, market, fee, stash, income, prices, classes, own, price, canBuy,
    /** Only what the stash holds: no more of it will come. */
    capped: (key) => !own.has(key) && !canBuy(key) && !(drops(key) && !(goal === 'time' && PRECIOUS.has(key))),
    recipes: classes.filter((c) => usable(c.recipe)),
    minutes: (r) => craftMinutes(r, bellowsPct),
    /** Days until the game's daily limit lets a skill be reached. */
    allowedIn: (skill) => (now === null ? 0 : daysUntilSkill(skill, now)),
    // Efficient Smelting: each part craft may give one extra piece
    output: (r) => r.output.qty + (isPart(r.output.defId) ? smeltPct / 100 : 0),
  };
}

/**
 * Build and solve the linear programme for one target.
 * Columns: crafts of each recipe in each band, then (goal 'days') the days spent in each band, then units bought
 * and sold. Cumulative rows per band keep the order honest: a part exists before it is used, a material has
 * dropped before it is spent, each band's crafts fit the hearths in that band's days, and no band ends before the
 * daily limit allows its skill. `margin` holds back a share
 * of what cannot be replaced (capped stock, the Gold held), so that rounding up has something to take from.
 */
export function solve(ctx, from, xp, to, margin = 0) {
  const days = ctx.goal === 'days';
  const bands = skillBands(ctx.recipes.map((c) => c.recipe), from, xp, to, days ? FINE : 0);
  const vars = []; // {r, b, xp}
  const usedParts = new Set(ctx.recipes.flatMap((c) => c.recipe.inputs.map((i) => i.key)).filter((k) => ctx.own.has(k)));
  bands.forEach((band, b) => {
    for (const { recipe } of ctx.recipes) {
      if (recipe.skill > band.lo) continue;
      const each = craftXp(band.lo, recipe);
      if (each > 0 || usedParts.has(recipe.output.defId)) vars.push({ r: recipe, b, xp: each });
    }
  });
  const raw = [...new Set(ctx.recipes.flatMap((c) => c.recipe.inputs.map((i) => i.key)).filter((k) => !ctx.own.has(k)))];
  let width = vars.length;
  const dayAt = days ? bands.map(() => width++) : [];
  const uses = (v, key) => v.r.inputs.find((i) => i.key === key)?.qty ?? 0;
  const upTo = (b) => dayAt.slice(0, b + 1);
  const last = bands.length - 1;
  // when things are bought and sold, as [band, column]: on the Market the Gold has to be there by the band it is spent in
  const trades = (spots) => spots.map((b) => [b, width++]);
  const by = (list, b) => (list ?? []).flatMap(([at, j]) => (at <= b ? [j] : []));
  const every = bands.map((_, b) => b);
  const buyAt = new Map(raw.filter((k) => ctx.canBuy(k)).map((k) => [k, trades(days ? every.filter((b) => vars.some((v) => v.b === b && uses(v, k))) : [0])]));
  const sellAt = new Map(days && ctx.market ? Object.keys(ctx.income.items).filter((k) => ctx.price(k) && ctx.income.items[k] > 0).map((k) => [k, trades(every)]) : []);

  const rows = [];
  bands.forEach((band, b) => {
    // each band's XP is filled exactly (>= and <=)
    const coef = vars.flatMap((v, j) => (v.b === b && v.xp > 0 ? [[j, v.xp]] : []));
    rows.push({ coef, rhs: band.xp }, { coef: coef.map(([j, x]) => [j, -x]), rhs: -band.xp });
    if (days) rows.push({ coef: [...vars.flatMap((v, j) => (v.b === b ? [[j, -ctx.minutes(v.r)]] : [])), [dayAt[b], DAY * ctx.hearths]], rhs: 0 });
    if (days && ctx.allowedIn(band.hi) > 0) rows.push({ coef: upTo(b).map((j) => [j, 1]), rhs: ctx.allowedIn(band.hi) });
  });
  for (const part of usedParts) {
    for (let b = 0; b < bands.length; b++) {
      if (!vars.some((v) => v.b === b && uses(v, part))) continue;
      const coef = vars.flatMap((v, j) => {
        const q = v.b > b ? 0 : (v.r.output.defId === part ? ctx.output(v.r) : 0) - uses(v, part);
        return q === 0 ? [] : [[j, q]];
      });
      rows.push({ coef, rhs: -(ctx.stash[part] ?? 0) });
    }
  }
  for (const key of new Set([...raw, ...sellAt.keys()])) {
    if (ctx.goal === 'time' && isMaterial(key) && !PRECIOUS.has(key)) continue; // gathered at leisure
    const perDay = ctx.income.items?.[key] ?? 0;
    // Cheapest values a priced material in full, held or not; anything else starts from the stash
    const held = ctx.goal === 'gold' && ctx.canBuy(key) ? 0 : (ctx.stash[key] ?? 0) * (ctx.capped(key) ? 1 - margin : 1);
    const row = (b) => {
      const coef = vars.flatMap((v, j) => (v.b <= b && uses(v, key) ? [[j, -uses(v, key)]] : []));
      if (perDay > 0) for (const j of upTo(b)) coef.push([j, perDay]);
      for (const j of by(buyAt.get(key), b)) coef.push([j, 1]);
      for (const j of by(sellAt.get(key), b)) coef.push([j, -1]);
      return coef;
    };
    if (days) for (let b = 0; b < last; b++) if (sellAt.has(key) || vars.some((v) => v.b === b && uses(v, key))) rows.push({ coef: row(b), rhs: -held });
    rows.push({ coef: row(last), rhs: -held });
  }
  if (days && buyAt.size && !ctx.freeGold) {
    // scaled to the dearest price: coefficients millions apart cost the solver its precision
    const scale = Math.max(1, ctx.income.gold ?? 0, ...[...buyAt.keys(), ...sellAt.keys()].map(ctx.price));
    for (const b of every) {
      const coef = [
        ...[...buyAt].flatMap(([k, list]) => by(list, b).map((j) => [j, -ctx.price(k) / scale])),
        ...[...sellAt].flatMap(([k, list]) => by(list, b).map((j) => [j, (ctx.price(k) * (1 - ctx.fee)) / scale])),
      ];
      if (ctx.income.gold > 0) for (const j of upTo(b)) coef.push([j, ctx.income.gold / scale]);
      rows.push({ coef, rhs: (-(ctx.stash.gold ?? 0) * (1 - margin)) / scale });
    }
  }

  // Objective, with small weights on material and hearth use so equal routes resolve to the leaner one, and on
  // parts made long before anything needs them.
  const costs = new Array(width).fill(0);
  const scarcity = (v) => v.r.inputs.reduce((sum, { key, qty }) => sum + (ctx.own.has(key) ? 0 : qty / Math.max(0.2, ctx.income.items?.[key] ?? 1)), 0);
  const [wScarce, wMinutes] = { days: [1e-4, 1e-6], time: [1e-3, 1], gold: [1e-4, 1e-4] }[ctx.goal];
  vars.forEach((v, j) => { costs[j] = wScarce * scarcity(v) + wMinutes * ctx.minutes(v.r) * (v.xp > 0 ? 1 : 1 + 1e-3 * (bands.length - v.b)); });
  // a day spent early delays every band after it
  dayAt.forEach((j, b) => { costs[j] = 1 + EARLY * (1 - b / bands.length); });
  // days: a nudge towards the smaller bill, scaled so that it stays a nudge at any price level
  const dearest = Math.max(1, ...[...buyAt.keys()].map(ctx.price));
  for (const [k, list] of buyAt) for (const [, j] of list) costs[j] = ctx.goal === 'gold' ? ctx.price(k) : (1e-7 * ctx.price(k)) / dearest;

  const sol = solveMin(costs, rows);
  if (sol.status !== 'optimal') return null;
  const crafts = vars.map((v, j) => ({ ...v, n: sol.x[j] })).filter((v) => v.n > 1e-6);
  return { bands, crafts, days: dayAt.reduce((sum, j) => sum + sol.x[j], 0) };
}
