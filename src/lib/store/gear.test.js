// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { rosterStore } from '../rosterStore.svelte.js';

const item = { rarity: 'EPIC', itemLevel: 50, quality: 60, primaryStats: { attack: 1000, hp: 5000 }, secondaryStats: [{ type: 'CRIT_CHANCE', value: 2 }], conduit: null };

let id;
beforeEach(() => {
  localStorage.clear();
  id = rosterStore.addCharacter('Gear Test', 'WARRIOR');
});

describe('gear store', () => {
  it('sets, normalises and clears an item', () => {
    expect(rosterStore.setEquipmentItem('set1', 'WEAPON', { ...item, itemLevel: 9999 })).toBe(true);
    expect(rosterStore.current.equipment.set1.items.WEAPON.itemLevel).toBe(240);
    expect(rosterStore.clearEquipmentItem('set1', 'WEAPON')).toBe(true);
    expect(rosterStore.current.equipment.set1.items.WEAPON).toBeNull();
  });

  it('refuses a slot the set does not have, and unknown sets', () => {
    expect(rosterStore.setEquipmentItem('set1', 'BELT', item)).toBe(false);
    expect(rosterStore.setEquipmentItem('oblivion', 'BELT', item)).toBe(true);
    expect(rosterStore.current.equipment.oblivion.items.BELT.rarity).toBe('EPIC');
    expect(rosterStore.setEquipmentItem('set9', 'HEAD', item)).toBe(false);
  });

  it('persists to localStorage', () => {
    rosterStore.setEquipmentItem('set2', 'RING', item);
    expect(localStorage.getItem('eldaryn_optimiser_state_v2')).toContain('"RING"');
    expect(JSON.parse(localStorage.getItem('eldaryn_optimiser_state_v2')).characters.find((c) => c.id === id).equipment.set2.items.RING.primaryStats.hp).toBe(5000);
  });

  it('a class change re-gates secondaries (Warrior -> Mystic keeps pool stats, drops none that are shared)', () => {
    rosterStore.setCharacterClass(id, 'SENTINEL');
    rosterStore.setEquipmentItem('set1', 'WEAPON', { ...item, secondaryStats: [{ type: 'MISS_CHANCE', value: 3 }] });
    expect(rosterStore.current.equipment.set1.items.WEAPON.secondaryStats).toHaveLength(1);
    rosterStore.setCharacterClass(id, 'WARRIOR');
    expect(rosterStore.current.equipment.set1.items.WEAPON.secondaryStats).toHaveLength(0);
  });
});

describe('setGodstone', () => {
  const FLURRY = { effect: 'flurry', rarity: 'EPIC' };
  it('fills the Weapon or Offhand slot of one set, outlives the item and is not copied to the other set', () => {
    const set1 = () => rosterStore.current.equipment.set1;
    rosterStore.setEquipmentItem('set1', 'WEAPON', item);
    expect(rosterStore.setGodstone('set1', 'WEAPON', FLURRY)).toBe(true);
    rosterStore.setEquipmentItem('set1', 'WEAPON', { ...item, itemLevel: 10 });
    expect(set1().godstones).toEqual({ WEAPON: FLURRY });
    rosterStore.copyEquipmentSet('set1', 'set2');
    expect(rosterStore.current.equipment.set2).not.toHaveProperty('godstones');
    expect(rosterStore.setGodstone('set1', 'HEAD', FLURRY)).toBe(false);
    expect(rosterStore.setGodstone('nope', 'WEAPON', FLURRY)).toBe(false);
    rosterStore.setGodstone('set1', 'WEAPON', null);
    expect(set1()).not.toHaveProperty('godstones');
  });
});

describe('copyEquipmentSet', () => {
  it('deep-copies items and sockets between base sets', () => {
    const a = rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 55, stats: [] });
    rosterStore.setEquipmentItem('set1', 'WEAPON', item);
    rosterStore.setEquipmentItem('set2', 'RING', item);
    rosterStore.socketStone('set1', 'WEAPON', a);
    expect(rosterStore.copyEquipmentSet('set1', 'set2')).toBe(true);
    const eq = rosterStore.current.equipment;
    expect(eq.set2.items.WEAPON).toEqual(eq.set1.items.WEAPON);
    expect(eq.set2.items.WEAPON).not.toBe(eq.set1.items.WEAPON);
    expect(eq.set2.items.RING).toBeNull(); // replaced, not merged
    expect(eq.set2.enchantSlots.WEAPON).toBe(a);
    rosterStore.setEquipmentItem('set2', 'WEAPON', { ...item, itemLevel: 10 });
    expect(rosterStore.current.equipment.set1.items.WEAPON.itemLevel).toBe(50);
    expect(rosterStore.copyEquipmentSet('set2', 'set1')).toBe(true);
    expect(rosterStore.current.equipment.set1.items.WEAPON.itemLevel).toBe(10);
  });

  it('refuses Oblivion, unknown keys and the same key', () => {
    expect(rosterStore.copyEquipmentSet('set1', 'set1')).toBe(false);
    expect(rosterStore.copyEquipmentSet('oblivion', 'set1')).toBe(false);
    expect(rosterStore.copyEquipmentSet('set1', 'oblivion')).toBe(false);
    expect(rosterStore.copyEquipmentSet('set1', 'nope')).toBe(false);
  });

  it('persists', () => {
    rosterStore.setEquipmentItem('set1', 'HEAD', item);
    rosterStore.copyEquipmentSet('set1', 'set2');
    expect(JSON.parse(localStorage.getItem('eldaryn_optimiser_state_v2')).characters.find((c) => c.id === id).equipment.set2.items.HEAD.primaryStats.hp).toBe(5000);
  });
});

describe('stone store', () => {
  const stone = { type: 'PVE_ATTACK', quality: 55, stats: [{ type: 'CRIT_CHANCE', value: 1.5 }] };

  it('adds, updates (amplify, quality) and removes stones in the right pool', () => {
    const a = rosterStore.addEnchantStone('base', stone);
    const o = rosterStore.addEnchantStone('oblivion', { type: 'OBLIVION', quality: 90, oblivionLevel: 3, stats: [] });
    expect(rosterStore.current.enchantStones.map((s) => s.id)).toEqual([a]);
    expect(rosterStore.current.oblivionEnchantStones.map((s) => s.id)).toEqual([o]);
    expect(rosterStore.updateEnchantStone('base', a, { amplifyLevel: 10, quality: 80, type: 'MYTHIC' })).toBe(true);
    expect(rosterStore.current.enchantStones[0]).toMatchObject({ id: a, type: 'PVE_ATTACK', amplifyLevel: 10, quality: 80 });
    expect(rosterStore.updateEnchantStone('oblivion', o, { oblivionLevel: 5 })).toBe(true);
    expect(rosterStore.current.oblivionEnchantStones[0].oblivionLevel).toBe(5);
    expect(rosterStore.updateEnchantStone('base', 'nope', {})).toBe(false);
    expect(rosterStore.addEnchantStone('base', { type: 'BOGUS' })).toBeNull();
    expect(rosterStore.removeEnchantStone('base', a)).toBe(true);
    expect(rosterStore.current.enchantStones).toHaveLength(0);
  });

  it('socket: same stone in both base sets, one slot per set, Oblivion pool separate', () => {
    const a = rosterStore.addEnchantStone('base', stone);
    const o = rosterStore.addEnchantStone('oblivion', { type: 'OBLIVION', stats: [] });
    expect(rosterStore.socketStone('set1', 'HEAD', a)).toBe(true);
    expect(rosterStore.socketStone('set2', 'HEAD', a)).toBe(true);
    expect(rosterStore.socketStone('set1', 'RING', a)).toBe(true); // moves within set1
    const eq = rosterStore.current.equipment;
    expect(eq.set1.enchantSlots.HEAD).toBeNull();
    expect(eq.set1.enchantSlots.RING).toBe(a);
    expect(eq.set2.enchantSlots.HEAD).toBe(a);
    expect(rosterStore.socketStone('oblivion', 'HEAD', a)).toBe(false); // base stone in the Oblivion set
    expect(rosterStore.socketStone('set1', 'HEAD', o)).toBe(false); // Oblivion stone in a base set
    expect(rosterStore.socketStone('oblivion', 'HEAD', o)).toBe(true);
    expect(rosterStore.socketStone('set1', 'BELT', a)).toBe(false); // a base set has no rift slots
    expect(rosterStore.socketStone('oblivion', 'RIFT_CORE', o)).toBe(true); // the rift sockets all twelve slots
    expect(rosterStore.current.equipment.oblivion.enchantSlots).toMatchObject({ HEAD: null, RIFT_CORE: o });
    expect(rosterStore.unsocketStone('oblivion', 'RIFT_CORE')).toBe(true);
  });

  it("the Rift Core's second place: opened first, Oblivion stones only, a stone sits in one place", () => {
    const [o, p] = [1, 2].map(() => rosterStore.addEnchantStone('oblivion', { type: 'OBLIVION', stats: [] }));
    const set = () => rosterStore.current.equipment.oblivion;
    expect(rosterStore.setRiftSocketStone(o)).toBe(false); // closed
    rosterStore.setRiftSocketOpen(true);
    rosterStore.socketStone('oblivion', 'HEAD', o);
    expect(rosterStore.setRiftSocketStone('nope')).toBe(false);
    expect(rosterStore.setRiftSocketStone(o)).toBe(true);
    expect([set().enchantSlots.HEAD, set().riftSocket.stone]).toEqual([null, o]);
    rosterStore.setRiftSocketOpen(true); // already open: the stone stays
    expect(set().riftSocket.stone).toBe(o);
    rosterStore.socketStone('oblivion', 'RIFT_CORE', o); // and back
    expect([set().enchantSlots.RIFT_CORE, set().riftSocket.stone]).toEqual([o, null]);
    rosterStore.setRiftSocketStone(p);
    rosterStore.removeEnchantStone('oblivion', p);
    expect(set().riftSocket).toEqual({ stone: null });
    rosterStore.setRiftSocketOpen(false);
    expect(set()).not.toHaveProperty('riftSocket');
  });

  it('removing a stone clears every socket that held it', () => {
    const a = rosterStore.addEnchantStone('base', stone);
    rosterStore.socketStone('set1', 'HEAD', a);
    rosterStore.socketStone('set2', 'CHEST', a);
    rosterStore.removeEnchantStone('base', a);
    expect(rosterStore.current.equipment.set1.enchantSlots.HEAD).toBeNull();
    expect(rosterStore.current.equipment.set2.enchantSlots.CHEST).toBeNull();
  });

  it('unsocketStone empties a socket', () => {
    const a = rosterStore.addEnchantStone('base', stone);
    rosterStore.socketStone('set1', 'HEAD', a);
    expect(rosterStore.unsocketStone('set1', 'HEAD')).toBe(true);
    expect(rosterStore.current.equipment.set1.enchantSlots.HEAD).toBeNull();
  });
});

describe('setSlotForge', () => {
  it('puts permanent pieces on one slot of one set; they outlive the item and are not copied', () => {
    const set1 = () => rosterStore.current.equipment.set1;
    const forge = { seal: { rarity: 'EPIC', stat: 'ATTACK_PERCENT' } };
    rosterStore.setEquipmentItem('set1', 'HEAD', { ...item, forge: { kits: { p0: 'RARE' } } });
    expect(rosterStore.setSlotForge('set1', 'HEAD', forge)).toBe(true);
    expect(set1().items.HEAD.forge).toEqual({ kits: { p0: 'RARE' } });
    rosterStore.setEquipmentItem('set1', 'HEAD', item);
    expect(set1().items.HEAD).not.toHaveProperty('forge');
    expect(set1().forge).toEqual({ HEAD: forge });
    rosterStore.copyEquipmentSet('set1', 'set2');
    expect(rosterStore.current.equipment.set2).not.toHaveProperty('forge');
    expect(rosterStore.setSlotForge('set1', 'BELT', forge)).toBe(false);
    expect(rosterStore.setSlotForge('nope', 'HEAD', forge)).toBe(false);
    rosterStore.setSlotForge('set1', 'HEAD', null);
    expect(set1()).not.toHaveProperty('forge');
  });
});
