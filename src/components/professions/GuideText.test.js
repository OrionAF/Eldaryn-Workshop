import { afterEach, expect, it, vi } from 'vitest';
import GuideText from './GuideText.svelte';
import { button, fakeState } from './testState.js';
import { click, setup } from '../ui/testkit.js';
import { recipeDef } from '../../lib/game/crafting.js';

let view;
afterEach(() => view.done());

it.each([
  ['a Weaponsmith', 'BLACKSMITHING:WEAPONSMITHING'], ['an Armorsmith', 'BLACKSMITHING:ARMORSMITHING'], ['an Accessory Smith', 'BLACKSMITHING:ACCESSORY'], ['Jewelcrafting', 'JEWELCRAFTING'], ['Artificing', 'ARTIFICING'],
])('%s: what it makes, who it trades with and what to do at 200', (name, id) => {
  const onopen = vi.fn();
  view = setup(GuideText, { s: fakeState({ pathId: id }), onopen });
  expect(view.qa('h2').map((x) => x.textContent)).toEqual([`What ${name} makes`, 'Trading parts with other professions', 'At skill 200']);
  expect(view.qa('.list').every((l) => l.children.length > 0)).toBe(true);
  click(button(view, 'Calculate'));
  expect(recipeDef(onopen.mock.calls[0][0]).profession).toBe(id.split(':')[0]);
});
