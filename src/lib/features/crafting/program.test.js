import { describe, expect, it } from 'vitest';
import { context, recipeClasses, routeMaterials, skillBands, solve } from './program.js';
import { craftXp, totalXpAt } from '../../engine/crafting/xp.js';

describe('skillBands and recipeClasses', () => {
  it('cuts where a recipe unlocks or fades, and the XP adds up', () => {
    const recipes = recipeClasses('JEWELCRAFTING', null).map((c) => c.recipe);
    const bands = skillBands(recipes, 1, 10, 200);
    expect(bands.reduce((s, b) => s + b.xp, 0)).toBe(totalXpAt(200) - 10);
    for (const b of bands) for (const r of recipes) expect(craftXp(b.lo, r)).toBe(craftXp(b.hi - 1, r));
  });
  it('offers another specialization\'s recipes to nobody else', () => {
    const ids = (s) => recipeClasses('BLACKSMITHING', s).flatMap((c) => c.same);
    expect(ids('WEAPONSMITHING')).not.toEqual(ids('ACCESSORY'));
  });
  it('cuts wide bands until there are as many rounds as asked for', () => {
    const recipes = recipeClasses('JEWELCRAFTING', null).map((c) => c.recipe);
    const few = skillBands(recipes, 168, 0, 200);
    const many = skillBands(recipes, 168, 0, 200, 12);
    expect(few.length).toBeLessThan(12);
    expect(many).toHaveLength(12);
    expect(many.reduce((s, b) => s + b.xp, 0)).toBe(few.reduce((s, b) => s + b.xp, 0));
    expect(skillBands(recipes, 198, 0, 200, 12)).toHaveLength(2); // no finer than a skill point
  });
});

it('lists what levelling a path takes, without what is too rare to plan on', () => {
  expect(routeMaterials('JEWELCRAFTING', null)).toEqual(expect.arrayContaining(['uncut_crystal', 'arcane_dust']));
  expect(routeMaterials('JEWELCRAFTING', null)).not.toContain('astral_shard');
});

describe('solve', () => {
  const input = { profession: 'BLACKSMITHING', specialization: 'ACCESSORY', goal: 'days', income: { items: { iron_ore: 10 }, gold: 100 } };

  it('needs as many days as the ore takes to drop', () => {
    const sol = solve(context(input), 1, 0, 10);
    const ore = sol.crafts.reduce((n, v) => n + v.n * (v.r.inputs.find((i) => i.key === 'iron_ore')?.qty ?? 0), 0);
    expect(sol.days).toBeCloseTo(ore / 10, 4);
  });

  it('has the Gold for a purchase by the end of the band it is made in', () => {
    const ctx = context({ ...input, market: true, prices: { iron_ore: 100 } });
    const days = solve(ctx, 1, 0, 10).days;
    // each day brings 10 ore and the Gold for one more
    expect(days).toBeCloseTo((solve(context(input), 1, 0, 10).days * 10) / 11, 3);
  });

  it('has no answer when nothing drops and nothing can be bought', () => {
    expect(solve(context({ ...input, income: { items: {}, gold: 0 } }), 1, 0, 10)).toBeNull();
  });
});
