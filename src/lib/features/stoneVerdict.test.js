import { describe, it, expect } from 'vitest';
import { stoneVerdicts, stoneUsage, stoneDustYield } from './stoneVerdict.js';

const stone = (id, stats, over = {}) => ({
  id, type: 'PVE_ATTACK', activated: true, quality: 50, amplifyLevel: 0, oblivionLevel: null,
  stats: Object.entries(stats).map(([type, value]) => ({ type, value })), ...over,
});
/** n stones crit 2 + lifesteal 2, ids k0..k(n-1) */
const strong = (n, over = {}) => Array.from({ length: n }, (_, i) => stone(`k${i}`, { CRIT_CHANCE: 2, LIFESTEAL: 2 }, over));

describe('stoneVerdicts', () => {
  it('nine sockets: a stone is surplus once nine others give every one of its stats at least as high', () => {
    const weak = stone('w', { CRIT_CHANCE: 1, LIFESTEAL: 2 });
    expect(stoneVerdicts([...strong(8), weak]).size).toBe(0);
    const v = stoneVerdicts([...strong(9), weak]);
    expect([...v.keys()]).toEqual(['w']);
    expect(v.get('w')).toEqual({ kind: 'surplus', ahead: 9, dust: 1 });
  });

  it('a stat the others lack, or one higher value, keeps a stone', () => {
    expect(stoneVerdicts([...strong(9), stone('w', { CRIT_CHANCE: 1, DOUBLE_HIT: 0.5 })]).size).toBe(0);
    expect(stoneVerdicts([...strong(9), stone('w', { CRIT_CHANCE: 2.1, LIFESTEAL: 1 })]).size).toBe(0);
  });

  it('a stone with more stats covers one with fewer, never the other way', () => {
    const big = Array.from({ length: 9 }, (_, i) => stone(`m${i}`, { PVP_ATTACK: 10, PVP_DEFENSE: 10, CRIT_CHANCE: 2, LIFESTEAL: 2 }, { type: 'MYTHIC' }));
    const v = stoneVerdicts([...big, stone('w', { CRIT_CHANCE: 2, LIFESTEAL: 2 })]);
    expect([...v.keys()]).toEqual(['w']);
  });

  it('values compare after Amplify', () => {
    const weak = stone('w', { CRIT_CHANCE: 2, LIFESTEAL: 2 }, { amplifyLevel: 1 });
    // the amplified stone is the best of ten, so the last of the nine equal ones is the one left over
    expect([...stoneVerdicts([...strong(9), weak]).keys()]).toEqual(['k8']);
    expect([...stoneVerdicts([...strong(9, { amplifyLevel: 2 }), weak]).keys()]).toEqual(['w']);
  });

  it('of equal stones nine are kept: the socketed ones first, then the lowest ids', () => {
    const ten = strong(10);
    expect([...stoneVerdicts(ten).keys()]).toEqual(['k9']);
    expect([...stoneVerdicts(ten, [{ enchantSlots: { HEAD: 'k9' } }]).keys()]).toEqual(['k8']);
  });

  it('a socketed stone is never marked but still counts', () => {
    const weak = stone('w', { CRIT_CHANCE: 1, LIFESTEAL: 1 });
    expect(stoneVerdicts([...strong(9), weak], [{ enchantSlots: { RING: 'w' } }]).size).toBe(0);
    const sets = [{ enchantSlots: Object.fromEntries(strong(9).map((s, i) => [`S${i}`, s.id])) }];
    expect([...stoneVerdicts([...strong(9), weak], sets).keys()]).toEqual(['w']);
  });

  it('inactive stones and base stones without stats get no verdict and do not count', () => {
    const v = stoneVerdicts([...strong(8), stone('off', { CRIT_CHANCE: 2.5, LIFESTEAL: 3 }, { activated: false }), stone('blank', {}), stone('w', { CRIT_CHANCE: 1, LIFESTEAL: 1 })]);
    expect(v.size).toBe(0);
  });

  it('Oblivion stones also compare on grade and on Power from quality', () => {
    const ob = (id, over) => stone(id, { PVP_ATTACK: 10, PVP_DEFENSE: 10 }, { type: 'OBLIVION', oblivionLevel: 3, quality: 50, ...over });
    // the rift has 12 sockets (stones.md §4) and the Rift Core's second place
    const full = Array.from({ length: 13 }, (_, i) => ob(`o${String(i).padStart(2, '0')}`));
    expect([...stoneVerdicts([...full, ob('hi', { oblivionLevel: 4 })]).keys()]).toEqual(['o12']);
    expect([...stoneVerdicts([...full, ob('q', { quality: 90 })]).keys()]).toEqual(['o12']);
    const v = stoneVerdicts([...full, ob('lo', { oblivionLevel: 2 })]);
    expect(v.get('lo')).toEqual({ kind: 'surplus', ahead: 13, dust: 5 });
    expect(stoneVerdicts([...full.slice(1), ob('lo', { oblivionLevel: 2 })]).size).toBe(0); // it still fits the second place
    expect(stoneVerdicts([...full, ob('lo', { oblivionLevel: 2 })], [{ enchantSlots: {}, riftSocket: { stone: 'lo' } }]).has('lo')).toBe(false);
  });
});

describe('stoneDustYield (stones.md §1)', () => {
  it('by type, and by grade for an Oblivion stone', () => {
    expect(['PVE_ATTACK', 'PVE_DEFENSE', 'PVP', 'ULTIMATE', 'MYTHIC'].map((type) => stoneDustYield({ type }))).toEqual([1, 1, 1, 2, 3]);
    expect(stoneDustYield({ type: 'OBLIVION', oblivionLevel: 1 })).toBe(4);
    expect(stoneDustYield({ type: 'OBLIVION', oblivionLevel: 7 })).toBe(10);
  });
});

describe('stoneUsage', () => {
  const run = (kind, stonesUsed) => ({ target: { kind }, stonesUsed });
  it('counts, per pool, the saved results that searched stones and the stones their best build socketed', () => {
    const u = stoneUsage([
      run('pvp', { pool: 'base', ids: ['a', 'b'] }),
      run('worldBoss', { pool: 'base', ids: ['a'] }),
      run('oblivion', { pool: 'oblivion', ids: ['o'] }),
      run('dummy', undefined),
    ]);
    expect(u.results).toEqual({ base: { all: 2, pvp: 1, pve: 1 }, oblivion: { all: 1, pvp: 0, pve: 1 } });
    expect(u.of('a', 'base').picked).toEqual({ all: 2, pvp: 1, pve: 1 });
    expect(u.of('o', 'oblivion').picked).toEqual({ all: 1, pvp: 0, pve: 1 });
    expect(u.of('zzz', 'base')).toBeNull();
    expect(stoneUsage(undefined).results.base.all).toBe(0);
  });
});
