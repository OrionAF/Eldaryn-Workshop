import { describe, expect, it } from 'vitest';
import { planRoute } from './route.js';
import { improvements, routeInput, savingOf } from './whatIf.js';

const setup = {
  profession: 'JEWELCRAFTING', specialization: null, skill: 1, xp: 0, target: 200, goal: 'days', market: false, stash: {}, prices: {}, band: 'D', raid: 'raid_3', raidSteps: 4,
  now: Date.parse('2027-03-01'), // past the daily skill limit
  forge: { hearth: 1, bellows: 1, masterTouch: 1, smelting: 1, longWatch: 1, tradeLicense: 1 },
};

describe('whatIf', () => {
  it('turns levels into the planner\'s numbers', () => {
    expect(routeInput({ ...setup, forge: { ...setup.forge, hearth: 3, bellows: 6, smelting: 6, tradeLicense: 5 } })).toMatchObject({ hearths: 3, bellowsPct: 30, smeltPct: 10, fee: 0.03 });
  });

  it('lists only what is still open', () => {
    expect(improvements(setup).map((i) => i.id)).toEqual(['hearth', 'bellows', 'smelting', 'band', 'raid', 'steps']);
    const maxed = { ...setup, band: 'E', raid: 'raid_5', raidSteps: 6, forge: { ...setup.forge, hearth: 3, bellows: 6, smelting: 6 } };
    expect(improvements(maxed)).toEqual([]);
    expect(improvements({ ...setup, band: null, raid: null }).map((i) => i.id)).toEqual(['hearth', 'bellows', 'smelting', 'band', 'raid']);
  });

  it('counts the days an improvement saves, and nothing for one that saves none', () => {
    const { totals } = planRoute(routeInput(setup));
    const raid = improvements(setup).find((i) => i.id === 'raid');
    const row = savingOf(raid, totals.days);
    expect(row).toMatchObject({ id: 'raid', gems: null });
    expect(row.saved).toBeCloseTo(totals.days - row.days);
    expect(row.saved).toBeGreaterThan(0.5);
    expect(savingOf({ ...raid, setup }, totals.days)).toBeNull();
  });
});
