import { describe, expect, it } from 'vitest';
import { runTask } from './index.js';
import { cleanCrafting } from '../model/crafting.js';
import { planRoute } from '../features/crafting/route.js';
import { routeInput } from '../features/crafting/whatIf.js';

const now = Date.parse('2027-03-01'); // past the daily skill limit
const setup = (o = {}) => ({ ...cleanCrafting({ profession: 'JEWELCRAFTING', band: 'D', raid: 'raid_3', raidSteps: 3 }), target: 100, goal: 'days', market: false, prices: {}, now, ...o });
const stopped = () => { const c = new AbortController(); c.abort(); return { signal: c.signal }; };

describe('professionTimes', () => {
  it('plans every profession from skill 1 to 200, whatever is on screen', async () => {
    const { times } = await runTask('professionTimes', { setup: setup({ skill: 80 }) });
    expect(Object.keys(times).sort()).toEqual(['ARTIFICING', 'BLACKSMITHING', 'JEWELCRAFTING']);
    expect(times.JEWELCRAFTING.days).toBe(planRoute(routeInput(setup({ target: 200 }))).totals.days);
  });

  it('says how far it gets where the sources do not reach', async () => {
    const { times } = await runTask('professionTimes', { setup: setup({ band: 'A', raid: 'raid_1' }) });
    expect(times.BLACKSMITHING.reach).toBeGreaterThan(1);
    expect(times.BLACKSMITHING.days).toBeUndefined();
  });
});

it('professionSavings lists what shortens the route, best first', async () => {
  const { days } = planRoute(routeInput(setup())).totals;
  const { savings } = await runTask('professionSavings', { setup: setup(), days });
  expect(savings.length).toBeGreaterThan(0);
  expect(savings.map((x) => x.saved)).toEqual(savings.map((x) => x.saved).sort((a, b) => b - a));
});

it('both stop when cancelled', async () => {
  expect(await runTask('professionTimes', { setup: setup() }, stopped())).toEqual({ aborted: true });
  expect(await runTask('professionSavings', { setup: setup(), days: 9 }, stopped())).toEqual({ aborted: true });
});
