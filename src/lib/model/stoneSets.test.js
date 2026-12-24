import { describe, it, expect } from 'vitest';
import { normaliseCharacter, newCharacter } from './index.js';
import { mergeProfileIntoCharacter } from './merge.js';
import { searchCharacter } from '../ui/optimiserSetup.js';
import { BASE_SLOTS } from '../game/gear.js';
import { stoneSetLayout, stoneSetFit, defenceGap, STONE_SET_MAX, STONE_SET_SIZE } from './stoneSets.js';

const stone = (id, extra = {}) => ({ id, type: 'MYTHIC', activated: true, quality: 100, amplifyLevel: 0, stats: [{ type: 'PVP_ATTACK', value: 25 }], ...extra });
const ids = (n, p = 's') => Array.from({ length: n }, (_, i) => `${p}${i}`);
const sockets = (list) => Object.fromEntries(BASE_SLOTS.map((s, i) => [s, list[i] ?? null]));
function character(patch = {}) {
  const raw = JSON.parse(JSON.stringify(newCharacter('A', 'MYSTIC')));
  raw.enchantStones = [...ids(9), ...ids(4, 'x')].map((id) => stone(id));
  raw.equipment.set1.enchantSlots = sockets(ids(9));
  return normaliseCharacter({ ...raw, ...patch });
}

describe('stoneSets normalisation', () => {
  it('starts empty, also on a save from before the field', () => {
    expect(newCharacter('A').stoneSets).toEqual({ sets: [], defence: null });
    expect(normaliseCharacter({ name: 'Old' }).stoneSets).toEqual({ sets: [], defence: null });
  });
  it('repairs junk: ids, names, duplicate stones, too many stones and too many sets', () => {
    const c = character({ stoneSets: { sets: [{ id: 'a', name: '  ', stoneIds: ['s1', 's1', 4, ...ids(12, 'q')] }, 'junk', { id: 'a', name: 'B' }, ...Array(20).fill({ name: 'C' })], defence: { presetId: 'nope', setId: 'a' } } });
    const { sets, defence } = c.stoneSets;
    expect(sets).toHaveLength(STONE_SET_MAX);
    expect(new Set(sets.map((s) => s.id)).size).toBe(STONE_SET_MAX);
    expect(sets[0].name).toBe('Stone set');
    expect(sets[0].stoneIds).toHaveLength(STONE_SET_SIZE);
    expect(sets[1]).toMatchObject({ name: 'B', stoneIds: [] });
    expect(defence).toBeNull();
  });
  it('keeps a stone that is not owned now, and drops the defence choice with its set', () => {
    const c = character({ stoneSets: { sets: [{ id: 'a', name: 'A', stoneIds: ['s0', 'gone'] }], defence: null } });
    expect(c.stoneSets.sets[0].stoneIds).toEqual(['s0', 'gone']);
    expect(stoneSetFit(c, c.stoneSets.sets[0], 'set1')).toMatchObject({ missing: 1, worn: true });
  });
  it('a profile update keeps the sets', () => {
    const own = character({ stoneSets: { sets: [{ id: 'a', name: 'PVE', stoneIds: ['s0'] }], defence: null } });
    expect(mergeProfileIntoCharacter(own, character()).stoneSets).toEqual(own.stoneSets);
  });
  it('is no search input: adding a set leaves saved results current', () => {
    const c = character();
    const withSet = { ...c, stoneSets: { sets: [{ id: 'a', name: 'A', stoneIds: ['s0'] }], defence: null } };
    expect(searchCharacter(withSet)).toEqual(searchCharacter(c));
    expect(searchCharacter(c)).not.toHaveProperty('stoneSets');
  });
});

describe('stoneSetLayout', () => {
  it('leaves shared stones where they are and swaps only the rest', () => {
    const have = sockets(ids(9));
    const { slots, changed } = stoneSetLayout(have, ['x0', 's3', 's8', 'x1', ...ids(2), 's4', 's5', 's6']);
    expect(changed).toEqual([BASE_SLOTS[2], BASE_SLOTS[7]]); // the sockets of s2 and s7
    expect([slots[BASE_SLOTS[2]], slots[BASE_SLOTS[7]]]).toEqual(['x0', 'x1']);
    expect(new Set(Object.values(slots)).size).toBe(9);
  });
  it('fills empty sockets first and never empties one', () => {
    const { slots, changed } = stoneSetLayout(sockets(['s0', null, 's2']), ['x0']);
    expect(changed).toEqual([BASE_SLOTS[1]]);
    expect(slots[BASE_SLOTS[0]]).toBe('s0');
    const short = stoneSetLayout(sockets(ids(9)), ['x0', 's1']);
    expect(short.changed).toEqual([BASE_SLOTS[0]]);
    expect(Object.values(short.slots)).not.toContain(null);
  });
  it('changes nothing when the stones are in, whatever sockets they sit in', () => {
    expect(stoneSetLayout(sockets(ids(9)), ids(9).reverse()).changed).toEqual([]);
  });
});

describe('defenceGap', () => {
  const withDefence = (stoneIds, patch = {}) => {
    const c = character();
    return normaliseCharacter({ ...c, stoneSets: { sets: [{ id: 'd', name: 'PVP', stoneIds }], defence: { presetId: c.presets[0].id, setId: 'd' } }, ...patch });
  };
  it('counts the defence stones that are not in the preset\'s gear set', () => {
    expect(defenceGap(withDefence(['s0', 'x0', 'x1']))).toMatchObject({ setKey: 'set1', count: 2, set: { name: 'PVP' } });
  });
  it('is null when they are in, and when no defence is chosen', () => {
    expect(defenceGap(withDefence(['s0', 's5']))).toBeNull();
    expect(defenceGap(character())).toBeNull();
  });
  it('looks at the gear set the defence preset uses, and ignores an inactive stone', () => {
    const c = withDefence(['s0']);
    c.presets[0].equipmentSet = 2;
    expect(defenceGap(c)).toMatchObject({ setKey: 'set2', count: 1 });
    expect(defenceGap(withDefence(['x0'], { enchantStones: [stone('x0', { activated: false })] }))).toBeNull();
  });
});
