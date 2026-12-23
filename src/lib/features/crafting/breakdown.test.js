import { describe, expect, it } from 'vitest';
import { breakdown, chanceOfOne, craftableFrom, craftsForChance, priceKey, saleOf, xpOf } from './breakdown.js';
import { RECIPES, isMaterial, isPart, recipeDef } from '../../game/crafting.js';

const need = (b) => Object.fromEntries(b.rows.map((r) => [r.id, r.qty]));

describe('breakdown', () => {
  it('opens a War Seal up to ore, dust and resin, parts in making order', () => {
    const b = breakdown(recipeDef('bs_seal_war_temp_c'), 1);
    // frame: 3 ingots + 1 fittings; fittings: 2 ingots make 2
    expect(b.steps.map((s) => [s.recipe.id, s.count])).toEqual([['bs_iron_ingot', 5], ['bs_iron_fittings', 1], ['bs_iron_frame', 1], ['bs_seal_war_temp_c', 1]]);
    expect(need(b)).toEqual({ iron_ore: 10, arcane_dust: 2, binding_resin: 1 });
    expect(b.spare).toEqual({ iron_fittings: 1 });
    expect(b.minutes).toBe(5 * 4 + 8 + 8 + 40);
  });

  it('makes shared parts once for the whole order', () => {
    const one = breakdown(recipeDef('bs_seal_war_temp_c'), 1);
    const ten = breakdown(recipeDef('bs_seal_war_temp_c'), 10);
    expect(need(ten).iron_ore).toBe(80);
    expect(need(ten).iron_ore).toBeLessThan(10 * need(one).iron_ore);
    expect(ten.spare).toEqual({});
  });

  it('buys other professions\' parts, or opens them up on request', () => {
    const r = recipeDef('bs_enhancement_kit_temp_r');
    const bought = breakdown(r, 1);
    expect(bought.rows.find((x) => x.id === 'focusing_lens')).toMatchObject({ bought: true, profession: 'JEWELCRAFTING', qty: 1 });
    const all = breakdown(r, 1, { buyOthers: false });
    expect(all.rows.every((x) => isMaterial(x.id))).toBe(true);
    expect(all.minutesBy.JEWELCRAFTING).toBeGreaterThan(0);
  });

  it('uses the stash, parts first', () => {
    const b = breakdown(recipeDef('bs_seal_war_temp_c'), 1, { stash: { iron_frame: 1, arcane_dust: 1 } });
    expect(b.steps).toHaveLength(1);
    expect(b.stashUsed).toEqual({ iron_frame: 1 });
    expect(b.rows.find((r) => r.id === 'arcane_dust')).toMatchObject({ qty: 2, held: 1, short: 1 });
  });

  it('resolves every recipe, with nothing left but materials when all professions are opened up', () => {
    for (const r of RECIPES) {
      const b = breakdown(r, 3, { buyOthers: false });
      expect(b.rows.every((x) => isMaterial(x.id) && x.qty > 0), r.id).toBe(true);
      // replay: every part used was made by an earlier step
      const stock = {};
      for (const s of b.steps) {
        for (const { key, qty } of s.recipe.inputs) if (isPart(key)) expect((stock[key] = (stock[key] ?? 0) - qty * s.count), `${r.id} ${key}`).toBeGreaterThanOrEqual(0);
        stock[s.recipe.output.defId] = (stock[s.recipe.output.defId] ?? 0) + s.recipe.output.qty * s.count;
      }
    }
  });

  it('counts the crafts for upgraded pieces', () => {
    const b = breakdown(recipeDef('jc_gem_ruby_r'), 2, { upgraded: true, procPct: 25 });
    expect(b.crafts).toBe(8);
    expect(b.quality).toMatchObject({ base: 'RARE', proc: 'EPIC', expected: 2 });
    expect(chanceOfOne(25, 8)).toBeCloseTo(0.8999, 4);
    expect(craftsForChance(25, 0.9)).toBe(9);
    expect(craftsForChance(30, 0.5)).toBe(2);
  });

  it('prices the order, and names what has no price', () => {
    const r = recipeDef('jc_gem_ruby_c');
    const prices = { uncut_crystal: 10, binding_resin: 20, arcane_dust: 5, [priceKey('gem_ruby', 'COMMON')]: 200, [priceKey('gem_ruby', 'UNCOMMON')]: 400 };
    const b = breakdown(r, 1, { prices, procPct: 25, fee: 0.05 });
    // 2 blanks: 2 polished crystals (4 crystals + 2 powder, made 4 at a time from 2) + 2 resin; 2 dust
    expect(need(b)).toEqual({ uncut_crystal: 6, binding_resin: 2, arcane_dust: 2 });
    expect(b.money.cost).toBe(110);
    expect(b.money.sale).toBeCloseTo(250 * 0.95);
    expect(b.money.profit).toBeCloseTo(237.5 - 110);
    expect(breakdown(r, 1, { prices: { arcane_dust: 5 } }).money).toMatchObject({ cost: null, profit: null, unpriced: ['uncut_crystal', 'binding_resin'] });
  });

  it('tells how long the materials take to drop', () => {
    const income = { items: { iron_ore: 20, arcane_dust: 1, binding_resin: 1 } };
    expect(breakdown(recipeDef('bs_seal_war_temp_c'), 1, { income }).days).toBe(2);
    expect(breakdown(recipeDef('bs_cobalt_ingot'), 1, { income }).days).toBeNull();
  });
});

describe('craftableFrom', () => {
  it('counts what the stash covers, parts included', () => {
    const r = recipeDef('bs_seal_war_temp_c');
    expect(craftableFrom(r, {})).toBe(0);
    expect(craftableFrom(r, { iron_ore: 80, arcane_dust: 100, binding_resin: 100 })).toBe(10);
    expect(craftableFrom(r, { iron_ore: 80, arcane_dust: 100, binding_resin: 3 })).toBe(3);
  });
});

describe('xpOf', () => {
  it('adds up only the profession\'s own crafts and refuses a locked one', () => {
    const { steps } = breakdown(recipeDef('bs_seal_war_temp_c'), 10);
    expect(xpOf(steps, 'BLACKSMITHING', 80)).toMatchObject({ gained: 600 });
    expect(xpOf(steps, 'BLACKSMITHING', 20)).toBeNull();
    expect(xpOf(steps, 'JEWELCRAFTING', 1)).toEqual({ skill: 1, xp: 0, gained: 0 });
  });
});

it('counts crafts, not pieces, when Efficient Smelting gives extra parts', () => {
  expect(craftableFrom(recipeDef('bs_iron_ingot'), { iron_ore: 20 }, { smeltPct: 10 })).toBe(10);
  expect(craftableFrom(recipeDef('bs_iron_fittings'), { iron_ingot: 9 }, { smeltPct: 10 })).toBe(4);
});

it('adds up what products sell for, and names the ones without a price', () => {
  const [seal, kit] = ['bs_seal_war_temp_c', 'bs_enhancement_kit_temp_c'].map(recipeDef);
  const prices = { [priceKey('seal_war_temp', 'COMMON')]: 100, [priceKey('seal_war_temp', 'UNCOMMON')]: 200 };
  // 25% come out Uncommon: 125 each on average, less 5%
  const r = saleOf([[seal, 10], [kit, 4]], { prices, procPct: 25, fee: 0.05 });
  expect(r.gold).toBeCloseTo(10 * 125 * 0.95, 6);
  expect(r.unpriced).toEqual([{ recipe: kit, quality: 'COMMON' }, { recipe: kit, quality: 'UNCOMMON' }]);
  const half = saleOf([[seal, 10]], { prices: { [priceKey('seal_war_temp', 'COMMON')]: 100 } });
  expect(half).toEqual({ gold: 0, unpriced: [{ recipe: seal, quality: 'UNCOMMON' }] });
});
