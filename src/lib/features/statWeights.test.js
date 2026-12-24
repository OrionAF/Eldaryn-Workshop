import { describe, it, expect } from 'vitest';
import {
  STAT_WEIGHT_ROLLS, stepsFor, probeStats, statWeightsRequest, statWeightsInputs, runStatWeights, rankStats, perRollOf,
  stoneScore, stoneWorth, scaleOf, DEFAULT_GOAL,
} from './statWeights.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { cloneAsOpponent } from './duel.js';
import { capConfig, applySoftCap } from '../engine/core/caps.js';

const stats = (o = {}) => ({
  totalHp: 10000, totalAttack: 1000, totalAttackSpeed: 1, totalDoubleHit: 0, totalCritChance: 10,
  totalCritDamage: 1.5, totalLifesteal: 0, totalHpRegen: 0, totalDamageReduction: 0, totalBlockChance: 0,
  totalMissChance: 0, totalBlindChance: 0, totalParalyzeChance: 0, totalPenetration: 0,
  totalPvpAttack: 0, totalPvpDefense: 0, ...o,
});
const fighter = (o = {}) => ({ stats: stats(o), class: 'WARRIOR', spec: null, sigils: [] });
const probe = (base, key, amount, rolls = 1) => ({ key, stat: key, type: key, label: key, roll: amount / rolls, rolls, fighter: { ...base, stats: probeStats(base.stats, key, amount) } });
const DUMMY = { target: { kind: 'dummy', seconds: 5 }, objective: { kind: 'dps' } };

describe('steps', () => {
  it('one full stone roll per stat the class has (stones.md §2), never Oblivion Power', () => {
    const by = Object.fromEntries(stepsFor('WARRIOR').map((s) => [s.key, s.roll]));
    expect(by).toMatchObject({ totalAttackPercent: 7.5, totalAttackSpeed: 0.1, totalCritDamage: 0.16, totalCritChance: 2.5, totalPvpAttack: 25, totalPvpDefense: 20 });
    expect(stepsFor('WARRIOR').some((s) => s.stat === 'oblivionPower')).toBe(false);
    expect(stepsFor('WARRIOR').some((s) => s.key === 'totalMinionAttack')).toBe(false);
    expect(stepsFor('NECROMANCER').some((s) => s.key === 'totalMinionAttack')).toBe(true);
    expect(stepsFor('NECROMANCER').some((s) => s.key === 'totalCritChance')).toBe(false);
  });

  it('every stone stat maps to a sheet key of some class', () => {
    const seen = new Set(['WARRIOR', 'NECROMANCER', 'MYSTIC', 'SENTINEL'].flatMap((c) => stepsFor(c).map((s) => s.stat)));
    expect([...seen].sort()).toEqual(expect.arrayContaining(['attackPercent', 'healthPercent', 'penetration', 'spellResist', 'pvpAttack', 'pvpDefense', 'minionHealth']));
  });
});

describe('probes apply the cap once', () => {
  it('rolls past the soft cap are curved from the raw total, and a stat at the hard cap does not move', () => {
    const cfg = capConfig('totalCritChance');
    const raw = cfg.soft + 20;
    const eff = Number(applySoftCap(raw, cfg).toFixed(1));
    const s = probeStats(stats({ totalCritChance: eff, rawCritChance: raw }), 'totalCritChance', 2.5);
    expect(s.totalCritChance).toBe(Number(applySoftCap(raw + 2.5, cfg).toFixed(1)));
    expect(s.totalCritChance - eff).toBeLessThan(2.4);
    expect(probeStats(stats({ totalCritChance: cfg.hard }), 'totalCritChance', 2.5).totalCritChance).toBe(cfg.hard);
  });
});

describe('statWeightsRequest', () => {
  it('builds one probe per stat and roll count on the chosen goal', () => {
    const c = fixtureCharacter('WARRIOR');
    const r = statWeightsRequest(c, c.presets[0].id, { precision: 'quick' });
    expect(r.goal).toEqual({ target: DEFAULT_GOAL.target, objective: DEFAULT_GOAL.objective });
    expect(r.n).toBe(128);
    expect(r.probes).toHaveLength(stepsFor(c.class).length * STAT_WEIGHT_ROLLS.length);
    const atk = r.probes.filter((p) => p.key === 'totalAttackPercent');
    expect(atk.map((p) => p.rolls)).toEqual([1, 3, 9]);
    expect(atk[2].fighter.stats.totalAttack).toBeGreaterThan(atk[0].fighter.stats.totalAttack);
    expect(atk[0].fighter.stats.totalAttack).toBeGreaterThan(r.base.stats.totalAttack);
    const other = statWeightsRequest(c, c.presets[0].id, { precision: 'quick', goal: { target: { kind: 'worldBoss' }, objective: { kind: 'dps' } } });
    expect(statWeightsInputs(other)).not.toBe(statWeightsInputs(r));
  });

  it('a Celestial partner saved as an opponent is an input: retyping its sheet changes the fingerprint', () => {
    const me = fixtureCharacter('WARRIOR');
    const ally = { ...cloneAsOpponent(me, me.presets[0].id, 'WARRIOR_TANK', 'Ally'), id: 'opp-ally' };
    const goal = { target: { kind: 'celestial', difficulty: 'HARD', partner: { source: 'opponent', opponentId: ally.id }, tank: 'auto', starter: 'me' }, objective: { kind: 'win-chance' } };
    const inputs = (o) => {
      const c = { ...me, opponents: [o] };
      return statWeightsInputs(statWeightsRequest(c, c.presets[0].id, { precision: 'quick', goal }));
    };
    const retyped = { ...ally, sheet: { ...ally.sheet, values: { ...ally.sheet.values, totalAttack: ally.sheet.values.totalAttack * 2 } } };
    expect(inputs(ally)).toBe(inputs(structuredClone(ally)));
    expect(inputs(retyped)).not.toBe(inputs(ally));
  });
});

describe('runStatWeights', () => {
  it('measures each probe against the preset on the goal: percent of its own DPS, ranked on one roll', async () => {
    const cfg = capConfig('totalCritChance');
    const base = fighter({ totalCritChance: cfg.hard });
    const probes = [
      ...[1, 3, 9].map((k) => probe(base, 'totalAttack', 100 * k, k)),
      ...[1, 3, 9].map((k) => probe(base, 'totalCritChance', 2.5 * k, k)),
    ];
    const r = await runStatWeights({ base, probes, goal: DUMMY, n: 16, seed: 3 });
    expect(r.aborted).toBe(false);
    expect(r.scale).toBe('percent');
    expect(r.label).toMatch(/Damage per second/);
    expect(r.rolls).toEqual([1, 3, 9]);
    const [atk, crit] = r.stats;
    expect(atk.key).toBe('totalAttack');
    expect(atk.rank).toBe(1);
    expect(atk.points.map((p) => p.rolls)).toEqual([1, 3, 9]);
    expect(atk.points[0].est).toBeGreaterThan(5); // +100 on 1000 Attack: about +10%
    expect(atk.points[2].est).toBeGreaterThan(atk.points[0].est * 5);
    expect(atk.perRoll).toBe(atk.points[0].est);
    // a capped stat: its probes are the base fight, so no clear effect and no rank
    expect(crit.points.every((p) => p.est === 0 && !p.measurable)).toBe(true);
    expect(crit.rank).toBeNull();
    expect(crit.perRoll).toBeNull();
  });

  it('cancelling returns the stats finished so far', async () => {
    const base = fighter();
    const ac = new AbortController();
    let calls = 0;
    const sample = async (f, from, to) => {
      if (++calls === 3) ac.abort();
      return { main: [Array.from({ length: to - from }, (_, i) => f.stats.totalAttack + (i % 3))], side: {}, aborted: false };
    };
    const probes = [probe(base, 'totalAttack', 100), probe(base, 'totalHp', 1000), probe(base, 'totalCritChance', 1)];
    const r = await runStatWeights({ base, probes, goal: DUMMY, n: 8 }, { sample, signal: ac.signal });
    expect(r.aborted).toBe(true);
    expect(r.stats.map((s) => s.key)).toEqual(['totalAttack']);
  });

  it('refuses a request without a base Fighter', async () => {
    await expect(runStatWeights({ probes: [] })).rejects.toThrow(/base Fighter/);
  });
});

describe('reading a result', () => {
  const pt = (rolls, est, measurable = true) => ({ rolls, est, lo: measurable ? est / 2 : -1, hi: est * 2, measurable });
  it('ranks on the one-roll gain; a stat that only shows at more rolls follows unranked, by its worth per roll', () => {
    const r = rankStats([
      { key: 'late', points: [pt(1, 0.1, false), pt(3, 0.9), pt(9, 2.7)] },
      { key: 'small', points: [pt(1, 0.2), pt(3, 0.6), pt(9, 1.8)] },
      { key: 'big', points: [pt(1, 1), pt(3, 3), pt(9, 4)] },
      { key: 'none', points: [pt(1, 0, false), pt(3, 0, false), pt(9, 0, false)] },
    ]);
    expect(r.map((s) => [s.key, s.rank])).toEqual([['big', 1], ['small', 2], ['late', null], ['none', null]]);
    expect(r.find((s) => s.key === 'late').perRoll).toBeCloseTo(0.3);
    expect(perRollOf(r.find((s) => s.key === 'none'))).toBeNull();
    // big: 1 per roll at first, 4/9 per roll at nine rolls, under 60% of the first
    expect(r.map((s) => s.flattens)).toEqual([9, null, null, null]);
  });

  it('scale: percent of a relative goal, points of a rate, else raw', () => {
    expect(scaleOf({ deltaKind: 'relative', unit: 'dps' }, 100)).toBe('percent');
    expect(scaleOf({ deltaKind: 'absolute', unit: 'p' }, 0.5)).toBe('points');
    expect(scaleOf({ deltaKind: 'relative', unit: 'dps' }, 0)).toBe('raw');
  });

  it('stoneScore: each stat as a share of a full roll after Amplify, times its worth per roll', () => {
    const result = { stats: [
      { type: 'CRIT_CHANCE', roll: 2.5, perRoll: 1 },
      { type: 'LIFESTEAL', roll: 4, perRoll: null },
    ] };
    const stone = { type: 'PVE_ATTACK', activated: true, amplifyLevel: 5, stats: [{ type: 'CRIT_CHANCE', value: 1.25 }, { type: 'LIFESTEAL', value: 2 }, { type: 'DOUBLE_HIT', value: 1 }] };
    const s = stoneScore(stone, result);
    expect(s.score).toBeCloseTo(0.5 * 1.3);
    expect(s.parts.map((p) => p.type)).toEqual(['CRIT_CHANCE', 'LIFESTEAL']);
    expect(s.parts[1].worth).toBeNull();
    expect(stoneScore({ ...stone, activated: false }, result)).toBeNull();
    expect(stoneScore({ ...stone, stats: [{ type: 'DOUBLE_HIT', value: 1 }] }, result)).toBeNull();
    expect(stoneScore(stone, null)).toBeNull();
  });

  it('stoneWorth: a new stone and a built one with the same stats are worth the same at full; `now` differs', () => {
    const result = { stats: [{ type: 'CRIT_CHANCE', roll: 2.5, perRoll: 1 }, { type: 'LIFESTEAL', roll: 4, perRoll: 0.5 }] };
    const at = (crit, steal, amplifyLevel) => ({ type: 'PVE_ATTACK', activated: true, amplifyLevel, stats: [{ type: 'CRIT_CHANCE', value: crit }, { type: 'LIFESTEAL', value: steal }] });
    const fresh = stoneWorth(at(0.5, 1, 0), result);
    const built = stoneWorth(at(2.5, 4, 10), result);
    expect(fresh.score).toBeCloseTo(1.5 * 1.6);
    expect(fresh.now).toBeCloseTo(0.2 + 0.125);
    expect(built.score).toBeCloseTo(fresh.score);
    expect(built.now).toBeCloseTo(built.score);
    expect(stoneWorth({ ...at(1, 1, 0), activated: false }, result)).toBeNull();
  });
});

describe('staleness inputs that come from the character', () => {
  const sheet = { totalHp: 800, totalAttack: 30, totalAttackSpeed: 1 };
  const foe = (id, values) => ({ ...cloneAsOpponent(fixtureCharacter('WARRIOR'), 'p1', 'WARRIOR_TANK', id), id, sheet: { values, enteredAt: '2026-01-01T00:00:00.000Z' } });
  const inputs = (c, target, objective) => statWeightsInputs(statWeightsRequest(c, c.presets[0].id, { precision: 'quick', goal: { target, objective } }));

  it('a PVP goal changes with an added or retyped opponent', () => {
    const c = fixtureCharacter('WARRIOR');
    const of = (opponents) => inputs({ ...c, opponents }, { kind: 'pvp', all: true, seats: 'both' }, { kind: 'pvp-winrate' });
    const one = of([foe('a', sheet)]);
    expect(of([foe('a', sheet)])).toBe(one);
    expect(of([foe('a', sheet), foe('b', sheet)])).not.toBe(one);
    expect(of([foe('a', { ...sheet, totalAttack: 90 })])).not.toBe(one);
  });

  it("a Fortress goal changes with the character's server", () => {
    const c = fixtureCharacter('WARRIOR');
    const of = (server) => inputs({ ...c, server }, { kind: 'fortressBoss', group: 'CORE' }, { kind: 'dps' });
    expect(of(1)).not.toBe(of(200));
  });
});
