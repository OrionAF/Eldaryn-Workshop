import { describe, it, expect } from 'vitest';
import {
  godstoneProc, godstoneTotals, withGodstonesOf, createGodstoneRuntime, rollGodstoneChance, rollGodstoneStrikes, rollGodstoneMitigate,
  rollGodstoneReflect, splitReprisalThorns, godstoneSecondWind, godstoneBarrierSurge, godstoneSpellsFor,
} from './godstones.js';
import { laneRng } from '../rng.js';

const noDraw = () => { throw new Error('drew a number'); };
/** A rng whose every lane returns `v`. */
const fixed = (v) => { const f = () => v; f.lane = () => f; return f; };
const entity = (effect, rarity = 'EPIC', more = {}) => ({ attack: 1000, maxHp: 10000, ...godstoneTotals([{ effect, rarity }]), ...more });
const strikes = (e, rt, hp, maxHp = 10000) => [...rollGodstoneStrikes(e, rt, { hp }, maxHp)];

describe('godstoneProc / godstoneTotals', () => {
  it('reads value and chance at the rarity', () => {
    expect(godstoneProc('flurry', 'RARE')).toEqual({ list: 'godstoneStrike', proc: { id: 'flurry', chance: 20, attackPct: 4.2 } });
    expect(godstoneProc('executioner', 'COMMON').proc).toEqual({ id: 'executioner', chance: 10, attackPct: 10, belowHpPct: 30 });
    expect(godstoneProc('spell_echo', 'UNCOMMON').proc).toEqual({ id: 'spell_echo', kind: 'echo', chance: 5, value: 100 });
  });
  it('gives nothing for a switched-off effect, an unknown one or an unknown rarity', () => {
    expect(godstoneProc('might', 'EPIC')).toBeNull();
    expect(godstoneProc('nope', 'EPIC')).toBeNull();
    expect(godstoneProc('flurry', 'DIVINE')).toBeNull();
  });
  it('counts an effect both slots carry once, the Weapon first', () => {
    const t = godstoneTotals([{ effect: 'flurry', rarity: 'RARE' }, { effect: 'flurry', rarity: 'EPIC' }]);
    expect(t).toEqual({ godstoneStrike: [{ id: 'flurry', chance: 20, attackPct: 4.2 }] });
    expect(godstoneTotals([null, undefined])).toEqual({});
  });
  it('withGodstonesOf replaces the procs and nothing else', () => {
    const stats = { totalAttack: 5, mythicGlyph: { id: 'momentum' }, ...godstoneTotals([{ effect: 'flurry', rarity: 'RARE' }]) };
    expect(withGodstonesOf(stats, { WEAPON: {}, OFFHAND: { godstone: { effect: 'aegis', rarity: 'EPIC' } } }))
      .toEqual({ totalAttack: 5, mythicGlyph: { id: 'momentum' }, godstoneGuard: [{ id: 'aegis', kind: 'mitigate', chance: 3, value: 20 }] });
  });
});

describe('the fight runtime', () => {
  it('is null without a proc, and every roll then does nothing', () => {
    const e = { attack: 1000, maxHp: 10000 };
    expect(createGodstoneRuntime(e, noDraw)).toBeNull();
    expect(strikes(e, null, 5000)).toEqual([]);
    expect(rollGodstoneMitigate(e, null, 50)).toEqual({ damage: 50 });
    expect(rollGodstoneReflect(e, null)).toBe(0);
    expect(godstoneSecondWind(e, null, 1)).toBe(0);
    expect(godstoneSpellsFor(e, null)).toBeUndefined();
  });
  it('does not draw at 0 or 100 percent', () => {
    expect(rollGodstoneChance(noDraw, 'x', 0)).toBe(false);
    expect(rollGodstoneChance(noDraw, 'x', 100)).toBe(true);
  });
  it('Opening Blow lands once per fight', () => {
    const e = entity('opening_blow');
    const rt = createGodstoneRuntime(e, laneRng(1));
    expect(strikes(e, rt, 5000)).toEqual([{ id: 'opening_blow', raw: 1000 }]);
    expect(strikes(e, rt, 5000)).toEqual([]);
  });
  it('Executioner needs the target below 30% of its HP', () => {
    const e = entity('executioner');
    const rt = createGodstoneRuntime(e, fixed(0));
    expect(strikes(e, rt, 3000)).toEqual([]);
    expect(strikes(e, rt, 2999)).toEqual([{ id: 'executioner', raw: 200 }]);
    expect(strikes(e, rt, 0)).toEqual([]);
  });
  it('Aegis cuts the hit, never below 1; Reprisal is a share of the attack', () => {
    const a = entity('aegis');
    expect(rollGodstoneMitigate(a, createGodstoneRuntime(a, fixed(0)), 1000)).toEqual({ damage: 800, id: 'aegis' });
    expect(rollGodstoneMitigate(a, createGodstoneRuntime(a, fixed(0)), 1)).toEqual({ damage: 1, id: 'aegis' });
    expect(rollGodstoneMitigate(a, createGodstoneRuntime(a, fixed(0.5)), 1000)).toEqual({ damage: 1000 });
    const r = entity('reprisal');
    expect(rollGodstoneReflect(r, createGodstoneRuntime(r, fixed(0)))).toBe(200);
    expect(splitReprisalThorns(150, 200)).toEqual([0, 150]);
  });
  it('Second Wind heals once, below 30% HP and not at 0', () => {
    const e = entity('second_wind');
    const rt = createGodstoneRuntime(e, noDraw);
    expect([godstoneSecondWind(e, rt, 3000), godstoneSecondWind(e, rt, 0)]).toEqual([0, 0]);
    expect([godstoneSecondWind(e, rt, 2999), godstoneSecondWind(e, rt, 100)]).toEqual([600, 0]);
  });
  it('Barrier Surge comes back once, capped by the shield', () => {
    const e = entity('barrier_surge');
    const rt = createGodstoneRuntime(e, noDraw);
    expect(godstoneBarrierSurge(e, rt, 10000, 0)).toBe(0);
    expect(godstoneBarrierSurge(e, rt, 10000, 700)).toBe(700);
    expect(godstoneBarrierSurge(e, rt, 10000, 700)).toBe(0);
  });
});
