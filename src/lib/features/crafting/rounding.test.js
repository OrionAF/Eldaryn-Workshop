import { describe, expect, it } from 'vitest';
import { context, solve } from './program.js';
import { integerise, simulate } from './rounding.js';
import { recipeDef } from '../../game/crafting.js';

const ctx = (o = {}) => context({ profession: 'BLACKSMITHING', specialization: 'ACCESSORY', goal: 'time', ...o });
const [INGOT, FITTINGS] = ['bs_iron_ingot', 'bs_iron_fittings'].map(recipeDef);

describe('simulate', () => {
  it('replays a route step by step', () => {
    const run = simulate(ctx(), [{ recipe: INGOT, count: 40 }], 1, 0, 5);
    expect(run.steps[0]).toMatchObject({ from: 1, count: 40 });
    expect(run.skill).toBeGreaterThanOrEqual(5);
    expect(run.stock.iron_ingot).toBe(40);
  });

  it('refuses a locked recipe, a missing part, stock that runs out and a target missed', () => {
    expect(simulate(ctx(), [{ recipe: FITTINGS, count: 1 }], 1, 0, 1)).toBeNull();
    expect(simulate(ctx(), [{ recipe: FITTINGS, count: 1 }], 20, 0, 20)).toBeNull();
    expect(simulate(ctx({ goal: 'days', stash: { iron_ore: 5 } }), [{ recipe: INGOT, count: 3 }], 1, 0, 1)).toBeNull();
    expect(simulate(ctx(), [{ recipe: INGOT, count: 1 }], 1, 0, 50)).toBeNull();
  });
});

it('integerise makes whole batches, each part before it is used, up to the target', () => {
  const c = ctx();
  const plan = integerise(c, solve(c, 1, 0, 100), 1, 0, 100);
  expect(plan.every((s) => Number.isInteger(s.count) && s.count > 0)).toBe(true);
  expect(simulate(c, plan, 1, 0, 100).skill).toBeGreaterThanOrEqual(100); // null if a part were missing
});

it('integerise never uses more of something that does not drop than is held', () => {
  const c = ctx({ goal: 'days', stash: { iron_ore: 400 }, income: { items: {}, gold: 0 } });
  const plan = integerise(c, solve(c, 1, 0, 10), 1, 0, 10);
  const ore = plan.reduce((n, s) => n + (s.recipe.inputs.find((i) => i.key === 'iron_ore')?.qty ?? 0) * s.count, 0);
  expect(ore).toBeGreaterThan(0);
  expect(ore).toBeLessThanOrEqual(400);
});
