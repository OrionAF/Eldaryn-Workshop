// Server-log replay check (rebuild-plan §3, E9): compares an exported `/arena/fight` response with the
// rules of pvp/resolver.js. The server's RNG is not ours, so only what does not depend on it is
// compared exactly: the deterministic skeleton (tick grid, swing times, regen pulses, the opening
// summon window, spell cast lower bounds, the PVP max HP) and the sizes a hit can have. Rules: Game/
// combat-pvp.md §4 (tick loop), §6 (swing), §7 (regen), §8 (spells), §10 (winner), §11 (event model).
//
// Two inputs: the response (`{result}` or the bare `result`) and, optionally, the two fighters the
// fight was between (Fighters or fighterDuelArgs output). Without fighters the same rules run on what
// the log itself shows (an interval is inferred from the swing times; sizes must be self-consistent);
// with them the log is held to the sheet. One fighter may be given alone: its side is held to its sheet,
// the other side is only held to the log itself. A rule whose substantive comparison did not run reports
// `skipped` with the reason, never a pass; a rule that ran only its grid check says so in its note.
// Pure; no rng.
import { ARENA_CONSTANTS } from '../../game/combatPvp.js';
import { mitigate, REGEN_PULSE_MS } from './attack.js';
import { createDuelState } from './reactions.js';
import { fighterDuelArgs, completeDuelStats } from './resolver.js';
import { applyPvpHpBuffPair } from './hpBuff.js';
import { LEGACY_PVP_BALANCE, DEFAULT_PVP_BALANCE, pvpDamageRampMult, pvpLateFightDamageMult, rampDamage } from './balance.js';
import { parseEventType } from './events.js';
import { initSpellRuntimes } from '../core/spells.js';
import { sigilBySpecies } from '../../game/sigils.js';
import { openingSummonWindowMs } from '../core/minions.js';
import { getBuffedMaxHp } from '../core/buffs.js';
import { getEquippedStackDef, STACK_KINDS } from '../core/stacks.js';
import { rollGodstoneMitigate } from '../core/godstones.js';
import { advanceMythicMomentum, foldMythicIntoAttacker, mythicAttack, mythicDefiance, mythicMomentumCritBonus } from '../core/mythicGlyph.js';
import { ceilingFor } from '../core/caps.js';
import { godstoneEffect, mythicGlyphProperty } from '../../game/professions.js';

/** @typedef {import('./events.js').DuelEvent} DuelEvent */
/**
 * @typedef {Object} ReplayMismatch
 * @property {string} rule
 * @property {string} message
 * @property {number} [index]  row index in `ticks`
 * @property {number} [timestamp]
 * @property {*} [expected]
 * @property {*} [actual]
 */
/**
 * @typedef {Object} ReplayRule
 * @property {string} rule
 * @property {'pass'|'fail'|'skipped'} status
 * @property {number} checked  items compared
 * @property {number} failed
 * @property {string} [note]  why a rule was skipped, or what it assumed
 */
/**
 * @typedef {Object} ReplayReport
 * @property {boolean} ok  no rule failed (skipped rules do not fail)
 * @property {ReplayMismatch[]} mismatches  at most MAX_PER_RULE per rule
 * @property {ReplayRule[]} rules
 * @property {number} totalMismatches  count before the per-rule cap
 */

const TICK = ARENA_CONSTANTS.TICK_INTERVAL_MS;
const FIGHT_MS = ARENA_CONSTANTS.FIGHT_DURATION_MS;
export const MAX_PER_RULE = 5;
export const RULES = Object.freeze([
  'shape', 'terminal', 'max-hp', 'opening', 'swing-times', 'regen', 'spell-casts', 'hit-sizes', 'hp-chain',
]);

const SIDES = ['attacker', 'defender'];
const other = (s) => (s === 'attacker' ? 'defender' : 'attacker');
// Row kinds one swing leaves: swinger-named (hit, crit, lost swing) and target-named (avoid, minion).
const SWING_BY_SWINGER = ['hit', 'crit', 'blind', 'paralyze', 'fear'];
const SWING_BY_TARGET = ['miss', 'block', 'minion_damaged'];

// The damage multiplier of a balance config at `elapsedMs` of combat, as the resolver's clock sets it.
const damageMultAt = (balance, elapsedMs) =>
  pvpDamageRampMult(balance.damageRamp, elapsedMs) * pvpLateFightDamageMult(balance.lateFightDamage, elapsedMs);

/**
 * Swing times of a side: one timer step per tick from `base` to `end`. `intervalAt(t)` is the interval at that
 * tick; no swing is due at `cutAt`, the tick a spell ended the fight before its swings.
 */
function modelSwingTimes(intervalAt, base, end, cutAt = null) {
  const out = [];
  let timer = 0;
  for (let t = base + TICK; t <= end && t !== cutAt; t += TICK) {
    timer += TICK;
    const interval = intervalAt(t);
    if (timer >= interval) { timer -= interval; out.push(t); }
  }
  return out;
}

const intervalOf = (attackSpeed) => Math.round(1000 / attackSpeed);

// Whether the swing times of a side without a sheet are those of one attack speed under Defiance: a shorter
// interval while its HP is low. The first swing bounds the plain interval; rounding leaves the short one open by
// a millisecond or so.
function fitsDefiance(actual, hp, maxHp, model) {
  const { value, param } = mythicGlyphProperty('defiance');
  const low = (t) => hp.get(t) > 0 && (hp.get(t) / maxHp) * 100 < param;
  const fastest = intervalOf(ceilingFor('ATTACK_SPEED')); // the ceiling never slows a side that is already past it
  const first = actual[0] - (hp.keys().next().value - TICK);
  return Object.values(value).some((pct) => {
    const boost = 1 + pct / 100;
    for (let plain = Math.max(1, first - TICK + 1); plain <= Math.ceil(first * boost) + 1; plain++) {
      for (let k = Math.round((plain - 0.5) / boost); k <= Math.round((plain + 0.5) / boost); k++) {
        const short = Math.min(plain, Math.max(k, fastest));
        if (sameList(actual, model((t) => (low(t) ? short : plain)))) return true;
      }
    }
    return false;
  });
}

// An attack-speed or regen buff among a side's own spells changes its swing clock or its pulses.
const buffsStat = (spells, stat) => spells.some((c) => {
  const sp = c.spell;
  return sp && (sp.spellType === 'TRANSFORM' || ((sp.spellType === 'BUFF') && (sp.effects ?? []).some((e) => e.stat === stat)));
});

// Max HP % one Bulwark stack gives this side (no glyph changes it); 0 without the sigil.
const bulwarkHpOf = (args) => getEquippedStackDef(args.equipped, STACK_KINDS.BULWARK, args.stackCtx)?.hpPercentPerStack ?? 0;

// Max HP % of a side's own timed buffs, by spell name.
const hpBuffsOf = (spells) => new Map(spells.filter((c) => c.spell?.spellType === 'BUFF')
  .map((c) => [c.name, (c.spell.effects ?? []).reduce((n, e) => n + (e.stat === 'HP_PERCENT' ? e.value : 0), 0)])
  .filter(([, pct]) => pct > 0));

const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Runs every rule on one response.
 * @param {Object} response  `/arena/fight` body: `{result: ArenaPvpResult}` or the result itself
 * @param {{attacker?: Object, defender?: Object}} [fighters]  one, both or neither; Fighters or
 *   fighterDuelArgs output (the sheet the server used, before or after the x8 buff)
 * @returns {ReplayReport}
 */
export function replayCheck(response, fighters = {}) {
  const res = response?.result ?? response;
  const mismatches = [];
  const rules = [];
  let total = 0;

  const run = (rule, fn) => {
    const r = { rule, status: 'pass', checked: 0, failed: 0 };
    rules.push(r);
    const c = {
      skip(note) { r.status = 'skipped'; r.note = note; },
      note(n) { r.note = n; },
      ok() { r.checked++; },
      bad(message, extra = {}) {
        r.checked++;
        r.failed++;
        total++;
        if (r.failed <= MAX_PER_RULE) mismatches.push({ rule, message, ...extra });
      },
    };
    fn(c);
    if (r.failed > 0) r.status = 'fail'; // a mismatch found before a skip still fails
    return r;
  };
  const finish = () => ({ ok: !rules.some((r) => r.status === 'fail'), mismatches, rules, totalMismatches: total });

  // ---- shape: the rest of the rules need a well-formed log ----
  const shape = run('shape', (c) => {
    if (!res || typeof res !== 'object') return c.bad('response has no result object');
    if (!Array.isArray(res.ticks)) c.bad('result.ticks is not an array');
    for (const k of ['totalDuration', 'attackerMaxHp', 'defenderMaxHp', 'attackerHpRemaining', 'defenderHpRemaining']) {
      if (!Number.isFinite(res[k])) c.bad(`result.${k} is not a number`, { actual: res[k] });
      else c.ok();
    }
    if (typeof res.attackerWon !== 'boolean') c.bad('result.attackerWon is not a boolean', { actual: res.attackerWon });
    if (!Array.isArray(res.ticks)) return;
    let prev = -Infinity;
    res.ticks.forEach((e, i) => {
      if (!e || typeof e.type !== 'string' || !Number.isFinite(e.timestamp)
        || !Number.isFinite(e.attackerHpAfter) || !Number.isFinite(e.defenderHpAfter) || !Number.isFinite(e.damage)) {
        return c.bad('row is missing timestamp/type/damage/hp fields', { index: i });
      }
      if (e.timestamp < prev) c.bad('timestamps go backwards', { index: i, timestamp: e.timestamp, expected: `>= ${prev}` });
      else c.ok();
      prev = e.timestamp;
    });
  });
  if (shape.status === 'fail') {
    for (const r of RULES) if (r !== 'shape') rules.push({ rule: r, status: 'skipped', checked: 0, failed: 0, note: 'malformed response' });
    return finish();
  }

  const ticks = /** @type {DuelEvent[]} */ (res.ticks);
  const rowSide = (e) => parseEventType(e.type);

  // ---- the sheet, when the fighters are known ----
  let sheet = null;
  if (fighters?.attacker || fighters?.defender) {
    // A side with no fighter gets a placeholder sheet so the shared duel state can be built; `known` marks
    // the sides every rule may hold to a sheet.
    const placeholder = { stats: completeDuelStats({ totalHp: 1, totalAttack: 1, totalAttackSpeed: 1 }).stats, spells: [], equipped: [], stackCtx: {} };
    const argsOf = (f) => (f ? (f.stackCtx ? f : fighterDuelArgs(f)) : placeholder);
    const a0 = argsOf(fighters.attacker);
    const d0 = argsOf(fighters.defender);
    // the rules run on the pre-2.8.2 flat x8 pool; max-hp also accepts the 2.8.2 level-curve pool
    const [aLegacy, dLegacy] = applyPvpHpBuffPair(a0.stats, d0.stats, undefined, undefined, LEGACY_PVP_BALANCE);
    const [aLive, dLive] = applyPvpHpBuffPair(a0.stats, d0.stats, a0.level, d0.level, DEFAULT_PVP_BALANCE);
    const a = { ...a0, stats: aLegacy };
    const d = { ...d0, stats: dLegacy };
    const s = createDuelState({
      attackerStats: a.stats, defenderStats: d.stats, attackerSummon: a.summon, defenderSummon: d.summon,
      attackerShield: a.shield, defenderShield: d.shield, attackerEquipped: a.equipped, defenderEquipped: d.equipped,
      attackerGlyphCombat: a.glyphCombat, defenderGlyphCombat: d.glyphCombat,
      attackerStackCtx: a.stackCtx, defenderStackCtx: d.stackCtx, attackerSpellRuntimes: null, defenderSpellRuntimes: null,
      rng: () => 0.5,
    });
    const known = { attacker: !!fighters.attacker, defender: !!fighters.defender };
    const spells = { attacker: a.spells ?? [], defender: d.spells ?? [] };
    const stacks = { attacker: s.attackerStack, defender: s.defenderStack };
    sheet = {
      e: { attacker: s.attacker, defender: s.defender },
      known,
      both: known.attacker && known.defender,
      spells,
      stacks,
      bulwarkHp: { attacker: bulwarkHpOf(a), defender: bulwarkHpOf(d) },
      minions: { attacker: s.attackerMinion, defender: s.defenderMinion },
      hasMinions: s.hasMinions,
      window: openingSummonWindowMs([s.attackerMinion, s.defenderMinion]),
      plain: !spells.attacker.length && !spells.defender.length && !s.stacksActive,
      liveMaxHp: { attacker: aLive.totalHp, defender: dLive.totalHp },
      myth: { attacker: s.attackerProcs.myth, defender: s.defenderProcs.myth },
      quicken: { attacker: s.attackerProcs.spells?.quicken ?? null, defender: s.defenderProcs.spells?.quicken ?? null },
    };
  }

  // What the log itself shows: a log with no spell, minion, debuff, thorns or stack rows is a plain duel.
  const evidencePlain = !ticks.some((e) => /spell_|minion|thorns|debuff/.test(e.type)
    || e.attackerBulwarkStacks !== undefined || e.defenderBulwarkStacks !== undefined
    || e.attackerSunderStacks !== undefined || e.defenderSunderStacks !== undefined);

  // debuffs the other side landed on `s`, and whether one of them can slow it
  const debuffsOn = (s) => ticks.filter((e) => e.type === `${other(s)}_spell_debuff_applied`);
  const slowedOn = (s) => debuffsOn(s).some((e) => !(sigilBySpecies(e.spell?.species)?.spell) || sigilBySpecies(e.spell.species).spell.slow);
  const stackRows = ticks.some((e) => e.attackerBulwarkStacks !== undefined || e.defenderBulwarkStacks !== undefined
    || e.attackerSunderStacks !== undefined || e.defenderSunderStacks !== undefined);
  // Wound or a Siegebreaker mark can shrink `s`'s regen pulses
  const regenReducible = (s) => debuffsOn(s).length > 0
    || (sheet?.known[other(s)] ? sheet.stacks[other(s)].active : stackRows);
  // The side's swing clock is the plain 1000 / speed one: no minion opening, no Elusive, no attack-speed
  // buff of its own, no Slow on it. Without a sheet the log itself must show a plain duel.
  const swingExact = (s) => {
    if (!sheet) return evidencePlain;
    return sheet.known[s] && !hasMinions && !sheet.stacks[s].active
      && !buffsStat(sheet.spells[s], 'ATTACK_SPEED') && !slowedOn(s);
  };
  const regenExact = (s) => (sheet ? sheet.known[s] && !buffsStat(sheet.spells[s], 'HP_REGEN') : evidencePlain);

  // the opening window: the sheet's (both fighters known), else what the t=0 summon rows announce
  const opening = ticks.filter((e) => e.timestamp === 0 && e.type.endsWith('_minion_summoned'));
  const window = sheet?.both ? sheet.window : Math.max(0, ...opening.map((e) => e.summonReadyMs ?? 0));
  const hasMinions = sheet ? sheet.hasMinions || opening.length > 0 : opening.length > 0;
  const timedOut = res.attackerHpRemaining > 0 && res.defenderHpRemaining > 0;
  const base = window; // the first tick is base + TICK

  // ---- terminal: how the log ends and who won ----
  run('terminal', (c) => {
    const last = ticks[ticks.length - 1];
    if (!last) return c.bad('empty log');
    const loser = res.attackerWon ? 'defender' : 'attacker';
    if (last.type !== `${loser}_dead`) c.bad('last row is not the loser\'s death row', { expected: `${loser}_dead`, actual: last.type });
    else c.ok();
    if (last.timestamp !== res.totalDuration) {
      c.bad('last row timestamp is not totalDuration', { expected: res.totalDuration, actual: last.timestamp });
    } else c.ok();
    const timeUp = ticks.find((e) => e.type === 'time_up');
    if (timedOut) {
      if (!timeUp) return c.bad('both sides alive but there is no time_up row');
      c.ok();
      if (res.totalDuration !== FIGHT_MS + window) {
        c.bad('a timeout ends at 60000 ms plus the opening window', { expected: FIGHT_MS + window, actual: res.totalDuration });
      } else c.ok();
      // strictly more HP wins, a tie goes to the defender; a demon's tie-break credit, when logged, replaces raw HP
      // (combat-pvp.md Â§10; the row carries it rounded, so a near tie can read as a tie)
      const wins = (timeUp.attackerTieBreakHp ?? timeUp.attackerHpAfter) > (timeUp.defenderTieBreakHp ?? timeUp.defenderHpAfter);
      if (wins !== res.attackerWon) c.bad('time_up HP does not decide the winner', { expected: wins, actual: res.attackerWon });
      else c.ok();
    } else {
      if (timeUp) c.bad('time_up row in a fight that ended by a death');
      else c.ok();
      if (res.totalDuration > FIGHT_MS + window) c.bad('fight ran past the time limit', { actual: res.totalDuration });
      else c.ok();
      const loserHp = res.attackerWon ? res.defenderHpRemaining : res.attackerHpRemaining;
      if (loserHp !== 0 && !(res.attackerHpRemaining === 0 && res.defenderHpRemaining === 0)) {
        c.bad('the loser still has HP at the end', { actual: loserHp });
      }
    }
  });

  // ---- max-hp: the PVP pool (flat x8 before 2.8.2, the attacker's level curve since; updates-2.8.2.md §1) ----
  run('max-hp', (c) => {
    for (const s of SIDES) {
      if (sheet?.known[s]) continue;
      const v = res[`${s}MaxHp`];
      if (v > 0 && Number.isInteger(v)) c.ok();
      else c.bad(`${s}MaxHp is not a positive integer`, { actual: v });
    }
    if (!sheet?.both) c.note('a side without fighter: only a positive whole pool is checked (since 2.8.2 the multiplier depends on level)');
    for (const s of SIDES) {
      if (!sheet?.known[s]) continue;
      const want = sheet.e[s].maxHp;
      const got = res[`${s}MaxHp`];
      if (got === want) c.ok();
      else if (got === sheet.liveMaxHp[s]) { c.ok(); c.note(`${s}MaxHp matches the 2.8.2 level-curve pool`); }
      else c.bad(`${s}MaxHp differs from floor(totalHp x ${ARENA_CONSTANTS.PVP_HP_MULTIPLIER}) and from the 2.8.2 level-curve pool`, { expected: want, actual: got });
      const sm = res[`${s}ShieldMax`] ?? 0;
      const wantShield = sheet.e[s].shieldMax ?? 0;
      if (sm === wantShield) c.ok();
      else c.bad(`${s}ShieldMax differs from the sheet`, { expected: wantShield, actual: sm });
    }
  });

  // ---- opening: the summon window ----
  run('opening', (c) => {
    if (!sheet && !opening.length) return c.skip('no opening summon rows in the log');
    for (const s of SIDES) {
      const rows = opening.filter((e) => e.type === `${s}_minion_summoned`);
      const has = sheet?.known[s] ? sheet.minions[s] != null : rows.length > 0;
      if (!has) {
        if (rows.length) c.bad(`${s} has no minion on the sheet but the log opens with a summon`);
        else if (sheet?.known[s]) c.ok();
        continue;
      }
      if (rows.length !== 1) { c.bad(`${s} minion is not summoned exactly once at t=0`, { expected: 1, actual: rows.length }); continue; }
      c.ok();
      if (rows[0].summonReadyMs === window) c.ok();
      else c.bad(`${s} summonReadyMs is not the opening window`, { expected: window, actual: rows[0].summonReadyMs });
    }
    // nothing but the summon rows may land inside the window
    const early = ticks.findIndex((e) => e.timestamp > 0 && e.timestamp <= window);
    if (window > 0 && early >= 0) {
      c.bad('a combat row lands inside the opening window', { index: early, timestamp: ticks[early].timestamp, expected: `> ${window}` });
    }
  });

  // ---- swing-times: when each side swings ----
  run('swing-times', (c) => {
    const off = ticks.filter((e) => e.timestamp > 0 && e.type !== 'time_up' && (e.timestamp - base) % TICK !== 0);
    if (off.length) c.bad('rows off the 10 ms tick grid', { timestamp: off[0].timestamp, actual: off.length });
    else c.ok();
    const sides = SIDES.filter(swingExact);
    if (!sides.length) return c.skip('swing times not compared (grid only): a minion, spell, stack or Slow can change the swing clock, or no sheet');
    const swingerOf = (e) => {
      const { side, kind } = rowSide(e);
      return SWING_BY_SWINGER.includes(kind) ? side : SWING_BY_TARGET.includes(kind) ? other(side) : null;
    };
    const times = (s) => [...new Set(ticks.filter((e) => swingerOf(e) === s).map((e) => e.timestamp))].sort((x, y) => x - y);
    const byTick = new Map(); // the rows of each tick, without the rows that end the log
    for (const e of ticks) {
      if (e.type === 'time_up' || e.type.endsWith('_dead')) continue;
      if (!byTick.has(e.timestamp)) byTick.set(e.timestamp, []);
      byTick.get(e.timestamp).push(e);
    }
    // A side killed by the spells and DoTs of a tick ends the fight before its swings (combat-pvp.md §4). A tick's
    // spell rows come before its swing rows.
    const lastRows = byTick.get(res.totalDuration) ?? [];
    const killer = lastRows.find((e) => swingerOf(e) || e.attackerHpAfter <= 0 || e.defenderHpAfter <= 0);
    const cutAt = killer && !swingerOf(killer) ? res.totalDuration : null;
    // The HP of `s` when its swing is due, per tick: after the tick's spells and regen, and for the defender
    // after the attacker's swing. Second Wind and Shatter after the swings come too late for it.
    const hpWhenDue = (s) => {
      const key = `${s}HpAfter`;
      const late = (e) => godstoneEffect(e.godstone)?.kind === 'heal' || e.mythicGlyph === 'shatter';
      const out = new Map();
      let hp = res[`${s}MaxHp`];
      for (let t = base + TICK; t <= res.totalDuration; t += TICK) {
        const rows = byTick.get(t);
        if (rows) {
          const first = rows.findIndex(swingerOf);
          let end = s === 'attacker' ? first : rows.findIndex((e) => swingerOf(e) === s);
          if (end < 0 && first >= 0) end = rows.findIndex((e, i) => i > first && late(e));
          if (end < 0) end = rows.length;
          if (end > 0) hp = rows[end - 1][key];
        }
        out.set(t, hp);
        if (rows) hp = rows[rows.length - 1][key];
      }
      return out;
    };
    for (const s of sides) {
      const actual = times(s);
      const model = (intervalAt) => modelSwingTimes(intervalAt, base, res.totalDuration, cutAt);
      const maxHp = res[`${s}MaxHp`];
      if (sheet?.known[s]) {
        const e = sheet.e[s];
        const myth = sheet.myth[s];
        const interval = intervalOf(e.attackSpeed);
        let intervalAt = () => interval;
        if (myth?.proc.defianceStat === 'ATTACK_SPEED') { // Defiance speeds the side up while its HP is low
          const hp = hpWhenDue(s);
          const calm = { controlled: false, feared: false }; // the target's state moves no swing clock
          intervalAt = (t) => intervalOf(foldMythicIntoAttacker(e, myth, calm, mythicDefiance(myth, hp.get(t), maxHp)).attackSpeed);
        }
        const want = model(intervalAt);
        if (sameList(actual, want)) c.ok();
        else {
          const i = actual.findIndex((v, k) => v !== want[k]);
          const at = i < 0 ? Math.min(actual.length, want.length) : i;
          c.bad(`${s} swing times differ from a ${interval} ms interval`, { index: at, expected: want[at], actual: actual[at] });
        }
      } else {
        // infer the integer interval that reproduces the log
        let found = false;
        for (let i = 1; i <= 5000 && !found; i++) found = sameList(actual, model(() => i));
        if (!found && actual.length) found = fitsDefiance(actual, hpWhenDue(s), maxHp, model);
        if (found) c.ok();
        else c.bad(`${s} swing times fit no constant interval`, { actual: actual.slice(0, 5) });
      }
    }
  });

  // The HP cap each regen pulse of `s` heals up to, by row index: max HP raised by the side's running HP
  // buffs and its Bulwark stacks (combat-pvp.md §4, §7). A tick's spell rows come before its pulse, so a buff
  // counts from its start row to its end row. Stack counts are stamped at the end of a tick, so a pulse sees
  // those of the last earlier tick.
  const regenCaps = (s) => {
    const max = res[`${s}MaxHp`];
    const buffs = hpBuffsOf(sheet?.spells[s] ?? []);
    const perStack = sheet?.bulwarkHp[s] ?? 0;
    const caps = new Map();
    const running = new Set();
    let before = 0; // stacks at the end of the last earlier tick
    let latest = 0;
    let t = 0;
    ticks.forEach((e, i) => {
      if (e.timestamp !== t) { before = latest; t = e.timestamp; }
      latest = e[`${s}BulwarkStacks`] ?? latest;
      const { side, kind } = rowSide(e);
      if (side !== s) return;
      if (kind === 'spell_buff_start' && buffs.has(e.spell?.name)) running.add(e.spell.name);
      else if (kind === 'spell_end') running.delete(e.spell?.name);
      else if (kind === 'regen') {
        let pct = before * perStack;
        for (const name of running) pct += buffs.get(name);
        caps.set(i, getBuffedMaxHp(max, pct));
      }
    });
    return caps;
  };

  // ---- regen: pulse grid and pulse size ----
  run('regen', (c) => {
    // Second Wind and Barrier Surge log a `_regen` row of damage 0 at any tick: not a pulse (Game/forge.md §6)
    const regen = ticks.map((e, i) => ({ e, i }))
      .filter(({ e }) => e.type.endsWith('_regen') && !(e.godstone !== undefined && e.damage === 0));
    for (const { e, i } of regen) {
      if (e.timestamp > base && (e.timestamp - base) % REGEN_PULSE_MS === 0) c.ok();
      else c.bad('regen pulse is off the 100 ms grid', { index: i, timestamp: e.timestamp, expected: `${base} + k x ${REGEN_PULSE_MS}` });
    }
    const sides = SIDES.filter(regenExact);
    if (!sides.length) return c.skip('pulse sizes not compared (grid only): a spell or no sheet can change regen');
    for (const s of sides) {
      const rows = regen.filter(({ e }) => rowSide(e).side === s);
      const want = sheet?.known[s]
        ? (sheet.e[s].hpRegen > 0 ? Math.max(1, Math.round((sheet.e[s].rawMaxHp * sheet.e[s].hpRegen) / 100 / 10)) : 0)
        : Math.max(0, ...rows.map(({ e }) => e.damage));
      const caps = regenCaps(s);
      const reduced = sheet?.known[s] && regenReducible(s); // Wound or a mark: a smaller pulse is lawful
      for (const { e, i } of rows) {
        if (e.damage === want) c.ok();
        else if (reduced && e.damage > 0 && e.damage < want) c.ok();
        else if (e.damage > 0 && e.damage < want && e[`${s}HpAfter`] === caps.get(i)) c.ok(); // the last pulse tops up to the cap
        else c.bad(`${s} regen pulse has the wrong size`, { index: i, timestamp: e.timestamp, expected: want, actual: e.damage });
      }
    }
    if (!sheet?.both) c.note('a side without fighter: pulse size taken from the largest pulse in the log');
  });

  // ---- spell-casts: not before the opening delay, not within the cooldown ----
  run('spell-casts', (c) => {
    const casts = ticks.some((e) => e.type.endsWith('_spell_cast'));
    if (!sheet) return c.skip(casts ? 'needs the fighters for cooldowns' : 'no spell casts in the log');
    for (const s of SIDES) {
      if (!sheet.known[s]) continue;
      const rts = sheet.spells[s].length ? initSpellRuntimes(sheet.spells[s]) : [];
      const byName = new Map(rts.map((rt) => [rt.config.name, rt]));
      const ready = new Map(); // when each spell's cooldown has run out since its last cast
      const q = sheet.quicken[s];
      ticks.forEach((e, i) => {
        const { side, kind } = rowSide(e);
        if (side !== s || kind !== 'spell_cast') return;
        const rt = byName.get(e.spell?.name);
        if (!rt) return c.bad(`${s} cast a spell it does not carry`, { index: i, timestamp: e.timestamp, actual: e.spell?.name });
        const earliest = ready.get(rt)
          ?? base + TICK * Math.max(1, Math.ceil(rt.cooldownRemaining / TICK)); // the opening delay counts down per tick
        if (e.timestamp >= earliest) c.ok();
        else c.bad(`${s} ${rt.config.name} cast too early`, { index: i, timestamp: e.timestamp, expected: `>= ${earliest}`, actual: e.timestamp });
        let cooldown = rt.config.spell.cooldownMs;
        if (e.godstone !== undefined) {
          // Quickening, the only thing that shortens a running cooldown (core/spells.js): its cast row is tagged
          // with the stone and the cooldown left, which the sheet gives too
          const short = q?.id === e.godstone ? Math.max(0, Math.round(cooldown * (1 - q.value / 100))) : undefined;
          if (short !== undefined) cooldown = short;
          if (short !== undefined && e.godstoneValue === short) c.ok();
          else c.bad(`${s} ${rt.config.name} cooldown is not the one its Godstone gives`, { index: i, timestamp: e.timestamp, expected: short, actual: e.godstoneValue });
        }
        ready.set(rt, e.timestamp + cooldown);
      });
    }
  });

  // ---- hit-sizes: what one swing can deal ----
  run('hit-sizes', (c) => {
    const bySheet = sheet?.both;
    if (bySheet && !(sheet.plain && !sheet.hasMinions)) return c.skip('spells, stacks and minions change hit sizes');
    if (!bySheet && !evidencePlain) return c.skip('the log shows spells, minions or stacks; hit sizes vary');
    // A hit's size depends on the fight's damage ramp at its tick and, with Pack Hunt, on the target being feared
    // when the tick starts (its `_feared` row carries the duration, which counts down from the next tick).
    const fearedAt = (side) => {
      const rows = ticks.filter((e) => e.type === `${side}_feared`);
      return (t) => rows.some((e) => e.timestamp < t && t < e.timestamp + (e.fearMs ?? 0));
    };
    const landed = {};
    for (const s of SIDES) {
      const feared = fearedAt(other(s));
      landed[s] = [];
      ticks.forEach((e, i) => {
        const { side, kind } = rowSide(e);
        const pen = side === other(s) && kind === 'block' && e.damage > 0;
        if (!pen && !(side === s && (kind === 'hit' || kind === 'crit'))) return;
        if (!(e.damage >= 1)) c.bad(`${s} landed a hit of ${e.damage}`, { index: i, timestamp: e.timestamp });
        landed[s].push({ e, i, kind: pen ? 'pen' : kind, feared: feared(e.timestamp) });
      });
    }
    if (bySheet) {
      // The pool tells a fight before 2.8.2 (no late-fight damage) from a live one; where the two pools are the
      // same (level 50 and below) the fight is a live one.
      const pool = (want) => SIDES.every((s) => res[`${s}MaxHp`] === want(s));
      const legacy = pool((s) => sheet.e[s].maxHp) && !pool((s) => sheet.liveMaxHp[s]);
      const balance = legacy ? LEGACY_PVP_BALANCE : DEFAULT_PVP_BALANCE;
      for (const s of SIDES) {
        const atk = sheet.e[s];
        const def = sheet.e[other(s)];
        const myth = sheet.myth[s] && { ...sheet.myth[s], momentumStacks: 0 };
        for (const { e, i, kind, feared } of landed[s]) {
          const attack = mythicAttack(myth, { feared }, atk.attack);
          const size = (raw) => mitigate(raw, atk, def, damageMultAt(balance, e.timestamp - base));
          const strike = atk.godstoneStrike?.find((g) => g.id === e.godstone);
          const isCrit = kind === 'crit';
          let want;
          let what = isCrit ? 'crit size differs from the mitigated crit' : 'hit size differs from the mitigated attack';
          if (kind === 'pen') {
            const raw = Math.round((attack * atk.penetration) / 100);
            want = [size(raw), size(Math.round(raw * atk.critDamage))];
            what = 'penetrating block size is not a penetration value';
          } else if (strike) {
            want = size(Math.max(0, Math.round((attack * strike.attackPct) / 100)));
            what = 'Godstone strike size differs from the mitigated strike';
          } else if (e.doubleHit) {
            want = size(isCrit ? Math.round(attack * atk.critDamage) : attack); // no Momentum, no Aegis
          } else {
            const bonus = isCrit ? mythicMomentumCritBonus(myth) : 0; // the crits landed in a row before this one
            advanceMythicMomentum(myth, isCrit);
            want = size(isCrit ? Math.round(attack * (atk.critDamage + bonus)) : attack);
            // a tagged main hit was cut by the target's Aegis; a roll of 0 always procs
            if (e.godstone !== undefined) {
              const cut = rollGodstoneMitigate(def, { rng: () => 0 }, want);
              want = cut.id === e.godstone ? cut.damage : undefined;
            }
          }
          if (Array.isArray(want) ? want.includes(e.damage) : e.damage === want) c.ok();
          else c.bad(`${s} ${what}`, { index: i, timestamp: e.timestamp, expected: want, actual: e.damage });
        }
      }
      return;
    }

    // Self-consistency: in one state of the fight (ramp, feared target) a kind of hit has one value, a double hit
    // repeats the plain value and a crit is not smaller. The ramp turns a size into exactly its ramped one.
    const inconsistencies = (balance) => {
      const bad = [];
      let checked = 0;
      const hold = (ok, message, extra) => { checked++; if (!ok) bad.push([message, extra]); };
      for (const s of SIDES) {
        const groups = new Map(); // label|feared -> Map(ramp multiplier -> rows)
        for (const row of landed[s]) {
          const { e, kind } = row;
          // a Momentum crit grows with the crits before it; penetrating blocks are not compared
          if (kind === 'pen' || e.mythicGlyph === 'momentum') continue;
          const label = `${e.doubleHit ? 'double ' : ''}${kind}${e.godstone !== undefined ? ` (${godstoneEffect(e.godstone)?.name ?? e.godstone})` : ''}`;
          const key = `${label}|${row.feared}`;
          if (!groups.has(key)) groups.set(key, new Map());
          const byMult = groups.get(key);
          const mult = damageMultAt(balance, e.timestamp - base);
          if (!byMult.has(mult)) byMult.set(mult, []);
          byMult.get(mult).push(row);
        }
        for (const [key, byMult] of groups) {
          const label = key.split('|')[0];
          const first = byMult.get(1)?.[0].e;
          // Aegis cuts the ramped size and rounds again, so its sizes are only compared within one multiplier
          const plain = godstoneEffect(first?.godstone)?.kind === 'mitigate' ? undefined : first?.damage;
          const odd = [...byMult].some(([mult, rows]) => {
            const want = plain === undefined ? rows[0].e.damage : rampDamage(plain, mult);
            return rows.some(({ e }) => e.damage !== want);
          });
          hold(!odd, `${s} ${label} sizes are not constant`,
            { actual: [...new Set([...byMult.values()].flat().map(({ e }) => e.damage))].sort((x, y) => x - y).slice(0, 6) });
        }
        for (const feared of [true, false]) {
          const of = (label) => groups.get(`${label}|${feared}`);
          for (const [mult, [{ e: hit }]] of of('hit') ?? []) {
            const dbl = of('double hit')?.get(mult)?.find(({ e }) => e.damage !== hit.damage);
            if (of('double hit')?.has(mult)) hold(!dbl, `${s} double hit differs from a plain hit`, { index: dbl?.i, expected: hit.damage, actual: dbl?.e.damage });
            const crit = of('crit')?.get(mult)?.[0].e;
            if (crit) hold(crit.damage >= hit.damage, `${s} crit is smaller than a plain hit`, { expected: `>= ${hit.damage}`, actual: crit.damage });
          }
        }
      }
      return { bad, checked };
    };
    // without both sheets the log does not say which balance it was fought under: it has to fit one of them
    const live = inconsistencies(DEFAULT_PVP_BALANCE);
    const old = live.bad.length ? inconsistencies(LEGACY_PVP_BALANCE) : live;
    const best = old.bad.length < live.bad.length ? old : live;
    for (let k = best.bad.length; k < best.checked; k++) c.ok();
    for (const [message, extra] of best.bad) c.bad(message, extra);
  });

  // ---- hp-chain: a hit never raises its target's HP; HP stays under max; the log ends at the result ----
  run('hp-chain', (c) => {
    const plainLog = sheet?.both ? sheet.plain : evidencePlain;
    let prev = null;
    ticks.forEach((e, i) => {
      const { side, kind } = rowSide(e);
      if (prev && (kind === 'hit' || kind === 'crit') && !e.doubleHit && side) {
        const f = `${other(side)}HpAfter`; // the target's HP (its regen and spells come earlier in the tick)
        if (e[f] <= prev[f]) c.ok();
        else c.bad(`${side} hit raised the target's HP`, { index: i, timestamp: e.timestamp, expected: `<= ${prev[f]}`, actual: e[f] });
      }
      if (e.type !== 'time_up') prev = e;
      for (const s of SIDES) {
        // buffs (spells, stacks) raise max HP, so the cap holds for plain duels only
        if (plainLog && e[`${s}HpAfter`] > res[`${s}MaxHp`] && !e.type.endsWith('_regen') && e.type !== 'time_up') {
          c.bad(`${s} HP is above its max`, { index: i, timestamp: e.timestamp, expected: `<= ${res[`${s}MaxHp`]}`, actual: e[`${s}HpAfter`] });
        }
      }
    });
    const last = ticks[ticks.length - 1];
    if (last) {
      for (const s of SIDES) {
        const want = res[`${s}HpRemaining`];
        const got = Math.max(0, last[`${s}HpAfter`]);
        if (got === want) c.ok(); else c.bad(`last row ${s} HP differs from ${s}HpRemaining`, { expected: want, actual: got });
      }
    }
  });

  return finish();
}
