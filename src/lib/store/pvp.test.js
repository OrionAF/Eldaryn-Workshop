// @vitest-environment jsdom
import { it, expect, beforeEach } from 'vitest';
import { rosterStore } from '../rosterStore.svelte.js';
import { MAX_OPPONENTS } from '../model/opponents.js';
import { loadRoster } from '../storage.js';

beforeEach(() => {
  localStorage.clear();
  const id = rosterStore.addCharacter('Duelist', 'WARRIOR');
  for (const c of [...rosterStore.roster.characters]) if (c.id !== id) rosterStore.deleteCharacter(c.id);
});

const opps = () => rosterStore.current.opponents;

it('addOpponent creates a valid empty opponent and persists it', () => {
  const id = rosterStore.addOpponent('SENTINEL_DISRUPTION', 'Archer');
  expect(opps()).toHaveLength(1);
  expect(opps()[0]).toMatchObject({ id, name: 'Archer', class: 'SENTINEL', spec: 'SENTINEL_DISRUPTION' });
  const saved = loadRoster().characters.find((c) => c.id === rosterStore.current.id);
  expect(saved.opponents[0].id).toBe(id);
});

it('stops at the cap', () => {
  for (let i = 0; i < MAX_OPPONENTS; i++) expect(rosterStore.addOpponent()).toBeTruthy();
  expect(rosterStore.addOpponent()).toBeNull();
  expect(opps()).toHaveLength(MAX_OPPONENTS);
});

it('setOpponentSheet keeps only known non-negative sheet keys', () => {
  const id = rosterStore.addOpponent();
  rosterStore.setOpponentSheet(id, { totalHp: 50000, totalAttack: 2000, junk: 1, totalCritChance: -3 });
  expect(opps()[0].sheet.values).toEqual({ totalHp: 50000, totalAttack: 2000 });
  expect(opps()[0].sheet.enteredAt).toBeTruthy();
});

it('updateOpponent re-normalises: a class change drops illegal sigils, and id and sheet are not patchable', () => {
  const id = rosterStore.addOpponent('WARRIOR_DPS');
  rosterStore.setOpponentSheet(id, { totalHp: 9 });
  rosterStore.updateOpponent(id, { sigils: [{ species: 'BERSERK_STANCE', level: 5 }], altarTier: 3 });
  expect(opps()[0].sigils).toEqual([{ species: 'BERSERK_STANCE', level: 5 }]);
  expect(opps()[0].conditions).toEqual({ BERSERK_STANCE: 'ON_COOLDOWN' });
  rosterStore.updateOpponent(id, { id: 'hijack', sheet: { values: { totalHp: 1 } } });
  expect(opps()[0].id).toBe(id);
  expect(opps()[0].sheet.values).toEqual({ totalHp: 9 });
  rosterStore.updateOpponent(id, { class: 'MYSTIC', spec: 'MYSTIC_MAGE' });
  expect(opps()[0]).toMatchObject({ class: 'MYSTIC', spec: 'MYSTIC_MAGE', sigils: [], altarTier: 3 });
  expect(rosterStore.updateOpponent('nope', { name: 'x' })).toBe(false);
});

it('duplicate and remove', () => {
  const id = rosterStore.addOpponent('WARRIOR_TANK', 'Wall');
  const copy = rosterStore.duplicateOpponent(id);
  expect(opps().map((o) => o.name)).toEqual(['Wall', 'Wall copy']);
  expect(copy).not.toBe(id);
  expect(rosterStore.removeOpponent(copy)).toBe(true);
  expect(rosterStore.removeOpponent(copy)).toBe(false);
  expect(opps()).toHaveLength(1);
});

it('cloneOpponentFromPreset copies the preset stats under the chosen spec and rejects an unknown preset', () => {
  expect(rosterStore.cloneOpponentFromPreset('missing', 'WARRIOR_DPS')).toBeNull();
  const presetId = rosterStore.current.activePresetId;
  rosterStore.setPresetSheet(presetId, { totalHp: 12345, totalAttack: 678 });
  const id = rosterStore.cloneOpponentFromPreset(presetId, 'WARRIOR_TANK', 'Mirror');
  expect(opps().find((o) => o.id === id)).toMatchObject({ name: 'Mirror', spec: 'WARRIOR_TANK' });
  expect(opps().find((o) => o.id === id).sheet.values).toMatchObject({ totalHp: 12345, totalAttack: 678 });
});

it('restoreRemovedOpponent puts a deleted opponent back at its place with its typed sheet', () => {
  const a = rosterStore.addOpponent('WARRIOR_TANK', 'Wall');
  const b = rosterStore.addOpponent('MYSTIC_MAGE', 'Mage');
  rosterStore.addOpponent('WARRIOR_DPS', 'Blade');
  rosterStore.setOpponentSheet(b, { totalHp: 4321, totalAttack: 99 });
  expect(rosterStore.removeOpponent(b)).toBe(true);
  expect(rosterStore.removedOpponentStatus()).toBe('ready');
  expect(rosterStore.restoreRemovedOpponent()).toBe(b);
  expect(opps().map((o) => o.name)).toEqual(['Wall', 'Mage', 'Blade']);
  expect(opps()[1].sheet.values).toEqual({ totalHp: 4321, totalAttack: 99 });
  const saved = loadRoster().characters.find((c) => c.id === rosterStore.current.id);
  expect(saved.opponents.map((o) => o.id)).toContain(b);
  expect(rosterStore.restoreRemovedOpponent()).toBeNull(); // one step only
  expect(opps()[0].id).toBe(a);
});

it('restoreRemovedOpponent refuses at the cap and keeps the slot until there is room', () => {
  const gone = rosterStore.addOpponent('WARRIOR_TANK', 'Gone');
  rosterStore.removeOpponent(gone);
  for (let i = 0; i < MAX_OPPONENTS; i++) rosterStore.addOpponent();
  expect(rosterStore.removedOpponentStatus()).toBe('full');
  expect(rosterStore.restoreRemovedOpponent()).toBeNull();
  expect(opps()).toHaveLength(MAX_OPPONENTS);
  rosterStore.duplicateOpponent(opps()[0].id); // refused at the cap, the slot is untouched
  expect(rosterStore.removedOpponentStatus()).toBe('full');
});

it('restoreRemovedOpponent(id) refuses an older delete once a later one replaced the slot', () => {
  const a = rosterStore.addOpponent('WARRIOR_TANK', 'Wall');
  const b = rosterStore.addOpponent('MYSTIC_MAGE', 'Mage');
  rosterStore.removeOpponent(a);
  rosterStore.removeOpponent(b);
  expect(rosterStore.removedOpponentStatus(a)).toBe('none');
  expect(rosterStore.restoreRemovedOpponent(a)).toBeNull();
  expect(opps().map((o) => o.id)).not.toContain(a);
  expect(rosterStore.removedOpponentStatus(b)).toBe('ready');
  expect(rosterStore.restoreRemovedOpponent(b)).toBe(b);
  expect(opps().map((o) => o.id)).toContain(b);
});

it('removeAllOpponents empties the library; restoreAllOpponents brings it back once, in order, ahead of later additions', () => {
  expect(rosterStore.removeAllOpponents()).toBe(0);
  expect(rosterStore.restoreAllOpponents()).toBe(0);
  const a = rosterStore.addOpponent('WARRIOR_TANK', 'Wall');
  const b = rosterStore.addOpponent('MYSTIC_MAGE', 'Mage');
  rosterStore.setOpponentSheet(b, { totalHp: 4321, totalAttack: 99 });
  expect(rosterStore.removeAllOpponents()).toBe(2);
  expect(opps()).toHaveLength(0);
  expect(loadRoster().characters.find((c) => c.id === rosterStore.current.id).opponents).toHaveLength(0);
  const later = rosterStore.addOpponent('WARRIOR_DPS', 'Later');
  expect(rosterStore.restoreAllOpponents()).toBe(2);
  expect(opps().map((o) => o.id)).toEqual([a, b, later]);
  expect(opps()[1].sheet.values).toEqual({ totalHp: 4321, totalAttack: 99 });
  expect(loadRoster().characters.find((c) => c.id === rosterStore.current.id).opponents).toHaveLength(3);
  expect(rosterStore.restoreAllOpponents()).toBe(0); // one step only
});

it('restoreAllOpponents brings back only as many as the cap leaves room for', () => {
  rosterStore.addOpponent('WARRIOR_TANK', 'First');
  rosterStore.addOpponent('WARRIOR_TANK', 'Second');
  rosterStore.removeAllOpponents();
  for (let i = 0; i < MAX_OPPONENTS - 1; i++) rosterStore.addOpponent();
  expect(rosterStore.restoreAllOpponents()).toBe(1);
  expect(opps()).toHaveLength(MAX_OPPONENTS);
  expect(opps()[0].name).toBe('First');
});

it('a clone copies the stats of the realm the character is in', () => {
  const c = rosterStore.current;
  const preset = c.presets[0].id;
  rosterStore.setOblivionUnlocked(true);
  rosterStore.setOblivionSheet({ totalHp: 777, totalAttack: 55 }, preset);
  rosterStore.cloneOpponentFromPreset(preset, 'WARRIOR_DPS', 'Base');
  rosterStore.setActiveRealm('oblivion');
  rosterStore.cloneOpponentFromPreset(preset, 'WARRIOR_DPS', 'Rift');
  expect(opps()[0].sheet.values.totalHp).not.toBe(777);
  expect(opps()[1].sheet.values).toMatchObject({ totalHp: 777, totalAttack: 55 });
});
