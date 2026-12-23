import { describe, expect, it } from 'vitest';
import { dailyIncome } from './income.js';
import { GOALS } from './program.js';
import { planRoute, stockAfter } from './route.js';
import { stages } from './stages.js';
import { CRAFT_PATHS, isPart } from '../../game/crafting.js';
import { applyCraftXp, daysUntilSkill, skillCeiling } from '../../engine/crafting/xp.js';

const PATHS = CRAFT_PATHS.map((p) => [p.profession, p.specialization]);
const income = dailyIncome({ band: 'E', raid: 'raid_5', raidSteps: 6 });
const prices = { iron_ore: 400, cobalt_ore: 900, runic_ore: 3000, uncut_crystal: 500, arcane_dust: 300, binding_resin: 600, ancient_fragment: 350, moonstone: 900, spirit_wisp: 700, runic_catalyst: 4000, sunstone: 4000 };
const base = { skill: 1, income, hearths: 1, prices };
const plan = (profession, specialization, o = {}) => planRoute({ ...base, profession, specialization, ...o });

/** Replays a route with the client's XP rule and nothing else, the way a player would craft it. */
function replay(route, { skill = 1, xp = 0, stash = {} } = {}) {
  let state = { skill, xp };
  const stock = { ...stash };
  for (const { recipe, count } of route.steps) {
    expect(recipe.skill).toBeLessThanOrEqual(state.skill);
    for (const { key, qty } of recipe.inputs) {
      if (isPart(key)) expect((stock[key] ?? 0) - qty * count, `${recipe.id} short of ${key}`).toBeGreaterThanOrEqual(-1e-6);
      stock[key] = (stock[key] ?? 0) - qty * count;
    }
    stock[recipe.output.defId] = (stock[recipe.output.defId] ?? 0) + recipe.output.qty * count;
    state = applyCraftXp(state, recipe, count);
  }
  return state;
}

describe('planRoute', () => {
  it('covers the five paths', () => {
    expect(PATHS).toHaveLength(5);
  });

  for (const [profession, specialization] of PATHS) {
    for (const goal of GOALS) {
      it(`${specialization ?? profession} reaches 200 for "${goal}" with whole crafts and nothing missing`, () => {
        const route = plan(profession, specialization, { goal });
        expect(route.ok).toBe(true);
        expect(route.steps.every((s) => Number.isInteger(s.count) && s.count > 0)).toBe(true);
        expect(replay(route).skill).toBe(200);
        // the rounding may beat the bound by a craft or two: the last craft of a band overshoots into the next
        expect(route.score / route.bound).toBeGreaterThan(0.99);
        expect(route.score / route.bound).toBeLessThan(1.04);
      });
    }
  }

  it('puts the market to work: buying what is short is never slower', () => {
    const slow = plan('JEWELCRAFTING', null);
    const fast = plan('JEWELCRAFTING', null, { market: true });
    expect(fast.totals.days).toBeLessThan(slow.totals.days);
    const { buys, sells, days } = fast.totals;
    const paid = Object.entries(buys).reduce((g, [k, q]) => g + q * prices[k], 0);
    const earned = Object.entries(sells).reduce((g, [k, q]) => g + q * prices[k] * 0.95, 0) + income.gold * days;
    expect(paid).toBeLessThanOrEqual(earned * 1.0001);
    expect(Object.keys(buys).filter((k) => sells[k])).toEqual([]);
  });

  it('keeps true books on the Market: at every step the Gold is there and no material is short', () => {
    for (const [p, s] of PATHS) for (const skill of [1, 102, 168]) {
      const input = { profession: p, specialization: s, skill, goal: 'days', market: true, prices, income, stash: { gold: 5000, iron_ore: 40, cobalt_ore: 300 } };
      const route = planRoute(input);
      const own = new Set(route.steps.map((x) => x.recipe.output.defId));
      const used = {};
      let last = { buys: {}, sells: {} };
      for (const x of route.steps) {
        const { buys, sells } = x.trade;
        for (const i of x.recipe.inputs) if (!own.has(i.key)) used[i.key] = (used[i.key] ?? 0) + i.qty * x.count;
        for (const k of Object.keys({ ...used, ...buys, ...sells })) {
          const left = (input.stash[k] ?? 0) + (income.items[k] ?? 0) * x.day + (buys[k] ?? 0) - (sells[k] ?? 0) - (used[k] ?? 0);
          expect(left, `${p} ${skill} ${k} on day ${x.day}`).toBeGreaterThan(-1e-3);
          expect(buys[k] ?? 0).toBeGreaterThanOrEqual((last.buys[k] ?? 0) - 1e-6); // a trade is never undone
          expect(sells[k] ?? 0).toBeGreaterThanOrEqual((last.sells[k] ?? 0) - 1e-6);
        }
        const sum = (map, rate) => Object.entries(map).reduce((g, [k, q]) => g + q * prices[k] * rate, 0);
        expect(input.stash.gold + income.gold * x.day + sum(sells, 0.95) - sum(buys, 1)).toBeGreaterThan(-1);
        last = x.trade;
      }
    }
  });

  it('starts from the skill, XP and stash given', () => {
    const start = { skill: 87, xp: 120, stash: { gem_blank: 50, uncut_crystal: 2000, arcane_dust: 3000 } };
    const route = plan('JEWELCRAFTING', null, start);
    expect(route.steps[0]).toMatchObject({ from: 87, fromXp: 120 });
    expect(replay(route, start).skill).toBe(200);
    expect(route.totals.days).toBeLessThan(plan('JEWELCRAFTING', null, { skill: 87, xp: 120 }).totals.days);
  });

  it('is faster with more hearths, Bellows and Efficient Smelting', () => {
    const slow = plan('BLACKSMITHING', 'ARMORSMITHING');
    const quick = plan('BLACKSMITHING', 'ARMORSMITHING', { hearths: 3, bellowsPct: 30, smeltPct: 10 });
    expect(quick.totals.days).toBeLessThan(slow.totals.days);
  });

  it('never spends Binding Essence or Astral Shards on levelling unless they are priced', () => {
    for (const [p, s] of PATHS) {
      const { need } = plan(p, s, { goal: 'time' }).totals;
      expect(need.binding_essence ?? 0).toBe(0);
      expect(need.astral_shard ?? 0).toBe(0);
    }
  });

  it('says how far it can go and what is missing, with the route that far', () => {
    const route = plan('BLACKSMITHING', 'WEAPONSMITHING', { income: dailyIncome({ band: 'A', raid: 'raid_1', raidSteps: 6 }), prices: {} });
    expect(route).toMatchObject({ ok: false, reason: 'blocked', missing: ['cobalt_ore'] });
    expect(route.partial.skill).toBeGreaterThanOrEqual(route.reach);
    expect(replay(route.partial).skill).toBe(route.partial.skill);
  });

  it('answers at once when there is nothing to do or nothing drops', () => {
    expect(plan('ARTIFICING', null, { skill: 200 })).toEqual({ ok: false, reason: 'done' });
    expect(plan('ARTIFICING', null, { skill: 50, target: 50 })).toEqual({ ok: false, reason: 'done' });
    expect(plan('ARTIFICING', null, { income: { gold: 0, items: {} } })).toMatchObject({ ok: false, reason: 'blocked', reach: 1, missing: ['ancient_fragment'], partial: null });
  });

  it('days run forwards and a waiting step names a material the route uses', () => {
    const route = plan('ARTIFICING', null);
    let day = 0;
    for (const s of route.steps) {
      expect(s.day).toBeGreaterThanOrEqual(day);
      day = s.day;
      if (s.waits) expect(s.recipe.inputs.map((i) => i.key)).toContain(s.waits);
    }
    expect(route.totals.days).toBeCloseTo(day, 6);
  });
});

describe('planRoute over many setups', () => {
  // a small LCG: the same setups every run
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const pick = (list) => list[rnd(list.length)];

  it('always finds a working route where everything drops, close to the bound', () => {
    for (let i = 0; i < 60; i++) {
      const [p, s] = pick(PATHS);
      const skill = 1 + rnd(198);
      const start = { skill, xp: rnd(25), stash: rnd(2) ? { iron_ore: rnd(2000), arcane_dust: rnd(2000), iron_ingot: rnd(300), glyph_blank: rnd(50) } : {} };
      const o = { ...start, goal: pick(GOALS), target: skill + 1 + rnd(200 - skill), hearths: 1 + rnd(3), bellowsPct: 6 * rnd(6), smeltPct: 2 * rnd(6), market: !!rnd(2), income: dailyIncome({ band: pick(['C', 'D', 'E']), raid: pick(['raid_3', 'raid_4', 'raid_5']), raidSteps: rnd(9) }) };
      const label = JSON.stringify({ p, s, ...o, income: undefined });
      const route = plan(p, s, o);
      expect(route.ok, label).toBe(true);
      expect(route.skill, label).toBeGreaterThanOrEqual(o.target);
      let state = { skill, xp: start.xp };
      for (const step of route.steps) {
        expect(step.recipe.skill, label).toBeLessThanOrEqual(state.skill);
        state = applyCraftXp(state, step.recipe, step.count);
      }
      expect(state.skill, label).toBe(route.skill);
      for (const [id, n] of Object.entries(route.stock)) if (isPart(id) && !route.totals.need[id]) expect(n, `${label} ${id}`).toBeGreaterThanOrEqual(-1e-6);
      // rounding weighs more on a short hop: one craft can be most of it
      if (o.target - skill > 60) expect(route.score / route.bound, label).toBeLessThan(1.1);
    }
  });

  it('does not sit on a low skill while parts pile up', () => {
    const route = plan('BLACKSMITHING', 'ARMORSMITHING', { income: dailyIncome({ band: 'D', raid: 'raid_3', raidSteps: 6 }) });
    expect(route.steps.find((s) => s.to >= 100).day).toBeLessThan(route.totals.days / 2);
  });
});

describe('what cannot be replaced', () => {
  const jewel = { profession: 'JEWELCRAFTING', specialization: null, skill: 30, target: 60 };
  const none = { items: {}, gold: 0 };
  const used = (r, id) => r.steps.reduce((n, s) => n + (s.recipe.inputs.find((i) => i.key === id)?.qty ?? 0) * s.count, 0);

  it('never spends more of a material than the stash holds when no more will come', () => {
    for (const market of [false, true]) {
      const r = planRoute({ ...jewel, goal: 'days', market, income: none, stash: { uncut_crystal: 1e5, arcane_dust: 1e5, binding_resin: 5 } });
      const route = r.ok ? r : r.partial;
      expect(used(route, 'binding_resin')).toBeLessThanOrEqual(5);
      expect(Number.isFinite(route.totals.days)).toBe(true);
      if (!r.ok) expect(r.missing).toContain('binding_resin');
    }
  });

  it('says it is Gold that is short when everything has a price', () => {
    const r = planRoute({ ...jewel, skill: 1, target: 100, goal: 'days', market: true, income: none, stash: { gold: 1000 }, prices: { uncut_crystal: 10, arcane_dust: 10, binding_resin: 10 } });
    expect(r).toMatchObject({ ok: false, missing: [], gold: true });
  });
});

describe('what stops a blocked route', () => {
  const none = { items: {}, gold: 0 };

  it('names only materials that would open the way', () => {
    // band A and the first raid give ore and dust, but no Cobalt; Runic Ore and the rest do not matter yet
    const r = planRoute({ profession: 'BLACKSMITHING', specialization: 'ACCESSORY', skill: 1, goal: 'days', income: dailyIncome({ band: 'A', raid: 'raid_1', raidSteps: 6 }) });
    expect(r).toMatchObject({ reason: 'blocked', missing: ['cobalt_ore'], gold: false });
  });

  it('names Gold, not the ore it would buy or ore that no longer matters', () => {
    const input = { profession: 'BLACKSMITHING', specialization: 'ACCESSORY', skill: 150, goal: 'days', market: true, income: none, stash: { gold: 3000, iron_ore: 4 }, prices: { cobalt_ore: 50, runic_ore: 400, arcane_dust: 50, binding_resin: 50 } };
    const r = planRoute(input);
    expect(r).toMatchObject({ reason: 'blocked', gold: true, missing: [] });
    expect(planRoute({ ...input, stash: { ...input.stash, gold: 1e9 } }).ok).toBe(true);
  });
});

it('never does worse with the Market on than with it off', () => {
  const input = { profession: 'JEWELCRAFTING', specialization: null, skill: 181, target: 194, goal: 'days', income: dailyIncome({ band: 'D', raid: 'raid_3', raidSteps: 6 }), stash: {} };
  for (const dear of [1e4, 1e9]) {
    const on = planRoute({ ...input, market: true, prices: { cobalt_frame: dear, runic_catalyst: dear } });
    expect(on.score).toBeLessThanOrEqual(planRoute(input).score * 1.05);
  }
});

describe('Cheapest with a stash', () => {
  const art = { profession: 'ARTIFICING', specialization: null, skill: 1, target: 45, goal: 'gold', prices: { ancient_fragment: 10, arcane_dust: 1000, binding_resin: 10 } };

  it('values what is held, so a stash does not change which route is cheapest', () => {
    const bare = planRoute(art);
    const rich = planRoute({ ...art, stash: { arcane_dust: 3000 } });
    expect(rich.totals.gold).toBe(bare.totals.gold);
    expect(rich.score).toBeGreaterThanOrEqual(rich.bound * 0.99);
  });

  it('uses a material without a price as far as the stash goes', () => {
    const jewel = { profession: 'JEWELCRAFTING', specialization: null, skill: 1, target: 15, goal: 'gold' };
    expect(planRoute({ ...jewel, stash: { uncut_crystal: 1e5 } }).ok).toBe(true);
    expect(planRoute({ ...jewel, stash: { uncut_crystal: 3 } })).toMatchObject({ ok: false, missing: ['uncut_crystal'] });
  });
});

describe('stockAfter', () => {
  const income = { items: { uncut_crystal: 20, arcane_dust: 20, binding_resin: 9, moonstone: 5, runic_catalyst: 1.4, sunstone: 1 }, gold: 4000 };
  const follow = (input) => {
    let now = input;
    let days = 0;
    for (let i = 0; i < 80; i++) {
      const r = planRoute(now);
      if (!r.ok) break;
      const [g] = stages(r.steps);
      days += g.day;
      const last = g.steps.at(-1);
      const stash = stockAfter(now, g.steps);
      expect(Object.values(stash).every((n) => Number.isInteger(n) && n >= 0)).toBe(true);
      now = { ...now, skill: last.to, xp: last.toXp, stash };
    }
    return { days, skill: now.skill };
  };

  it('keeps the plan on course when the route is followed a stage at a time', () => {
    const input = { profession: 'JEWELCRAFTING', specialization: null, skill: 1, xp: 0, target: 200, goal: 'days', income, stash: {} };
    const market = { ...input, market: true, prices: { uncut_crystal: 30, arcane_dust: 80, binding_resin: 60, moonstone: 90, runic_catalyst: 400, sunstone: 400 } };
    for (const i of [input, { ...input, smeltPct: 10 }, market]) {
      const { days, skill } = follow(i);
      expect(skill).toBe(200);
      expect(Math.abs(days / planRoute(i).totals.days - 1)).toBeLessThan(0.05);
    }
  });

  it('credits what dropped by then', () => {
    const r = planRoute({ profession: 'JEWELCRAFTING', specialization: null, skill: 1, target: 30, goal: 'days', income });
    const day = r.steps.at(-1).day;
    const left = stockAfter({ profession: 'JEWELCRAFTING', goal: 'days', income }, r.steps);
    expect(left.binding_resin).toBe(Math.round(9 * day - (r.totals.need.binding_resin ?? 0)));
    expect(left.gold).toBeUndefined();
  });
});

describe('the daily skill limit', () => {
  const now = Date.parse('2026-12-20T06:00Z');

  it('no step ends above the limit of its day, with and without the Market', () => {
    // a full stash: nothing but the limit holds the route up
    const stash = Object.fromEntries(Object.keys(prices).map((k) => [k, 1e5]));
    for (const [p, s] of PATHS) for (const market of [false, true]) {
      const route = plan(p, s, { now, market, stash, hearths: 3 });
      expect(route.ok).toBe(true);
      let day = 0;
      for (const x of route.steps) {
        expect(x.day).toBeGreaterThanOrEqual(day);
        day = x.day;
        expect(skillCeiling(now + x.day * 86400000 + 1), `${p} skill ${x.to} on day ${x.day}`).toBeGreaterThanOrEqual(x.to);
      }
      expect(route.totals.days).toBeGreaterThanOrEqual(daysUntilSkill(200, now));
      expect(route.totals.days).toBeLessThan(daysUntilSkill(200, now) + 1);
      expect(route.steps.at(-1).waits).toBe('limit');
    }
  });

  it('changes nothing once it is gone, nor for the other goals', () => {
    const days = (o) => plan('ARTIFICING', null, o).score;
    expect(days({ now: Date.parse('2027-03-01') })).toBe(days({}));
    for (const goal of ['time', 'gold']) expect(days({ goal, now })).toBe(days({ goal }));
  });
});
