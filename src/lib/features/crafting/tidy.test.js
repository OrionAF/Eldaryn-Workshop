import { describe, expect, it } from 'vitest';
import { context, solve } from './program.js';
import { integerise, simulate } from './rounding.js';
import { tidy } from './tidy.js';
import { recipeDef } from '../../game/crafting.js';

const ctx = (o = {}) => context({ profession: 'BLACKSMITHING', specialization: 'ACCESSORY', goal: 'time', ...o });
const INGOT = recipeDef('bs_iron_ingot');
const minutes = (run) => run.steps.reduce((n, s) => n + s.minutes, 0);

describe('tidy', () => {
  it('makes a route fewer steps and no more work', () => {
    const c = ctx();
    const plan = integerise(c, solve(c, 1, 0, 100), 1, 0, 100);
    const after = tidy(c, plan, 1, 0, 100);
    expect(after.skill).toBeGreaterThanOrEqual(100);
    expect(after.steps.length).toBeLessThan(plan.length);
    expect(minutes(after)).toBeLessThanOrEqual(minutes(simulate(c, plan, 1, 0, 100)) * 1.015);
  });

  it('joins the same craft and takes back what the target does not need', () => {
    const run = tidy(ctx(), [{ recipe: INGOT, count: 30 }, { recipe: INGOT, count: 500 }], 1, 0, 5);
    expect(run.steps).toHaveLength(1);
    expect(run.steps[0].to).toBe(5);
    expect(simulate(ctx(), [{ recipe: INGOT, count: run.steps[0].count - 1 }], 1, 0, 5)).toBeNull();
  });

  it('gives nothing for a plan that does not work or that nothing can pay for', () => {
    expect(tidy(ctx(), [{ recipe: INGOT, count: 1 }], 1, 0, 50)).toBeNull();
    const broke = ctx({ goal: 'days', market: true, income: { items: {}, gold: 0 }, prices: {} });
    expect(tidy(broke, [{ recipe: INGOT, count: 500 }], 1, 0, 5)).toBeNull();
  });
});
