// Hell Crusade replay check: runs simulateCrusade with the outcomes a server log shows (crits, double
// hits, blinds, stuns, avoids, a minion's crits and blocks) and compares every logged row with the
// engine's: same tick, type and player, then damage, boss HP, player HP and minion HP. The server runs a
// solo Crusade (`POST /crusade/solo`); its rules are the client's own, ported in crusade.js
// (Game/combat-pve.md §15-§16). Pure; no rng of its own (a roll the log does not show resolves to "no").
import { simulateCrusade, crusadeBossEntity } from './crusade.js';
import { standIn } from './celestialReplay.js';
import { CRUSADE_DIFFICULTIES, CRUSADE_HELL_BOSSES } from '../../game/pveContent.js';

const NO = 0.999999;

/** The Crusade result of a response (`{result: {bossResults}}`), or the result itself; null when neither. */
export const crusadeResultOf = (x) => {
  const r = x?.result?.bossResults ? x.result : x;
  return Array.isArray(r?.bossResults) ? r : null;
};

/** Every logged row of the run, boss by boss, each stamped with its `bossIndex`. */
export const crusadeRows = (result) => result.bossResults.flatMap((b, k) => (b.ticks ?? []).map((t) => ({ ...t, bossIndex: b.bossIndex ?? k })));

/**
 * The members' seats: a slot the client pads has max HP 0. A party's result (`GET /crusade/<id>`) has no
 * `playerMaxHps` (server logs 2026-11-24): there the seats are read from the first row's HP tuple.
 */
export const crusadeSeats = (result) => (result.playerMaxHps ?? result.bossResults?.find((b) => b.ticks?.length)?.ticks[0].playerHpsAfter ?? [])
  .map((hp, i) => (hp > 0 ? i : -1)).filter((i) => i >= 0);

/** Rows whose `damage` came off the boss (a heal row's `damage` is the heal). */
const BOSS_DAMAGE = new Set(['player_attack', 'player_crit', 'minion_hit', 'minion_crit', 'minion_thorns', 'thorns_reflect', 'spell_damage', 'spell_dot_tick', 'spell_debuff_tick']);

/**
 * A boss's max HP as its first row shows it: the HP on a row that takes none off (a summon, a cast), or the
 * HP before the first hit. Null when the first row is the killing blow: the boss's HP stops at 0, so the
 * row only says the max HP was at most its damage.
 */
export function loggedBossMaxHp(ticks) {
  const first = ticks?.[0];
  if (!first || typeof first.bossHpAfter !== 'number') return null;
  if (!BOSS_DAMAGE.has(first.type)) return first.bossHpAfter;
  return first.bossHpAfter > 0 ? first.bossHpAfter + (first.damage ?? 0) : null;
}

/**
 * The difficulty whose bosses have the logged max HP (the response does not name it), or null. A boss
 * killed by the first row fits any difficulty whose boss that blow could kill.
 * @param {Object} result
 * @param {{playerCount?: number, mythicPlus?: number}} [o]
 */
export function crusadeDifficultyOf(result, { playerCount = 1, mythicPlus = 0 } = {}) {
  const fits = (d) => result.bossResults.every((b, k) => {
    const boss = CRUSADE_HELL_BOSSES[b.bossIndex ?? k];
    if (!boss || !b.ticks?.length) return true;
    const max = crusadeBossEntity(boss, playerCount, d, d === 'MYTHIC' ? mythicPlus : 0).maxHp;
    const seen = loggedBossMaxHp(b.ticks);
    return seen == null ? (b.ticks[0].damage ?? 0) >= max : seen === max;
  });
  const hits = result.bossResults.some((b) => b.ticks?.length) ? CRUSADE_DIFFICULTIES.filter(fits) : [];
  return hits.length === 1 ? hits[0] : null;
}
/**
 * A lane rng that answers each draw from the log's rows at the engine's current tick, plus the `onTick`
 * that tells it the tick. Lanes are crusade.js's: `p<i>` (crit, double, blind, paralyze, daze),
 * `p<i>:minion` (its crit; `reap`), `boss` (avoid, minion-block, bash). The root stream (the spell pass and
 * the DoT tick) answers "crit" on a tick where the log has a spell crit (`seat`: only that seat's spell
 * crits and the DoT's, for a one-seat check).
 */
export function crusadeLogRng(result, { seat = null } = {}) {
  const at = new Map();
  for (const t of crusadeRows(result)) {
    const l = at.get(t.timestamp);
    if (l) l.push(t); else at.set(t.timestamp, [t]);
  }
  let now = 0;
  const has = (pred) => (at.get(now) ?? []).some(pred);
  const when = (pred) => () => (has(pred) ? 0 : NO);
  const withLanes = (fn, lanes) => {
    fn.lane = (name) => lanes(name) ?? (() => NO);
    return fn;
  };
  // (a fresh function each time: withLanes hangs the lanes on the function it is given)
  const no = () => () => NO;
  const player = (i) => withLanes(no(), (name) => ({
    crit: when((t) => t.playerIndex === i && t.type === 'player_crit'),
    double: when((t) => t.playerIndex === i && t.doubleHit === true),
    blind: when((t) => t.playerIndex === i && t.type === 'boss_blinded'),
    paralyze: when((t) => t.playerIndex === i && t.type === 'boss_paralyzed' && t.stunSource === undefined && t.paralyzeMs === undefined),
    daze: when((t) => t.playerIndex === i && t.type === 'boss_dazed'),
  })[name]);
  const minion = (i) => withLanes(when((t) => t.playerIndex === i && t.type === 'minion_crit'), (name) => (name === 'reap'
    ? when((t) => t.playerIndex === i && t.type === 'boss_paralyzed' && t.stunSource === 'REAP') : undefined));
  const boss = withLanes(no(), (name) => ({
    avoid: when((t) => t.type === 'player_block' || t.type === 'player_miss'),
    'minion-block': when((t) => t.type === 'minion_damaged' && t.minionBlocked === true),
    bash: when((t) => t.type === 'boss_paralyzed' && t.stunSource === 'SHIELD_BASH'),
  })[name]);
  const lanes = new Map();
  const rng = withLanes(when((t) => t.isCrit === true && /^spell_/.test(t.type) && (seat == null || t.playerIndex === seat || t.playerIndex === -1)), (name) => {
    let l = lanes.get(name);
    if (l) return l;
    const m = /^p(\d+)(:minion)?$/.exec(name);
    l = name === 'boss' ? boss : m ? (m[2] ? minion(+m[1]) : player(+m[1])) : withLanes(no(), () => undefined);
    lanes.set(name, l);
    return l;
  });
  return { rng, onTick: (ts) => { now = ts; } };
}

const sameNum = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.01);
const keyOf = (t) => `${t.type}|${t.playerIndex}`;
/** Rows the drop roll decides or that only close a fight. */
const counter = () => ({ checked: 0, failed: 0 });

/**
 * @typedef {Object} CrusadeReplayReport
 * @property {{logged: number, matched: number, missing: number, extra: number}} events
 * @property {{checked: number, failed: number}} damage
 * @property {{checked: number, failed: number}} bossHp
 * @property {{checked: number, failed: number}} hp  each living seat's HP after each row
 * @property {{checked: number, failed: number}} minionHp  each seat's minion HP after each row
 * @property {{checked: number, failed: number}} bosses  per boss: its max HP, its outcome and its duration
 * @property {Array<Object>} mismatches  the first `maxMismatches`
 * @property {{success: boolean, totalDuration: number}} engine
 * @property {{success: boolean, totalDuration: number}} server
 */

/**
 * Replay a logged Hell Crusade through the engine and compare it row by row.
 * @param {Object} response  the response or its `result`
 * @param {{party: Array<Object>, difficulty: 'NORMAL'|'HARD'|'MYTHIC', mythicPlus?: number, maxMismatches?: number}} o
 *   `party`: one Fighter per living seat, in seat order
 * @returns {CrusadeReplayReport}
 */
export function crusadeReplay(response, o) {
  const res = crusadeResultOf(response);
  const { rng, onTick } = crusadeLogRng(res);
  const sim = simulateCrusade({ party: o.party, difficulty: o.difficulty, mythicPlus: o.mythicPlus ?? 0, rng, onTick, log: true });
  const seats = o.party.length;
  const out = {
    events: { logged: 0, matched: 0, missing: 0, extra: 0 }, damage: counter(), bossHp: counter(), hp: counter(), minionHp: counter(),
    bosses: counter(), mismatches: [],
    engine: { success: sim.success, totalDuration: sim.totalDuration }, server: { success: res.success === true, totalDuration: res.totalDuration },
  };
  const max = o.maxMismatches ?? 40;
  const miss = (m) => { if (out.mismatches.length < max) out.mismatches.push(m); };
  const check = (rec, ok, m) => {
    rec.checked += 1;
    if (ok) return;
    rec.failed += 1;
    miss(m);
  };
  const count = Math.max(res.bossResults.length, sim.bossResults.length);
  for (let b = 0; b < count; b++) {
    const lb = res.bossResults[b];
    const eb = sim.bossResults[b];
    if (!lb || !eb) {
      check(out.bosses, false, { boss: b, kind: 'boss', expected: lb ? 'fought' : 'not reached', actual: eb ? 'fought' : 'not reached' });
      if (lb) out.events.logged += lb.ticks.length;
      continue;
    }
    const logMax = loggedBossMaxHp(lb.ticks);
    if (logMax != null) check(out.bosses, logMax === eb.bossMaxHp, { boss: b, kind: 'bossMaxHp', expected: logMax, actual: eb.bossMaxHp });
    check(out.bosses, lb.success === eb.success, { boss: b, kind: 'outcome', expected: lb.success, actual: eb.success });
    check(out.bosses, lb.totalDuration === eb.totalDuration, { boss: b, kind: 'duration', expected: lb.totalDuration, actual: eb.totalDuration });
    const L = new Map();
    const E = new Map();
    for (const [m, rows] of [[L, lb.ticks], [E, eb.ticks]]) for (const t of rows) {
      const l = m.get(t.timestamp);
      if (l) l.push(t); else m.set(t.timestamp, [t]);
    }
    for (const ts of [...new Set([...L.keys(), ...E.keys()])].sort((x, y) => x - y)) {
      const lr = L.get(ts) ?? [];
      const er = E.get(ts) ?? [];
      const used = new Array(er.length).fill(false);
      for (const t of lr) {
        out.events.logged += 1;
        const j = er.findIndex((e, x) => !used[x] && keyOf(e) === keyOf(t));
        if (j < 0) {
          out.events.missing += 1;
          miss({ boss: b, timestamp: ts, kind: 'missing', type: t.type, playerIndex: t.playerIndex });
          continue;
        }
        used[j] = true;
        out.events.matched += 1;
        const e = er[j];
        const at = { boss: b, timestamp: ts, type: t.type, playerIndex: t.playerIndex };
        // a spell crit is known only from its own row: the engine was told to crit, so it is compared too
        check(out.damage, t.damage === e.damage, { ...at, kind: 'damage', expected: t.damage, actual: e.damage });
        check(out.bossHp, t.bossHpAfter === e.bossHpAfter, { ...at, kind: 'bossHp', expected: t.bossHpAfter, actual: e.bossHpAfter });
        for (let i = 0; i < seats; i++) {
          check(out.hp, sameNum(t.playerHpsAfter?.[i], e.playerHpsAfter?.[i]), { ...at, kind: `hp[${i}]`, expected: t.playerHpsAfter?.[i], actual: e.playerHpsAfter?.[i] });
          if (Array.isArray(t.playerMinionHps)) {
            check(out.minionHp, sameNum(t.playerMinionHps[i], e.playerMinionHps?.[i] ?? 0), { ...at, kind: `minionHp[${i}]`, expected: t.playerMinionHps[i], actual: e.playerMinionHps?.[i] ?? 0 });
          }
        }
      }
      er.forEach((e, x) => {
        if (used[x]) return;
        out.events.extra += 1;
        miss({ boss: b, timestamp: ts, kind: 'extra', type: e.type, playerIndex: e.playerIndex });
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// One member's rows of a party run (the Verify tab): the rest of the party is not known
// ---------------------------------------------------------------------------------------------

/** Rows a seat's own turn writes (spell pass, regen, swing, minion): their boss HP is the HP at that point of the tick. */
const SEAT_TURN = new Set(['player_attack', 'player_crit', 'player_regen', 'minion_hit', 'minion_crit', 'boss_blinded', 'boss_silenced', 'boss_feared', 'boss_staggered', 'boss_dazed']);
const isSeatTurn = (t) => SEAT_TURN.has(t.type) || (/^spell_/.test(t.type) && t.playerIndex >= 0)
  || (t.type === 'boss_paralyzed' && t.stunSource !== 'SHIELD_BASH');
/** The boss's swing as a row shows it: a hit (or its avoid, or the minion taking it) or a swing lost to a status. */
const BOSS_HIT = new Set(['boss_attack', 'player_death', 'player_block', 'player_miss', 'minion_damaged']);
const BOSS_LOST = new Set(['boss_paralyze', 'boss_fear', 'boss_blind']);
/** Rows about a seat that the boss's statuses decide, and every member sets those: not compared. */
const NOT_OWN = new Set(['boss_paralyzed', 'boss_blinded', 'boss_dazed', 'boss_silenced', 'boss_feared', 'boss_staggered', 'boss_paralyze', 'boss_fear', 'boss_blind']);

/**
 * @typedef {Object} CrusadeMemberReport
 * @property {{logged: number, matched: number, missing: number, extra: number}} events  the member's rows
 * @property {{checked: number, failed: number}} damage
 * @property {{checked: number, failed: number}} hp  the member's HP after each of its rows
 * @property {{checked: number, failed: number}} minionHp  its minion's HP after each of its rows
 * @property {boolean} sharedDots  another member casts DoTs too: this member's DoT rows are left out
 * @property {Array<Object>} mismatches  the first `maxMismatches`
 */

/**
 * Check one member's rows of a logged party Hell Crusade: the engine runs that member's build beside
 * stand-ins, with the rolls the log shows, and takes what the others decide from the log: the boss's HP
 * before the member's turn and after each tick, whom the boss swings at and when, a swing it loses to a
 * status, the others' deaths and each boss's opening summon window. Compared: that the member's rows come
 * at the same ticks, their damage, the member's HP and its minion's HP.
 * Rules: Game/combat-pve.md §24. No party log has checked this yet (simulation.md, Replay checks).
 * @param {Object} response  the response or its `result`
 * @param {{fighter: Object, index: number, difficulty: 'NORMAL'|'HARD'|'MYTHIC', mythicPlus?: number, maxMismatches?: number}} o
 * @returns {CrusadeMemberReport}
 */
export function crusadeMemberCheck(response, o) {
  const res = crusadeResultOf(response);
  const me = o.index;
  const size = Math.max(me + 1, crusadeSeats(res).length);
  const all = crusadeRows(res);
  // per boss: a boss's last tick and the next boss's opening rows share a timestamp
  const byBoss = res.bossResults.map((b) => {
    const m = new Map();
    for (const t of b.ticks ?? []) {
      const l = m.get(t.timestamp);
      if (l) l.push(t); else m.set(t.timestamp, [t]);
    }
    return m;
  });
  let cur = 0;
  const rowsOf = (ts) => byBoss[cur]?.get(ts);
  // each boss's opening window: its summon rows name the moment the window ends
  const windows = res.bossResults.map((b) => {
    const first = b.ticks?.[0]?.timestamp;
    return Math.max(0, ...(b.ticks ?? []).filter((t) => t.type === 'minion_summoned' && t.timestamp === first && typeof t.summonReadyMs === 'number').map((t) => t.summonReadyMs - first));
  });
  const { rng, onTick } = crusadeLogRng(res, { seat: me });
  const party = Array.from({ length: size }, (_, i) => (i === me ? o.fighter : standIn(o.fighter.level)));
  const sim = simulateCrusade({
    party, difficulty: o.difficulty, mythicPlus: o.mythicPlus ?? 0, rng, onTick, log: true,
    stackSigils: party.map((_, i) => i === me),
    hooks: {
      openingWindowMs: (b, own) => {
        cur = b;
        return res.bossResults[b]?.ticks?.length ? windows[b] : own;
      },
      beforeSeat: (ts, i, boss) => {
        if (i !== me) return;
        const before = (rowsOf(ts) ?? []).filter((t) => t.playerIndex >= 0 && t.playerIndex < me && isSeatTurn(t)).at(-1);
        if (before && typeof before.bossHpAfter === 'number' && before.bossHpAfter < boss.hp) boss.hp = before.bossHpAfter;
      },
      bossSwing: (ts) => {
        const rows = rowsOf(ts) ?? [];
        const lost = rows.find((t) => BOSS_LOST.has(t.type));
        if (lost) return { target: lost.playerIndex, status: lost.type };
        const hit = rows.find((t) => BOSS_HIT.has(t.type));
        return hit ? { target: hit.playerIndex, status: null } : null;
      },
      afterTick: (ts, boss, s) => {
        const rows = rowsOf(ts);
        if (!rows) return;
        boss.hp = rows.at(-1).bossHpAfter;
        for (const t of rows) {
          if (t.type !== 'player_death' || !s.alive[t.playerIndex]) continue;
          s.hps[t.playerIndex] = 0;
          s.alive[t.playerIndex] = false;
        }
      },
    },
  });

  // one DoT instance per type sits on the boss for the whole party: with another caster, this member's
  // stacks and ticks are not its own
  const sharedDots = all.some((t) => t.playerIndex !== me && t.playerIndex >= 0 && /^spell_debuff_(applied|stack)$/.test(t.type));
  const own = (t) => t.playerIndex === me && !NOT_OWN.has(t.type) && !(sharedDots && /^spell_debuff_/.test(t.type));
  const out = {
    events: { logged: 0, matched: 0, missing: 0, extra: 0 }, damage: counter(), hp: counter(), minionHp: counter(), sharedDots, mismatches: [],
  };
  const max = o.maxMismatches ?? 40;
  const miss = (m) => { if (out.mismatches.length < max) out.mismatches.push(m); };
  const check = (rec, ok, m) => {
    rec.checked += 1;
    if (ok) return;
    rec.failed += 1;
    miss(m);
  };
  const count = Math.max(res.bossResults.length, sim.bossResults.length);
  for (let b = 0; b < count; b++) {
    const L = new Map();
    const E = new Map();
    for (const [m, rows] of [[L, res.bossResults[b]?.ticks ?? []], [E, sim.bossResults[b]?.ticks ?? []]]) for (const t of rows) {
      if (!own(t)) continue;
      const l = m.get(t.timestamp);
      if (l) l.push(t); else m.set(t.timestamp, [t]);
    }
    for (const ts of [...new Set([...L.keys(), ...E.keys()])].sort((x, y) => x - y)) {
      const lr = L.get(ts) ?? [];
      const er = E.get(ts) ?? [];
      const used = new Array(er.length).fill(false);
      for (const t of lr) {
        out.events.logged += 1;
        const j = er.findIndex((e, x) => !used[x] && e.type === t.type);
        if (j < 0) {
          out.events.missing += 1;
          miss({ boss: b, timestamp: ts, kind: 'missing', type: t.type });
          continue;
        }
        used[j] = true;
        out.events.matched += 1;
        const e = er[j];
        const at = { boss: b, timestamp: ts, type: t.type };
        check(out.damage, t.damage === e.damage, { ...at, kind: 'damage', expected: t.damage, actual: e.damage });
        if (Array.isArray(t.playerHpsAfter)) {
          check(out.hp, sameNum(t.playerHpsAfter[me], e.playerHpsAfter?.[me]), { ...at, kind: 'hp', expected: t.playerHpsAfter[me], actual: e.playerHpsAfter?.[me] });
        }
        if (Array.isArray(t.playerMinionHps) && (res.playerMinionMaxes?.[me] ?? 1) > 0) {
          check(out.minionHp, sameNum(t.playerMinionHps[me], e.playerMinionHps?.[me] ?? 0), { ...at, kind: 'minionHp', expected: t.playerMinionHps[me], actual: e.playerMinionHps?.[me] ?? 0 });
        }
      }
      er.forEach((e, x) => {
        if (used[x]) return;
        out.events.extra += 1;
        miss({ boss: b, timestamp: ts, kind: 'extra', type: e.type });
      });
    }
  }
  return out;
}
