import { describe, it, expect } from 'vitest';
import { defaultTranscendence, normaliseTranscendence } from './transcendence.js';

describe('transcendence.ichorEarned', () => {
  const norm = (ichorEarned) => normaliseTranscendence({ class: 'WARRIOR', transcendence: { presets: [], activePresetId: 'default', ichorEarned } }, { class: 'WARRIOR' }).transcendence.ichorEarned;

  it('is unknown by default', () => {
    expect(defaultTranscendence().transcendence.ichorEarned).toBeNull();
    expect(normaliseTranscendence({ class: 'WARRIOR' }, { class: 'WARRIOR' }).transcendence.ichorEarned).toBeNull();
  });

  it('keeps a whole number from 0 and drops anything else', () => {
    expect(norm(150)).toBe(150);
    expect(norm(0)).toBe(0);
    for (const bad of [-1, 1.5, '150', NaN, Infinity, null, undefined, {}]) expect(norm(bad)).toBeNull();
  });
});

describe('transcendence preset glyphs (transcendence.md §8)', () => {
  const norm = (glyphs, cls = 'WARRIOR') => normaliseTranscendence(
    { class: cls, transcendence: { presets: [{ id: 'default', name: 'Default', allocatedNodeIds: [], glyphs }], activePresetId: 'default' } },
    { class: cls },
  ).transcendence.presets[0].glyphs;

  it('a board has no glyphs by default, and a save from before glyphs gets an empty map', () => {
    expect(defaultTranscendence().transcendence.presets[0].glyphs).toEqual({});
    expect(norm(undefined)).toEqual({});
    expect(norm('nope')).toEqual({});
  });

  it('keeps a glyph on a socket with a known family and rarity', () => {
    const glyphs = {
      'soc_0,-14': { family: 'focus', rarity: 'RARE', stats: ['hpPercent'] },
      'soc_9,-13': { family: 'nexus', rarity: 'EPIC', stats: [] },
    };
    expect(norm(glyphs)).toEqual(glyphs);
  });

  it('drops entries on cells that are not sockets, unknown families and unknown rarities', () => {
    expect(norm({
      'n_0,-13': { family: 'focus', rarity: 'RARE', stats: ['hpRegenFlat'] },
      'soc_1,1': { family: 'focus', rarity: 'RARE', stats: [] },
      'soc_0,-14': { family: 'chaos', rarity: 'RARE', stats: [] },
      'soc_9,-13': { family: 'focus', rarity: 'MYTHIC', stats: [] },
      'soc_-9,-13': null,
    })).toEqual({});
  });

  it('trims the picks to the family count, without repeats, to stats in the socket reach', () => {
    expect(norm({ 'soc_0,-14': { family: 'focus', rarity: 'COMMON', stats: ['hpPercent', 'hpRegenFlat'] } })['soc_0,-14'].stats).toEqual(['hpPercent']);
    expect(norm({ 'soc_0,-14': { family: 'harmony', rarity: 'COMMON', stats: ['hpPercent', 'hpPercent', 'blockChanceFlat', 7, 'critDamageFlat'] } })['soc_0,-14'].stats)
      .toEqual(['hpPercent', 'critDamageFlat']); // Block is not within 2 links of the centre socket
    expect(norm({ 'soc_0,-14': { family: 'nexus', rarity: 'COMMON', stats: ['hpPercent'] } })['soc_0,-14'].stats).toEqual([]);
    expect(norm({ 'soc_0,-14': { family: 'harmony', rarity: 'COMMON' } })['soc_0,-14'].stats).toEqual([]); // incomplete is kept
  });

  it('a Mystic keeps a pick that is in reach on either of its boards', () => {
    // within 2 links of the centre socket: Spell Crit only on the Mage board, Damage Reduction only on the Druid board
    const stats = ['spellCritChanceFlat', 'damageReductionFlat'];
    expect(norm({ 'soc_0,-14': { family: 'harmony', rarity: 'EPIC', stats } }, 'MYSTIC')['soc_0,-14'].stats).toEqual(stats);
    expect(norm({ 'soc_0,-14': { family: 'harmony', rarity: 'EPIC', stats } }, 'WARRIOR')['soc_0,-14'].stats).toEqual([]);
  });

  it('is stable when run twice', () => {
    const once = norm({ 'soc_9,-13': { family: 'nexus', rarity: 'EPIC', stats: [] }, 'soc_0,-14': { family: 'focus', rarity: 'RARE', stats: ['hpPercent'] } });
    expect(norm(once)).toEqual(once);
  });
});
