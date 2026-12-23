// Saved Godstones and mythic glyph properties: gear sets, glyphs, opponents, the drop and the profile import.
// Shapes: docs/Reference/data-model.md; rules: Game/forge.md §6, Game/mounts-glyphs.md §11.
import { describe, it, expect } from 'vitest';
import { fixtureCharacter } from '../build/fixtures.js';
import { normaliseCharacter } from './index.js';
import { normaliseGodstones, otherGodstoneEffect } from './equipment.js';
import { glyphPropertiesFor, glyphRarityOptions, hasGlyphProperty, newGlyph } from './glyphs.js';
import { newOpponent, normaliseOpponent } from './opponents.js';
import { gameProfileToCharacter } from './gameProfile.js';
import { godstoneOfKey, GODSTONE_EFFECTS, GODSTONE_RARITIES, MYTHIC_GLYPH_PROPERTIES, MYTHIC_GLYPH_RARITIES } from '../game/professions.js';
import { godstoneText, propertyText } from '../build/effectText.js';
import warrior73 from '../__fixtures__/real/profile-warrior-l73.json';

const FLURRY = { effect: 'flurry', rarity: 'RARE' };
const AEGIS = { effect: 'aegis', rarity: 'EPIC' };
const raw = (edit) => { const c = JSON.parse(JSON.stringify(fixtureCharacter('WARRIOR'))); edit(c); return c; };

describe('a Godstone on a slot', () => {
  it('is kept on the Weapon and Offhand only, and is null without one', () => {
    expect(normaliseGodstones({ WEAPON: FLURRY, OFFHAND: AEGIS, HEAD: AEGIS })).toEqual({ WEAPON: FLURRY, OFFHAND: AEGIS });
    for (const bad of [null, {}, { HEAD: FLURRY }, { WEAPON: { effect: 'nope', rarity: 'EPIC' } }, { WEAPON: { effect: 'flurry', rarity: 'x' } }, { WEAPON: null }]) {
      expect(normaliseGodstones(bad)).toBeNull();
    }
  });
  it('the Offhand loses an effect the Weapon already has; an item never carries one', () => {
    const c = normaliseCharacter(raw((r) => {
      r.equipment.set1.godstones = { WEAPON: FLURRY, OFFHAND: { effect: 'flurry', rarity: 'EPIC' } };
      r.equipment.set1.items.WEAPON.godstone = FLURRY;
    }));
    expect(c.equipment.set1.godstones).toEqual({ WEAPON: FLURRY });
    expect(c.equipment.set1.items.WEAPON).not.toHaveProperty('godstone');
    expect(c.equipment.set2).not.toHaveProperty('godstones');
    expect(otherGodstoneEffect(c.equipment.set1, 'OFFHAND')).toBe('flurry');
    expect(otherGodstoneEffect(c.equipment.set1, 'HEAD')).toBeNull();
    expect(normaliseCharacter(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });
});

describe('the Artificer\'s Glyph', () => {
  it('has a property of its class, a Rare or Epic rarity and an optional secondary', () => {
    expect(hasGlyphProperty('g-artificer')).toBe(true);
    expect(glyphRarityOptions('g-artificer')).toEqual(['Rare', 'Epic']);
    expect(glyphPropertiesFor('WARRIOR').map((p) => p.id)).toContain('spiked_fury');
    expect(glyphPropertiesFor('NECROMANCER').map((p) => p.id)).not.toContain('spiked_fury');
    expect(newGlyph({ glyphType: 'g-artificer', rarity: 'Epic', property: 'twin_fang' }, { class: 'WARRIOR' })).toMatchObject({ property: 'twin_fang', rarity: 'Epic', sealed: false });
  });
  it('drops a property of another class and a secondary outside its five stats', () => {
    const glyph = (o) => normaliseCharacter(raw((r) => r.glyphs.push({ id: 'art', glyphType: 'g-artificer', rarity: 'Epic', sealed: false, secondary: null, ...o }))).glyphs.find((g) => g.id === 'art');
    expect(glyph({ property: 'shatter' }).property).toBeNull();
    expect(glyph({ property: 'riposte', secondary: { stat: 'critDamage', quality: 0.5 } })).toMatchObject({ property: 'riposte', secondary: { stat: 'critDamage' } });
    expect(glyph({ property: 'riposte', secondary: { stat: 'attackSpeed', quality: 0.5 } }).secondary).toBeNull();
  });
});

describe('an opponent', () => {
  const opp = (o) => normaliseOpponent({ ...newOpponent('WARRIOR', 'A'), ...o });
  it('has no effect keys until they are set', () => {
    for (const o of [opp({}), opp({ godstones: [], mythicGlyph: null }), opp({ godstones: [{ effect: 'x' }], mythicGlyph: { property: 'shatter', rarity: 'EPIC' } })]) {
      expect(o).not.toHaveProperty('godstones');
      expect(o).not.toHaveProperty('mythicGlyph');
    }
  });
  it('keeps two different Godstones and a property of its class', () => {
    const o = opp({ godstones: [FLURRY, { ...FLURRY, rarity: 'EPIC' }, AEGIS, { effect: 'riptide', rarity: 'EPIC' }], mythicGlyph: { property: 'riposte', rarity: 'EPIC' } });
    expect(o.godstones).toEqual([FLURRY, AEGIS]);
    expect(o.mythicGlyph).toEqual({ property: 'riposte', rarity: 'EPIC' });
    expect(normaliseOpponent(o)).toEqual(o);
  });
});

describe('the game profile', () => {
  it('reads the Godstone stash key', () => {
    expect(godstoneOfKey('godstone_weapon:RARE:flurry')).toEqual(FLURRY);
    expect(godstoneOfKey('godstone_offhand:EPIC:aegis')).toEqual(AEGIS);
    for (const k of [null, '', 'godstone_weapon:RARE', 'gem:RARE:flurry', 'godstone_weapon:RARE:nope']) expect(godstoneOfKey(k)).toBeNull();
  });
  it('imports the Godstone of each set\'s slots, before one baked into the item; a profile without any gets no key', () => {
    const load = (p) => normaliseCharacter(gameProfileToCharacter(p, { now: '2026-12-15T00:00:00Z' })).equipment;
    expect(JSON.stringify(load(warrior73))).not.toContain('godstone');
    const profile = JSON.parse(JSON.stringify(warrior73));
    profile.equipment.WEAPON.forge = { godstone: 'godstone_weapon:RARE:flurry' }; // 3.0.2 and before
    expect(load(profile).set1.godstones).toEqual({ WEAPON: FLURRY });
    profile.forge = { base1: { WEAPON: { godstone: 'godstone_offhand:EPIC:aegis' } }, base2: { OFFHAND: { godstone: 'godstone_weapon:RARE:flurry' } }, rift: null };
    const eq = load(profile);
    expect(eq.set1.godstones).toEqual({ WEAPON: AEGIS });
    expect(eq.set2.godstones).toEqual({ OFFHAND: FLURRY });
    expect(eq.oblivion).not.toHaveProperty('godstones');
  });
});

describe('effect texts', () => {
  it('every effect and property has a complete text at every rarity', () => {
    const texts = [
      ...GODSTONE_EFFECTS.flatMap((e) => GODSTONE_RARITIES.map((rarity) => godstoneText({ effect: e.id, rarity }))),
      ...MYTHIC_GLYPH_PROPERTIES.flatMap((p) => MYTHIC_GLYPH_RARITIES.flatMap((r) => [null, ...p.classes].map((cls) => propertyText(p.id, r, cls)))),
    ];
    for (const t of texts) expect(t).toMatch(/^(?!.*(undefined|null|NaN|\[object)).{20,}\.$/);
  });
  it('a gate is named only for the class it binds', () => {
    expect(propertyText('momentum', 'Epic', 'WARRIOR')).not.toContain('Only in');
    expect(propertyText('momentum', 'Epic', 'MYSTIC')).toContain('Only in the Wildshape spec.');
    expect(propertyText('momentum', 'Epic')).toContain('Only in the Wildshape spec as a Mystic.');
    expect(propertyText('shatter', 'Rare')).toContain('Only in the Arcanum spec.');
  });
});
