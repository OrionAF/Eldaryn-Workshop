import { it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import CharacterGearPage from '../pages/CharacterGearPage.svelte';
import CharacterOverviewPage from '../pages/CharacterOverviewPage.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { BASE_SLOTS } from '../../lib/game/gear.js';
import { field, setField } from './fieldKit.js';

let target;
let app;
let owned;
beforeEach(() => {
  localStorage.clear();
  rosterStore.addCharacter('Stone Sets', 'MYSTIC');
  owned = Array.from({ length: 11 }, (_, i) => rosterStore.addEnchantStone('base', { type: 'MYTHIC', quality: 50 + i, stats: [{ type: 'PVP_ATTACK', value: 20 }] }));
  BASE_SLOTS.forEach((slot, i) => rosterStore.socketStone('set1', slot, owned[i]));
  target = document.createElement('div');
  document.body.appendChild(target);
});
afterEach(() => {
  unmount(app);
  target.remove();
});
const open = (props = { tab: 'stones' }, Page = CharacterGearPage) => {
  app = mount(Page, { target, props });
  flushSync();
};
const button = (text, root = target) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const press = (el) => {
  el.click();
  flushSync();
};
const tile = (q) => [...target.querySelectorAll('.stone-tile')].find((t) => t.textContent.includes(`Q${q}`));
const sets = () => rosterStore.current.stoneSets.sets;
const worn = (key = 'set1') => new Set(Object.values(rosterStore.current.equipment[key].enchantSlots));

it('saves the stones of the gear set, lets the grid change them, and swaps the difference back in', () => {
  open();
  press(button("Save Set 1's stones as a set"));
  expect(sets()[0].stoneIds).toEqual(owned.slice(0, 9));
  const editor = target.querySelector('[data-testid="stone-set-editor"]');
  expect(editor.textContent).toContain('9 of 9 stones');
  expect(tile(60).disabled).toBe(true); // full
  press(tile(50));
  expect(tile(50).getAttribute('aria-pressed')).toBe('false');
  press(tile(60));
  expect(sets()[0].stoneIds).toEqual([...owned.slice(1, 9), owned[10]]);
  expect(worn().has(owned[10])).toBe(false); // editing a set sockets nothing
  const name = field(target, 'Set name');
  name.value = 'Mages';
  name.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
  expect(sets()[0].name).toBe('Mages');
  press(button('Done', editor));
  expect(target.querySelector('[data-testid="stone-sets"]').textContent).toContain('1 stone to swap');
  press(button('Put in Set 1'));
  expect(worn()).toEqual(new Set(sets()[0].stoneIds));
  expect(target.querySelector('[data-testid="stone-sets"]').textContent).toContain('In Set 1');
});

it('a stone tile still opens the stone form when no set is edited', () => {
  open();
  press(tile(60));
  expect(tile(60).getAttribute('aria-pressed')).toBe('true');
  expect(sets()).toEqual([]);
});

it('warns on Gear and Overview while the Arena defence stones are out, and puts them back', () => {
  const presets = rosterStore.current.presets;
  const id = rosterStore.addStoneSet('PVP', [...owned.slice(0, 7), owned[9], owned[10]]);
  open();
  expect(target.querySelector('[data-testid="defence-reminder"]')).toBeNull();
  setField(field(target, 'Stones for Arena defence'), id);
  setField(field(target, 'Defence preset'), presets[0].id);
  expect(rosterStore.current.stoneSets.defence).toEqual({ presetId: presets[0].id, setId: id });
  expect(target.querySelector('[data-testid="defence-reminder"]').textContent).toContain('Set 1 lacks 2 of PVP');
  unmount(app);
  open({}, CharacterOverviewPage);
  expect(target.querySelector('[data-testid="defence-reminder"] a').getAttribute('href')).toContain('gear/stones');
  unmount(app);
  open({});
  press(button('Put them back in'));
  expect(target.querySelector('[data-testid="defence-reminder"]')).toBeNull();
  expect(worn()).toEqual(new Set(sets()[0].stoneIds));
});

it('the Oblivion realm has no stone sets', () => {
  open({ realm: 'oblivion', tab: 'stones' });
  expect(target.textContent).not.toContain('Stone sets');
});
