import { describe, expect, it } from 'vitest';
import { dailyIncome } from './income.js';
import { planRoute } from './route.js';
import { stages } from './stages.js';
import { CRAFT_PATHS, recipeDef } from '../../game/crafting.js';

const PATHS = CRAFT_PATHS.map((p) => [p.profession, p.specialization]);
const income = dailyIncome({ band: 'E', raid: 'raid_5', raidSteps: 6 });
const plan = (profession, specialization, o) => planRoute({ income, profession, specialization, ...o });

describe('stages', () => {
  it('keeps every craft, puts parts under the craft they are for, and never repeats a craft back to back', () => {
    for (const [p, s] of PATHS) for (const skill of [1, 87]) {
      const route = plan(p, s, { skill });
      const list = stages(route.steps);
      expect(list.flatMap((g) => g.steps)).toEqual(route.steps);
      expect(list.reduce((n, g) => n + g.main.count + g.prep.reduce((m, x) => m + x.count, 0), 0)).toBe(route.steps.reduce((n, x) => n + x.count, 0));
      expect(list.every((g, i) => i === 0 || (g.main.recipe.id !== list[i - 1].main.recipe.id && g.from === list[i - 1].to))).toBe(true);
      expect(list.every((g) => g.to > g.from)).toBe(true);
    }
  });

  it('counts the same craft done again as one stage of several rounds, and parts under what they are for', () => {
    const step = (id, count, from, to, day, waits = null) => ({ recipe: recipeDef(id), count, from, to, day, waits, minutes: count, gained: 1, toXp: 0 });
    const [g, ...rest] = stages([step('bs_iron_ingot', 9, 80, 80, 1), step('bs_seal_war_temp_c', 3, 80, 82, 2, 'iron_ore'), step('bs_iron_ingot', 6, 82, 82, 3), step('bs_seal_war_temp_c', 2, 82, 84, 5)]);
    expect(rest).toEqual([]);
    expect(g).toMatchObject({ rounds: 2, from: 80, to: 84, day: 5, waits: 'iron_ore', minutes: 20 });
    expect(g.main.count).toBe(5);
    expect(g.prep.map((p) => [p.recipe.id, p.count])).toEqual([['bs_iron_ingot', 15]]);
  });
});
