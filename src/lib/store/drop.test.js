// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { rosterStore } from '../rosterStore.svelte.js';

const item = { rarity: 'EPIC', itemLevel: 50, quality: 60, primaryStats: { attack: 1000, hp: 5000 }, secondaryStats: [{ type: 'CRIT_CHANCE', value: 2 }], conduit: null };

beforeEach(() => {
  localStorage.clear();
  rosterStore.addCharacter('Drop Test', 'WARRIOR');
});

describe('drop store', () => {
  it('startDrop makes an empty drop and keeps slot and realm when omitted', () => {
    expect(rosterStore.current.drop).toBeNull();
    expect(rosterStore.startDrop('RING')).toBe(true);
    expect(rosterStore.current.drop).toMatchObject({ realm: 'base', slot: 'RING' });
    rosterStore.setDropItem(item);
    rosterStore.startDrop();
    expect(rosterStore.current.drop.slot).toBe('RING');
    expect(rosterStore.current.drop.item.primaryStats.attack).toBe(0);
    expect(rosterStore.startDrop('BELT')).toBe(false); // not a base slot
    expect(rosterStore.current.drop.slot).toBe('RING');
  });

  it('setDropItem normalises, and works before any drop exists', () => {
    rosterStore.setDropItem({ ...item, itemLevel: 9999 });
    expect(rosterStore.current.drop.slot).toBe('WEAPON');
    expect(rosterStore.current.drop.item.itemLevel).toBe(100); // no Ascension bought: step 1 (gear.md §6)
  });

  it('setDropSlot starts a fresh item only when the slot changes', () => {
    rosterStore.startDrop('HEAD');
    rosterStore.setDropItem(item);
    rosterStore.setDropSlot('HEAD');
    expect(rosterStore.current.drop.item.primaryStats.attack).toBe(1000);
    rosterStore.setDropSlot('CHEST');
    expect(rosterStore.current.drop).toMatchObject({ slot: 'CHEST' });
    expect(rosterStore.current.drop.item.primaryStats.attack).toBe(0);
  });

  it('setDropRealm keeps the slot when the realm has it, else falls back to WEAPON', () => {
    rosterStore.startDrop('RING');
    rosterStore.setDropItem(item);
    rosterStore.setDropRealm('oblivion');
    expect(rosterStore.current.drop).toMatchObject({ realm: 'oblivion', slot: 'RING' });
    expect(rosterStore.current.drop.item.primaryStats.attack).toBe(1000);
    rosterStore.startDrop('BELT');
    rosterStore.setDropRealm('base');
    expect(rosterStore.current.drop).toMatchObject({ realm: 'base', slot: 'WEAPON' });
  });

  it('discardDrop empties the item but keeps slot and realm', () => {
    rosterStore.startDrop('HEAD');
    rosterStore.setDropItem(item);
    rosterStore.discardDrop();
    expect(rosterStore.current.drop).toMatchObject({ realm: 'base', slot: 'HEAD' });
    expect(rosterStore.current.drop.item.primaryStats.attack).toBe(0);
  });

  it('applyDropToSet writes the item into the chosen set only, and keeps the drop', () => {
    rosterStore.startDrop('WEAPON');
    rosterStore.setDropItem(item);
    expect(rosterStore.applyDropToSet('set2')).toBe(true);
    expect(rosterStore.current.equipment.set2.items.WEAPON.primaryStats.attack).toBe(1000);
    expect(rosterStore.current.equipment.set1.items.WEAPON).toBeNull();
    expect(rosterStore.current.drop.item.primaryStats.attack).toBe(1000);
    // the applied item is a copy: editing the drop afterwards does not touch the set
    rosterStore.setDropItem({ ...item, primaryStats: { attack: 1, hp: 0 } });
    expect(rosterStore.current.equipment.set2.items.WEAPON.primaryStats.attack).toBe(1000);
  });

  it('applyDropToSet with another item writes that item and leaves the saved drop alone', () => {
    rosterStore.startDrop('RING');
    rosterStore.setDropItem(item);
    const saved = JSON.stringify(rosterStore.current.drop);
    const other = { slot: 'WEAPON', realm: 'base', item: { ...item, primaryStats: { attack: 777, hp: 0 } } };
    expect(rosterStore.applyDropToSet('set1', other)).toBe(true);
    expect(rosterStore.current.equipment.set1.items.WEAPON.primaryStats.attack).toBe(777);
    expect(rosterStore.current.equipment.set1.items.RING).toBeNull();
    expect(rosterStore.applyDropToSet('oblivion', other)).toBe(false); // the item's realm decides, not the drop's
    expect(JSON.stringify(rosterStore.current.drop)).toBe(saved);
  });

  it('applyDropToSet refuses a set in the other realm, an unknown set, or no drop', () => {
    expect(rosterStore.applyDropToSet('set1')).toBe(false);
    rosterStore.startDrop('WEAPON');
    rosterStore.setDropItem(item);
    expect(rosterStore.applyDropToSet('oblivion')).toBe(false);
    expect(rosterStore.applyDropToSet('set9')).toBe(false);
    rosterStore.setDropRealm('oblivion');
    expect(rosterStore.applyDropToSet('set1')).toBe(false);
    expect(rosterStore.applyDropToSet('oblivion')).toBe(true);
    expect(rosterStore.current.equipment.oblivion.items.WEAPON.primaryStats.attack).toBe(1000);
  });

  it('persists to localStorage', () => {
    rosterStore.startDrop('RING');
    rosterStore.setDropItem(item);
    const saved = JSON.parse(localStorage.getItem('eldaryn_optimiser_state_v2'));
    const c = saved.characters.find((x) => x.id === rosterStore.current.id);
    expect(c.drop).toMatchObject({ slot: 'RING' });
    expect(c.drop.item.primaryStats.hp).toBe(5000);
  });
});

describe('drop goals store', () => {
  const dummy = { target: { kind: 'dummy', seconds: 60 }, objective: { kind: 'dps' } };
  const goals = () => rosterStore.current.dropCheck.profiles[0].goals;

  it('starts empty, adds, updates and removes goals', () => {
    expect(goals()).toEqual([]);
    const id = rosterStore.addDropGoal(dummy);
    expect(typeof id).toBe('string');
    expect(goals()).toEqual([{ id, ...dummy, role: 'judge', presetIds: null }]);
    expect(rosterStore.updateDropGoal(id, { target: { kind: 'worldBoss', affinity: 'NONE' }, objective: { kind: 'dps' } })).toBe(true);
    expect(goals()[0]).toMatchObject({ id, target: { kind: 'worldBoss' } });
    expect(rosterStore.updateDropGoal('nope', dummy)).toBe(false);
    expect(rosterStore.removeDropGoal(id)).toBe(true);
    expect(goals()).toEqual([]);
  });

  it('refuses malformed goals and a full list', () => {
    expect(rosterStore.addDropGoal({ target: {}, objective: { kind: 'dps' } })).toBeNull();
    for (let i = 0; i < 8; i++) expect(rosterStore.addDropGoal(dummy)).not.toBeNull();
    expect(rosterStore.addDropGoal(dummy)).toBeNull();
    expect(goals()).toHaveLength(8);
  });

  it('keeps a guard and a preset list through add and update', () => {
    const pid = rosterStore.current.presets[0].id;
    const id = rosterStore.addDropGoal({ ...dummy, role: 'guard', guard: { target: 0.9 }, presetIds: [pid] });
    expect(goals()[0]).toMatchObject({ role: 'guard', guard: { target: 0.9 }, presetIds: [pid] });
    rosterStore.updateDropGoal(id, { ...dummy, role: 'judge', presetIds: null });
    expect(goals()[0]).toEqual({ id, ...dummy, role: 'judge', presetIds: null });
  });

  it('profiles: add (empty or a copy), rename, select and remove, never the last', () => {
    const dc = () => rosterStore.current.dropCheck;
    const first = dc().activeProfileId;
    rosterStore.addDropGoal(dummy);
    const copy = rosterStore.addDropProfile('Ranked', { copyFrom: first });
    expect(dc().activeProfileId).toBe(copy);
    const copied = dc().profiles.find((p) => p.id === copy);
    expect(copied.name).toBe('Ranked');
    expect(copied.goals).toHaveLength(1);
    expect(copied.goals[0].id).not.toBe(dc().profiles[0].goals[0].id);
    const empty = rosterStore.addDropProfile('  ');
    expect(dc().profiles.find((p) => p.id === empty)).toMatchObject({ name: 'Goals 3', goals: [] });
    expect(rosterStore.renameDropProfile(empty, ' Dailies ')).toBe(true);
    expect(rosterStore.renameDropProfile(empty, '   ')).toBe(false);
    expect(dc().profiles.find((p) => p.id === empty).name).toBe('Dailies');
    expect(rosterStore.selectDropProfile(first)).toBe(true);
    expect(rosterStore.selectDropProfile('nope')).toBe(false);
    expect(rosterStore.removeDropProfile(first)).toBe(true);
    expect(dc().activeProfileId).toBe(copy);
    rosterStore.removeDropProfile(empty);
    expect(rosterStore.removeDropProfile(copy)).toBe(false);
    expect(dc().profiles).toHaveLength(1);
  });

  it('setDropGoals replaces the list and persists it', () => {
    rosterStore.setDropGoals([dummy, { target: 'bad' }]);
    expect(goals()).toHaveLength(1);
    const saved = JSON.parse(localStorage.getItem('eldaryn_optimiser_state_v2'));
    const c = saved.characters.find((x) => x.id === rosterStore.current.id);
    expect(c.dropCheck.profiles[0].goals[0]).toMatchObject(dummy);
  });
});
