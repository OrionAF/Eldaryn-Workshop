// Celestial Trial engine: one test per mechanic, on synthetic fighters with scripted rolls.
// Rules under test: Game/combat-pve.md §20.
import { describe, it, expect } from 'vitest';
import {
  simulateCelestial, celestialBossStats, celestialAddStats, celestialRolls, celestialMaxHoldCount,
  defaultTankIndex, CELESTIAL_ASSUMPTIONS, celestialHolderSwings, celestialAutoHoldCount, celestialHolderBody,
  celestialFuryPowerMultiplier, celestialHolderFuryShare, celestialMythicLevel, celestialRankScore,
} from './celestial.js';
import { laneRng } from '../rng.js';
import { celestialDifficulty, CELESTIAL_TACTICS } from '../../game/celestial.js';

const sheet = (o = {}) => ({
  totalHp: 1_000_000, totalAttack: 1000, totalAttackSpeed: 1, totalDoubleHit: 0, totalCritChance: 0,
  totalCritDamage: 2, totalLifesteal: 0, totalHpRegen: 0, totalDamageReduction: 0, totalBlockChance: 0,
  totalMissChance: 0, totalBlindChance: 0, totalParalyzeChance: 0, totalPenetration: 0, totalPvpAttack: 0,
  totalPvpDefense: 0, ...o,
});
const fighter = (stats, extra = {}) => ({ stats: sheet(stats), class: 'WARRIOR', spec: 'WARRIOR_DPS', level: 85, sigils: [], ...extra });
const tank = (stats, extra = {}) => fighter(stats, { spec: 'WARRIOR_TANK', ...extra });

/** Rolls that never proc, every add swinging `phase` ms after it spawns; `over` replaces any method. */
const scripted = (over = {}, phase = 500) => ({
  crit: () => false, double: () => false, blind: () => false, paralyze: () => false, avoid: () => false,
  addPhase: () => phase, ...over,
});
const run = (o) => simulateCelestial({ difficulty: 'HARD', log: true, rolls: scripted(), ...o });
const rows = (r, type) => r.log.filter((t) => t.type === type);
// a boss no synthetic party can kill inside the window that matters
const TOUGH = 1;

describe('2.7.4 stance adapter', () => {
  it('Mythic reference helpers use uncapped square-root scaling and half evading-holder share only', () => {
    expect(celestialFuryPowerMultiplier(100)).toBe(2.6);
    expect(celestialFuryPowerMultiplier(400)).toBe(4.2);
    expect(celestialFuryPowerMultiplier(1600)).toBe(7.4);
    expect(celestialFuryPowerMultiplier(100, 'NORMAL')).toBe(1);
    expect(celestialFuryPowerMultiplier(100, 'HARD')).toBe(1);
    expect(celestialHolderFuryShare(true)).toBe(.5);
    expect(celestialHolderFuryShare(false)).toBe(1);
    expect(celestialHolderFuryShare(true, 'HARD')).toBe(1);
  });
  it('Daze is applied to living bosses and adds; Shield Bash stuns each blocking target attacker', () => {
    const stance = {
      totalHp: 1e12, totalBlockChance: 100, stanceDazeChance: 100,
      stanceDazeDurationMs: 4000, stanceDazePenFactor: 1,
      stanceShieldBashChance: 100, stanceShieldBashStunMs: 1500,
    };
    const result = run({
      party: [tank(stance)], tankIndex: 0, rng: () => 0,
      tactics: { focus: 'HOLD', holdCount: 1 }, rolls: scripted({ avoid: () => true }),
    });
    for (const type of ['boss_dazed', 'add_dazed', 'boss_paralyzed', 'add_paralyzed', 'boss_paralyze', 'add_paralyze']) {
      expect(rows(result, type).length, type).toBeGreaterThan(0);
    }
    expect(rows(result, 'boss_dazed')[0].dazeMs).toBe(4000);
    expect(rows(result, 'add_paralyzed')[0]).toMatchObject({ stunSource: 'SHIELD_BASH', paralyzeMs: 1500 });
  });
  it('stance proc logs and draws leave the same result with logging off', () => {
    const opts = { party: [tank({ totalHp: 1e12, totalBlockChance: 100, stanceShieldBashChance: 50, stanceShieldBashStunMs: 1500 })], tankIndex: 0 };
    const a = run({ ...opts, rng: laneRng(321) });
    const b = run({ ...opts, log: false, rng: laneRng(321) });
    const { log, ...summary } = a;
    expect(b).toEqual(summary);
  });
});

describe('boss and add scaling', () => {
  it('HARD level 85 and 95 match the server logs (bossMaxHp, add HP, attack)', () => {
    expect(celestialBossStats(85, 'HARD')).toMatchObject({ hp: 8388341867, attack: 266866, attackSpeed: 1.9, spellResist: 45 });
    expect(celestialBossStats(95, 'HARD')).toMatchObject({ hp: 33935521328, attack: 477916 });
    expect(celestialAddStats(85, 'HARD')).toMatchObject({ hp: 419417093, attack: 53373 });
    expect(celestialAddStats(95, 'HARD')).toMatchObject({ hp: 1696776066, attack: 95583, attackSpeed: 1 });
    expect(celestialBossStats(85, 'NORMAL')).toMatchObject({ hp: 2461903877, spellResist: 0 });
  });

  it('scales by the party\'s highest level', () => {
    const r = run({ party: [fighter({}, { level: 85 }), tank({}, { level: 95 })], tankIndex: 1 });
    expect(r.level).toBe(95);
    expect(r.bossMaxHp).toBe(33935521328);
  });

  it('MYTHIC is refused (its Oblivion Resonance and Oblivion Block Fury are server-side)', () => {
    expect(() => run({ party: [tank({})], difficulty: 'MYTHIC' })).toThrow(/not simulated/);
  });

  it('MYTHIC: boss from 3e10 HP with bands at 2/45/61 (2.9.10 growth 0.05, 0.1, 0.06), adds on their own HP curve', () => {
    expect(celestialBossStats(1, 'MYTHIC')).toEqual({ hp: 30000000000, attack: 75000, attackSpeed: 1.9, spellResist: 45 });
    expect(celestialBossStats(44, 'MYTHIC')).toMatchObject({ hp: 244490007986, attack: 175739 });
    expect(celestialBossStats(45, 'MYTHIC')).toMatchObject({ hp: 268939008785, attack: 179254 });
    expect(celestialBossStats(61, 'MYTHIC')).toMatchObject({ hp: 1190830481059, attack: 246077 });
    expect(celestialBossStats(100, 'MYTHIC')).toMatchObject({ hp: 11555232489719, attack: 532695 });
    // addHpCurve: 625e6 * 1.04^(L-1), independent of the boss HP; attack stays 0.2 of the boss's
    expect(celestialAddStats(1, 'MYTHIC')).toMatchObject({ hp: 625000000, attack: 15000, attackSpeed: 1 });
    expect(celestialAddStats(100, 'MYTHIC')).toMatchObject({ hp: 30351531361, attack: 106539 });
  });

  it('the optional attack level compounds attack only', () => {
    const a = celestialBossStats(85, 'HARD', 95);
    expect(a.hp).toBe(8388341867);
    expect(a.attack).toBe(477916);
  });

  it('Mythic level is the duo\'s higher Oblivion Level; rank score orders by whole seconds, then Oblivion Level (2.9.5)', () => {
    expect(celestialMythicLevel([40, 72])).toBe(72);
    expect(celestialMythicLevel([55, null])).toBe(55);
    expect(celestialMythicLevel([undefined])).toBeNull();
    expect(celestialRankScore({ clearTimeMs: 90999 })).toBe(90e6);
    expect(celestialRankScore({ clearTimeMs: 20000, oblivionLevel: 40 })).toBeLessThan(celestialRankScore({ clearTimeMs: 21000, oblivionLevel: 80 }));
    expect(celestialRankScore({ clearTimeMs: 20500, oblivionLevel: 80 })).toBeLessThan(celestialRankScore({ clearTimeMs: 20100, oblivionLevel: 79 }));
    expect(celestialRankScore({ clearTimeMs: -5 })).toBe(0);
  });
});

describe('clock and time limit', () => {
  it('starts at 500 ms with a Burden update per player, ticks every 10 ms, swings on round(1000/AS)', () => {
    const r = run({ party: [fighter({ totalAttackSpeed: 2.85 }), tank({})], tankIndex: 1 });
    expect(r.log.slice(0, 2).map((t) => [t.timestamp, t.type, t.burdenStacks])).toEqual([[500, 'burden_update', 0], [500, 'burden_update', 0]]);
    const swings = rows(r, 'player_attack').filter((t) => t.playerIndex === 0).slice(0, 3).map((t) => t.timestamp);
    expect(swings).toEqual([860, 1210, 1560]); // 351 ms interval, remainder kept, 10 ms grid
    const boss = rows(r, 'boss_attack').slice(0, 2).map((t) => t.timestamp);
    expect(boss).toEqual([1030, 1560]); // 526 ms
  });

  it('a boss alive at the time limit is a timed-out loss (240 s NORMAL, 360 s HARD)', () => {
    const party = [tank({ totalHp: 1e15, totalAttack: TOUGH })];
    const normal = simulateCelestial({ party, difficulty: 'NORMAL', rolls: scripted() });
    expect(normal).toMatchObject({ won: false, timedOut: true, timeMs: 240000 });
    const hard = simulateCelestial({ party, difficulty: 'HARD', rolls: scripted() });
    expect(hard).toMatchObject({ won: false, timedOut: true, timeMs: 360000 });
  });

  it('reports each member\'s HP left (0 for the dead), the last tick\'s HP', () => {
    const r = run({ party: [fighter({ totalHp: 1 }), tank({ totalHp: 1e15, totalAttack: TOUGH })], tankIndex: 1, difficulty: 'NORMAL' });
    expect(r.hpLeft).toHaveLength(2);
    expect(r.hpLeft[1]).toBe(r.log.at(-1).playerHpsAfter[1]);
    expect(r.hpLeft[1]).toBeGreaterThan(0);
    expect(r.hpLeft[1]).toBeLessThanOrEqual(1e15);
    const solo = run({ party: [tank({ totalHp: 1, totalAttack: TOUGH })] });
    expect(solo).toMatchObject({ won: false, timedOut: false, hpLeft: [0] });
  });
});

describe('Gatekeeper\'s Burden', () => {
  it('HARD: each add costs 4 % max HP (clamped on every change), 5 % regen, and adds 10 % damage taken', () => {
    const r = run({ party: [tank({ totalHp: 1e8, totalHpRegen: 10, totalDamageReduction: 20 })], tankIndex: 0 });
    const upd = rows(r, 'burden_update').find((t) => t.burdenStacks === 1);
    expect(upd.timestamp).toBe(10500);
    expect(upd.playerHpsAfter[0]).toBeLessThanOrEqual(96e6);
    const add = rows(r, 'add_attack')[0];
    expect(add.timestamp).toBe(11000);
    const addAtk = celestialAddStats(85, 'HARD').attack;
    expect(add.damage).toBe(Math.round(addAtk * (1 - 20 / 100) * 1.1));
    // regen pulse: round(sheetHp * 10% / 10 * (1 - 0.05 n))
    const before = r.log.filter((t) => t.timestamp < 11100).at(-1).playerHpsAfter[0];
    const pulse = r.log.find((t) => t.type === 'player_regen' && t.timestamp === 11100);
    expect(pulse.playerHpsAfter[0] - before).toBe(Math.min(Math.round(1e6 * 0.95), 96e6 - before));
  });

  it('NORMAL: player attack grows 25 % per living add', () => {
    const r = run({
      difficulty: 'NORMAL', party: [fighter({ totalAttack: 1000 }), tank({ totalHp: 1e12 })], tankIndex: 1,
      tactics: { focus: 'BOSS' },
    });
    const at = (ts) => rows(r, 'player_attack').find((t) => t.playerIndex === 0 && t.timestamp > ts).damage;
    expect(at(1000)).toBe(1000);
    expect(at(20600)).toBe(1250);
  });
});

describe('HARD Block Fury', () => {
  it('+1 per tank block, -0.015 per tick (floored at 0), logged rounded, multiplies every attack', () => {
    let blocked = false;
    const rolls = scripted({ avoid: (p, pct, ts) => { if (!blocked && ts === 1030) { blocked = true; return true; } return false; } });
    const r = run({ party: [fighter({ totalAttack: 100000 }), tank({ totalBlockChance: 50 })], tankIndex: 1, rolls });
    const block = r.log.find((t) => t.type === 'player_block');
    expect(block).toMatchObject({ timestamp: 1030, blockFuryStacks: 1, playerIndex: 1 });
    // 1 - 0.015k rounds to 0 after 34 ticks: 1030 + 340 = 1370
    const after = r.log.filter((t) => t.timestamp > 1030 && t.blockFuryStacks !== undefined);
    expect(after.find((t) => t.timestamp >= 1370).blockFuryStacks).toBe(0);
    expect(after.filter((t) => t.timestamp < 1360).every((t) => t.blockFuryStacks === 1)).toBe(true);
    // the next swing of player 0 (at 1500 ms: 8 ticks of decay later) is round(100000 * (1 + 0.12 * 0.88))
    const hit = rows(r, 'player_attack').find((t) => t.playerIndex === 0 && t.timestamp > 1030);
    const f = 1 - 0.015 * ((hit.timestamp - 1030) / 10);
    expect(hit.damage).toBe(Math.round(100000 * (1 + 0.12 * f)));
  });

  it('avoids by a player who is not the tank pay no Fury', () => {
    const rolls = scripted({ avoid: () => true });
    const r = run({ party: [fighter({ totalMissChance: 50 })], tankIndex: 0, rolls });
    // a dodge is a player_miss row (2.10.1), and pays Fury like a block; the 2.7.3 logs named it player_block
    expect(r.log.find((t) => t.type === 'player_miss')).toMatchObject({ playerIndex: 0, blockFuryStacks: 1 });
    expect(r.log.some((t) => t.type === 'player_block')).toBe(false);
    const old = run({ party: [fighter({ totalMissChance: 50 })], tankIndex: 0, rolls, rules: { missRows: false } });
    expect(old.log.find((t) => t.type === 'player_block')).toMatchObject({ playerIndex: 0, blockFuryStacks: 1 });
    expect(old.log.map((t) => (t.type === 'player_block' ? 'player_miss' : t.type))).toEqual(r.log.map((t) => t.type));
    // an add's avoided swing is add_block for a dodger too
    expect(r.log.some((t) => t.type === 'add_miss')).toBe(false);
    const solo = run({ party: [fighter({ totalMissChance: 50 }), tank({})], tankIndex: 1, rolls: scripted({ avoid: (p) => p === 0 }) });
    expect(solo.log.every((t) => (t.blockFuryStacks ?? 0) === 0)).toBe(true);
  });
});

describe('Judgment Strike', () => {
  it('every 30 s from 500 ms on the tank, x5.5, unblockable, frozen 990 ms per boss paralysis', () => {
    const r = run({ party: [tank({ totalHp: 1e12, totalBlockChance: 50 })], tankIndex: 0, rolls: scripted({ avoid: () => true }) });
    const js = rows(r, 'judgment_strike');
    expect(js.slice(0, 2).map((t) => t.timestamp)).toEqual([30500, 60500]);
    const n = r.log.filter((t) => t.type === 'burden_update' && t.timestamp <= 30500).at(-1).burdenStacks;
    expect(js[0].damage).toBe(Math.round(266866 * 5.5 * 1 * (1 + 0.1 * n)));
    // one paralysis proc at 5000 ms freezes the timer for 99 ticks
    let done = false;
    const para = run({
      party: [fighter({ totalParalyzeChance: 1 }), tank({ totalHp: 1e12 })], tankIndex: 1,
      rolls: scripted({ paralyze: (p, pct, ts) => (!done && ts >= 5000 ? (done = true) : false) }),
    });
    expect(rows(para, 'judgment_strike')[0].timestamp).toBe(30500 + 990);
    expect(rows(para, 'boss_paralyze').length).toBeGreaterThan(0);
  });
});

describe('Celestial Overload', () => {
  it('starts on the spawn that brings 7 adds (HARD), multiplies only the boss auto-attack by 6', () => {
    const r = run({ party: [tank({ totalHp: 1e13, totalAttack: TOUGH })], tankIndex: 0, tactics: { focus: 'BOSS' } });
    const start = rows(r, 'overload_start')[0];
    expect(start.timestamp).toBe(70500);
    const idx = r.log.indexOf(start);
    expect(r.log.slice(idx - 2, idx).map((t) => t.type)).toEqual(['add_spawn', 'burden_update']);
    const boss = rows(r, 'boss_attack').find((t) => t.timestamp > 70500);
    expect(boss.damage).toBe(Math.round(266866 * 1 * 1 * (1 + 0.1 * 7) * 6));
    const add = rows(r, 'add_attack').find((t) => t.timestamp > 70500);
    expect(add.damage).toBe(Math.round(53373 * (1 + 0.1 * 7)));
    expect(r.overloadMs).toBe(70500);
  });

  it('[assumed] ends when the living adds fall below the threshold; Judgment takes it (both labelled)', () => {
    // holdCount 6: the party kills the 7th add down to 6
    const r = run({ party: [fighter({ totalAttack: 5e7, totalAttackSpeed: 1, totalHp: 1e13 }), tank({ totalHp: 1e13, totalAttack: TOUGH })], tankIndex: 1, tactics: { focus: 'HOLD', holdCount: 6 } });
    const start = rows(r, 'overload_start')[0];
    const end = rows(r, 'overload_end')[0];
    expect(end.timestamp).toBeGreaterThan(start.timestamp);
    expect(r.log.filter((t) => t.timestamp <= end.timestamp && t.type === 'add_death').length).toBeGreaterThan(0);
    const never = run({ party: [tank({ totalHp: 1e13, totalAttack: TOUGH })], tankIndex: 0, tactics: { focus: 'BOSS' } });
    const js = rows(never, 'judgment_strike').find((t) => t.timestamp > 70500);
    const n = 7 + Math.floor((js.timestamp - 70500) / 10000);
    expect(js.damage).toBe(Math.round(266866 * 5.5 * 1 * (1 + 0.1 * Math.min(n, 12)) * 6));
    const off = run({ party: [tank({ totalHp: 1e13, totalAttack: TOUGH })], tankIndex: 0, tactics: { focus: 'BOSS' }, rules: { overloadJudgment: false } });
    expect(rows(off, 'judgment_strike').find((t) => t.timestamp > 70500).damage).toBe(Math.round(js.damage / 6));
    expect(CELESTIAL_ASSUMPTIONS.overloadEnd.text).toMatch(/assumed/);
  });
});

describe('targeting', () => {
  it('HOLD: the oldest living add while more than holdCount live, else the boss; spells stay on the boss', () => {
    const r = run({ party: [fighter({ totalAttack: 1000, totalAttackSpeed: 2 }), tank({ totalHp: 1e13 })], tankIndex: 1, tactics: { focus: 'HOLD', holdCount: 2 } });
    const firstAdd = rows(r, 'player_attack_add')[0];
    expect(firstAdd.timestamp).toBeGreaterThanOrEqual(30500); // the 3rd add
    expect(firstAdd.addId).toBe(1);
    expect(rows(r, 'player_attack').filter((t) => t.timestamp > 30500 && t.timestamp < 40500)).toHaveLength(0);
  });

  it('holdCount is clamped to [1, min(maxAlive, addsThreshold)]', () => {
    expect(celestialMaxHoldCount('HARD')).toBe(7);
    expect(celestialMaxHoldCount('NORMAL')).toBe(5);
  });

  it('the default tank is the member with a tank spec', () => {
    expect(defaultTankIndex([fighter({}), tank({})])).toBe(1);
    expect(defaultTankIndex([tank({}), fighter({})])).toBe(0);
  });

  it('enemies hit the tank; when it dies they retarget the survivor without resetting their timers', () => {
    const r = run({ party: [fighter({ totalHp: 1e12 }), tank({ totalHp: 300000 })], tankIndex: 1, tactics: { focus: 'BOSS' } });
    const death = rows(r, 'player_death')[0];
    expect(death.playerIndex).toBe(1);
    expect(death.playerHpsAfter[1]).toBe(0);
    const before = r.log.filter((t) => t.type === 'boss_attack' && t.timestamp < death.timestamp);
    expect(before.every((t) => t.playerIndex === 1)).toBe(true);
    const after = r.log.filter((t) => t.type === 'boss_attack' && t.timestamp > death.timestamp);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((t) => t.playerIndex === 0)).toBe(true);
    // the boss stays on its 526 ms grid: swing k lands at ceil((500 + 526k) / 10) * 10
    const slots = new Set(Array.from({ length: 800 }, (_, k) => Math.ceil((500 + 526 * k) / 10) * 10));
    expect(after.every((t) => slots.has(t.timestamp))).toBe(true);
    expect(before.every((t) => slots.has(t.timestamp))).toBe(true);
    // no regen, swing or spell from the dead tank
    expect(r.log.some((t) => t.timestamp > death.timestamp && t.playerIndex === 1 && /^player_(attack|crit|regen)/.test(t.type))).toBe(false);
  });

  it('the party loses when the last player dies', () => {
    const r = run({ party: [tank({ totalHp: 200000 })], tankIndex: 0 });
    expect(r).toMatchObject({ won: false, timedOut: false });
    expect(r.timeMs).toBe(rows(r, 'player_death')[0].timestamp);
  });
});

describe('stack player', () => {
  const bulwark = (extra) => tank({ totalHp: 1e9, totalBlockChance: 50 }, {
    sigils: [{ species: 'BULWARK_OF_THORNS', level: 3 }], ...extra,
  });
  it('Bulwark stacks and thorns run only for the stack player', () => {
    const rolls = scripted({ avoid: (p, pct, ts) => (ts / 10) % 2 === 0 });
    const asStack = run({ party: [fighter({}), bulwark()], tankIndex: 1, stackPlayerIndex: 1, rolls });
    expect(Math.max(...asStack.log.map((t) => t.bulwarkStacks ?? 0))).toBeGreaterThan(0);
    expect(rows(asStack, 'thorns_reflect').length).toBeGreaterThan(0);
    const notStack = run({ party: [fighter({}), bulwark()], tankIndex: 1, stackPlayerIndex: 0, rolls });
    expect(notStack.log.every((t) => (t.bulwarkStacks ?? 0) === 0)).toBe(true);
    expect(rows(notStack, 'thorns_reflect')).toHaveLength(0);
    // the legacy path writes no per-player arrays
    expect(asStack.log.some((t) => 'playerBulwarkStacks' in t)).toBe(false);
  });

  it('per-slot stack sigils (2.9.2): each carrier runs its own stacks and thorns, whatever stackPlayerIndex says', () => {
    const rolls = scripted({ avoid: (p, pct, ts) => (ts / 10) % 2 === 0 });
    const r = run({ party: [fighter({}), bulwark()], tankIndex: 1, stackPlayerIndex: 0, stackSigils: [null, true], rolls });
    const thorns = rows(r, 'thorns_reflect');
    expect(thorns.length).toBeGreaterThan(0);
    expect(thorns.every((t) => t.playerIndex === 1)).toBe(true);
    // the opening rows (before the first tick) carry no end-of-tick fields
    const stamped = r.log.filter((t) => t.timestamp > 500);
    expect(stamped.every((t) => Array.isArray(t.playerBulwarkStacks) && t.playerBulwarkStacks.length === 2)).toBe(true);
    expect(Math.max(...stamped.map((t) => t.playerBulwarkStacks[1]))).toBeGreaterThan(0);
    expect(stamped.every((t) => t.playerBulwarkStacks[0] === 0 && t.playerSunderStacks[0] === 0)).toBe(true);
    // the scalars stay the legacy slot's (player 0, no stacks here)
    expect(stamped.every((t) => t.bulwarkStacks === 0)).toBe(true);
    // with the carrier as the legacy slot the scalars follow its per-slot counters
    const r1 = run({ party: [fighter({}), bulwark()], tankIndex: 1, stackPlayerIndex: 1, stackSigils: [null, true], rolls });
    expect(r1.log.filter((t) => t.timestamp > 500).every((t) => t.bulwarkStacks === t.playerBulwarkStacks[1])).toBe(true);
    // per-slot thorns match the legacy holder's when one member carries
    const legacy = run({ party: [fighter({}), bulwark()], tankIndex: 1, stackPlayerIndex: 1, rolls });
    expect(rows(r1, 'thorns_reflect').map((t) => t.damage)).toEqual(rows(legacy, 'thorns_reflect').map((t) => t.damage));
  });

  it('per-slot path with no carrier: no stacks, no arrays, no thorns', () => {
    const rolls = scripted({ avoid: (p, pct, ts) => (ts / 10) % 2 === 0 });
    const r = run({ party: [fighter({}), bulwark()], tankIndex: 1, stackPlayerIndex: 1, stackSigils: [null, false], rolls });
    expect(rows(r, 'thorns_reflect')).toHaveLength(0);
    expect(r.log.every((t) => (t.bulwarkStacks ?? 0) === 0 && !('playerBulwarkStacks' in t))).toBe(true);
  });

  it('a stackPlayerIndex outside the group gives the legacy path no holder', () => {
    const rolls = scripted({ avoid: (p, pct, ts) => (ts / 10) % 2 === 0 });
    const r = run({ party: [fighter({}), bulwark()], tankIndex: 1, stackPlayerIndex: 2, rolls });
    expect(rows(r, 'thorns_reflect')).toHaveLength(0);
  });
});

describe('Monte Carlo rolls', () => {
  it('draw from the injected rng only, and repeat with the seed', () => {
    const party = [fighter({ totalCritChance: 50, totalDoubleHit: 30, totalAttack: 5e6 }), tank({ totalHp: 1e8, totalBlockChance: 40 })];
    const a = simulateCelestial({ party, difficulty: 'NORMAL', rng: laneRng(7), tankIndex: 1 });
    const b = simulateCelestial({ party, difficulty: 'NORMAL', rng: laneRng(7), tankIndex: 1 });
    expect(a).toEqual(b);
    const phases = new Set();
    const r = celestialRolls(laneRng(3));
    for (let i = 0; i < 2000; i++) phases.add(r.addPhase());
    expect(Math.min(...phases)).toBe(10);
    expect(Math.max(...phases)).toBe(1000);
    expect([...phases].every((p) => p % 10 === 0)).toBe(true);
  });

  it('needs an rng or a rolls object', () => {
    expect(() => simulateCelestial({ party: [tank({})], difficulty: 'HARD' })).toThrow(/rng/);
  });
});

describe('Chrono Flux by difficulty (celestialChronoFluxEnabled, 2.9.8 L1194096)', () => {
  it('Hard charges the bar of a conduit carrier, Normal never does', () => {
    const party = [fighter({ totalFlameConduit: 500, totalHp: 50_000_000, totalAttack: 1 }, { ancient: { species: 'FLAMEBORN', level: 1 } })];
    const flux = (difficulty) => Math.max(0, ...simulateCelestial({ party, difficulty, log: true, rolls: scripted() })
      .log.flatMap((t) => t.chronoFlux ?? []));
    expect(flux('HARD')).toBeGreaterThan(0);
    expect(flux('NORMAL')).toBe(0);
  });
});

// The Necromancer's demon as the holder: rules and numbers from the Normal server log of 2026-12-01
// (level 42, Dreadguard's Pact at Dominion 1, Infernal Bastion; combat-pve.md §20).
describe('a Necromancer tank\'s demon', () => {
  const necro = (stats = {}, sigils = [{ species: 'INFERNAL_BASTION', level: 1 }]) => fighter(
    { totalHp: 150000, totalAttack: 1, totalDominion: 1, totalMinionHealth: 5000, ...stats },
    { class: 'NECROMANCER', spec: 'NECROMANCER_SUMMONER', level: 42, sigils, utility: { species: 'DREADGUARDS_PACT', level: 1 } },
  );
  const demonRun = (o = {}) => simulateCelestial({
    difficulty: 'NORMAL', log: true, level: 42, tankIndex: 0, party: [necro()], rng: laneRng(5),
    rolls: scripted({ minionBlock: () => false }), tactics: { focus: 'BOSS' }, ...o,
  });
  const stacksAt = (r, row) => r.log.filter((t) => t.type === 'burden_update' && t.timestamp <= row.timestamp).at(-1).burdenStacks;
  const bastionAt = (r, row) => {
    const b = r.log.filter((t) => /^minion_buff/.test(t.type) && t.spell.species === 'INFERNAL_BASTION' && t.timestamp < row.timestamp).at(-1);
    return b?.type === 'minion_buff';
  };

  it('the fight waits out the summon: summoned at 0, the Burden at 2000 ms, the first add 20 s later, a longer limit', () => {
    const r = demonRun();
    expect(r.log[0]).toMatchObject({ timestamp: 0, type: 'minion_summoned', summonReadyMs: 1500, playerIndex: 0 });
    expect(rows(r, 'burden_update')[0].timestamp).toBe(2000);
    expect(rows(r, 'add_spawn')[0].timestamp).toBe(22000);
    expect(r.summonWindowMs).toBe(1500);
    expect(r.playerMinionMaxes[0]).toBeGreaterThan(0);
    expect(r.log.at(-1).playerMinionHps).toHaveLength(1);
    // without a clear the run ends 1500 ms later than a party with no minion
    expect(r.timedOut ? r.timeMs : 241500).toBe(241500);
  });

  it('a MY_HP condition on a demon sigil reads the demon: it casts once the demon is low, with its owner full', () => {
    const party = [{ ...necro(), conditions: { INFERNAL_BASTION: 'MY_HP_BELOW_60' } }];
    const r = demonRun({ party });
    const first = rows(r, 'minion_buff').find((t) => t.spell.species === 'INFERNAL_BASTION');
    expect(first.playerMinionHps[0] / r.playerMinionMaxes[0]).toBeLessThanOrEqual(0.6);
    expect(first.timestamp).toBeGreaterThan(2000);
  });

  it('every boss, add and Judgment swing lands on the living demon, never on its owner', () => {
    const r = demonRun();
    expect(rows(r, 'minion_damaged').length).toBeGreaterThan(50);
    // (the Burden wears the demon down in the end: the rule holds while it lives)
    const until = rows(r, 'minion_dead')[0]?.timestamp ?? Infinity;
    for (const type of ['boss_attack', 'add_attack', 'judgment_strike', 'player_block']) expect(rows(r, type).filter((t) => t.timestamp < until), type).toHaveLength(0);
    // the owner loses HP only to the Burden's max-HP drain
    expect(rows(r, 'burden_update').find((t) => t.burdenStacks === 1).playerHpsAfter[0]).toBe(135000);
  });

  it('the Burden raises the damage it takes and cuts its DR per add, damage taken first: the log\'s values', () => {
    const r = demonRun();
    const seen = new Set();
    for (const row of rows(r, 'minion_damaged')) {
      const n = stacksAt(r, row);
      if (n > 2) continue;
      seen.add(`${row.addId === -1 ? 'boss' : 'add'}:${n}:${bastionAt(r, row) ? 'bastion' : 'bare'}:${row.damage}`);
    }
    // boss attack 6578, add attack 1316; Bastion DR 20 %, -13 % of it per add; +20 % damage taken per add
    for (const want of ['boss:0:bare:6578', 'boss:0:bastion:5262', 'boss:1:bare:7894', 'boss:1:bastion:6520',
      'boss:2:bare:9209', 'boss:2:bastion:7846', 'add:1:bare:1579', 'add:1:bastion:1304', 'add:2:bare:1842', 'add:2:bastion:1569']) {
      expect([...seen], want).toContain(want);
    }
  });

  it('the Burden drains the demon too: its HP stays under max HP less 10 % per add, the logged max stays whole', () => {
    const r = demonRun({ party: [necro({}, [])] });
    const max = r.log[0].minionMaxHp;
    expect(r.playerMinionMaxes[0]).toBe(max);
    const first = rows(r, 'burden_update').find((t) => t.burdenStacks === 1);
    expect(first.playerMinionHps[0]).toBeLessThanOrEqual(Math.round(max * 0.9));
    for (const row of r.log) {
      if (row.timestamp < 2000 || !row.playerMinionHps) continue;
      expect(row.playerMinionHps[0], `at ${row.timestamp}`).toBeLessThanOrEqual(Math.round(max * (1 - 0.1 * stacksAt(r, row))));
    }
  });

  it('the Burden cuts the demon\'s heals by 25 % per add, floored: Soul Link from its owner\'s damage', () => {
    // Soul Link 10 % of the owner's hit that tick, then the cut: none at 0 adds, 25 % at one, 50 % at two
    const r = demonRun({ party: [necro({ totalAttack: 1000, totalSoulLink: 10 }, [])] });
    const heals = rows(r, 'minion_heal').filter((t) => !t.spell);
    expect(heals.length).toBeGreaterThan(20);
    const seen = new Set();
    for (const h of heals) {
      const n = stacksAt(r, h);
      const hit = r.log.find((t) => t.timestamp === h.timestamp && t.type === 'player_attack');
      if (!hit || n > 2) continue;
      // (a heal that tops the demon up to its cap is smaller)
      expect(h.damage, `at ${h.timestamp}`).toBeLessThanOrEqual(Math.floor(Math.floor(hit.damage / 10) * (1 - 0.25 * n)));
      if (h.damage === Math.floor(Math.floor(hit.damage / 10) * (1 - 0.25 * n))) seen.add(n);
    }
    expect([...seen].sort()).toEqual([0, 1, 2]);
  });

  it('Soul Link does not heal the demon from its own thorns: only its owner\'s damage counts', () => {
    // Dominion 4 gives the demon thorns; the owner's attack of 1 can never link a whole point of healing
    const r = demonRun({ party: [necro({ totalSoulLink: 10, totalDominion: 4 })] });
    expect(rows(r, 'minion_thorns').filter((t) => t.damage >= 10).length).toBeGreaterThan(5);
    expect(rows(r, 'minion_heal').filter((t) => !t.spell)).toEqual([]);
  });

  it('the demon swings at the party\'s focus: the oldest add on SPAWN, and it can kill it', () => {
    const boss = demonRun();
    expect(rows(boss, 'minion_hit').every((t) => t.addId === -1)).toBe(true);
    const spawn = demonRun({ tactics: { focus: 'SPAWN' }, party: [necro({ totalAttack: 100, totalMinionAttack: 500000 }, [])] });
    const onAdd = rows(spawn, 'minion_hit').filter((t) => t.addId > 0);
    expect(onAdd.length).toBeGreaterThan(0);
    expect(onAdd.every((t) => typeof t.addHpAfter === 'number')).toBe(true);
    // while an add lives the boss is left alone by both
    const firstAdd = rows(spawn, 'add_spawn')[0];
    const death = rows(spawn, 'add_death')[0];
    expect(death.timestamp).toBeGreaterThan(firstAdd.timestamp);
    expect(spawn.log.filter((t) => t.timestamp > firstAdd.timestamp && t.timestamp < death.timestamp && t.type === 'minion_hit' && t.addId === -1)).toHaveLength(0);
    // a demon's killing blow removes the add like its owner's
    const kill = onAdd.find((t) => t.addHpAfter === 0);
    expect(kill).toBeTruthy();
    expect(spawn.log[spawn.log.indexOf(kill) + 1]).toMatchObject({ type: 'add_death', addId: kill.addId, playerIndex: 0 });
  });

  it('a replay takes the demon\'s crits from its rolls; a run draws them from the minion\'s lane', () => {
    const scriptedCrit = demonRun({ party: [necro({ totalMinionCritChance: 50 }, [])], rolls: scripted({ minionBlock: () => false, minionCrit: (p, pct, ts) => ts % 1000 === 0 }) });
    const swings = scriptedCrit.log.filter((t) => t.type === 'minion_hit' || t.type === 'minion_crit');
    expect(swings.some((t) => t.type === 'minion_crit')).toBe(true);
    for (const t of swings) expect(t.type, `at ${t.timestamp}`).toBe(t.timestamp % 1000 === 0 ? 'minion_crit' : 'minion_hit');
  });

  it('a demon block takes no damage; on Hard it pays 1 Block Fury (1.5 until 2.10.2)', () => {
    const normal = demonRun({ rolls: scripted({ minionBlock: (p, pct) => pct > 0 }) });
    const blocked = rows(normal, 'minion_damaged').filter((t) => t.minionBlocked);
    expect(blocked.length).toBeGreaterThan(0);
    expect(blocked.every((t) => t.damage === 0)).toBe(true);
    // Judgment Strike cannot be blocked
    expect(rows(normal, 'minion_damaged').some((t) => !t.minionBlocked && bastionAt(normal, t))).toBe(true);
    const hard = demonRun({ difficulty: 'HARD', level: 85, party: [necro({ totalHp: 5e9 })], rolls: scripted({ minionBlock: (p, pct) => pct > 0 }) });
    const first = rows(hard, 'minion_damaged').find((t) => t.minionBlocked);
    expect(first.blockFuryStacks).toBe(1);
  });

  it('with the demon dead the owner is hit, and the demon returns after its respawn time', () => {
    const r = demonRun({ party: [necro({ totalHp: 4000, totalMinionHealth: 0 }, [])] });
    const dead = rows(r, 'minion_dead')[0];
    expect(dead).toMatchObject({ minionRespawnMs: 10000 });
    const hit = r.log.find((t) => t.timestamp > dead.timestamp && (t.type === 'boss_attack' || t.type === 'player_death'));
    expect(hit.timestamp).toBeLessThan(dead.timestamp + 2000);
    // the owner dies before the demon is back: its minion stays dead and the run is lost
    expect(r.won).toBe(false);
    const sturdy = demonRun({ party: [fighter({ totalHp: 4000, totalDominion: 1, totalAttack: 1, totalMissChance: 100 }, { class: 'NECROMANCER', spec: 'NECROMANCER_SUMMONER', level: 42, sigils: [], utility: { species: 'DREADGUARDS_PACT', level: 1 } })],
      rolls: scripted({ minionBlock: () => false, avoid: () => true }) });
    const again = rows(sturdy, 'minion_summoned')[1];
    expect(again.timestamp).toBe(rows(sturdy, 'minion_dead')[0].timestamp + 10000);
  });

  it('logging off gives the same result, and a party without a minion keeps the old clock', () => {
    const { log, ...summary } = demonRun();
    expect(demonRun({ log: false })).toEqual(summary);
    const plain = run({ party: [tank({ totalHp: 1e12 })], tankIndex: 0, rng: laneRng(1) });
    expect(plain.summonWindowMs).toBeUndefined();
    expect(rows(plain, 'burden_update')[0].timestamp).toBe(500);
  });
});

// The game's own hold count (celestialAutoHoldCount, 2.10.1 L1215961): the most adds the holder survives
// 20 boss swings with, inside the difficulty's bounds.
describe('automatic hold count', () => {
  const boss = (d, level = 85) => celestialBossStats(level, d).attack;
  // a holder with no DR or avoidance that survives exactly `swings` boss hits at `adds` adds
  const hpFor = (d, swings, adds, level = 85) => {
    const B = celestialDifficulty(d).spells.GATEKEEPERS_BURDEN;
    return (swings * boss(d, level) * (1 + B.damageTakenPerAdd * adds)) / Math.max(0.1, 1 - B.hpPerAdd * adds);
  };

  it('holder swings: HP under the Burden over one boss hit after DR, avoidance (each capped at 95 %) and damage taken', () => {
    const B = celestialDifficulty('HARD').spells.GATEKEEPERS_BURDEN;
    const s = { totalHp: 1e9, totalDamageReduction: 40, totalBlockChance: 30, totalMissChance: 10 };
    const want = (n) => (1e9 * Math.max(0.1, 1 - B.hpPerAdd * n))
      / (boss('HARD') * (1 - (40 * (1 - B.damageReductionPerAdd * n)) / 100) * (1 - 0.4 * Math.max(0, 1 - B.blockChancePerAdd * n)) * (1 + B.damageTakenPerAdd * n));
    for (const n of [0, 1, 3]) expect(celestialHolderSwings(s, 85, 'HARD', n)).toBeCloseTo(want(n), 6);
    // the caps: 95 % avoidance and 95 % DR leave a twentieth each
    expect(celestialHolderSwings({ totalHp: boss('HARD'), totalBlockChance: 200, totalDamageReduction: 0 }, 85, 'HARD', 0)).toBeCloseTo(20, 6);
    expect(celestialHolderSwings({ totalHp: boss('HARD'), totalDamageReduction: 99 }, 85, 'HARD', 0)).toBeCloseTo(20, 6);
    expect(celestialHolderSwings({}, 85, 'HARD', 0)).toBe(0);
  });

  it('the largest count in the bounds the holder survives 20 swings at: NORMAL 1 to 3, HARD 2 to 4', () => {
    expect(CELESTIAL_TACTICS.CELESTIAL_AUTO_HOLD_BOUNDS).toEqual({ NORMAL: { min: 1, max: 3 }, HARD: { min: 2, max: 4 } });
    expect(CELESTIAL_TACTICS.CELESTIAL_AUTO_HOLD_MIN_SWINGS).toBe(20);
    for (const [d, min, max] of [['NORMAL', 1, 3], ['HARD', 2, 4]]) {
      expect(celestialAutoHoldCount({ totalHp: 1 }, 85, d), `${d} weakest`).toBe(min);
      expect(celestialAutoHoldCount({ totalHp: 1e15 }, 85, d), `${d} strongest`).toBe(max);
      for (let n = min + 1; n <= max; n++) {
        expect(celestialAutoHoldCount({ totalHp: hpFor(d, 20.01, n) }, 85, d), `${d} just enough for ${n}`).toBe(n);
        expect(celestialAutoHoldCount({ totalHp: hpFor(d, 19.99, n) }, 85, d), `${d} just short of ${n}`).toBe(n - 1);
      }
    }
    expect(celestialAutoHoldCount({ totalHp: 1e15 }, 85, 'MYTHIC')).toBeNull();
  });

  it('the holder is the member itself, or a Necromancer\'s demon with Bastion weighted by its uptime', () => {
    const player = { maxHp: 1000, damageReduction: 12, blockChance: 30, missChance: 5 };
    expect(celestialHolderBody({ class: 'WARRIOR' }, player, null)).toEqual({ totalHp: 1000, totalDamageReduction: 12, totalBlockChance: 30, totalMissChance: 5 });
    // a Necromancer without a summon is judged on its own sheet
    expect(celestialHolderBody({ class: 'NECROMANCER' }, player, null).totalHp).toBe(1000);
    const demon = { maxHp: 9000, dominion: { blockChance: 8, damageReduction: 8 } };
    const bastion = { spell: { cooldownMs: 15000, durationMs: 10000, minionBastion: { damageReduction: 20, blockChance: 15 } } };
    const body = celestialHolderBody({ class: 'NECROMANCER' }, player, demon, [{ spell: {} }, bastion]);
    expect(body).toMatchObject({ totalHp: 9000, totalMissChance: 0 });
    expect(body.totalDamageReduction).toBeCloseTo(8 + (20 * 10) / 15, 9);
    expect(body.totalBlockChance).toBeCloseTo(8 + (15 * 10) / 15, 9);
    expect(celestialHolderBody({ class: 'NECROMANCER' }, player, { maxHp: 9000 }, [])).toEqual({ totalHp: 9000, totalDamageReduction: 0, totalBlockChance: 0, totalMissChance: 0 });
    // another class's minion does not hold
    expect(celestialHolderBody({ class: 'MYSTIC' }, player, demon).totalHp).toBe(1000);
  });

  it('a fight on "auto" is the fight with that count typed in, picked from the tank of the party', () => {
    const frail = tank({ totalHp: hpFor('HARD', 19, 3) });
    const sturdy = tank({ totalHp: hpFor('HARD', 500, 4) });
    for (const [t, count] of [[frail, 2], [sturdy, 4]]) {
      const party = [fighter({ totalAttack: 1000 }), t];
      const auto = simulateCelestial({ difficulty: 'HARD', party, tactics: { focus: 'HOLD', holdCount: 'auto' }, rng: laneRng(9), log: true });
      const typed = simulateCelestial({ difficulty: 'HARD', party, tactics: { focus: 'HOLD', holdCount: count }, rng: laneRng(9), log: true });
      expect(auto, `count ${count}`).toEqual(typed);
    }
    // (and the count matters: the sturdy party holding 2 fights another fight)
    const at = (holdCount) => simulateCelestial({ difficulty: 'HARD', party: [fighter({ totalAttack: 1000 }), sturdy], tactics: { focus: 'HOLD', holdCount }, rng: laneRng(9), log: true }).log;
    expect(at(2)).not.toEqual(at('auto'));
    // the tank decides, not the damage dealer
    const swapped = simulateCelestial({ difficulty: 'HARD', party: [sturdy, fighter({ totalAttack: 1000 })], tankIndex: 0, tactics: { focus: 'HOLD', holdCount: 'auto' }, rng: laneRng(9) });
    expect(swapped).toEqual(simulateCelestial({ difficulty: 'HARD', party: [sturdy, fighter({ totalAttack: 1000 })], tankIndex: 0, tactics: { focus: 'HOLD', holdCount: 4 }, rng: laneRng(9) }));
  });
});