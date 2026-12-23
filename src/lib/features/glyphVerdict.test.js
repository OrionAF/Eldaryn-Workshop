import { describe, it, expect } from 'vitest';
import { glyphVerdicts } from './glyphVerdict.js';
import { MAJOR_GLYPHS } from '../game/mountsGlyphs.js';

const minor = (id, stat, quality, extra = {}) => ({ id, glyphType: 'g-swift', rarity: 'Common', sealed: false, secondary: { stat, quality }, ...extra });
const MAJOR = MAJOR_GLYPHS[0].id;
const major = (id, rarity, extra = {}) => ({ id, glyphType: MAJOR, rarity, sealed: false, secondary: null, ...extra });

describe('glyphVerdicts', () => {
  it('a mount has three minor sockets: the fourth-strongest glyph of a stat is never used', () => {
    const v = glyphVerdicts([minor('a', 'critChance', 0.9), minor('b', 'critChance', 0.7), minor('c', 'critChance', 0.5), minor('d', 'critChance', 0.3), minor('e', 'critChance', 0.1)]);
    expect([...v.keys()]).toEqual(['d', 'e']);
    expect(v.get('d')).toEqual({ kind: 'surplus', tier: 'minor', stat: 'critChance', ahead: 3 });
    expect(v.get('e').ahead).toBe(4);
  });

  it('two or three glyphs of one stat are all usable (three sockets can hold one stat)', () => {
    expect(glyphVerdicts([minor('a', 'spellVamp', 0.9), minor('b', 'spellVamp', 0.2), minor('c', 'spellVamp', 0.1)]).size).toBe(0);
  });

  it('stats are judged apart', () => {
    const v = glyphVerdicts([minor('a', 'critChance', 0.9), minor('b', 'critChance', 0.7), minor('c', 'critChance', 0.5), minor('d', 'attackPercent', 0.1)]);
    expect(v.size).toBe(0);
  });

  it('of equal glyphs the socketed one is kept, else the lowest id', () => {
    const four = ['d', 'c', 'b', 'a'].map((id) => minor(id, 'critChance', 0.5));
    expect([...glyphVerdicts(four).keys()]).toEqual(['d']);
    expect([...glyphVerdicts(four, [{ glyphs: { minor: ['d', null, null], major: [], mythic: [] } }]).keys()]).toEqual(['c']);
  });

  it('major: only the highest rarity of a type is used', () => {
    const v = glyphVerdicts([major('lo', 'Rare'), major('hi', 'Epic'), major('twin', 'Epic')]);
    expect([...v.keys()].sort()).toEqual(['lo', 'twin']);
    expect(v.get('lo')).toEqual({ kind: 'surplus', tier: 'major', stat: null, ahead: 2 });
  });

  it('sealed glyphs, minors without a stat and mythic-tier glyphs get no verdict and do not count', () => {
    const v = glyphVerdicts([
      minor('a', 'critChance', 0.9), minor('b', 'critChance', 0.7), minor('c', 'critChance', 0.5),
      minor('s', 'critChance', 1, { sealed: true }), minor('n', 'critChance', 0, { secondary: null }),
      major('m1', 'Epic'), major('m2', 'Legendary', { sealed: true }),
      { id: 'w', glyphType: 'g-wrath', rarity: 'Legendary', sealed: false, secondary: null },
      { id: 'w2', glyphType: 'g-wrath', rarity: 'Legendary', sealed: false, secondary: null },
    ]);
    expect(v.size).toBe(0);
  });
});

describe('glyphUsage', () => {
  const run = (kind, glyphsUsed) => ({ target: { kind }, glyphsUsed });
  it('counts, per tier, the saved results that searched it and the glyphs their best build used', async () => {
    const { glyphUsage } = await import('./glyphVerdict.js');
    const u = glyphUsage([
      run('pvp', { minor: ['a', 'b'], major: ['m'] }),
      run('worldBoss', { minor: ['a'], major: null }),
      run('dummy', undefined),
    ]);
    expect(u.results).toEqual({ minor: { all: 2, pvp: 1, pve: 1 }, major: { all: 1, pvp: 1, pve: 0 } });
    expect(u.of('a', 'minor').picked).toEqual({ all: 2, pvp: 1, pve: 1 });
    expect(u.of('m', 'major').picked).toEqual({ all: 1, pvp: 1, pve: 0 });
    expect(u.of('zzz', 'minor')).toBeNull();
    expect(glyphUsage(undefined).results.minor.all).toBe(0);
  });
});
