// The optimiser with fight effects: the mythic socket, free fills, dominance, and a gear swap that keeps the slot's Godstone.
import { describe, it, expect } from 'vitest';
import { createBuildSpace, socketsOf } from './space.js';
import { fillCandidates } from './fill.js';
import { candidateEngineKey } from './effect.js';
import { procTraits, fighterHasThorns } from './dominance.js';
import { legalityOf } from './legality.js';
import { godstoneTotals } from '../engine/core/godstones.js';
import { prepareSwap } from '../features/swap.js';
import { buildFighter } from '../build/fighter.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { normaliseCharacter } from '../model/index.js';

const art = (id, property) => ({ id, glyphType: 'g-artificer', rarity: 'Epic', sealed: false, secondary: null, property });
const warrior = (edit = () => {}) => {
  const r = JSON.parse(JSON.stringify(fixtureCharacter('WARRIOR')));
  edit(r);
  return normaliseCharacter(r);
};
const block = (space, id) => space.blocks.find((b) => b.id === id);

describe('the mythic socket', () => {
  const owned = warrior((r) => r.glyphs.push(art('a1', 'twin_fang'), art('a2', 'riposte')));
  it('the majorGlyphs block offers every owned property, and the engine sees each', () => {
    const space = createBuildSpace(owned, 'p1');
    const arms = block(space, 'majorGlyphs').domain(space.start);
    const mythics = new Set(arms.flatMap((a) => socketsOf(space.character, a).mythic).filter(Boolean));
    expect([...mythics].sort()).toEqual(['a1', 'a2']);
    for (const a of arms) expect(legalityOf(owned, 'p1', a).ok).toBe(true);
    const one = arms.find((a) => socketsOf(space.character, a).mythic[0] === 'a1');
    expect(space.fighterOf(one).stats.mythicGlyph.id).toBe('twin_fang');
    expect(candidateEngineKey(space, one)).not.toBe(candidateEngineKey(space, space.start));
  });
  it('is not searched when the block is off, and fills name it', () => {
    const off = createBuildSpace(owned, 'p1', { toggles: { majorGlyphs: false } });
    expect(block(off, 'majorGlyphs')?.domain(off.start) ?? []).toEqual([]);
    const space = createBuildSpace(owned, 'p1');
    expect(fillCandidates(space, space.start, 'mythic').map((g) => g.id).sort()).toEqual(['a1', 'a2']);
  });
});

describe('dominance', () => {
  it('a character without effects has no traits', () => {
    expect(procTraits({})).toEqual({ strict: false, thorns: false, keepDefence: false });
  });
  it('classes each effect', () => {
    const glyph = (id) => procTraits({ mythicGlyph: { id } });
    expect(glyph('momentum').strict).toBe(true);
    expect(glyph('spiked_fury')).toMatchObject({ strict: false, thorns: true });
    expect(glyph('twin_fang')).toEqual({ strict: false, thorns: false, keepDefence: false });
    expect(glyph('predators_feast').keepDefence).toBe(true);
    expect(procTraits(godstoneTotals([{ effect: 'reprisal', rarity: 'EPIC' }])).thorns).toBe(true);
    expect(procTraits(godstoneTotals([{ effect: 'spell_echo', rarity: 'EPIC' }])).keepDefence).toBe(true);
  });
  it('a Reprisal owner counts as having thorns', () => {
    const c = warrior((r) => { r.equipment.set1.godstones = { WEAPON: { effect: 'reprisal', rarity: 'EPIC' } }; });
    expect(fighterHasThorns(buildFighter(c, 'p1'))).toBe(true);
  });
});

describe('Drop Check', () => {
  it('a Weapon drop keeps the slot\'s Godstone; an emptied slot\'s does nothing', () => {
    const c = warrior((r) => {
      const items = r.equipment.set1.items;
      items.OFFHAND ??= { ...items.WEAPON };
      r.equipment.set1.godstones = { WEAPON: { effect: 'flurry', rarity: 'EPIC' }, OFFHAND: { effect: 'aegis', rarity: 'EPIC' } };
    });
    const drop = { ...c.equipment.set1.items.WEAPON, primaryStats: { attack: 9000, hp: 0 } };
    const swap = (item) => prepareSwap(c, { slot: 'WEAPON', item, realm: 'base', presetIds: ['p1'] })[0];
    const { before, after } = swap(drop);
    const ids = (f) => [...(f.stats.godstoneStrike ?? []), ...(f.stats.godstoneGuard ?? [])].map((g) => g.id);
    expect(ids(before)).toEqual(['flurry', 'aegis']);
    expect(ids(after)).toEqual(['flurry', 'aegis']);
    expect(ids(swap(null).after)).toEqual(['aegis']);
  });
});
