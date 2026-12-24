import { afterEach, expect, it } from 'vitest';
import SetupPanel from './SetupPanel.svelte';
import { button, fakeState, field } from './testState.js';
import { click, setup } from '../ui/testkit.js';

let view;
afterEach(() => view.done());

const choose = (label, value) => { const el = field(view, label); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); };

it('shows the record and passes on every change', () => {
  const s = fakeState({ me: { skill: 40, xp: 5, stash: { iron_ore: 7 } } });
  view = setup(SetupPanel, { s });
  expect(field(view, 'Your skill').value).toBe('40');
  expect(field(view, 'XP into it').value).toBe('5');
  expect(field(view, 'Iron Ore').value).toBe('7');
  choose('Highest chapter', 'A');
  choose('Raid you farm', '');
  choose('Bellows', '3');
  click(view.qa('label').find((l) => l.textContent.includes('Camped at a village')).querySelector('input'));
  expect(s.edit.mock.calls).toEqual([[{ band: 'A' }], [{ raid: null }], [{ forge: { bellows: 3 } }], [{ villageCamp: true }]]);
});

it('asks for raid steps only with a raid, and for no XP at the cap', () => {
  view = setup(SetupPanel, { s: fakeState({ me: { skill: 200, raid: null } }) });
  expect(field(view, 'Raid steps a day')).toBeUndefined();
  expect(view.qa('label').some((l) => l.textContent.includes('Camped at a village'))).toBe(false);
  expect(field(view, 'XP into it')).toBeUndefined();
});

it('asks before it empties the stash', () => {
  const s = fakeState({ me: { stash: { iron_ore: 7, gold: 5 } } });
  view = setup(SetupPanel, { s });
  click(button(view, 'Empty the stash here'));
  expect(s.edit).not.toHaveBeenCalled();
  click(button(view, 'Clear 2 entries'));
  expect(s.edit).toHaveBeenCalledWith({ stash: {} });
});

it('on another path says whose skill this is, hides the skill field and offers the switch', () => {
  const s = fakeState({ pathId: 'ARTIFICING', mine: false, myPath: { name: 'Jewelcrafting' } });
  view = setup(SetupPanel, { s });
  expect(view.q('[data-testid="other-path"]').textContent).toContain('This character is set as Jewelcrafting');
  expect(field(view, 'Your skill')).toBeUndefined();
  click(button(view, 'Switch to Artificing'));
  click(button(view, 'Set to Artificing'));
  expect(s.takeUpPath).toHaveBeenCalledTimes(1);
});
