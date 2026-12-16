import { it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import OpponentLoadout from './OpponentLoadout.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { field, setField } from '../gear/fieldKit.js';

let target, app, id;
beforeEach(() => {
  localStorage.clear();
  rosterStore.addCharacter('Duelist', 'WARRIOR');
  id = rosterStore.addOpponent('WARRIOR_DPS', 'Rival');
  target = document.createElement('div');
  document.body.appendChild(target);
  app = mount(OpponentLoadout, { target, props: { get opponent() { return opp(); } } });
  flushSync();
});
afterEach(() => {
  unmount(app);
  target.remove();
});
const opp = () => rosterStore.current.opponents.find((o) => o.id === id);
const set = (label, v) => setField(field(target, label), v);

it('two Godstones, never the same effect twice, and none again when cleared', () => {
  expect(field(target, 'Godstone 2 effect')).toBeNull();
  set('Godstone 1 effect', 'flurry');
  expect(opp().godstones).toEqual([{ effect: 'flurry', rarity: 'EPIC' }]);
  expect([...field(target, 'Godstone 2 effect').options].find((o) => o.value === 'flurry').disabled).toBe(true);
  set('Godstone 2 effect', 'aegis');
  set('Godstone 2 rarity', 'COMMON');
  expect(opp().godstones[1]).toEqual({ effect: 'aegis', rarity: 'COMMON' });
  set('Godstone 1 effect', '');
  set('Godstone 1 effect', '');
  expect(opp()).not.toHaveProperty('godstones');
});

it('the mythic glyph offers the properties of the opponent\'s class', () => {
  const property = field(target, 'Property');
  expect([...property.options].map((o) => o.value)).not.toContain('shatter');
  setField(property, 'riposte');
  set('Mythic glyph rarity', 'RARE');
  expect(opp().mythicGlyph).toEqual({ property: 'riposte', rarity: 'RARE' });
  set('Property', '');
  expect(opp()).not.toHaveProperty('mythicGlyph');
});
