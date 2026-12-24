// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { rosterStore } from '../rosterStore.svelte.js';
import { loadRoster } from '../storage.js';
import { BASE_SLOTS } from '../game/gear.js';

let owned;
beforeEach(() => {
  localStorage.clear();
  rosterStore.addCharacter('Stones', 'MYSTIC');
  owned = Array.from({ length: 11 }, () => rosterStore.addEnchantStone('base', { type: 'MYTHIC', quality: 90, stats: [{ type: 'PVP_ATTACK', value: 20 }] }));
});
const set = (id) => rosterStore.current.stoneSets.sets.find((s) => s.id === id);

it('adds, renames and removes a set, and saves it', () => {
  const id = rosterStore.addStoneSet('', owned.slice(0, 3));
  expect(set(id)).toMatchObject({ name: 'Stone set 1', stoneIds: owned.slice(0, 3) });
  rosterStore.renameStoneSet(id, ' Mages ');
  rosterStore.renameStoneSet(id, '  ');
  expect(loadRoster().characters.at(-1).stoneSets.sets[0].name).toBe('Mages');
  rosterStore.setStoneDefence({ presetId: rosterStore.current.presets[0].id, setId: id });
  expect(rosterStore.current.stoneSets.defence.setId).toBe(id);
  rosterStore.removeStoneSet(id);
  expect(rosterStore.current.stoneSets).toEqual({ sets: [], defence: null });
});

it('toggles stones up to nine; one no longer owned makes way', () => {
  const id = rosterStore.addStoneSet('A', owned.slice(0, 9));
  expect(rosterStore.toggleStoneInSet(id, owned[9])).toBe(false);
  rosterStore.removeEnchantStone('base', owned[0]);
  expect(set(id).stoneIds).toHaveLength(9);
  expect(rosterStore.toggleStoneInSet(id, owned[9])).toBe(true);
  expect(set(id).stoneIds).toEqual(owned.slice(1, 10));
  rosterStore.toggleStoneInSet(id, owned[9]);
  expect(set(id).stoneIds).toEqual(owned.slice(1, 9));
  expect(rosterStore.toggleStoneInSet(id, 'unknown')).toBe(false);
});

it('puts a set into one gear set and leaves the other alone', () => {
  BASE_SLOTS.forEach((slot, i) => rosterStore.socketStone('set1', slot, owned[i]));
  const id = rosterStore.addStoneSet('A', [...owned.slice(0, 7), owned[9], owned[10]]);
  expect(rosterStore.wearStoneSet(id, 'set1')).toBe(2);
  expect(new Set(Object.values(rosterStore.current.equipment.set1.enchantSlots))).toEqual(new Set(set(id).stoneIds));
  expect(rosterStore.current.equipment.set1.enchantSlots[BASE_SLOTS[0]]).toBe(owned[0]);
  expect(Object.values(rosterStore.current.equipment.set2.enchantSlots).every((v) => v === null)).toBe(true);
  expect(rosterStore.wearStoneSet(id, 'oblivion')).toBe(false);
});
