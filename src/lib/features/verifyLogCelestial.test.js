// Celestial Trial in Verify: a fight the engine ran for a party of two is checked from one member's seat,
// with the other member's build unknown to the check (features/verifyLog.js, engine/pve/celestialReplay.js).
import { describe, it, expect } from 'vitest';
import { simulateCelestial } from '../engine/pve/celestial.js';
import { laneRng } from '../engine/rng.js';
import { detectFightKind, fightLogEvents, verifyFightLog, celestialSeatOf, celestialPartnersOf, describeFight, isPveKind } from './verifyLog.js';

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
    participants: names.map((playerName, i) => ({ playerName, playerId: `id-${i}` })), celestialTactics: { focus: 'HOLD', holdCount: 2 },
    result: { success: r.won, totalDuration: r.timeMs },
    celestialResult: {
      success: r.won, timedOut: r.timedOut, ticks: r.log, totalDuration: r.timeMs, bossMaxHp: r.bossMaxHp,
      playerMaxHps: r.playerMaxHps, tankIndex: r.tankIndex, highestLevel: r.level,
      ...(r.playerMinionMaxes ? { playerMinionMaxes: r.playerMinionMaxes } : {}),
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

// One bleed on the boss for the whole party (server log 2026-12-01, combat-pve.md §20.12): the second
// member's stacks join the first member's instance, which keeps ticking under the first.
describe('a DoT shared by two members', () => {
  const mage = { stats: sheet({ totalHp: 5e9, totalAttack: 4e6 }), class: 'MYSTIC', spec: 'MYSTIC_MAGE', level: 85, sigils: [{ species: 'ARCANE_CORRUPTION', level: 1 }] };
  const warrior = { stats: sheet({ totalHp: 4e10, totalAttack: 9e6 }), class: 'WARRIOR', spec: 'WARRIOR_TANK', level: 85, sigils: [{ species: 'HEMORRHAGE', level: 1 }] };
  const fight = response([mage, warrior], ['Mage', 'Tank']);
  const rowsOf = (type) => fight.celestialResult.ticks.filter((t) => t.type === type);

  it('both members stack one instance, and every tick is the first applier\'s', () => {
    const stacks = [...rowsOf('spell_debuff_applied'), ...rowsOf('spell_debuff_stack')].sort((a, b) => a.timestamp - b.timestamp);
    expect(rowsOf('spell_debuff_applied')).toHaveLength(1);
    expect(new Set(stacks.map((t) => t.playerIndex)).size).toBe(2);
    expect(stacks.slice(0, 4).map((t) => t.debuffStacks)).toEqual([1, 2, 3, 4]);
    const owner = rowsOf('spell_debuff_applied')[0].playerIndex;
    expect(rowsOf('spell_debuff_tick').length).toBeGreaterThan(5);
    expect(rowsOf('spell_debuff_tick').every((t) => t.playerIndex === owner)).toBe(true);
  });

  it('the first applier\'s ticks are checked with the partner\'s stacks taken from the log', () => {
    const owner = rowsOf('spell_debuff_applied')[0].playerIndex;
    const seat = owner === 0 ? ['Mage', mage] : ['Tank', warrior];
    const report = verifyFightLog(fight, { kind: 'celestial', attacker: seat[1], target: { member: seat[0] } });
    expect(report.mismatches).toEqual([]);
    expect(byRule(report)['Your damage'].checked).toBeGreaterThan(100);
  });
});
describe('a partner whose build is saved', () => {
  const fight = response([me, mate], ['Me', 'Mate']);

  it('the other members are listed with their seat and player id', () => {
    expect(celestialPartnersOf(fight, 'Me')).toEqual([{ index: 1, playerId: 'id-1', name: 'Mate' }]);
    expect(celestialPartnersOf(fight, 'Mate')).toEqual([{ index: 0, playerId: 'id-0', name: 'Me' }]);
    expect(celestialPartnersOf({ ticks: [] })).toEqual([]);
  });

  it('is checked from their own seat, under their name, beside the user\'s rules', () => {
    const report = verifyFightLog(fight, { kind: 'celestial', attacker: me, target: { member: 'Me' }, partners: [{ index: 1, name: 'Mate', fighter: mate }] });
    expect(report.rules.map((r) => r.rule)).toEqual(['Enemy HP', 'Your events', 'Your damage', 'Your HP', 'Mate\'s events', 'Mate\'s damage', 'Mate\'s HP']);
    expect(report.mismatches).toEqual([]);
    expect(byRule(report)['Mate\'s events'].checked).toBeGreaterThan(300);
    expect(byRule(report)['Mate\'s events'].note).toMatch(/no talents/);
    // a wrong build for the partner fails the partner's rules only
    const wrong = { ...mate, stats: sheet({ totalHp: 4e10, totalAttack: 5e6, totalBlockChance: 40, totalDamageReduction: 30 }) };
    const r = byRule(verifyFightLog(fight, { kind: 'celestial', attacker: me, target: { member: 'Me' }, partners: [{ index: 1, name: 'Mate', fighter: wrong }] }));
    expect(r['Mate\'s damage'].status).toBe('fail');
    expect(r['Your damage'].status).toBe('pass');
  });

  it('a member whose DoT joined another member\'s instance is checked without its debuff rows', () => {
    const mage = { stats: sheet({ totalHp: 5e9, totalAttack: 4e6 }), class: 'MYSTIC', spec: 'MYSTIC_MAGE', level: 85, sigils: [{ species: 'ARCANE_CORRUPTION', level: 1 }] };
    const warrior = { stats: sheet({ totalHp: 4e10, totalAttack: 9e6 }), class: 'WARRIOR', spec: 'WARRIOR_TANK', level: 85, sigils: [{ species: 'HEMORRHAGE', level: 1 }] };
    const shared = response([mage, warrior], ['Mage', 'Tank']);
    const owner = shared.celestialResult.ticks.find((t) => t.type === 'spell_debuff_applied').playerIndex;
    const second = owner === 0 ? { index: 1, name: 'Tank', fighter: warrior } : { index: 0, name: 'Mage', fighter: mage };
    const first = owner === 0 ? ['Mage', mage] : ['Tank', warrior];
    const report = verifyFightLog(shared, { kind: 'celestial', attacker: first[1], target: { member: first[0] }, partners: [second] });
    expect(report.mismatches).toEqual([]);
  });
});

// A summoner in the party (server log 2026-12-01): the fight waits out the summon, the demon crits, heals
// and swings at the party's focus. The server's response has no summon window field: the rows carry it.
describe('Celestial Trial in Verify: a Necromancer tank and its demon', () => {
  const necro = {
    stats: sheet({ totalHp: 6e10, totalAttack: 6e6, totalDominion: 1, totalMinionHealth: 200, totalMinionCritChance: 25, totalMinionLifesteal: 10, totalSoulLink: 5 }),
    class: 'NECROMANCER', spec: 'NECROMANCER_SUMMONER', level: 85, sigils: [{ species: 'INFERNAL_BASTION', level: 1 }],
    utility: { species: 'DREADGUARDS_PACT', level: 1 },
  };
  const fight = response([me, necro], ['Me', 'Necro'], { tactics: { focus: 'SPAWN', holdCount: 2 } });
  fight.celestialTactics = { focus: 'SPAWN', holdCount: 2 };
  const ticks = fight.celestialResult.ticks;

  it('the fight has what the check must rebuild: a summon window, demon crits and demon hits on adds', () => {
    expect(ticks[0]).toMatchObject({ type: 'minion_summoned', timestamp: 0, summonReadyMs: 1500 });
    expect(fight.celestialResult.summonWindowMs).toBeUndefined();
    expect(ticks.some((t) => t.type === 'minion_crit')).toBe(true);
    expect(ticks.some((t) => t.type === 'minion_hit' && t.addId > 0)).toBe(true);
  });

  it('the summoner\'s seat replays clean, the demon\'s rows included', () => {
    const report = verifyFightLog(fight, { kind: 'celestial', attacker: necro, target: { member: 'Necro' } });
    expect(report.mismatches).toEqual([]);
    expect(byRule(report)['Your events'].checked).toBeGreaterThan(300);
  });

  it('the other member\'s seat is checked too, on the clock the summon delays', () => {
    const report = verifyFightLog(fight, { kind: 'celestial', attacker: me, target: { member: 'Me' } });
    expect(report.mismatches).toEqual([]);
    const r = byRule(report);
    expect(r['Your events'].status).toBe('pass');
    expect(r['Your events'].checked).toBeGreaterThan(100);
  });

  it('and as a saved partner beside the summoner', () => {
    const report = verifyFightLog(fight, { kind: 'celestial', attacker: necro, target: { member: 'Necro' }, partners: [{ index: 0, name: 'Me', fighter: me }] });
    expect(report.mismatches).toEqual([]);
    expect(byRule(report)["Me's events"].status).toBe('pass');
  });
});

// A holder that dodges (server log 2026-12-01, a Sentinel holding on Normal): the boss's avoided swing is a
// player_miss row, an add's is add_block. Both members carry a DoT, whose ticks are logged after every
// member's turn with the boss's HP at the end of the tick.
describe('Celestial Trial in Verify: a holder with miss chance, both members with a DoT', () => {
  const bleed = [{ species: 'HEMORRHAGE', level: 3 }];
  const dealer = { ...me, sigils: bleed };
  const dodger = { ...mate, stats: sheet({ totalHp: 4e10, totalAttack: 9e6, totalBlockChance: 0, totalMissChance: 35, totalDamageReduction: 30 }), sigils: bleed };
  const fight = response([dealer, dodger], ['Me', 'Dodger'], { difficulty: 'NORMAL', tactics: { focus: 'SPAWN', holdCount: 2 } });
  fight.celestialTactics = { focus: 'SPAWN', holdCount: 2 };
  const ticks = fight.celestialResult.ticks;

  it('the boss\'s avoided swings are player_miss rows, never player_block', () => {
    expect(ticks.filter((t) => t.type === 'player_miss' && t.playerIndex === 1).length).toBeGreaterThan(5);
    expect(ticks.some((t) => t.type === 'player_block')).toBe(false);
    expect(ticks.some((t) => t.type === 'add_miss')).toBe(false);
    expect(ticks.some((t) => t.type === 'spell_debuff_tick')).toBe(true);
  });

  it.each([['the holder', dodger, 'Dodger'], ['the other member', dealer, 'Me']])('%s replays clean from its own seat', (_n, fighter, member) => {
    const report = verifyFightLog(fight, { kind: 'celestial', attacker: fighter, target: { member } });
    expect(report.mismatches).toEqual([]);
    expect(byRule(report)['Your events'].checked).toBeGreaterThan(100);
  });

  it('a blocker in the same seat still logs player_block', () => {
    const blocker = response([dealer, mate], ['Me', 'Mate'], { difficulty: 'NORMAL' }).celestialResult.ticks;
    expect(blocker.some((t) => t.type === 'player_block')).toBe(true);
    expect(blocker.some((t) => t.type === 'player_miss')).toBe(false);
  });
});