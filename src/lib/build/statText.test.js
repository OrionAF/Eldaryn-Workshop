import { describe, it, expect } from 'vitest';
import { statLabel, statValueText, statParts, statLine, glyphStatLine, petText, mountText, glyphText, stoneLine, stoneText, stoneBlock } from './statText.js';
import { fixtureCharacter } from './fixtures.js';
import { glyphSecondaryQuality } from '../model/glyphs.js';

describe('stat lines (backlog §6: labels, never raw keys)', () => {
  it('labels a secondary type as the gear screens do', () => {
    expect(statLabel('CRIT_CHANCE')).toBe('Crit Chance');
    expect(statLabel('MINION_ATTACK_SPEED')).toMatch(/^Minion/);
    expect(statLabel('HEALTH_PERCENT')).not.toMatch(/_/);
  });
  it('multiplier stats are deltas (x100) unless the source stores percent points', () => {
    expect(statValueText('CRIT_DAMAGE', 0.09)).toBe('+9%');
    expect(statValueText('ATTACK_SPEED', 0.05)).toBe('+5%');
    expect(statValueText('CRIT_DAMAGE', 9, { points: true })).toBe('+9%');
    expect(statValueText('HEALTH_PERCENT', 4.5)).toBe('+4.5%');
    expect(statValueText('PVP_ATTACK', 120)).toBe('+120');
  });
  it('drops the label\'s own "%" when the value carries one', () => {
    expect(statLine('HEALTH_PERCENT', 4.5)).toBe('Health +4.5%');
    expect(statLine('CRIT_DAMAGE', 0.09)).toBe('Crit Damage +9%');
    expect(statParts('ATTACK_PERCENT', 3.2)).toEqual({ label: 'Attack', text: '+3.2%' });
  });
  it('a glyph secondary reads in its pool unit: healthPercent 4.5 and critDamage 0.09', () => {
    expect(glyphStatLine({ stat: 'healthPercent', quality: glyphSecondaryQuality('healthPercent', 4.5) })).toBe('Health +4.5%');
    expect(glyphStatLine({ stat: 'critDamage', quality: glyphSecondaryQuality('critDamage', 0.09) })).toBe('Crit Damage +9%');
  });
});

describe('stone lines', () => {
  const stone = { type: 'PVE_ATTACK', quality: 51, amplifyLevel: 0, stats: [{ type: 'CRIT_DAMAGE', value: 0.09 }, { type: 'HEALTH_PERCENT', value: 4.5 }] };

  it('reads quality, name and rolls; no amplify prefix at level 0', () => {
    expect(stoneLine(stone)).toBe(`Q51 Crimson Warstone · ${statLine('CRIT_DAMAGE', 0.09)}, ${statLine('HEALTH_PERCENT', 4.5)}`);
    expect(stoneLine({ ...stone, quality: null, oblivionLevel: 2, stats: [] })).toBe('Grade 2 Crimson Warstone');
    expect(stoneLine(null)).toBe('Empty');
  });
  it('an amplified stone reads its stats at the Amplify level (x1.18 at +3), as the build receives them', () => {
    const amped = { ...stone, amplifyLevel: 3 };
    expect(stoneLine(amped)).toBe('+3 Q51 Crimson Warstone · Crit Damage +10.62%, Health +5.31%');
    expect(stoneBlock(amped)).toEqual({ head: '+3 Q51 Crimson Warstone', lines: ['Crit Damage +10.62%', 'Health +5.31%'] });
    const mythic = { type: 'MYTHIC', quality: 100, amplifyLevel: 0, stats: [{ type: 'PVP_ATTACK', value: 33 }, { type: 'PVP_DEFENSE', value: 23 }, { type: 'CRIT_DAMAGE', value: 0.21 }] };
    expect(stoneBlock(mythic)).toEqual({ head: 'Q100 Mythic Soulstone', lines: ['PVP Attack +33 | PVP Defense +23', 'Crit Damage +21%'] });
    expect(stoneBlock(null)).toEqual({ head: 'Empty', lines: [] });
    expect(stoneText(amped)).toBe('Crimson Warstone · Crit Damage +10.62%, Health +5.31%, Quality 51, Amplify 3');
    expect(stoneText(stone)).toContain('Crit Damage +9%, Health +4.5%');
  });
});

describe('owned items, named so copies are told apart', () => {
  const c = fixtureCharacter('WARRIOR');
  const pet = c.pets.cores[0];

  it('a pet core: rarity name and every secondary in percent points', () => {
    const at1 = { ...c, pets: { ...c.pets, altar: { ...c.pets.altar, level: 1 } } };
    const text = petText(at1, pet);
    expect(text).toMatch(/^Legendary Core \(/);
    for (const s of pet.secondaries) expect(text).toContain(statLine(s.type, s.value, { points: true }));
    expect(text).not.toMatch(/[A-Z]{2,}_|identical/);
  });
  it('a pet core: secondaries at the Core Altar level, as the Pets page shows them', () => {
    const core = { ...pet, secondaries: [{ type: 'ATTACK', value: 8.7 }] };
    const at26 = { ...c, pets: { ...c.pets, cores: [core], altar: { ...c.pets.altar, level: 26 } } };
    expect(petText(at26, core)).toContain(statLine('ATTACK', 13.05, { points: true }));
  });
  it('two identical pets: "either of your 2 identical copies"', () => {
    const twin = { ...c, pets: { ...c.pets, cores: [pet, { ...pet, id: 'pet-b' }] } };
    expect(petText(twin, pet)).toContain('either of your 2 identical copies');
    const other = { ...c, pets: { ...c.pets, cores: [pet, { ...pet, id: 'pet-b', baseAttack: pet.baseAttack + 1 }] } };
    expect(petText(other, pet)).not.toContain('identical');
  });
  it('a mount: level and what it adds there, as the game shows it', () => {
    const m = c.mounts[0];
    expect(mountText(c, m)).toMatch(/level 3/);
    expect(mountText(c, m)).toContain('+8% HP'); // round(7 * 1.2)
    expect(mountText(c, m)).toContain('+8% Attack');
  });
  it('a glyph: rarity and stat; identical copies said once', () => {
    const g = c.glyphs[0];
    expect(glyphText(c, g)).toMatch(/\(Common · Crit Chance \+[\d.]+%\)/);
    const twin = { ...c, glyphs: [...c.glyphs, { ...g, id: 'gl-x' }] };
    expect(glyphText(twin, g)).toContain('either of your 2 identical copies');
  });
});
