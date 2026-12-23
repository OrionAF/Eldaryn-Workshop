// One member's rows of a party Hell Crusade (crusadeReplay.js crusadeMemberCheck), on logs the engine
// wrote itself: the server log that passed is private (simulation.md, Replay checks).
import { describe, it, expect } from 'vitest';
import { simulateCrusade } from './crusade.js';
import { crusadeMemberCheck } from './crusadeReplay.js';
import { laneRng } from '../rng.js';

const sheet = (o = {}) => ({
  totalHp: 4_000_000, totalAttack: 60_000, totalAttackSpeed: 1.4, totalDoubleHit: 25, totalCritChance: 30, totalCritDamage: 2,
  totalLifesteal: 4, totalHpRegen: 2, totalDamageReduction: 15, totalBlockChance: 20, totalMissChance: 0,
  totalBlindChance: 10, totalParalyzeChance: 8, totalPenetration: 0, totalPvpAttack: 0, totalPvpDefense: 0, ...o,
});
const a = { stats: sheet(), class: 'WARRIOR', spec: 'WARRIOR_DPS', level: 60, sigils: [] };
const b = { stats: sheet({ totalHp: 6_500_000, totalAttack: 41_000, totalAttackSpeed: 1.1, totalBlockChance: 35, totalCritChance: 12 }), class: 'WARRIOR', spec: 'WARRIOR_TANK', level: 58, sigils: [] };
const c = { stats: sheet({ totalHp: 2_900_000, totalAttack: 83_000, totalAttackSpeed: 1.9, totalMissChance: 12, totalBlockChance: 0 }), class: 'ROGUE', spec: 'ROGUE_DPS', level: 61, sigils: [] };
const necro = (stats) => ({
  stats: sheet({ totalDominion: 1, totalMinionHealth: 100, totalMinionCritChance: 25, totalMinionLifesteal: 10, totalSoulLink: 5, ...stats }),
  class: 'NECROMANCER', spec: 'NECROMANCER_SUMMONER', level: 60, sigils: [{ species: 'INFERNAL_BASTION', level: 1 }],
  utility: { species: 'DREADGUARDS_PACT', level: 1 },
});
const thorns = { ...b, sigils: [{ species: 'BULWARK_OF_THORNS', level: 3 }] };
const blade = { ...a, sigils: [{ species: 'BLADE_OF_JUDGMENT', level: 3 }] };
const shard = { ...c, sigils: [{ species: 'ARCANE_SHARD', level: 3 }] };

const run = (party, o = {}) => {
  const r = simulateCrusade({ party, difficulty: 'NORMAL', rng: laneRng(11), log: true, stackSigils: party.map(() => true), ...o });
  return {
    success: r.success, totalDuration: r.totalDuration, playerMaxHps: [...r.playerMaxHps, 0, 0].slice(0, 3),
    bossResults: r.bossResults.map((x, k) => ({ bossIndex: k, success: x.success, ticks: x.ticks, totalDuration: x.totalDuration })),
  };
};
const clean = (r) => {
  expect(r.mismatches).toEqual([]);
  expect(r.events.missing + r.events.extra).toBe(0);
  expect(r.events.matched).toBe(r.events.logged);
  expect(r.events.logged).toBeGreaterThan(50);
  expect(r.damage.failed + r.hp.failed + r.minionHp.failed).toBe(0);
};

describe('crusadeMemberCheck', () => {
  it.each([['NORMAL', 5], ['HARD', 6], ['MYTHIC', 7]])('each seat of a trio matches its own rows (%s)', (difficulty, seed) => {
    const party = [a, b, c];
    const log = run(party, { difficulty, rng: laneRng(seed) });
    party.forEach((fighter, index) => clean(crusadeMemberCheck(log, { fighter, index, difficulty })));
  });

  it('each seat of a duo matches, in either order', () => {
    for (const party of [[a, b], [b, a], [c, b]]) {
      const log = run(party);
      party.forEach((fighter, index) => clean(crusadeMemberCheck(log, { fighter, index, difficulty: 'NORMAL' })));
    }
  });

  it('a party the bosses kill is followed to the end', () => {
    const weak = (f) => ({ ...f, stats: { ...f.stats, totalHp: Math.round(f.stats.totalHp / 12) } });
    const party = [weak(a), weak(c)];
    const log = run(party, { difficulty: 'MYTHIC', mythicPlus: 2 });
    expect(log.success).toBe(false);
    party.forEach((fighter, index) => clean(crusadeMemberCheck(log, { fighter, index, difficulty: 'MYTHIC', mythicPlus: 2 })));
  });

  it('minions, stack sigils and spells: every seat still matches', () => {
    const parties = [[necro(), thorns], [thorns, necro()], [blade, necro({ totalHp: 3_000_000 }), thorns], [necro(), necro({ totalAttack: 30_000 })], [shard, blade, thorns]];
    parties.forEach((party, k) => {
      for (const difficulty of ['NORMAL', 'HARD']) {
        const log = run(party, { difficulty, rng: laneRng(20 + k) });
        party.forEach((fighter, index) => {
          const r = crusadeMemberCheck(log, { fighter, index, difficulty });
          expect(r.mismatches, `party ${k} ${difficulty} seat ${index}`).toEqual([]);
          expect(r.events.matched).toBe(r.events.logged);
          expect(r.events.logged).toBeGreaterThan(50);
          if (fighter.utility) expect(r.minionHp.checked).toBeGreaterThan(50);
        });
      }
    });
  });

  it('a build that changed since the run fails on that seat', () => {
    const log = run([a, b]);
    const r = crusadeMemberCheck(log, { fighter: { ...a, stats: sheet({ totalAttack: 66_000 }) }, index: 0, difficulty: 'NORMAL' });
    expect(r.damage.failed).toBeGreaterThan(0);
    expect(r.mismatches[0]).toMatchObject({ boss: 0, kind: 'damage' });
  });
});
