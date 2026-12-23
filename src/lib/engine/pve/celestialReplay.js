// Celestial replay check: drives simulateCelestial with the outcomes a server log reveals (crits,
// double hits, blinds, paralyses, avoids, each add's first-swing phase) and compares every logged
// event with the engine's: same timestamp, type, player and add, then damage, HP, boss and add HP,
// Block Fury, the stack counters, Chrono Flux and the Burden count. Rules: Game/combat-pve.md §20.
// Pure; no rng (a roll the log does not cover resolves to "no").
import { simulateCelestial } from './celestial.js';

const SWING_TYPES = new Set(['player_attack', 'player_crit', 'player_attack_add', 'player_crit_add']);
const ENEMY_HIT_TYPES = new Set(['add_attack', 'add_block', 'player_death', 'minion_damaged']);

/** The `celestialResult` of a fight-start response, a fixture, or the result itself. */
export const celestialResultOf = (x) => x?.celestialResult ?? x;

/**
 * The rolls a log reveals, in the shape of celestialRolls. Every query names the tick, so an engine
 * that swings on a tick the server did not gets "no" (and the comparison reports the stray event).
 * @param {Object} celestialResult
 */
export function celestialLogRolls(celestialResult) {
  const at = new Map();
  for (const t of celestialResult.ticks) {
    const k = `${t.timestamp}|${t.playerIndex}`;
    let list = at.get(k);
    if (!list) at.set(k, (list = []));
    list.push(t);
  }
  const firstSwing = new Map();
  const spawnAt = new Map();
  for (const t of celestialResult.ticks) {
    if (t.type === 'add_spawn') spawnAt.set(t.addId, t.timestamp);
    else if (ENEMY_HIT_TYPES.has(t.type) && t.addId > 0 && !firstSwing.has(t.addId)) firstSwing.set(t.addId, t.timestamp);
  }
  const rows = (p, ts) => at.get(`${ts}|${p}`) ?? [];
  return {
    crit: (p, _pct, ts) => rows(p, ts).some((t) => SWING_TYPES.has(t.type) && !t.doubleHit && t.isCrit === true),
    double: (p, _pct, ts) => rows(p, ts).some((t) => t.doubleHit === true),
    blind: (p, _pct, ts) => rows(p, ts).some((t) => t.type === 'boss_blinded'),
    paralyze: (p, _pct, ts) => rows(p, ts).some((t) => t.type === 'boss_paralyzed'),
    // a swing the engine aims at a member with no living demon, where the log shows that member's demon
    // blocking it (a stand-in in a one-seat check): 'minion', so the engine pays the demon's Block Fury
    avoid: (p, _pct, ts, addId) => (rows(p, ts).some((t) => (addId > 0
      ? t.type === 'add_block' && t.addId === addId
      : (t.type === 'player_block' || t.type === 'player_miss') && t.addId === -1))
      || (rows(p, ts).some((t) => t.type === 'minion_damaged' && t.minionBlocked === true && t.addId === addId) ? 'minion' : false)),
    addPhase: (addId, ts) => (firstSwing.has(addId) && spawnAt.has(addId) ? firstSwing.get(addId) - spawnAt.get(addId) : 1000),
    minionBlock: (p, _pct, ts, addId) => rows(p, ts).some((t) => t.type === 'minion_damaged' && t.minionBlocked === true && t.addId === addId),
    minionCrit: (p, _pct, ts) => rows(p, ts).some((t) => t.type === 'minion_crit'),
  };
}

const keyOf = (t) => `${t.type}|${t.playerIndex}|${t.addId}`;
const HP_EPS = 0.01;
/** Per-player stack arrays (2.9.2); a row that has them is compared on them instead of the scalars. */
const STACK_ARRAYS = [['playerBulwarkStacks', 'bulwarkStacks'], ['playerSunderStacks', 'sunderStacks']];
const sameNum = (a, b) => (a === b) || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < HP_EPS);

/** The compared fields of a matched event pair, with how each is compared. */
const FIELDS = [
  ['damage', (a, b) => a === b],
  ['bossHpAfter', (a, b) => a === b],
  ['addHpAfter', (a, b) => a === b],
  ['blockFuryStacks', (a, b) => a === b],
  ['bulwarkStacks', (a, b) => a === b],
  ['sunderStacks', (a, b) => a === b],
  ['burdenStacks', (a, b) => a === b],
  ['damagePerTick', (a, b) => a === b],
  ['debuffStacks', (a, b) => a === b],
];

/**
 * @typedef {Object} CelestialReplayReport
 * @property {{logged: number, matched: number, missing: number, extra: number}} events
 * @property {Object<string, {checked: number, failed: number}>} fields  damage, hp, bossHpAfter, ...
 * @property {number} ticksChecked  logged events whose every compared field matched
 * @property {Array<Object>} mismatches  first `maxMismatches`
 * @property {{won: boolean, timeMs: number}} engine
 * @property {{won: boolean, timeMs: number}} server
 */

/**
 * Replay a logged Celestial fight through the engine and compare it event by event.
 * @param {Object} fight  the fixture / response (`celestialResult` inside, or the result itself)
 * @param {Object} o
 * @param {Array<Object>} o.party  Fighters in party order
 * @param {'NORMAL'|'HARD'} o.difficulty
 * @param {Object} [o.tactics]
 * @param {Object} [o.rules]  simulateCelestial's (a 2.7.3 log needs {missRows: false})
 * @param {number} [o.stackPlayerIndex]
 * @param {Array<boolean|null>} [o.stackSigils]  per-slot stack sigils (simulateCelestial)
 * @param {Array<{timestamp: number, reason: string}>} [o.resync]  listed unexplained ticks: after each,
 *   the engine's player HP is reset to the logged value so one known miss does not cascade
 * @param {number} [o.maxMismatches=40]
 * @returns {CelestialReplayReport}
 */
export function celestialReplay(fight, o) {
  const cr = celestialResultOf(fight);
  const resyncAt = new Map((o.resync ?? []).map((r) => [r.timestamp, r]));
  const lastRowAt = new Map();
  for (const t of cr.ticks) lastRowAt.set(t.timestamp, t);
  const sim = simulateCelestial({
    party: o.party,
    difficulty: o.difficulty,
    level: cr.highestLevel,
    tankIndex: cr.tankIndex,
    stackPlayerIndex: o.stackPlayerIndex,
    stackSigils: o.stackSigils,
    tactics: o.tactics,
    rules: o.rules,
    rolls: celestialLogRolls(cr),
    log: true,
    afterTick: (ts, state) => {
      if (!resyncAt.has(ts)) return;
      const row = lastRowAt.get(ts);
      state.members.forEach((m, i) => { m.hp = row.playerHpsAfter[i]; });
    },
  });
  return compareCelestialLogs(cr.ticks, sim.log, {
    maxMismatches: o.maxMismatches ?? 40,
    engine: { won: sim.won, timeMs: sim.timeMs },
    server: { won: cr.success === true, timeMs: cr.totalDuration },
  });
}

/** Group rows by timestamp, keeping order. */
function byTimestamp(rows) {
  const m = new Map();
  for (const t of rows) {
    let list = m.get(t.timestamp);
    if (!list) m.set(t.timestamp, (list = []));
    list.push(t);
  }
  return m;
}

/**
 * Event-by-event comparison of a server log and an engine log (both in the server's tick shape).
 * Within a timestamp the rows are paired in order by (type, player, add); unpaired rows count as
 * missing (logged, not produced) or extra (produced, not logged).
 */
export function compareCelestialLogs(logRows, engineRows, { maxMismatches = 40, engine, server } = {}) {
  const L = byTimestamp(logRows);
  const E = byTimestamp(engineRows);
  const fields = { hp: { checked: 0, failed: 0 }, chronoFlux: { checked: 0, failed: 0 } };
  for (const [f] of STACK_ARRAYS) fields[f] = { checked: 0, failed: 0 };
  for (const [f] of FIELDS) fields[f] = { checked: 0, failed: 0 };
  const events = { logged: logRows.length, matched: 0, missing: 0, extra: 0 };
  const mismatches = [];
  let ticksChecked = 0;
  const miss = (m) => { if (mismatches.length < maxMismatches) mismatches.push(m); };
  const stamps = [...new Set([...L.keys(), ...E.keys()])].sort((a, b) => a - b);
  for (const ts of stamps) {
    const lr = L.get(ts) ?? [];
    const er = [...(E.get(ts) ?? [])];
    const used = new Array(er.length).fill(false);
    let from = 0;
    for (const t of lr) {
      const k = keyOf(t);
      let j = -1;
      for (let x = from; x < er.length; x++) if (!used[x] && keyOf(er[x]) === k) { j = x; break; }
      if (j < 0) {
        events.missing += 1;
        miss({ timestamp: ts, kind: 'missing', type: t.type, playerIndex: t.playerIndex, addId: t.addId });
        continue;
      }
      used[j] = true;
      from = j + 1;
      events.matched += 1;
      const e = er[j];
      let ok = true;
      const skip = new Set(STACK_ARRAYS.filter(([arr]) => Array.isArray(t[arr])).map(([, scalar]) => scalar));
      for (const [f, eq] of FIELDS) {
        if (!(f in t) || skip.has(f)) continue;
        fields[f].checked += 1;
        if (!eq(t[f], e[f])) {
          fields[f].failed += 1;
          ok = false;
          miss({ timestamp: ts, kind: f, type: t.type, playerIndex: t.playerIndex, addId: t.addId, expected: t[f], actual: e[f] });
        }
      }
      // a slot the engine does not have (the client pads its tuples) counts as 0 stacks
      const arrays = [['playerHpsAfter', fields.hp, null], ['chronoFlux', fields.chronoFlux, null],
        ...STACK_ARRAYS.map(([f]) => [f, fields[f], 0])];
      for (const [f, rec, pad] of arrays) {
        if (!Array.isArray(t[f])) continue;
        t[f].forEach((v, i) => {
          rec.checked += 1;
          const got = e[f]?.[i] ?? pad;
          if (!sameNum(v, got)) {
            rec.failed += 1;
            ok = false;
            miss({ timestamp: ts, kind: `${f}[${i}]`, type: t.type, playerIndex: t.playerIndex, addId: t.addId, expected: v, actual: got });
          }
        });
      }
      if (ok) ticksChecked += 1;
    }
    er.forEach((e, x) => {
      if (used[x]) return;
      events.extra += 1;
      miss({ timestamp: ts, kind: 'extra', type: e.type, playerIndex: e.playerIndex, addId: e.addId });
    });
  }
  return { events, fields, ticksChecked, mismatches, engine, server };
}

// ---------------------------------------------------------------------------------------------
// One member's rows (the Verify tab): the rest of the party is not known
// ---------------------------------------------------------------------------------------------

/** A stand-in for a member whose build is unknown: it cannot die and does nothing that is compared. */
export const standIn = (level) => ({
  stats: {
    totalHp: 1e15, totalAttack: 1, totalAttackSpeed: 0.1, totalDoubleHit: 0, totalCritChance: 0, totalCritDamage: 1.5,
    totalLifesteal: 0, totalHpRegen: 0, totalDamageReduction: 0, totalBlockChance: 50, totalMissChance: 0,
    totalBlindChance: 0, totalParalyzeChance: 0, totalPenetration: 0, totalPvpAttack: 0, totalPvpDefense: 0,
  },
  class: 'WARRIOR', spec: 'WARRIOR_TANK', level, sigils: [],
});

/** Rows about a member that another member's unknown actions decide (stuns, blinds, kills), so not compared. */
const NOT_OWN = new Set([
  'boss_paralyze', 'boss_blind', 'add_paralyze', 'boss_paralyzed', 'add_paralyzed', 'boss_blinded', 'boss_dazed',
  'add_dazed', 'add_death', 'boss_death', 'player_death',
]);
const isSpellCrit = (t) => t.isCrit === true && /^spell_/.test(t.type);

/**
 * @typedef {Object} CelestialMemberReport
 * @property {{logged: number, matched: number, missing: number, extra: number}} events  the member's rows
 * @property {{checked: number, failed: number}} damage
 * @property {{checked: number, failed: number}} hp  the member's own HP after each of its rows
 * @property {number} spellCrits  the member's spell and DoT crits: the log shows them only afterwards, so
 *   their damage is not compared and the member's HP is taken from the log at those ticks
 * @property {Array<Object>} mismatches
 * @property {boolean} skipped  a party whose clock the engine cannot rebuild (see `reason`)
 */

/**
 * Check one member's rows of a logged Celestial fight: the engine runs that member's build beside
 * stand-ins, with the rolls the log reveals, and after every tick takes what the others decided from the
 * log (boss HP, add HP and deaths, a partner's death). Compared: that the member's rows come at the same
 * ticks, their damage, and the member's HP.
 * @param {Object} fight  the response (`celestialResult` inside) or the result itself
 * @param {{fighter: Object, index: number, difficulty: 'NORMAL'|'HARD', tactics?: Object, maxMismatches?: number}} o
 * @returns {CelestialMemberReport}
 */
export function celestialMemberCheck(fight, o) {
  const cr = celestialResultOf(fight);
  const me = o.index;
  const size = Math.max(me + 1, Array.isArray(cr.playerMaxHps) ? cr.playerMaxHps.length : 1);
  const empty = { events: { logged: 0, matched: 0, missing: 0, extra: 0 }, damage: { checked: 0, failed: 0 }, hp: { checked: 0, failed: 0 }, spellCrits: 0, mismatches: [] };
  // another member's summon delays the whole fight, and a stand-in has none: the window is taken from the
  // log's opening summon rows (an engine fight carries it on the result)
  const mine = (cr.playerMinionMaxes?.[me] ?? 0) > 0;
  const window = mine ? undefined
    : Math.max(cr.summonWindowMs ?? 0, ...cr.ticks.filter((t) => t.type === 'minion_summoned' && t.timestamp === 0).map((t) => t.summonReadyMs ?? 0));

  const lastRowAt = new Map();
  const rowsAt = new Map();
  const deathAt = new Map();
  // an add's HP and death as the log's rows give them, in order
  const takeAdds = (rows, state) => {
    for (const t of rows) {
      if (!(t.addId > 0)) continue;
      const a = state.adds.find((x) => x.id === t.addId);
      if (!a) continue;
      if (t.type === 'add_death') state.killAdd(a, -1);
      else if (typeof t.addHpAfter === 'number' && t.addHpAfter > 0) a.hp = t.addHpAfter;
    }
  };
  const critTicks = new Set();
  const push = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  for (const t of cr.ticks) {
    lastRowAt.set(t.timestamp, t);
    push(rowsAt, t.timestamp, t);
    if (t.type === 'player_death' && t.playerIndex !== me) deathAt.set(t.playerIndex, t.timestamp);
    if (t.playerIndex === me && isSpellCrit(t)) critTicks.add(t.timestamp);
  }
  const party = Array.from({ length: size }, (_, i) => (i === me ? o.fighter : standIn(cr.highestLevel)));
  const sim = simulateCelestial({
    party, difficulty: o.difficulty, level: cr.highestLevel, tankIndex: cr.tankIndex, tactics: o.tactics,
    stackSigils: party.map((_, i) => i === me), rolls: celestialLogRolls(cr), log: true,
    // the name of this member's dodge follows the log: a 2.7.3 log calls it player_block (rules.missRows)
    rules: { missRows: !cr.ticks.some((t) => t.type === 'player_block' && t.playerIndex === me) },
    ...(window > 0 ? { summonWindowMs: window } : {}),
    // members act in party order, so what the ones before this member did to the adds and the boss this
    // tick is taken from the log before its own turn; everything else after the tick
    beforeMember: (ts, i, state) => {
      if (i !== me) {
        // another member's DoT stacks onto this member's instance (one per debuff type on the boss): the
        // stack is taken from that member's logged row, whose damagePerTick is the instance's new total
        for (const t of rowsAt.get(ts) ?? []) {
          if (t.playerIndex !== i || t.type !== 'spell_debuff_stack' || !(t.damagePerTick > 0)) continue;
          const inst = state.members[me].debuffs.find((d) => d.stackDamages?.length > 0 && d.maxStacks === t.debuffMaxStacks
            && (d.stacks === t.debuffStacks - 1 || (d.stacks === d.maxStacks && t.debuffStacks === d.maxStacks)));
          if (!inst) continue;
          const sum = inst.stackDamages.reduce((a, b) => a + b, 0);
          const full = inst.stacks >= inst.maxStacks;
          const dpt = t.damagePerTick - sum + (full ? inst.stackDamages[0] : 0);
          if (!(dpt > 0)) continue;
          if (full) inst.stackDamages.shift();
          else inst.stacks += 1;
          inst.stackDamages.push(dpt);
        }
        return;
      }
      // only what they did before this member's turn: the rows ahead of its first row of the tick. Their
      // DoT ticks come after every member's turn (step 3), and a DoT tick row shows the boss's HP at the end
      // of the tick, so one is never a "before" (server log 2026-12-01: taken as one, it ended a fight a
      // swing early)
      const all = rowsAt.get(ts) ?? [];
      const mine = all.findIndex((t) => t.playerIndex === me);
      const before = (mine < 0 ? all : all.slice(0, mine)).filter((t) => t.playerIndex >= 0 && t.playerIndex < me && t.type !== 'spell_debuff_tick');
      takeAdds(before, state);
      const hp = before.at(-1)?.bossHpAfter;
      if (hp > 0 && state.bossHp > hp) state.bossHp = hp;
    },
    afterTick: (ts, state) => {
      const row = lastRowAt.get(ts);
      if (row) {
        state.bossHp = row.bossHpAfter;
        if (critTicks.has(ts) && !state.members[me].dead) state.members[me].hp = row.playerHpsAfter[me];
      }
      takeAdds(rowsAt.get(ts) ?? [], state);
      for (const [i, at] of deathAt) {
        const m = state.members[i];
        if (at === ts && m && !m.dead) { m.hp = 0; m.dead = true; m.deathMs = ts; }
      }
    },
  });

  // a spell crit's vamp heal is as hidden as the crit: its row is left out on both sides
  // a DoT another member applied first is that member's instance (one per type for the party): this
  // member's stacks join it and its ticks are logged under the other, so its debuff rows are left out
  const foreignDot = !cr.ticks.some((t) => t.playerIndex === me && t.type === 'spell_debuff_applied')
    && cr.ticks.some((t) => t.playerIndex !== me && t.playerIndex >= 0 && t.type === 'spell_debuff_applied');
  const own = (t) => t.playerIndex === me && !NOT_OWN.has(t.type) && !(t.type === 'spell_heal_tick' && critTicks.has(t.timestamp))
    && !(foreignDot && /^spell_debuff_/.test(t.type));
  const L = byTimestamp(cr.ticks.filter(own));
  const E = byTimestamp(sim.log.filter(own));
  const out = { ...empty, events: { ...empty.events }, damage: { checked: 0, failed: 0 }, hp: { checked: 0, failed: 0 }, mismatches: [], skipped: false };
  const max = o.maxMismatches ?? 40;
  const miss = (m) => { if (out.mismatches.length < max) out.mismatches.push(m); };
  const keyOfOwn = (t) => `${t.type}|${t.addId}`;
  for (const ts of [...new Set([...L.keys(), ...E.keys()])].sort((a, b) => a - b)) {
    const lr = L.get(ts) ?? [];
    const er = E.get(ts) ?? [];
    const used = new Array(er.length).fill(false);
    for (const t of lr) {
      out.events.logged += 1;
      const j = er.findIndex((e, x) => !used[x] && keyOfOwn(e) === keyOfOwn(t));
      if (j < 0) {
        out.events.missing += 1;
        miss({ timestamp: ts, kind: 'missing', type: t.type, addId: t.addId });
        continue;
      }
      used[j] = true;
      out.events.matched += 1;
      const e = er[j];
      if (isSpellCrit(t)) out.spellCrits += 1;
      else {
        out.damage.checked += 1;
        if (t.damage !== e.damage) {
          out.damage.failed += 1;
          miss({ timestamp: ts, kind: 'damage', type: t.type, addId: t.addId, expected: t.damage, actual: e.damage });
        }
      }
      if (Array.isArray(t.playerHpsAfter) && !critTicks.has(ts)) {
        out.hp.checked += 1;
        if (!sameNum(t.playerHpsAfter[me], e.playerHpsAfter?.[me])) {
          out.hp.failed += 1;
          miss({ timestamp: ts, kind: 'hp', type: t.type, addId: t.addId, expected: t.playerHpsAfter[me], actual: e.playerHpsAfter?.[me] });
        }
      }
    }
    er.forEach((e, x) => {
      if (used[x]) return;
      out.events.extra += 1;
      miss({ timestamp: ts, kind: 'extra', type: e.type, addId: e.addId });
    });
  }
  return out;
}