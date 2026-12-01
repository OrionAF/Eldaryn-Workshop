// A solo Hell Crusade in Verify (features/verifyLog.js, engine/pve/crusadeReplay.js): the response of
// `POST /crusade/solo` is recognised, and the whole run is replayed with the user's preset.
import { describe, it, expect } from 'vitest';
import { simulateCrusade } from '../engine/pve/crusade.js';
import { laneRng } from '../engine/rng.js';
import { detectFightKind, fightLogEvents, verifyFightLog, describeFight, isPveKind, crusadeRunOf, fightKindLabel } from './verifyLog.js';

const sheet = (o = {}) => ({
  totalHp: 4_000_000, totalAttack: 60_000, totalAttackSpeed: 1.4, totalDoubleHit: 25, totalCritChance: 30, totalCritDamage: 2,
  totalLifesteal: 4, totalHpRegen: 2, totalDamageReduction: 15, totalBlockChance: 20, totalMissChance: 0,
  totalBlindChance: 10, totalParalyzeChance: 8, totalPenetration: 0, totalPvpAttack: 0, totalPvpDefense: 0, ...o,
});
const me = { stats: sheet(), class: 'WARRIOR', spec: 'WARRIOR_DPS', level: 60, sigils: [] };
const response = (party, o = {}) => {
  const r = simulateCrusade({ party, difficulty: 'NORMAL', rng: laneRng(7), log: true, ...o });
  return {
    result: {
      success: r.success, totalDuration: r.totalDuration, playerMaxHps: [...r.playerMaxHps, 0, 0].slice(0, 3),
      bossResults: r.bossResults.map((b, k) => ({ bossIndex: k, success: b.success, ticks: b.ticks, totalDuration: b.totalDuration, playersDiedIndices: [] })),
      enchantStoneDrops: [], mythicIchorReward: 0,
    },
    currentKeys: 1, realm: 'BASE', mythicPlusLevel: 0,
  };
};
const byRule = (report) => Object.fromEntries(report.rules.map((r) => [r.rule, r]));

describe('a solo Hell Crusade in Verify', () => {
  const fight = response([me]);

  it('is read from the response: the kind, its rows, the difficulty', () => {
    expect(detectFightKind(fight)).toBe('crusade');
    expect(isPveKind('crusade')).toBe(true);
    expect(fightKindLabel('crusade')).toBe('Hell Crusade (solo)');
    expect(fightLogEvents(fight)).toBe(fight.result.bossResults.reduce((n, b) => n + b.ticks.length, 0));
    expect(crusadeRunOf(fight)).toEqual({ difficulty: 'NORMAL', mythicPlus: 0, seats: 1 });
    expect(crusadeRunOf({ result: { ticks: [] } })).toEqual({ difficulty: null, mythicPlus: 0, seats: 0 });
    expect(describeFight('crusade', { difficulty: 'NORMAL', mythicPlus: 0 })).toBe('Hell Crusade (solo, Normal)');
    expect(describeFight('crusade', { difficulty: 'MYTHIC', mythicPlus: 3 })).toBe('Hell Crusade (solo, Mythic+3)');
    expect(describeFight('crusade', {})).toBe('Hell Crusade (solo)');
    // a dungeon result keeps its own kind
    expect(detectFightKind({ result: { ticks: [{ mobIndex: 0 }] } })).toBe('dungeon');
  });

  it('without a preset only the bosses\' HP is checked', () => {
    const report = verifyFightLog(fight, { kind: 'crusade' });
    const r = byRule(report);
    expect(r['Enemy HP']).toMatchObject({ status: 'pass', checked: 3 });
    for (const n of ['Fights', 'Events', 'Damage', 'Boss HP', 'Your HP']) expect(r[n].status, n).toBe('skipped');
    expect(report.ok).toBe(true);
  });

  it('with the preset that fought it every rule passes', () => {
    const report = verifyFightLog(fight, { kind: 'crusade', attacker: me });
    expect(report.mismatches).toEqual([]);
    const r = byRule(report);
    for (const n of ['Enemy HP', 'Fights', 'Events', 'Damage', 'Boss HP', 'Your HP']) expect(r[n].status, n).toBe('pass');
    expect(r.Events.checked).toBe(fightLogEvents(fight));
    // no minion in this build: its rule is left out
    expect(r['Minion HP']).toBeUndefined();
    expect(report.ok).toBe(true);
  });

  it('a build that changed since the run fails, and says where', () => {
    const changed = { ...me, stats: sheet({ totalAttack: 66_000 }) };
    const report = verifyFightLog(fight, { kind: 'crusade', attacker: changed });
    expect(report.ok).toBe(false);
    expect(byRule(report).Damage.status).toBe('fail');
    expect(report.mismatches[0].message).toMatch(/^boss 1, /);
    expect(report.totalMismatches).toBe(report.rules.reduce((n, r) => n + r.failed, 0));
  });

  it('a party run and an unknown boss table are not replayed', () => {
    const duo = response([me, me]);
    const r = byRule(verifyFightLog(duo, { kind: 'crusade', attacker: me }));
    expect(r['Enemy HP'].status).toBe('pass');
    expect(r.Events).toMatchObject({ status: 'skipped' });
    expect(r.Events.note).toMatch(/solo/);
    const odd = structuredClone(fight);
    for (const t of odd.result.bossResults[0].ticks) t.bossHpAfter += 7;
    const o = byRule(verifyFightLog(odd, { kind: 'crusade', attacker: me }));
    expect(o['Enemy HP'].status).toBe('skipped');
    expect(o.Events.status).toBe('skipped');
    expect(() => verifyFightLog({ result: { ticks: [] } }, { kind: 'crusade' })).toThrow(/not a Hell Crusade/);
  });
});