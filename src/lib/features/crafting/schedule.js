/**
 * schedule.js - when each step of a route can be finished, and what is bought and sold for it. The hearths run one step
 * after another, and a step waits until its materials have dropped or, on the Market, can be paid for, and until the
 * game's daily limit allows the skill it ends at.
 * Method: docs/Reference/crafting-planner.md.
 */
import { isMaterial } from '../../game/crafting.js';
import { craftXp } from '../../engine/crafting/xp.js';
import { DAY } from './program.js';

/**
 * Materials and parts a simulated route takes from outside, with days, hearth time and Gold. `record` also says, per
 * step, what has been bought and sold by then.
 */
export function totals(ctx, run, record = false) {
  const need = {};
  for (const s of run.steps) for (const { key, qty } of s.recipe.inputs) if (!ctx.own.has(key)) need[key] = (need[key] ?? 0) + qty * s.count;
  const minutes = run.steps.reduce((sum, s) => sum + s.minutes, 0);
  const plan = ctx.goal === 'days' && ctx.market ? traded(ctx, run, need, record) : gathered(ctx, run, need);
  const worth = (map) => Object.entries(map).reduce((sum, [k, q]) => sum + (ctx.price(k) ?? 0) * q, 0);
  return { need, minutes, gold: worth(ctx.goal === 'gold' ? need : plan.buys), ...plan };
}

/**
 * The first day the daily limit lets a step end where it does. XP past the limit is lost; as long as that is less than
 * one craft's worth, the step need not wait for the skill point after it.
 */
const allowed = (ctx, s) => ctx.allowedIn(s.to + (s.gained > 0 && s.toXp >= Math.max(1, craftXp(s.to, s.recipe)) ? 1 : 0));

/** Without the Market: materials that never drop are at hand. `waits` names the material a step waited for, or 'limit'. */
function gathered(ctx, run, need) {
  const used = {};
  const perDay = (k) => ctx.income.items?.[k] ?? 0;
  let t = 0;
  const at = run.steps.map((s) => {
    t += s.minutes / (DAY * ctx.hearths);
    let waits = null;
    for (const { key, qty } of s.recipe.inputs) {
      if (ctx.own.has(key)) continue;
      used[key] = (used[key] ?? 0) + qty * s.count;
      const ready = perDay(key) > 0 ? (used[key] - (ctx.stash[key] ?? 0)) / perDay(key) : 0;
      if (ready > t) { t = ready; waits = key; }
    }
    if (allowed(ctx, s) > t) { t = allowed(ctx, s); waits = 'limit'; }
    return { day: t, waits };
  });
  const buys = Object.fromEntries(Object.entries(need).filter(([k, q]) => perDay(k) === 0 && q > (ctx.stash[k] ?? 0)).map(([k, q]) => [k, q - (ctx.stash[k] ?? 0)]));
  return { days: t, at, buys, sells: {} };
}

/** Everything a route can buy or sell, with what is held, what drops in a day and what one sells for. */
function goodsOf(ctx, need) {
  const { items = {} } = ctx.income;
  const sellable = (k) => !!ctx.price(k) && isMaterial(k) && items[k] > 0;
  return [...new Set([...Object.keys(need), ...Object.keys(items).filter(sellable)])].map((k) => ({
    k, price: ctx.price(k), rate: items[k] ?? 0, held: ctx.stash[k] ?? 0, takes: sellable(k) ? ctx.price(k) * (1 - ctx.fee) : 0,
  }));
}

/**
 * On the Market: a shortfall is bought with the Gold held, the Gold that drops and what surplus materials sell for after
 * the fee. A material may be sold although a later step takes it, as long as enough more of it will have dropped by
 * then: the hearths cannot get to that step sooner than its crafts take. Nothing bought is taken back, only sold on.
 * `waits` names a material without a price, 'gold' or 'limit' (the daily skill limit).
 */
function traded(ctx, run, need, record) {
  const goods = goodsOf(ctx, need);
  const G = goods.length;
  const work = run.steps.map((s) => s.minutes / (DAY * ctx.hearths));
  const used = []; // per step and good: taken by this step and the ones before it
  run.steps.forEach((s, i) => used.push(goods.map((g, n) => (used[i - 1]?.[n] ?? 0) + (s.recipe.inputs.find((x) => x.key === g.k)?.qty ?? 0) * s.count)));
  const keep = new Array(used.length); // what must not be sold at that step
  for (let i = used.length - 1; i >= 0; i--) keep[i] = used[i].map((u, n) => (keep[i + 1] ? Math.max(u, keep[i + 1][n] - goods[n].rate * work[i + 1]) : u));
  const bought = new Float64Array(G); // so far
  const sold = new Float64Array(G);
  const purse = (t) => (ctx.stash.gold ?? 0) + (ctx.income.gold ?? 0) * t;
  const buysBy = (n, i, t) => Math.max(bought[n], used[i][n] + sold[n] - goods[n].held - goods[n].rate * t);
  const sellsBy = (n, i, t) => Math.max(sold[n], goods[n].takes ? goods[n].held + bought[n] + goods[n].rate * t - keep[i][n] : 0);
  const ready = (i, t) => {
    let left = purse(t) + 1e-6;
    for (let n = 0; n < G; n++) {
      const buys = buysBy(n, i, t);
      if (goods[n].price) left += goods[n].takes * sellsBy(n, i, t) - goods[n].price * buys;
      else if (buys >= 1e-6) return false;
    }
    return left >= 0;
  };
  const list = (of) => Object.fromEntries(goods.flatMap((g, n) => (g.price && of[n] > 1e-6 ? [[g.k, of[n]]] : [])));

  let t = 0;
  const at = used.map((_, i) => {
    const limit = allowed(ctx, run.steps[i]);
    const from = Math.max(t + work[i], limit);
    const held = from > t + work[i];
    t = firstTime((x) => ready(i, x), from);
    const waits = t <= from + 1e-6 ? (held ? 'limit' : null) : (goods.find((g, n) => !g.price && g.rate > 0 && (used[i][n] - g.held) / g.rate > t - 1e-3)?.k ?? 'gold');
    let short = -purse(t);
    for (let n = 0; n < G; n++) {
      bought[n] = buysBy(n, i, t);
      short += (goods[n].price ?? 0) * bought[n] - goods[n].takes * sold[n];
    }
    if (short > 1e-6) {
      // sell no more than the purchases ask for, the most valuable surplus first
      const offers = goods.map((g, n) => ({ n, more: sellsBy(n, i, t) - sold[n], takes: g.takes })).filter((o) => o.more > 0).sort((a, b) => b.more * b.takes - a.more * a.takes);
      for (const o of offers) {
        const q = Math.min(o.more, short / o.takes);
        sold[o.n] += q;
        short -= q * o.takes;
        if (short <= 1e-6) break;
      }
    }
    return record ? { day: t, waits, trade: { buys: list(bought), sells: list(sold) } } : { day: t, waits };
  });
  // over the whole route, a material bought early and sold on later counts once, as the difference
  const net = (of, other) => list(of.map((x, n) => x - other[n]));
  return { days: t, at, buys: net(bought, sold), sells: net(sold, bought) };
}

/** First time from `lo` on that `ready` holds, by bisection; `ready` must stay true once it is. */
function firstTime(ready, lo) {
  if (ready(lo)) return lo;
  let step = 1;
  while (!ready(lo + step)) { if (step > 1e6) return Infinity; step *= 2; }
  let a = lo;
  let b = lo + step;
  for (let i = 0; i < 24; i++) {
    const mid = (a + b) / 2;
    if (ready(mid)) b = mid;
    else a = mid;
  }
  return b;
}
