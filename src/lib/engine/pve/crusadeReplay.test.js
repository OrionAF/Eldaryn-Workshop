// The Hell Crusade replay: a run the engine made with its own dice is replayed from its log alone and must
// come back row for row; a different build must not.
import { describe, it, expect } from 'vitest';
import { simulateCrusade } from './crusade.js';
import { crusadeReplay, crusadeResultOf, crusadeRows, crusadeSeats, crusadeDifficultyOf, crusadeLogRng } from './crusadeReplay.js';
import { laneRng, lane } from '../rng.js';

const sheet = (o = {}) => ({
  totalHp: 4_000_000, totalAttack: 60_000, totalAttackSpeed: 1.4, totalDoubleHit: 25, totalCritChance: 30, totalCritDamage: 2,
  totalLifesteal: 4, totalHpRegen: 2, totalDamageReduction: 15, totalBlockChance: 20, totalMissChance: 0,
  totalBlindChance: 10, totalParalyzeChance: 8, totalPenetration: 0, totalPvpAttack: 0, totalPvpDefense: 0, ...o,
});
const warrior = (stats) => ({ stats: sheet(stats), class: 'WARRIOR', spec: 'WARRIOR_DPS', level: 60, sigils: [] });
const necro = (stats) => ({
  stats: sheet({ totalDominion: 1, totalMinionHealth: 100, totalMinionCritChance: 25, totalMinionLifesteal: 10, totalSoulLink: 5, ...stats }),
  class: 'NECROMANCER', spec: 'NECROMANCER_SUMMONER', level: 60, sigils: [{ species: 'INFERNAL_BASTION', level: 1 }],
  utility: { species: 'DREADGUARDS_PACT', level: 1 },
});
/** The server's response around an engine run. */
const responseOf = (party, o = {}) => {
  const r = simulateCrusade({ party, difficulty: 'NORMAL', rng: laneRng(o.seed ?? 3), log: true, ...o });
  return {
    result: {
      success: r.success, totalDuration: r.totalDuration, playerMaxHps: [...r.playerMaxHps, 0, 0].slice(0, 3),
      bossResults: r.bossResults.map((b, k) => ({ bossIndex: k, success: b.success, ticks: b.ticks, totalDuration: b.totalDuration, playersDiedIndices: [] })),
      enchantStoneDrops: [],
    },
    realm: 'BASE', mythicPlusLevel: 0,
  };
};
const clean = (r) => {
  expect(r.mismatches).toEqual([]);
  expect(r.events).toMatchObject({ missing: 0, extra: 0 });
  for (const k of ['damage', 'bossHp', 'hp', 'minionHp', 'bosses']) expect(r[k].failed, k).toBe(0);
};

describe('reading a Crusade response', () => {
  const res = responseOf([warrior()]);
  it('finds the result, its rows, the living seats and the difficulty from the first boss\'s HP', () => {
    const r = crusadeResultOf(res);
    expect(r).toBe(res.result);
    expect(crusadeResultOf(res.result)).toBe(res.result);
    expect(crusadeResultOf({ result: { ticks: [] } })).toBeNull();
    expect(crusadeRows(r).length).toBe(r.bossResults.reduce((n, b) => n + b.ticks.length, 0));
    expect(crusadeRows(r).at(-1).bossIndex).toBe(r.bossResults.length - 1);
    expect(crusadeSeats(r)).toEqual([0]);
    // a party's result has no playerMaxHps: the seats come from the first row's HP tuple
    expect(crusadeSeats({ bossResults: [{ ticks: [{ playerHpsAfter: [5, 9, 0] }] }] })).toEqual([0, 1]);
    expect(crusadeSeats({ bossResults: [] })).toEqual([]);
    expect(crusadeDifficultyOf(r)).toBe('NORMAL');
    expect(crusadeDifficultyOf(crusadeResultOf(responseOf([warrior({ totalAttack: 200_000, totalHp: 4e8 })], { difficulty: 'HARD' })))).toBe('HARD');
    expect(crusadeDifficultyOf({ bossResults: [{ ticks: [{ bossHpAfter: 12345 }] }] })).toBeNull();
  });

  it('the scripted rng answers each lane from the rows of the current tick, and "no" elsewhere', () => {
    const r = crusadeResultOf(res);
    const crit = crusadeRows(r).find((t) => t.type === 'player_crit');
    const { rng, onTick } = crusadeLogRng(r);
    onTick(crit.timestamp);
    expect(lane(lane(rng, 'p0'), 'crit')() * 100).toBeLessThan(1);
    expect(lane(lane(rng, 'p1'), 'crit')()).toBeGreaterThan(0.99);
    expect(lane(lane(rng, 'boss'), 'minion-block')()).toBeGreaterThan(0.99);
    onTick(crit.timestamp + 5);
    expect(lane(lane(rng, 'p0'), 'crit')()).toBeGreaterThan(0.99);
  });
});

describe('replaying a solo Crusade', () => {
  it('a Warrior\'s run comes back row for row: crits, double hits, blocks, blinds and stuns from the log', () => {
    const res = responseOf([warrior()]);
    const types = new Set(crusadeRows(res.result).map((t) => t.type));
    for (const t of ['player_crit', 'player_block', 'boss_blinded', 'boss_paralyzed', 'boss_attack']) expect(types.has(t), t).toBe(true);
    expect(crusadeRows(res.result).some((t) => t.doubleHit)).toBe(true);
    const r = crusadeReplay(res, { party: [warrior()], difficulty: 'NORMAL' });
    clean(r);
    expect(r.events.matched).toBe(crusadeRows(res.result).length);
    expect(r.engine).toEqual(r.server);
  });

  it('a Necromancer\'s too, with its demon: summon window, demon crits and blocks, heals, the carry between bosses', () => {
    const res = responseOf([necro()]);
    const rows = crusadeRows(res.result);
    expect(rows[0]).toMatchObject({ type: 'minion_summoned', timestamp: 0 });
    expect(rows.some((t) => t.type === 'minion_crit')).toBe(true);
    expect(rows.some((t) => t.type === 'minion_damaged' && t.minionBlocked)).toBe(true);
    const r = crusadeReplay(res, { party: [necro()], difficulty: 'NORMAL' });
    clean(r);
    expect(r.minionHp.checked).toBeGreaterThan(100);
  });

  it('a lost run is replayed to the same end', () => {
    const weak = warrior({ totalHp: 30_000, totalAttack: 500, totalBlockChance: 0 });
    const res = responseOf([weak]);
    expect(res.result.success).toBe(false);
    clean(crusadeReplay(res, { party: [weak], difficulty: 'NORMAL' }));
  });

  it('another build in the seat is told apart: damage, boss HP and the fights\' lengths differ', () => {
    const res = responseOf([warrior()]);
    const r = crusadeReplay(res, { party: [warrior({ totalAttack: 55_000 })], difficulty: 'NORMAL', maxMismatches: 5 });
    expect(r.damage.failed).toBeGreaterThan(10);
    expect(r.bossHp.failed).toBeGreaterThan(10);
    expect(r.mismatches).toHaveLength(5);
    expect(r.mismatches[0]).toMatchObject({ boss: 0 });
  });
});