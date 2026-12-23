import { afterEach, expect, it, vi } from 'vitest';
import CalculatorTab from './CalculatorTab.svelte';
import { fakeState, field } from './testState.js';
import { click, setup } from '../ui/testkit.js';

let view;
afterEach(() => view.done());

const open = (o = {}, recipeId = 'bs_seal_war_temp_c') => { view = setup(CalculatorTab, { s: fakeState(o), recipeId, onpick: vi.fn() }); };
const heads = () => view.qa('[data-testid="calc-materials"] thead th').map((x) => x.textContent);
const ore = () => [...view.q('[data-testid="calc-materials"] tbody tr').querySelectorAll('td')].map((x) => x.textContent);

it('takes the stash off what is missing, unless told not to', () => {
  open({ me: { stash: { iron_ore: 4 } } });
  expect(ore().slice(0, 3)).toEqual(['10', '4', '6']);
  click(view.qa('label').find((l) => l.textContent.includes('Use my stash')).querySelector('input'));
  expect(ore().slice(0, 3)).toEqual(['10', '–', '10']);
});

it('has a Cost column only once there is a price', () => {
  open();
  expect(heads()).not.toContain('Cost');
  view.done();
  open({ setup: { prices: { iron_ore: 3 } } });
  expect(heads()).toContain('Cost');
  expect(ore().at(-1)).toBe('30');
});

it('adds up the prices it has and names the ones still missing', () => {
  open({ setup: { prices: { iron_ore: 3, 'seal_war_temp:COMMON': 50 } } });
  expect(view.target.textContent).toMatch(/Materials\s*30 Gold so far/);
  expect(view.q('[data-testid="unpriced"]').textContent).toBe('Still without a price: Arcane Dust, Binding Resin and Uncommon Temporary War Seal.');
  view.done();
  open();
  expect(view.q('[data-testid="unpriced"]')).toBeNull();
});

it('says which materials do not drop, and why there is no XP figure', () => {
  open({ me: { band: null, raid: null } });
  expect(view.target.textContent).toContain('Iron Ore, Arcane Dust and Binding Resin do not drop from the chapter and raid in your setup');
  expect(view.target.textContent).toContain('You are at skill 1.');
});

it('gives the odds of the higher rarity, and counts only those when asked', () => {
  open();
  expect(view.q('.odds').textContent).toContain('with a 25% chance of Uncommon');
  expect(field(view, 'How many').value).toBe('1');
  click(view.qa('label').find((l) => l.textContent.includes('Count only Uncommon')).querySelector('input'));
  expect(view.q('.panel.primary h2').textContent).toBe('4 × Common Temporary War Seal');
});
