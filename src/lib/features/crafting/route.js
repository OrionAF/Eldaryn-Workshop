/**
 * route.js - the skill planner: which recipes to craft, in which order, to take a profession from one
 * skill to another. Method: docs/Reference/crafting-planner.md.
 *
 * A craft's XP fades as skill passes its recipe, and parts made early can be used later, so the choice is
 * a linear programme: how often to craft each recipe in each band of skill (a stretch where no recipe's XP
 * changes), with every part made before it is used. Goals:
 *   'days'  fewest days, given what drops in a day and how many hearths run
 *   'time'  least time on the hearth
 *   'gold'  least Gold, every material valued at the price given for it, also one already held (it could be sold);
 *           one without a price can be used as far as the stash goes
 * The programme is in `program.js`. Its optimum is fractional; `rounding.js` turns it into whole batches and replays
 * them with the client's own XP rule, so the steps shown are always a route that works; `tidy.js` makes them fewer. `bound` is the optimum they are
 * measured against. When each step is finished is in `schedule.js`, the steps as shown in `stages.js`.
 */
import { SKILL_CAP, isMaterial, isPart } from '../../game/crafting.js';
import { clampSkillXp } from '../../engine/crafting/xp.js';
import { PRECIOUS, context, solve } from './program.js';
import { integerise } from './rounding.js';
import { totals } from './schedule.js';
import { tidy } from './tidy.js';

/** How far over the bound a Market route may end before it is compared with one that does not trade. */
const SUSPECT = 1.05;
/** Shares of irreplaceable stock held back, one after another, when rounding runs out of it. */
const MARGINS = [0, 0.03, 0.1, 0.3];

/**
 * Plan a route.
 * @param {{profession: string, specialization?: string|null, skill: number, xp?: number, target?: number,
 *   goal?: 'days'|'time'|'gold', hearths?: number, bellowsPct?: number, smeltPct?: number,
 *   stash?: Record<string, number>, income?: {items: Record<string, number>, gold: number},
 *   prices?: Record<string, number>, market?: boolean, fee?: number, now?: number|null}} input `stash.gold` is the Gold held;
 *   `now` (ms) makes the goal 'days' keep to the game's daily skill limit, null ignores it
 * @returns {{ok: true, steps: Object[], totals: Object, stock: Object, bound: number, score: number, skill: number}
 *   | {ok: false, reason: 'done'|'blocked', reach?: number, missing?: string[], partial?: Object|null}} `partial` is the
 *   route to `reach`; `missing` the
 *   materials that would open the way and `gold` whether Gold to buy with is (also) short
 */
export function planRoute(input) {
  const from = Math.min(SKILL_CAP, Math.max(1, Math.floor(input.skill) || 1));
  const to = Math.min(SKILL_CAP, Math.max(1, Math.floor(input.target ?? SKILL_CAP)));
  const xp = clampSkillXp(from, input.xp ?? 0);
  if (from >= to) return { ok: false, reason: 'done' };
  const ctx = context(input);
  const found = attempt(ctx, from, xp, to);
  if (!found) return blocked(ctx, from, xp, to);
  const route = finish(ctx, found.run, found.sol);
  if (ctx.goal !== 'days' || !ctx.market || route.score <= route.bound * SUSPECT) return route;
  // one unit too many of something very dear can cost more days than trading saves: never do worse than not trading
  const alone = planRoute({ ...input, market: false });
  return alone.ok && alone.score < route.score ? alone : route;
}

/** Solve and round; where rounding runs out of something irreplaceable, again with more of it held back. */
function attempt(ctx, from, xp, to, margins = MARGINS, rough = false) {
  let first = null;
  for (const margin of margins) {
    const sol = solve(ctx, from, xp, to, margin);
    if (!sol) return null;
    first ??= sol;
    const plan = integerise(ctx, sol, from, xp, to);
    const run = plan && tidy(ctx, plan, from, xp, to, rough);
    if (run) return { run, sol: first };
  }
  return null;
}

/**
 * The stash once `steps` (the first ones of a route) are made: parts made and used, materials spent, and what has
 * dropped, been bought and been sold by the day the last of them is finished. Gold only moves when the Market is used.
 * Without `drops` only the crafts count, for somebody who enters their materials by hand.
 */
export function stockAfter(input, steps, { drops = true } = {}) {
  const ctx = context(input);
  const stock = { ...ctx.stash };
  const put = (key, n) => { stock[key] = (stock[key] ?? 0) + n; };
  for (const { recipe, count } of steps) {
    for (const { key, qty } of recipe.inputs) put(key, -qty * count);
    if (isPart(recipe.output.defId)) put(recipe.output.defId, ctx.output(recipe) * count);
  }
  const { day = 0, trade } = steps.at(-1) ?? {};
  if (drops && ctx.goal === 'days') {
    for (const [key, perDay] of Object.entries(ctx.income.items ?? {})) put(key, perDay * day);
    if (trade) {
      put('gold', (ctx.income.gold ?? 0) * day);
      for (const [key, n] of Object.entries(trade.buys)) { put(key, n); put('gold', -n * ctx.price(key)); }
      for (const [key, n] of Object.entries(trade.sells)) { put(key, -n); put('gold', n * ctx.price(key) * (1 - ctx.fee)); }
    }
  }
  return Object.fromEntries(Object.entries(stock).map(([k, n]) => [k, Math.max(0, Math.round(n))]));
}

function finish(ctx, run, sol) {
  const { at, ...t } = totals(ctx, run, true);
  const bound = ctx.goal === 'days' ? sol.days
    : ctx.goal === 'time' ? sol.crafts.reduce((s, v) => s + v.n * ctx.minutes(v.r), 0)
      : sol.crafts.reduce((s, v) => s + v.n * v.r.inputs.reduce((g, { key, qty }) => g + (ctx.own.has(key) ? 0 : qty * (ctx.price(key) ?? 0)), 0), 0);
  const sameAs = new Map(ctx.classes.map((c) => [c.recipe.id, c.same]));
  return {
    ok: true,
    steps: run.steps.map((s, i) => ({ ...s, ...at[i], same: sameAs.get(s.recipe.id) ?? [s.recipe.id] })),
    totals: t,
    stock: run.stock,
    skill: run.skill,
    bound,
    score: ctx.goal === 'days' ? t.days : ctx.goal === 'time' ? t.minutes : t.gold,
  };
}

/** How far the profession can go, and what stops it there. */
function blocked(ctx, from, xp, to) {
  let lo = from;
  let hi = to - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (solve(ctx, from, xp, mid)) lo = mid;
    else hi = mid - 1;
  }
  // rounding can still fail at the last skills the programme allows: step back until a route works, then up again
  const works = (skill) => !!attempt(ctx, from, xp, skill, MARGINS, true);
  let failed = to;
  for (let back = 1; lo > from && !works(lo); back *= 2) { failed = lo; lo = Math.max(from, lo - back); }
  while (lo + 1 < failed && works(lo + 1)) lo += 1;
  const found = lo > from ? attempt(ctx, from, xp, lo) : null;
  return { ok: false, reason: 'blocked', reach: lo, ...obstacle(ctx, from, xp, lo + 1), partial: found ? finish(ctx, found.run, found.sol) : null };
}

/**
 * What is short for the next skill point, found by giving it: enough Gold, or else the fewest materials that open the
 * way, or materials and Gold together.
 */
function obstacle(ctx, from, xp, to) {
  const works = (c) => !!attempt(c, from, xp, to, MARGINS, true);
  const trades = ctx.goal === 'days' && ctx.market;
  if (trades && works({ ...ctx, freeGold: true, stash: { ...ctx.stash, gold: 1e15 } })) return { missing: [], gold: true };
  const given = (keys, gold = false) => {
    const c = context({ ...ctx.input, stash: { ...ctx.stash, ...Object.fromEntries(keys.map((k) => [k, 1e6])), ...(gold ? { gold: 1e15 } : {}) } });
    return gold ? { ...c, freeGold: true } : c;
  };
  // the precious ones first, so that they are the first to be found unnecessary
  let keys = [...new Set(ctx.classes.filter((c) => c.recipe.skill < to).flatMap((c) => c.recipe.inputs.map((i) => i.key)))]
    .filter((k) => isMaterial(k) && ctx.capped(k)).sort((a, b) => Number(PRECIOUS.has(b)) - Number(PRECIOUS.has(a)));
  const gold = trades && !works(given(keys));
  if (gold && !works(given(keys, true))) return { missing: keys, gold: false };
  for (const k of [...keys]) {
    const rest = keys.filter((x) => x !== k);
    if (works(given(rest, gold))) keys = rest;
  }
  return { missing: keys, gold };
}
