import { afterEach, expect, it } from 'vitest';
import PathPicker from './PathPicker.svelte';
import { button, fakeState } from './testState.js';
import { click, setup } from '../ui/testkit.js';

let view;
afterEach(() => view.done());

it('shows all five paths, which one is open and which one is yours', () => {
  const s = fakeState({ pathId: 'JEWELCRAFTING', myPath: { id: 'ARTIFICING' } });
  view = setup(PathPicker, { s });
  expect(view.qa('.nm').map((x) => x.textContent)).toEqual(['Weaponsmith', 'Armorsmith', 'Accessory Smith', 'Jewelcrafting', 'Artificing']);
  expect(view.qa('[aria-pressed="true"]').map((x) => x.querySelector('.nm').textContent)).toEqual(['Jewelcrafting']);
  expect(view.q('.tag').closest('.path').textContent).toContain('Artificing');
  click(button(view, 'Armorsmith'));
  expect(s.openPath).toHaveBeenCalledWith('BLACKSMITHING:ARMORSMITHING');
});

it('says how long each takes, where it stops, or that it is being worked out', () => {
  view = setup(PathPicker, { s: fakeState({ compared: { BLACKSMITHING: { days: 200 }, JEWELCRAFTING: { reach: 120 } } }) });
  expect(view.qa('.time').map((x) => x.textContent)).toEqual([...Array(3).fill('1 to 200: 200 days'), 'Stops at skill 120 with your sources', 'Working out the time…']);
});

it('says so when the times could not be worked out', () => {
  view = setup(PathPicker, { s: fakeState({ compared: null }) });
  expect(new Set(view.qa('.time').map((x) => x.textContent))).toEqual(new Set(['Time not available']));
});
