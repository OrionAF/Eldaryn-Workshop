// A Hell Crusade in Verify (features/verifyLog.js, engine/pve/crusadeReplay.js): a solo run (`POST
// /crusade/solo`) is replayed whole with the user's preset, a party run (`GET /crusade/<id>`) seat by seat.
import { describe, it, expect } from 'vitest';
import { simulateCrusade } from '../engine/pve/crusade.js';
import { laneRng } from '../engine/rng.js';
import { detectFightKind, fightLogEvents, verifyFightLog, describeFight, isPveKind, crusadeRunOf, crusadeSeatOf, crusadePartnersOf, fightKindLabel } from './verifyLog.js';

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
    expect(fightKindLabel('crusade')).toBe('Hell Crusade');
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

  it('an unknown boss table is not replayed', () => {
    const odd = structuredClone(fight);
    for (const t of odd.result.bossResults[0].ticks) t.bossHpAfter += 7;
    const o = byRule(verifyFightLog(odd, { kind: 'crusade', attacker: me }));
    expect(o['Enemy HP'].status).toBe('skipped');
    expect(o.Events.status).toBe('skipped');
    expect(() => verifyFightLog({ result: { ticks: [] } }, { kind: 'crusade' })).toThrow(/not a Hell Crusade/);
  });
});
describe('a party Hell Crusade in Verify', () => {
  const ally = { stats: sheet({ totalHp: 6_000_000, totalAttack: 45_000, totalAttackSpeed: 1.1, totalBlockChance: 35 }), class: 'WARRIOR', spec: 'WARRIOR_TANK', level: 58, sigils: [] };
  // the shape of `GET /crusade/<id>`: the difficulty and the members are named
  const party = (members, o = {}) => ({
    id: 'c1', crusadeType: 'HELL', difficulty: o.difficulty ?? 'NORMAL', isSolo: false,
    participants: members.map((_, i) => ({ playerId: `id-${i}`, playerName: ['Orla', 'Brann', 'Cei'][i] })),
    ...response(members, { stackSigils: members.map(() => true), ...o }),
  });
  const duo = party([ally, me]);

  it('is read from the response: the party, the named difficulty, the seat and the partners', () => {
    expect(detectFightKind(duo)).toBe('crusade');
    expect(crusadeRunOf(duo)).toEqual({ difficulty: 'NORMAL', mythicPlus: 0, seats: 2 });
    expect(crusadeSeatOf(duo, 'brann')).toEqual({ index: 1, name: 'Brann' });
    expect(crusadeSeatOf(duo, 'Nobody')).toEqual({ index: 0, name: 'Orla' });
    expect(crusadeSeatOf({ ticks: [] })).toEqual({ index: null, name: null });
    expect(crusadePartnersOf(duo, 'Brann')).toEqual([{ index: 0, playerId: 'id-0', name: 'Orla' }]);
    expect(crusadePartnersOf(response([me]), 'Brann')).toEqual([]);
    expect(describeFight('crusade', { difficulty: 'HARD', seats: 2, member: 'Brann' })).toBe('Hell Crusade (party of 2, Hard), as Brann');
  });

  it('without a preset only the bosses\' HP is checked', () => {
    const r = byRule(verifyFightLog(duo, { kind: 'crusade', target: { member: 'Brann' } }));
    expect(r['Enemy HP']).toMatchObject({ status: 'pass', checked: 3 });
    for (const n of ['Your events', 'Your damage', 'Your HP']) expect(r[n].status, n).toBe('skipped');
    expect(r.Events).toBeUndefined();
  });

  it('your seat is checked with your preset, and a saved partner from theirs', () => {
    const alone = verifyFightLog(duo, { kind: 'crusade', attacker: me, target: { member: 'Brann' } });
    expect(alone.mismatches).toEqual([]);
    const r = byRule(alone);
    for (const n of ['Enemy HP', 'Your events', 'Your damage', 'Your HP']) expect(r[n].status, n).toBe('pass');
    expect(r['Your events'].checked).toBe(duo.result.bossResults.flatMap((b) => b.ticks).filter((t) => t.playerIndex === 1 && !/^boss_/.test(t.type)).length);
    expect(r['Orla\'s events']).toBeUndefined();

    const both = verifyFightLog(duo, { kind: 'crusade', attacker: me, target: { member: 'Brann' }, partners: [{ index: 0, name: 'Orla', fighter: ally }] });
    expect(both.ok).toBe(true);
    const b = byRule(both);
    for (const n of ['Orla\'s events', 'Orla\'s damage', 'Orla\'s HP']) expect(b[n].status, n).toBe('pass');
  });

  it('the wrong seat or a changed build fails, and says where', () => {
    const wrongSeat = verifyFightLog(duo, { kind: 'crusade', attacker: me, target: { member: 'Orla' } });
    expect(wrongSeat.ok).toBe(false);
    const changed = verifyFightLog(duo, { kind: 'crusade', attacker: { ...me, stats: sheet({ totalAttack: 66_000 }) }, target: { member: 'Brann' } });
    expect(byRule(changed)['Your damage'].status).toBe('fail');
    expect(changed.mismatches[0].message).toMatch(/^boss 1, /);
    expect(changed.totalMismatches).toBe(changed.rules.reduce((n, x) => n + x.failed, 0));
  });

  it('a Hard trio: every seat passes', () => {
    const trio = party([me, ally, { ...me, stats: sheet({ totalAttack: 90_000, totalHp: 3_000_000 }) }], { difficulty: 'HARD' });
    expect(crusadeRunOf(trio)).toEqual({ difficulty: 'HARD', mythicPlus: 0, seats: 3 });
    const report = verifyFightLog(trio, { kind: 'crusade', attacker: ally, target: { member: 'Brann' }, partners: [{ index: 0, name: 'Orla', fighter: me }] });
    expect(report.mismatches).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
