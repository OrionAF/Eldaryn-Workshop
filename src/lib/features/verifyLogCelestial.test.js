// Celestial Trial in Verify: a fight the engine ran for a party of two is checked from one member's seat,
// with the other member's build unknown to the check (features/verifyLog.js, engine/pve/celestialReplay.js).
import { describe, it, expect } from 'vitest';
import { simulateCelestial } from '../engine/pve/celestial.js';
import { laneRng } from '../engine/rng.js';
import { detectFightKind, fightLogEvents, verifyFightLog, celestialSeatOf, describeFight, isPveKind } from './verifyLog.js';

const sheet = (o = {}) => ({
  totalHp: 5e9, totalAttack: 4e6, totalAttackSpeed: 1.3, totalDoubleHit: 20, totalCritChance: 30, totalCritDamage: 2,
  totalLifesteal: 3, totalHpRegen: 1, totalDamageReduction: 10, totalBlockChance: 0, totalMissChance: 0,
  totalBlindChance: 0, totalParalyzeChance: 0, totalPenetration: 0, totalPvpAttack: 0, totalPvpDefense: 0, ...o,
});
const me = { stats: sheet(), class: 'WARRIOR', spec: 'WARRIOR_DPS', level: 85, sigils: [] };
const mate = { stats: sheet({ totalHp: 4e10, totalAttack: 9e6, totalBlockChance: 40, totalDamageReduction: 30 }), class: 'WARRIOR', spec: 'WARRIOR_TANK', level: 85, sigils: [] };

/** The server's response shape around an engine fight. */
function response(party, names, o = {}) {
  const r = simulateCelestial({ difficulty: 'HARD', party, tankIndex: 1, tactics: { focus: 'HOLD', holdCount: 2 }, rng: laneRng(11), log: true, ...o });
  return {
    crusadeType: 'CELESTIAL', difficulty: o.difficulty ?? 'HARD', status: 'COMPLETED',
    participants: names.map((playerName) => ({ playerName })), celestialTactics: { focus: 'HOLD', holdCount: 2 },
    result: { success: r.won, totalDuration: r.timeMs },
    celestialResult: {
      success: r.won, timedOut: r.timedOut, ticks: r.log, totalDuration: r.timeMs, bossMaxHp: r.bossMaxHp,
      playerMaxHps: r.playerMaxHps, tankIndex: r.tankIndex, highestLevel: r.level,
    },
  };
}
const byRule = (report) => Object.fromEntries(report.rules.map((r) => [r.rule, r]));

describe('Celestial Trial in Verify', () => {
  const fight = response([me, mate], ['Me', 'Mate']);

  it('is read from the response, with its rows counted and the user\'s seat found by name', () => {
    expect(detectFightKind(fight)).toBe('celestial');
    expect(isPveKind('celestial')).toBe(true);
    expect(fightLogEvents(fight)).toBe(fight.celestialResult.ticks.length);
    expect(celestialSeatOf(fight, ' mate ')).toEqual({ index: 1, name: 'Mate', difficulty: 'HARD' });
    expect(celestialSeatOf(fight, 'Somebody else').index).toBe(0);
    expect(describeFight('celestial', { difficulty: 'HARD', member: 'Me' })).toBe('Celestial Trial (Hard), as Me');
    // a lobby or a running Crusade has no fight yet
    expect(detectFightKind({ crusadeType: 'CELESTIAL', status: 'WAITING', participants: [] })).toBeNull();
  });

  it('without a preset only the enemy HP is checked', () => {
    const r = byRule(verifyFightLog(fight, { kind: 'celestial' }));
    expect(r['Enemy HP'].status).toBe('pass');
    for (const n of ['Your events', 'Your damage', 'Your HP']) expect(r[n].status, n).toBe('skipped');
  });

  it('the damage dealer\'s own rows are reproduced without the tank\'s build', () => {
    const report = verifyFightLog(fight, { kind: 'celestial', attacker: me, target: { member: 'Me' } });
    expect(report.mismatches).toEqual([]);
    const r = byRule(report);
    expect(r['Your events'].checked).toBeGreaterThan(100);
    expect(r['Your damage'].checked).toBeGreaterThan(100);
    expect(r['Your HP'].status).toBe('pass');
    expect(report.ok).toBe(true);
  });

  it('the tank\'s own rows too: every hit it takes, with the damage dealer unknown', () => {
    const report = verifyFightLog(fight, { kind: 'celestial', attacker: mate, target: { member: 'Mate' } });
    expect(report.mismatches).toEqual([]);
    expect(byRule(report)['Your events'].checked).toBeGreaterThan(300);
  });

  it('a different build in that seat fails the damage rule', () => {
    const weaker = { ...me, stats: sheet({ totalAttack: 3e6 }) };
    const r = byRule(verifyFightLog(fight, { kind: 'celestial', attacker: weaker, target: { member: 'Me' } }));
    expect(r['Your damage'].status).toBe('fail');
  });

  it('Mythic is listed as not simulated, and a response with no fight is refused', () => {
    const r = byRule(verifyFightLog({ ...fight, difficulty: 'MYTHIC' }, { kind: 'celestial', attacker: me }));
    expect(r['Your damage']).toMatchObject({ status: 'skipped' });
    expect(() => verifyFightLog({ ticks: [] }, { kind: 'celestial' })).toThrow(/not a finished Celestial/);
  });
});
