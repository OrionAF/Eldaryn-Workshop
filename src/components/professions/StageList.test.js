import { afterEach, expect, it, vi } from 'vitest';
import StageList from './StageList.svelte';
import { planRoute } from '../../lib/features/crafting/route.js';
import { stages } from '../../lib/features/crafting/stages.js';
import { dailyIncome } from '../../lib/features/crafting/income.js';
import { setup, click } from '../ui/testkit.js';

let view;
afterEach(() => view.done());

const path = { profession: 'BLACKSMITHING', specialization: 'WEAPONSMITHING' };
const list = stages(planRoute({ ...path, skill: 1, target: 120, income: dailyIncome({ band: 'D', raid: 'raid_3', raidSteps: 6 }) }).steps);
const open = (o = {}) => { const ondone = vi.fn(); view = setup(StageList, { s: { path, params: { goal: 'days' }, stages: list, mine: true, craftOptions: { bellowsPct: 0 }, ...o }, ondone }); return ondone; };
const items = () => view.qa('[data-testid="stage"]');

it('shows every stage in order, each starting where the last one ended', () => {
  open();
  expect(items()).toHaveLength(list.length);
  const skills = items().map((x) => x.querySelector('.skill').textContent.match(/\d+/g).map(Number));
  skills.slice(1).forEach(([from], i) => expect(from).toBe(skills[i][1]));
});

it('marks any step done, counting the ones before it', () => {
  const ondone = open();
  click(items()[0].querySelector('.act button'));
  click(items()[2].querySelector('.act button'));
  expect(ondone.mock.calls).toEqual([[1], [3]]);
});

it('has no Done on somebody else\'s path, and no days when days are not the goal', () => {
  open({ mine: false, params: { goal: 'time' } });
  expect(view.q('.act button')).toBeNull();
  expect(view.q('.day')).toBeNull();
});

it('says what a step waits for: a material, Gold or the daily skill limit', () => {
  const waiting = (waits) => { open({ stages: [{ ...list[0], waits }] }); const t = view.q('.wait').textContent; view.done(); return t; };
  expect(['iron_ore', 'gold', 'limit'].map(waiting)).toEqual(['waits for Iron Ore', 'waits for Gold', 'waits for the daily skill limit']);
  open();
});
