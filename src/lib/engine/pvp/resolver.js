// The PVP duel resolver: the main loop of simulateArenaPvP (module 5399) plus the runDuel wrapper.
// Rules: Game/combat-pvp.md §4 (tick loop), §7 (regen), §10 (winner). The pieces it drives are ported
// in pvp/attack.js (one swing, regen), pvp/arenaSpells.js (one caster's spells), pvp/reactions.js
// (duel state, stacks, thorns, minion strikes) and core/*.
//
// Draw order is behaviour. Per tick: attacker spell crits, defender spell crits, DoT crits of the
// debuffs on the defender, then on the attacker, the attacker's swing (pvp/attack.js order), the
// attacker's minion crit, the defender's swing, the defender's minion crit.
import { tickDazedMs } from '../core/stances.js';
import { getEquippedStanceConfig, stanceRuntimeFields } from '../sources/stance.js';
import { ARENA_CONSTANTS } from '../../game/combatPvp.js';
import { processAttack, applyRegen, pvpRatingToFraction, pvpRatedDamage, REGEN_PULSE_MS } from './attack.js';
import { applyPvpHpBuff, applyPvpHpBuffPair, getPvpHpMultiplier } from './hpBuff.js';
import {
  LEGACY_PVP_BALANCE, DEFAULT_PVP_BALANCE, pvpDamageRampMult, pvpLateFightDamageMult, rampDebuffTick,
  minionPierceShare,
} from './balance.js';
import { processArenaSpells, arenaSpellsTickIsQuiet, tauntDamageEvents } from './arenaSpells.js';
import { createDuelState, createReactions } from './reactions.js';
import { duelEvent, hpAfter } from './events.js';
import {
  initSpellRuntimes, computeActiveBuffModifiers, isSpellBuffActive, activeBuffThornsPercent, hasActiveEffects,
  EMPTY_BUFF_MODIFIERS, advanceQuietSpells,
} from '../core/spells.js';
import {
  initDebuffState, processDebuffsTick, computeDebuffModifiers, slowedAttackSpeed, weakenedAttack,
  debuffsTickIsQuiet, advanceQuietDebuffs,
} from '../core/debuffs.js';
import { applyBuffsToEntity, hasActiveBuffs, getBuffedMaxHp } from '../core/buffs.js';
import { absorbWithShield } from '../core/shield.js';
import {
  advanceMinionRespawn, expireMinionDeathWard, minionSummonMeta, minionTieBreakHp, openingSummonWindowMs, openingSwingTimerStart, summonMinion, minionDeathMeta,
} from '../core/minions.js';
import {
  buildCombatSpells, getEquippedShieldConfig, getEquippedSummonConfig, classifyShieldVariant,
} from '../core/spellConfig.js';
import { glyphCombatMods } from '../core/glyphMods.js';
import { disruptionEffectFor } from '../core/disruption.js';
import { hasGodstoneGuard } from '../core/godstones.js';
import { entityTargetState, mythicDebuffTickMod } from '../core/mythicGlyph.js';
import { assertFiniteEntity } from '../validate.js';
import { lane } from '../rng.js';

/** @typedef {import('./events.js').DuelEvent} DuelEvent */
/** @typedef {import('./events.js').ArenaPvpResult} ArenaPvpResult */
/** @typedef {import('./events.js').DuelSummary} DuelSummary */

/** Every numeric field createPlayerEntity produces; a duel needs each of them finite (plan I9). */
const ENTITY_KEYS = Object.freeze([
  'maxHp', 'rawMaxHp', 'hp', 'attack', 'attackSpeed', 'doubleHit', 'critChance', 'critDamage', 'lifesteal',
  'hpRegen', 'damageReduction', 'blockChance', 'missChance', 'blindChance', 'paralyzeChance', 'penetration',
  'disruptionChance', 'pvpAttack', 'pvpDefense', 'spellDamage', 'spellResist', 'spellCritChance', 'spellVamp',
]);

/**
 * The sheet keys a duel needs, with the neutral value an absent one takes (stats.md §2: chances, ratings,
 * regen and DR are 0, Crit Damage is the base 1.5). HP, Attack and Attack Speed have no neutral value:
 * a sheet without them cannot duel (features/duel.js `missingStats`).
 */
export const DUEL_STAT_DEFAULTS = Object.freeze({
  totalDoubleHit: 0, totalCritChance: 0, totalCritDamage: 1.5, totalLifesteal: 0, totalHpRegen: 0,
  totalDamageReduction: 0, totalBlockChance: 0, totalMissChance: 0, totalBlindChance: 0, totalParalyzeChance: 0,
  totalPenetration: 0, totalDisruptionChance: 0, totalPvpAttack: 0, totalPvpDefense: 0, totalSpellDamage: 0,
  totalSpellResist: 0, totalSpellCritChance: 0, totalSpellVamp: 0,
});

/** The wording for "this duel stat was left blank and took its neutral value", shared by every place that says so. */
export const NEUTRAL_VALUE_TEXT = Object.freeze({
  /** lead of the banner above a sheet with blank rows */
  bannerLead: 'Blank rows use neutral values.',
  /** screen-reader tail of a defaulted cell */
  cellHint: 'blank, neutral value used',
  /** result warning for one opponent; `names` are the blank row names */
  warning: (who, names) => `${who}: ${names.join(', ')} left blank in its sheet, so neutral values were used.`,
});

/**
 * A complete duel sheet from a sparse one (blank rows, stats the class sheet hides). Present keys are
 * kept as given; absent ones take their neutral value; `disruptionEffect` is derived from class and form
 * when the sheet carries none. Returns a copy and the keys that were defaulted.
 * @param {Object} stats
 * @param {string} [playerClass]
 * @param {'BEAR'|'WOLF'|null} [form]
 * @returns {{stats: Object, defaulted: string[]}}
 */
export function completeDuelStats(stats, playerClass, form = null) {
  const out = { ...stats };
  const defaulted = [];
  for (const [key, neutral] of Object.entries(DUEL_STAT_DEFAULTS)) {
    if (out[key] == null) { out[key] = neutral; defaulted.push(key); }
  }
  if (out.disruptionEffect == null) out.disruptionEffect = disruptionEffectFor(playerClass, form);
  return { stats: out, defaulted };
}

// port of isDebuffDamageTick (3.0.9 L1792711)
const isDebuffDamageTick = (ev) => ev.type === 'debuff_tick';

const STATUS_FIELDS = ['blinded', 'paralyzedMs', 'silencedMs', 'staggerStacks', 'fearedMs', 'dazedMs'];

// The client reads these status fields off the entity without creating them; they start here.
function initStatus(e) {
  e.dazedMs = 0;
  e.blinded = false;
  e.paralyzedMs = 0;
  e.silencedMs = 0;
  e.staggerStacks = 0;
  e.fearedMs = 0;
}

// L1456166-1456265: each status timer counts down by one tick, floored at 0.
function countDown(e, dtMs) {
  e.dazedMs = tickDazedMs(e.dazedMs, dtMs);
  if (e.paralyzedMs > 0) e.paralyzedMs = Math.max(0, e.paralyzedMs - dtMs);
  if (e.silencedMs > 0) e.silencedMs = Math.max(0, e.silencedMs - dtMs);
  if (e.fearedMs > 0) e.fearedMs = Math.max(0, e.fearedMs - dtMs);
}

// Whether castLockoutMs(e) is above 0 once countDown has run for this tick (a timer at or below 0 stays).
const lockedOutAfter = (e, dtMs) => e.silencedMs - dtMs > 0 || e.paralyzedMs - dtMs > 0 || e.fearedMs - dtMs > 0;

// computeActiveBuffModifiers sums the active runtimes only; skip the walk when none is active.
const buffMods = (runtimes) => (hasActiveEffects(runtimes) ? computeActiveBuffModifiers(runtimes) : EMPTY_BUFF_MODIFIERS);

// L1457022-1457045, 1457143-1457166: the swing ran on the buffed copies; copy the status fields back.
function syncStatus(to, from) {
  if (to === from) return;
  for (const f of STATUS_FIELDS) to[f] = from[f];
}

// Control hold windows (balance.symmetricControl, Game/combat-pvp.md §4.1; 2.9.10 readCc L1704163-1704199,
// holdCc L1702253-1702376, releaseCc L1702377-1702490). The timers a hold covers; blinded is the fifth field.
const CC_TIMERS = ['paralyzedMs', 'silencedMs', 'fearedMs', 'dazedMs'];
const newCc = () => ({ paralyzedMs: 0, silencedMs: 0, fearedMs: 0, dazedMs: 0, blinded: false });
function readCc(e, out) {
  for (const k of CC_TIMERS) out[k] = e[k] ?? 0;
  out.blinded = e.blinded === true;
  return out;
}
// Reverts on `v0` (and `v1`, the buffed copy, when it is another object) every control effect that rose since
// `before`, remembering it in `held` (-1 = timer not held). False when nothing rose.
function holdCc(before, v0, v1, held) {
  let changed = false;
  for (const k of CC_TIMERS) {
    const cur = v0[k] ?? 0;
    if (cur > before[k]) { held[k] = cur; changed = true; } else held[k] = -1;
  }
  held.blinded = v0.blinded === true && !before.blinded;
  if (!changed && !held.blinded) return false;
  for (let i = 0; i < 2; i++) {
    const v = i === 0 ? v0 : v1;
    if (i === 1 && (!v || v === v0)) break;
    for (const k of CC_TIMERS) if (held[k] >= 0) v[k] = before[k];
    if (held.blinded) v.blinded = false;
  }
  return true;
}
function releaseCc(held, v0, v1) {
  for (let i = 0; i < 2; i++) {
    const v = i === 0 ? v0 : v1;
    if (i === 1 && (!v || v === v0)) break;
    for (const k of CC_TIMERS) if (held[k] >= 0) v[k] = Math.max(v[k] ?? 0, held[k]);
    if (held.blinded) v.blinded = true;
  }
}

// port of simulateArenaPvP L1454718-1457623 (setup L1455734-1456044, loop L1456045-1457455, end and
// result L1457456-1457621)
/**
 * One arena duel. The 14 positional arguments are the client's; `opts` is this port's addition.
 * @param {Object} a0 attacker stats (ComputedStats with the PVP HP buff applied: applyPvpHpBuff)
 * @param {Object} a1 defender stats
 * @param {Array<Object>|null} a2 attacker castable spells (CombatSpellConfig[]; buildCombatSpells)
 * @param {Array<Object>|null} a3 defender castable spells
 * @param {Array<string>|null} a4 attacker equipped sigil species (stack sigils)
 * @param {Array<string>|null} a5 defender equipped sigil species
 * @param {Object|null} a6 attacker glyph combat mods ({stack, ironBastionThornsPercent})
 * @param {Object|null} a7 defender glyph combat mods
 * @param {Object|null} a8 attacker shield config ({hpPercent, vampAlwaysRefills, regenAlwaysRefills})
 * @param {Object|null} a9 defender shield config
 * @param {Object|null} a10 attacker stack context ({playerClass, activeSpec, form})
 * @param {Object|null} a11 defender stack context
 * @param {Object|null} a12 attacker summon config (getEquippedSummonConfig)
 * @param {Object|null} a13 defender summon config
 * @param {{rng: () => number, log?: boolean, defenderDamageVariance?: number, balance?: Object, quietTicks?: boolean}} opts
 *   `log=false` is the event-free mode: same draws and state, `ticks` is []. `defenderDamageVariance`
 *   (default 0, the arena) is not a client rule: v > 0 scales the defender's attack on each swing by a
 *   uniform draw in [1 - v, 1 + v], rounded, from its own 'defender-variance' lane. Only the Fortress boss
 *   port sets it (clan-fortress.md §1.4). `balance` is the client's 15th argument (pvp/balance.js; default
 *   LEGACY): its damage ramps scale every hit (updates-2.8.2.md §2). The HP multiplier is the caller's.
 *   `quietTicks: false` turns the quiet-tick skip off (the plain loop; quietTicks.test.js compares the two).
 * @returns {ArenaPvpResult}
 */
export function simulateArenaPvP(a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, opts) {
  const rng = opts?.rng;
  if (typeof rng !== 'function') throw new TypeError('simulateArenaPvP: opts.rng is required');
  const log = opts.log !== false;
  const balance = opts.balance ?? LEGACY_PVP_BALANCE;
  // cc diminishing (gateCc) is not ported: it is null in both shipped configs (combat-pvp.md §3)
  if (balance.ccDiminishing != null) throw new Error('simulateArenaPvP: balance.ccDiminishing is not ported');
  const symmetric = balance.symmetricControl === true;
  // 3.0.9: how much of the striker's Penetration carries a hit on a minion through to its owner (combat-pvp.md §5)
  const pierceAttack = balance.minionPierce?.attackFactor ?? 0;
  const pierceSpell = balance.minionPierce?.spellFactor ?? 0;
  const ccBefore = symmetric ? newCc() : null;
  const ccHeld = symmetric ? newCc() : null;

  const s = createDuelState({
    attackerStats: a0, defenderStats: a1, attackerSummon: a12, defenderSummon: a13,
    attackerShield: a8, defenderShield: a9, attackerEquipped: a4, defenderEquipped: a5,
    attackerGlyphCombat: a6, defenderGlyphCombat: a7, attackerStackCtx: a10, defenderStackCtx: a11,
    attackerSpellRuntimes: a2?.length ? initSpellRuntimes(a2) : null, // L1455880-1455910
    defenderSpellRuntimes: a3?.length ? initSpellRuntimes(a3) : null,
    minionHpMultiplierCap: balance.minionHpMultiplierCap ?? null,
    rng,
  });
  // this tick's damage ramp (L1608570-1608581), read by every hit: swings, minion strikes, spells, DoTs
  s.damageMult = 1;
  const R = createReactions(s, { isSpellBuffActive, activeBuffThornsPercent, pvpRatingToFraction, pvpRatedDamage });
  const A = s.attacker;
  const D = s.defender;
  assertFiniteEntity('attacker', A, ENTITY_KEYS);
  assertFiniteEntity('defender', D, ENTITY_KEYS);
  const aMin = s.attackerMinion;
  const dMin = s.defenderMinion;
  const aRt = s.attackerSpellRuntimes;
  const dRt = s.defenderSpellRuntimes;
  const aStack = s.attackerStack;
  const dStack = s.defenderStack;
  const events = s.events;
  const dt = s.tickMs;
  initStatus(A);
  initStatus(D);
  const aDebuffs = initDebuffState(); // debuffs ON the attacker (cast by the defender)
  const dDebuffs = initDebuffState(); // debuffs ON the defender

  // Event-free mode still needs a tick's events where the client reads them back: the swing events
  // feed reactToAttack (stacks, thorns), and every damage row feeds the minions' soul link
  // (finishMinionTick). The rows are dropped at the end of each tick.
  const reactsToSwings = s.stacksActive || s.attackerIronBastionPercent > 0 || s.defenderIronBastionPercent > 0
    || aRt != null || dRt != null
    || hasGodstoneGuard(A, s.attackerProcs.god, 'reflect') || hasGodstoneGuard(D, s.defenderProcs.god, 'reflect');
  const keepRows = log || s.hasMinions;
  const swingRows = keepRows || reactsToSwings;

  // --- opening (L1455934-1456044): only with a minion on either side ---
  let elapsed = 0;
  let swingA = 0;
  let swingD = 0;
  let regenA = 0;
  let regenD = 0;
  if (s.hasMinions) {
    const windowMs = openingSummonWindowMs([aMin, dMin]);
    if (aMin) {
      summonMinion(aMin);
      if (log) events.push({ ...duelEvent(0, 'attacker_minion_summoned', 0, A, D, false), ...minionSummonMeta(aMin, windowMs) });
    }
    if (dMin) {
      summonMinion(dMin);
      if (log) events.push({ ...duelEvent(0, 'defender_minion_summoned', 0, A, D, false), ...minionSummonMeta(dMin, windowMs) });
    }
    if (log) {
      R.tagMinionSnapshots(0);
      if (s.hasShields) R.tagShieldSnapshots(0);
    }
    s.timestamp = windowMs;
    swingA = openingSwingTimerStart(Math.round(1000 / A.attackSpeed), windowMs, 0);
    swingD = openingSwingTimerStart(Math.round(1000 / D.attackSpeed), windowMs, 0);
    if (aMin) aMin.timer = openingSwingTimerStart(Math.round(1000 / aMin.attackSpeed), windowMs, aMin.timer);
    if (dMin) dMin.timer = openingSwingTimerStart(Math.round(1000 / dMin.attackSpeed), windowMs, dMin.timer);
    elapsed = windowMs;
  }
  const horizon = ARENA_CONSTANTS.FIGHT_DURATION_MS + elapsed; // L1456046-1456047
  const combatStart = elapsed; // the ramps count from the end of the opening (L1608408-1608525)
  const ramps = balance.damageRamp != null || balance.lateFightDamage != null;
  // Buff modifiers of each side's runtimes. Only that side's processArenaSpells changes its runtimes,
  // so the value after a side's cast is also its value at the start of the next tick (L1456321-1456360
  // recomputes it there; same result).
  let aMods = aRt ? buffMods(aRt) : null;
  let dMods = dRt ? buffMods(dRt) : null;
  // processArenaSpells hands back the buff modifiers it computed after the cast (the same value buffMods
  // would recompute: nothing touches the runtimes in between)
  const spellsOut = { buffModifiers: null };
  // Godstones and mythic glyphs (3.0.2): what one side's swing and spell pass get; null without any, and then
  // nothing below that reads them runs or draws
  const aP = s.attackerProcs;
  const dP = s.defenderProcs;
  const swingProcs = (own, foe) => (s.hasProcs ? {
    strikerGod: own.god, targetGod: foe.god, strikerMyth: own.myth, targetMyth: foe.myth,
    strikerShieldBase: own.shieldBase, targetShieldBase: foe.shieldBase, strikerBroke: false, targetBroke: false,
  } : null);
  const castProcs = (own, foe) => (s.hasProcs ? {
    casterMyth: own.myth, casterSpells: own.spells, targetGod: foe.god, targetShieldBase: foe.shieldBase, targetBroke: false,
  } : null);
  const aSwingProcs = swingProcs(aP, dP);
  const dSwingProcs = swingProcs(dP, aP);
  // moves a swing's or a spell pass's break flags to the sides whose shields broke
  const takeBreaks = (procs, own, foe) => {
    if (procs === null) return;
    if (procs.strikerBroke) { own.broke = true; procs.strikerBroke = false; }
    if (procs.targetBroke) { foe.broke = true; procs.targetBroke = false; }
  };
  // each side's processArenaSpells input, refilled per tick (it reads the object and keeps nothing)
  const aSpellIn = {
    caster: A, target: D, dtMs: dt, timestamp: 0, side: 'attacker', targetDebuffs: dDebuffs, casterDebuffs: aDebuffs,
    damageMult: 1, targetSpellResistBonus: 0, casterHpPercentBonus: 0, targetMinion: dMin, casterMinion: aMin,
    pierceFactor: pierceSpell, log: keepRows, spellsOut, procs: castProcs(aP, dP),
  };
  const dSpellIn = {
    caster: D, target: A, dtMs: dt, timestamp: 0, side: 'defender', targetDebuffs: aDebuffs, casterDebuffs: dDebuffs,
    damageMult: 1, targetSpellResistBonus: 0, casterHpPercentBonus: 0, targetMinion: aMin, casterMinion: dMin,
    pierceFactor: pierceSpell, log: keepRows, spellsOut, procs: castProcs(dP, aP),
  };
  // the casters' rng lanes, looked up once (a lane is created once per name and never changes)
  const aLane = lane(rng, 'attacker');
  const dLane = lane(rng, 'defender');
  // The Fortress boss port's option (engine/pve/fortressBoss.js); 0 for every arena caller, which then
  // draws nothing from this lane.
  const dVariance = opts.defenderDamageVariance > 0 ? opts.defenderDamageVariance : 0;
  const varianceLane = dVariance > 0 ? lane(rng, 'defender-variance') : null;

  // L1456488-1456788: one side's debuffs tick; the damage is ramped (rampDebuffTick, 2.8.2 L1609135),
  // the victim's living minion takes the ticks it can (3.0.9 L1790876-1791120), the rest goes through the
  // victim's PVP Defense once, then its shield. Rows are named after the CASTER's side, a minion's after its own.
  const tickDebuffs = (list, victim, casterSide, t) => {
    const { myth } = casterSide === 'attacker' ? aP : dP;
    const mod = myth === null ? undefined : mythicDebuffTickMod(myth, entityTargetState(victim));
    const shieldBefore = victim.shieldHp;
    const r = rampDebuffTick(processDebuffsTick(list, dt, t, lane(rng, casterSide), mod), s.damageMult);
    const frac = victim.pvpDefense > 0 ? pvpRatingToFraction(victim.pvpDefense) : 0;
    const [caster, minion] = casterSide === 'attacker' ? [A, dMin] : [D, aMin];
    const taunt = tauntDamageEvents(
      r.events, isDebuffDamageTick, minion, r.targetHpDelta, frac, minionPierceShare(caster.penetration, pierceSpell));
    if (taunt.hpDelta < 0 || taunt.pierced > 0) {
      let dmg = Math.max(0, -taunt.hpDelta);
      if (dmg > 0 && frac > 0) dmg = Math.max(1, Math.round(dmg * (1 - frac)));
      dmg += taunt.pierced;
      const ab = absorbWithShield(victim.shieldHp, dmg);
      victim.shieldHp = ab.shieldHp;
      victim.hp -= ab.hpDamage;
    }
    if (keepRows) logDebuffTick(r, frac, casterSide, taunt, minion);
    R.surgeOn(casterSide === 'attacker' ? 'defender' : 'attacker', shieldBefore);
  };
  const logDebuffTick = (r, frac, casterSide, taunt, minion) => {
    for (const ev of r.events) {
      const hit = taunt.hits?.get(ev);
      if (hit !== undefined) {
        pushDebuffTickOnMinion(casterSide === 'attacker' ? 'defender' : 'attacker', minion, ev, hit, taunt.pierce?.get(ev));
        continue;
      }
      const isTick = ev.type === 'debuff_tick';
      const row = {
        timestamp: ev.timestamp,
        type: `${casterSide}_${isTick ? 'spell_debuff_tick' : 'spell_debuff_expired'}`,
        damage: isTick && frac > 0 ? Math.max(1, Math.round(ev.value * (1 - frac))) : ev.value,
        ...hpAfter(A, D),
        spell: ev.source,
        debuffStacks: ev.stacks,
        debuffMaxStacks: ev.maxStacks,
        debuffPermanent: ev.permanent,
        damagePerTick: ev.damagePerTick,
      };
      if (ev.isCrit) row.isCrit = true;
      if (ev.godstone !== undefined) row.godstone = ev.godstone;
      if (ev.mythicGlyph !== undefined) row.mythicGlyph = ev.mythicGlyph;
      events.push(row);
    }
  };

  // port of pushDebuffTickOnMinion 3.0.9 L1788114-1788228
  const pushDebuffTickOnMinion = (side, minion, ev, hit, pierce) => {
    const row = { timestamp: ev.timestamp, type: `${side}_minion_damaged`, damage: hit.dealt, ...hpAfter(A, D), spell: ev.source };
    if (ev.isCrit) row.isCrit = true;
    if (pierce !== undefined) row.minionPierce = pierce;
    if (ev.godstone !== undefined) row.godstone = ev.godstone;
    const glyph = hit.undying ? 'undying_servant' : ev.mythicGlyph;
    if (glyph !== undefined) row.mythicGlyph = glyph;
    events.push(row);
    if (hit.died) events.push({ timestamp: ev.timestamp, type: `${side}_minion_dead`, damage: 0, ...hpAfter(A, D), ...minionDeathMeta(minion) });
  };

  // Death row (L1457310-1457455): one side down -> `<loser>_dead` with clamped HP; both down -> the
  // higher (less negative) HP wins, a tie goes to the defender.
  const pushDeath = (t, mutualZero) => {
    if (!log) return;
    if (A.hp <= 0 && D.hp <= 0) {
      const type = A.hp > D.hp ? 'defender_dead' : 'attacker_dead';
      events.push(mutualZero ? { timestamp: t, type, damage: 0, attackerHpAfter: 0, defenderHpAfter: 0 } : duelEvent(t, type, 0, A, D));
    } else {
      events.push(duelEvent(t, D.hp <= 0 ? 'defender_dead' : 'attacker_dead', 0, A, D));
    }
  };

  // One swing of `atkE` at `defE` (the buffed copies) and its bookkeeping (L1456993-1457109, 1457114-1457230).
  const swing = (atkE, defE, atk, def, t, isAttacker, maxHp, defMinion, atkDebuffs, defStack, atkStack) => {
    const undoStack = R.applyStackToTarget(defE, defStack, atkStack);
    defE.shieldHp = def.shieldHp;
    const undoCrit = R.applyCritDownToSwinger(atkE, atkDebuffs);
    const undoWound = R.applyWoundToSwinger(atkE, atkDebuffs); // 3.0.1 (3.0.0 L1731592-1731606)
    const procs = isAttacker ? aSwingProcs : dSwingProcs;
    const evs = processAttack(atkE, defE, t, isAttacker, maxHp, defMinion, rng, swingRows, s.damageMult, procs, pierceAttack);
    takeBreaks(procs, isAttacker ? aP : dP, isAttacker ? dP : aP);
    undoWound();
    undoCrit();
    undoStack();
    atk.hp = atkE.hp;
    atk.shieldHp = atkE.shieldHp;
    def.hp = defE.hp;
    def.shieldHp = defE.shieldHp;
    syncStatus(A, isAttacker ? atkE : defE);
    syncStatus(D, isAttacker ? defE : atkE);
    if (keepRows) for (const ev of evs) events.push({ ...ev, ...hpAfter(A, D) });
    R.reactToAttack(evs, isAttacker ? atkE : defE, isAttacker ? defE : atkE);
    if (atkE !== atk) atkE.hp = atk.hp;
    if (defE !== def) defE.hp = def.hp;
  };

  // The quiet-tick skip (not the client's; same state, draws and rows). Most ticks only count timers
  // down. `calm` says the values below, read in the last full tick, still hold: they depend on each
  // side's spell runtimes and debuffs, which change only in a full tick before they are read, and on the
  // stack counters, which a swing's reactions and the Sunder decay move (a swing changes nothing else they
  // read). So calm holds while no stack counter moved. A calm tick is quiet when no swing is due,
  // neither HP clamp would act, and each side's spells and debuffs only count down
  // (arenaSpellsTickIsQuiet, debuffsTickIsQuiet); its regen pulse runs as in a full tick. Minions keep
  // the plain loop, and so does a side whose Defiance raises its attack speed: regen alone can move it across
  // the HP line. The other Godstones and mythic glyphs act only in full ticks.
  const hasteful = (p) => p.myth?.proc.defianceStat === 'ATTACK_SPEED';
  const skipQuiet = opts.quietTicks !== false && !s.hasMinions && !hasteful(aP) && !hasteful(dP);
  let calm = false;
  let qIntervalA = 0; // each side's swing interval
  let qIntervalD = 0;
  let qRegenA = 0; // the hpRegen its regen pulse reads (after Wound and Sunder)
  let qRegenD = 0;
  let qMaxA = 0; // its HP cap with the spell and Bulwark bonuses
  let qMaxD = 0;
  let qHpPctA = 0; // the HP bonus processArenaSpells clamps the caster's HP by
  let qHpPctD = 0;
  let qBulwarkA = false; // whether the loop's Bulwark clamp runs for it
  let qBulwarkD = false;

  // --- the clock (L1456045-1457455) ---
  while (A.hp > 0 && D.hp > 0 && elapsed < horizon) {
    const t = elapsed + dt;
    if (calm) {
      const sA = swingA + dt;
      const sD = swingD + dt;
      const rA = regenA + dt;
      const rD = regenD + dt;
      if (!(sA >= qIntervalA) && !(sD >= qIntervalD)
        && !(aRt && qHpPctA <= 0 && A.hp > A.maxHp) && !(qBulwarkA && A.hp > qMaxA)
        && !(dRt && qHpPctD <= 0 && D.hp > D.maxHp) && !(qBulwarkD && D.hp > qMaxD)
        && (!aRt || arenaSpellsTickIsQuiet(aRt, A, D, dt, lockedOutAfter(A, dt)))
        && (!dRt || arenaSpellsTickIsQuiet(dRt, D, A, dt, lockedOutAfter(D, dt)))
        && (dDebuffs.length === 0 || debuffsTickIsQuiet(dDebuffs, dt))
        && (aDebuffs.length === 0 || debuffsTickIsQuiet(aDebuffs, dt))) {
        const start = events.length;
        s.timestamp = t;
        swingA = sA;
        swingD = sD;
        countDown(A, dt);
        countDown(D, dt);
        if (aRt) advanceQuietSpells(aRt, dt);
        if (dRt) advanceQuietSpells(dRt, dt);
        if (dDebuffs.length > 0) advanceQuietDebuffs(dDebuffs, dt);
        if (aDebuffs.length > 0) advanceQuietDebuffs(aDebuffs, dt);
        // the regen pulse of the full tick below (every REGEN_PULSE_MS), on the entity itself: the buffed
        // copy it runs on there differs from the entity only in hpRegen, which is set for the call
        if (rA >= REGEN_PULSE_MS) {
          const own = A.hpRegen;
          A.hpRegen = qRegenA;
          const ra = applyRegen(A, rA, qMaxA);
          A.hpRegen = own;
          regenA = ra.timer;
          if (ra.healed > 0 && log) events.push(duelEvent(t, 'attacker_regen', ra.healed, A, D, false));
          if (ra.overflow > 0 && A.shieldMax > 0 && A.shieldHp < A.shieldMax) A.shieldHp = Math.min(A.shieldMax, A.shieldHp + ra.overflow);
        } else regenA = rA;
        if (rD >= REGEN_PULSE_MS) {
          const own = D.hpRegen;
          D.hpRegen = qRegenD;
          const rd = applyRegen(D, rD, qMaxD);
          D.hpRegen = own;
          regenD = rd.timer;
          if (rd.healed > 0 && log) events.push(duelEvent(t, 'defender_regen', rd.healed, A, D, false));
          if (rd.overflow > 0 && D.shieldMax > 0 && D.shieldHp < D.shieldMax) D.shieldHp = Math.min(D.shieldMax, D.shieldHp + rd.overflow);
        } else regenD = rD;
        const rows = events.length > start; // regen rows, with log only
        if (s.stacksActive) {
          const lostA = aStack.tick(dt);
          const lostD = dStack.tick(dt);
          if (lostA || lostD) calm = false;
          if (rows) {
            const sa = aStack.snapshot();
            const sd = dStack.snapshot();
            for (let i = start; i < events.length; i++) {
              const ev = events[i];
              ev.attackerBulwarkStacks = sa.bulwarkStacks;
              ev.attackerSunderStacks = sa.sunderStacks;
              ev.defenderBulwarkStacks = sd.bulwarkStacks;
              ev.defenderSunderStacks = sd.sunderStacks;
            }
          }
        }
        if (rows && s.hasShields) R.tagShieldSnapshots(start);
        elapsed = t;
        continue;
      }
    }
    // the stack counters at the start of the tick: the tick's own reads below all see these
    const aSelf0 = s.stacksActive ? aStack.selfStacks() : 0;
    const aTarget0 = s.stacksActive ? aStack.targetStacks() : 0;
    const dSelf0 = s.stacksActive ? dStack.selfStacks() : 0;
    const dTarget0 = s.stacksActive ? dStack.targetStacks() : 0;
    s.timestamp = t;
    if (ramps) {
      const e = t - combatStart;
      s.damageMult = pvpDamageRampMult(balance.damageRamp, e) * pvpLateFightDamageMult(balance.lateFightDamage, e);
    }
    const start = events.length;

    if (s.hasMinions) { // L1456105-1456165; a risen minion's Death Ward leaves the shield (2.8.2 L1608624-1608700)
      if (aMin && advanceMinionRespawn(aMin, dt)) {
        A.shieldHp = expireMinionDeathWard(aMin, A.shieldHp);
        if (log) events.push({ ...duelEvent(t, 'attacker_minion_summoned', 0, A, D), ...minionSummonMeta(aMin) });
      }
      if (dMin && advanceMinionRespawn(dMin, dt)) {
        D.shieldHp = expireMinionDeathWard(dMin, D.shieldHp);
        if (log) events.push({ ...duelEvent(t, 'defender_minion_summoned', 0, A, D), ...minionSummonMeta(dMin) });
      }
    }
    swingA += dt;
    swingD += dt;
    regenA += dt;
    regenD += dt;
    countDown(A, dt); // the client runs paralyze A, D, silence A, D, fear A, D: independent fields
    countDown(D, dt);

    // spells (L1456266-1456420): Bulwark's max-HP share feeds each caster's spell heal cap
    let aMaxHp = A.maxHp;
    let dMaxHp = D.maxHp;
    const aStackHp = s.stacksActive && aStack.active ? aStack.selfModifiers().hpPercent : 0;
    const dStackHp = s.stacksActive && dStack.active ? dStack.selfModifiers().hpPercent : 0;
    const aBuffBefore = aMods;
    const dBuffBefore = dMods;
    let aBuff = null;
    let dBuff = null;
    // hold window 1: control the attacker's spells put on the defender waits for the defender's casts
    if (symmetric) readCc(D, ccBefore);
    if (aRt) {
      aSpellIn.timestamp = t;
      aSpellIn.damageMult = s.damageMult;
      aSpellIn.targetSpellResistBonus = dBuffBefore?.spellResist ?? 0;
      aSpellIn.casterHpPercentBonus = aStackHp;
      const rows = processArenaSpells(aRt, aSpellIn, aLane);
      for (let i = 0; i < rows.length; i++) events.push(rows[i]);
      takeBreaks(aSpellIn.procs, aP, dP);
      aMods = spellsOut.buffModifiers;
      aBuff = aMods;
      aMaxHp = getBuffedMaxHp(A.maxHp, aBuff.hpPercent);
      qHpPctA = (aBuff.hpPercent ?? 0) + aStackHp;
    }
    let heldCc = symmetric && holdCc(ccBefore, D, null, ccHeld);
    if (dRt) {
      dSpellIn.timestamp = t;
      dSpellIn.damageMult = s.damageMult;
      dSpellIn.targetSpellResistBonus = aBuffBefore?.spellResist ?? 0;
      dSpellIn.casterHpPercentBonus = dStackHp;
      const rows = processArenaSpells(dRt, dSpellIn, dLane);
      for (let i = 0; i < rows.length; i++) events.push(rows[i]);
      takeBreaks(dSpellIn.procs, dP, aP);
      dMods = spellsOut.buffModifiers;
      dBuff = dMods;
      dMaxHp = getBuffedMaxHp(D.maxHp, dBuff.hpPercent);
      qHpPctD = (dBuff.hpPercent ?? 0) + dStackHp;
    }
    if (heldCc) releaseCc(ccHeld, D, null);
    // Bulwark's max-HP bonus stacks on the spell one and clamps HP (L1456422-1456487)
    qBulwarkA = false;
    qBulwarkD = false;
    if (s.stacksActive) {
      if (aStack.active) {
        const m = aStack.selfModifiers();
        if (m.hpPercent > 0) {
          qBulwarkA = true;
          aMaxHp = getBuffedMaxHp(A.maxHp, (aBuff ? aBuff.hpPercent : 0) + m.hpPercent);
          if (A.hp > aMaxHp) A.hp = aMaxHp;
        }
      }
      if (dStack.active) {
        const m = dStack.selfModifiers();
        if (m.hpPercent > 0) {
          qBulwarkD = true;
          dMaxHp = getBuffedMaxHp(D.maxHp, (dBuff ? dBuff.hpPercent : 0) + m.hpPercent);
          if (D.hp > dMaxHp) D.hp = dMaxHp;
        }
      }
    }

    // debuff ticks: the defender's first (L1456488-1456637), then the attacker's (L1456638-1456788)
    if (dDebuffs.length > 0) tickDebuffs(dDebuffs, D, 'attacker', t);
    if (aDebuffs.length > 0) tickDebuffs(aDebuffs, A, 'defender', t);

    if (s.hasProcs) {
      R.flushMythicBlasts(aBuffBefore?.spellResist ?? 0, dBuffBefore?.spellResist ?? 0);
      if (A.hp > 0 && D.hp > 0) {
        R.secondWind('attacker', aMaxHp);
        R.secondWind('defender', dMaxHp);
      }
    }

    // killed by a spell or DoT: no regen, no swings this tick (L1456789-1456796, tail L1457375-1457455)
    if (A.hp <= 0 || D.hp <= 0) {
      if (s.hasMinions) R.finishMinionTick(start);
      pushDeath(t, false);
      if (log && s.hasShields) R.tagShieldSnapshots(start);
      if (log && s.hasMinions) R.tagMinionSnapshots(start);
      elapsed = t;
      break;
    }

    // timed buffs on copies (L1456797-1456826)
    const aE = aBuff && hasActiveBuffs(aBuff) ? applyBuffsToEntity(A, aBuff) : A;
    const dE = dBuff && hasActiveBuffs(dBuff) ? applyBuffsToEntity(D, dBuff) : D;

    // regen with Wound (percent) and Siegebreaker mark (points, floor 0) reductions (L1456827-1456988)
    const aWound = aDebuffs.length > 0 ? computeDebuffModifiers(aDebuffs).regenReductionPercent : 0;
    const dWound = dDebuffs.length > 0 ? computeDebuffModifiers(dDebuffs).regenReductionPercent : 0;
    const aRegen0 = aE.hpRegen;
    const dRegen0 = dE.hpRegen;
    if (aWound > 0) aE.hpRegen = aE.hpRegen * (1 - aWound / 100);
    if (dWound > 0) dE.hpRegen = dE.hpRegen * (1 - dWound / 100);
    if (s.stacksActive) {
      const onA = dStack.targetModifiers().hpRegenReductionPercent;
      const onD = aStack.targetModifiers().hpRegenReductionPercent;
      if (onA > 0) aE.hpRegen = Math.max(0, aE.hpRegen - onA);
      if (onD > 0) dE.hpRegen = Math.max(0, dE.hpRegen - onD);
    }
    qRegenA = aE.hpRegen;
    qRegenD = dE.hpRegen;
    qMaxA = aMaxHp;
    qMaxD = dMaxHp;
    const ra = applyRegen(aE, regenA, aMaxHp);
    regenA = ra.timer;
    aE.hpRegen = aRegen0;
    A.hp = aE.hp;
    if (ra.healed > 0 && log) events.push(duelEvent(t, 'attacker_regen', ra.healed, A, D, false));
    if (ra.overflow > 0 && A.shieldMax > 0 && A.shieldHp < A.shieldMax) {
      A.shieldHp = Math.min(A.shieldMax, A.shieldHp + ra.overflow);
      if (aE !== A) aE.shieldHp = A.shieldHp;
    }
    const rd = applyRegen(dE, regenD, dMaxHp);
    regenD = rd.timer;
    dE.hpRegen = dRegen0;
    D.hp = dE.hp;
    if (rd.healed > 0 && log) events.push(duelEvent(t, 'defender_regen', rd.healed, A, D, false));
    if (rd.overflow > 0 && D.shieldMax > 0 && D.shieldHp < D.shieldMax) {
      D.shieldHp = Math.min(D.shieldMax, D.shieldHp + rd.overflow);
      if (dE !== D) dE.shieldHp = D.shieldHp;
    }

    // hold window 2: control the attacker's swing and minion put on the defender waits for the defender's
    if (symmetric) readCc(D, ccBefore);
    // the attacker swings first (L1456989-1457109) ...
    const undoElusiveA = R.applyElusiveToSwinger(aE, aStack);
    const undoMythicA = R.applyMythicToSwinger(aE, aP.myth, dE);
    const attackA = aE.attack;
    aE.attack = weakenedAttack(attackA, aDebuffs);
    const intervalA = Math.round(1000 / slowedAttackSpeed(aE.attackSpeed, aDebuffs));
    qIntervalA = intervalA;
    if (swingA >= intervalA) {
      swingA -= intervalA;
      swing(aE, dE, A, D, t, true, aMaxHp, dMin, aDebuffs, dStack, aStack);
    }
    aE.attack = attackA;
    undoMythicA();
    undoElusiveA();
    if (aMin) R.minionStrike(aMin, 'attacker', D, dE, dStack, aStack, dMin, aE);
    heldCc = symmetric && holdCc(ccBefore, D, dE, ccHeld);

    // ... then the defender, even if the attacker's swing killed it (L1457110-1457230)
    const undoElusiveD = R.applyElusiveToSwinger(dE, dStack);
    const undoMythicD = R.applyMythicToSwinger(dE, dP.myth, aE);
    const attackD = dE.attack;
    dE.attack = weakenedAttack(attackD, dDebuffs);
    const intervalD = Math.round(1000 / slowedAttackSpeed(dE.attackSpeed, dDebuffs));
    qIntervalD = intervalD;
    if (swingD >= intervalD) {
      swingD -= intervalD;
      if (dVariance > 0) {
        // not the client's arena: the Fortress boss port's per-swing spread (see opts.defenderDamageVariance)
        const base = dE.attack;
        dE.attack = Math.round(base * (1 + dVariance * (2 * varianceLane() - 1)));
        swing(dE, aE, D, A, t, false, dMaxHp, aMin, dDebuffs, aStack, dStack);
        dE.attack = base;
      } else {
        swing(dE, aE, D, A, t, false, dMaxHp, aMin, dDebuffs, aStack, dStack);
      }
    }
    dE.attack = attackD;
    undoMythicD();
    undoElusiveD();
    if (dMin) R.minionStrike(dMin, 'defender', A, aE, aStack, dStack, aMin, dE);
    if (heldCc) releaseCc(ccHeld, D, dE);

    if (s.hasProcs) {
      R.flushMythicBlasts(aBuffBefore?.spellResist ?? 0, dBuffBefore?.spellResist ?? 0);
      R.secondWind('attacker', aMaxHp);
      R.secondWind('defender', dMaxHp);
    }

    // end of tick (L1457231-1457309)
    if (s.hasMinions) R.finishMinionTick(start);
    calm = skipQuiet && !aP.broke && !dP.broke;
    if (s.stacksActive) {
      aStack.tick(dt);
      dStack.tick(dt);
      // a swing's reactions or the Sunder decay moved a counter: the values read above are stale
      if (aStack.selfStacks() !== aSelf0 || aStack.targetStacks() !== aTarget0
        || dStack.selfStacks() !== dSelf0 || dStack.targetStacks() !== dTarget0) calm = false;
      if (log) {
        const sa = aStack.snapshot();
        const sd = dStack.snapshot();
        for (let i = start; i < events.length; i++) {
          const ev = events[i];
          ev.attackerBulwarkStacks = sa.bulwarkStacks;
          ev.attackerSunderStacks = sa.sunderStacks;
          ev.defenderBulwarkStacks = sd.bulwarkStacks;
          ev.defenderSunderStacks = sd.sunderStacks;
        }
      }
    }
    if (log && s.hasShields) R.tagShieldSnapshots(start);
    elapsed = t;
    if (A.hp <= 0 || D.hp <= 0) {
      pushDeath(t, true);
      if (log && s.hasShields) R.tagShieldSnapshots(start);
      if (log && s.hasMinions) R.tagMinionSnapshots(start);
      break;
    }
    if (log && s.hasMinions) R.tagMinionSnapshots(start);
    if (!log && events.length > 0) events.length = 0;
  }

  // --- the result (L1457456-1457621) ---
  let attackerWon;
  if (A.hp > 0 && D.hp > 0) {
    // time up (2.9.8 L1695817-1695866): clamp to max HP; strictly more tie-break HP wins. A balance's
    // minionTieBreakCredit (DEFAULT: the demon pacts) counts a living minion's HP for its owner
    // (minionTieBreakHp); other species and configs without a credit compare raw HP.
    A.hp = Math.min(A.hp, A.maxHp);
    D.hp = Math.min(D.hp, D.maxHp);
    const credit = balance.minionTieBreakCredit;
    const aCredit = aMin && credit ? credit[aMin.species] : undefined;
    const dCredit = dMin && credit ? credit[dMin.species] : undefined;
    const aTie = minionTieBreakHp(A.hp, aMin, aCredit);
    const dTie = minionTieBreakHp(D.hp, dMin, dCredit);
    attackerWon = aTie > dTie;
    const from = events.length;
    if (log) {
      const ev = duelEvent(elapsed, 'time_up', 0, A, D, false);
      if (aCredit !== undefined || dCredit !== undefined) {
        ev.attackerTieBreakHp = Math.round(aTie);
        ev.defenderTieBreakHp = Math.round(dTie);
      }
      events.push(ev);
    }
    if (s.hasMinions) R.killMinionsOfDead(!attackerWon, attackerWon);
    if (log) {
      events.push(duelEvent(elapsed, attackerWon ? 'defender_dead' : 'attacker_dead', 0, A, D, false));
      if (s.hasShields) R.tagShieldSnapshots(from);
      if (s.hasMinions) R.tagMinionSnapshots(from);
    }
  } else if (A.hp <= 0 && D.hp <= 0) {
    attackerWon = A.hp > D.hp; // mutual kill (L1457525-1457545)
  } else {
    attackerWon = D.hp <= 0;
  }
  if (!log) events.length = 0;

  const out = {
    ticks: events,
    totalDuration: elapsed,
    attackerWon,
    attackerMaxHp: A.maxHp,
    defenderMaxHp: D.maxHp,
    attackerHpRemaining: Math.max(0, A.hp),
    defenderHpRemaining: Math.max(0, D.hp),
  };
  if (A.shieldMax > 0) out.attackerShieldMax = A.shieldMax;
  if (D.shieldMax > 0) out.defenderShieldMax = D.shieldMax;
  if (A.shieldMax > 0) out.attackerShieldVariant = classifyShieldVariant(a8);
  if (D.shieldMax > 0) out.defenderShieldVariant = classifyShieldVariant(a9);
  return out;
}

/**
 * The 14 simulateArenaPvP arguments of one side, from a Fighter (types.js). Stats get the live arena's
 * HP buff at the fighter's own level (DEFAULT_PVP_BALANCE; runDuel re-buffs both sides at the attacker's
 * level). `level` is carried for that. Generic sigils are the equipped slots and stack sources;
 * `utility` is the Summon / Shield slot (the Form slot for a Druid). `ancient` is owned but not cast:
 * the arena loop has no Transform trigger (see the slice notes).
 * @param {import('../types.js').Fighter & {form?: 'BEAR'|'WOLF'|null}} f
 */
export function fighterDuelArgs(f) {
  const playerClass = f.class;
  const spec = f.spec ?? null;
  // buildFighter emits formKind (and formConfig.form); accept those as well as an explicit `form`.
  const form = f.form ?? f.formKind ?? f.formConfig?.form ?? null;
  const druid = playerClass === 'MYSTIC' && spec === 'MYSTIC_DRUID';
  const sigils = f.sigils ?? [];
  const generic = sigils.map((x) => x.species);
  const ownedSigils = [...sigils, f.utility, f.ancient].filter(Boolean).map((x) => ({
    species: x.species,
    level: x.level,
    activationCondition: f.conditions?.[x.species],
  }));
  const state = {
    ownedSigils,
    equippedSpecies: druid ? [] : generic,
    druidEquippedSpecies: druid ? generic : [],
    utilitySlotSpecies: druid ? null : f.utility?.species ?? null,
    druidUtilitySlotSpecies: druid ? f.utility?.species ?? null : null,
    altarTier: f.altarTier ?? 1,
  };
  const glyphs = glyphCombatMods(f.glyphMods ?? [], playerClass, spec);
  const { stats } = completeDuelStats(f.stats, playerClass, form);
  Object.assign(stats, stanceRuntimeFields(getEquippedStanceConfig(state, playerClass)));
  return {
    stats: applyPvpHpBuff(stats, getPvpHpMultiplier(f.level, DEFAULT_PVP_BALANCE)),
    level: f.level,
    spells: buildCombatSpells(state, playerClass, spec, form, glyphs.mods),
    equipped: generic,
    glyphCombat: glyphs.combat,
    shield: getEquippedShieldConfig(state, spec, glyphs.mods),
    stackCtx: { playerClass, activeSpec: spec, form },
    summon: getEquippedSummonConfig(state, glyphs.mods),
  };
}

/**
 * One duel between two Fighters (rebuild-plan §2.3). `log` defaults to false (the event-free mode).
 * Both sides take the HP multiplier at the attacker's level, the defender's when the attacker has none
 * (applyPvpHpBuffPair; updates-2.8.2.md §1).
 * @param {{attacker: Object, defender: Object, rng: () => number, log?: boolean, balance?: Object}} p
 *   attacker / defender: Fighters, or the output of fighterDuelArgs. `balance` defaults to the live
 *   DEFAULT_PVP_BALANCE.
 * @returns {DuelSummary & {result: ArenaPvpResult}}
 */
export function runDuel({ attacker, defender, rng, log = false, balance = DEFAULT_PVP_BALANCE, quietTicks }) {
  const a = attacker.stackCtx ? attacker : fighterDuelArgs(attacker);
  const d = defender.stackCtx ? defender : fighterDuelArgs(defender);
  const [aStats, dStats] = applyPvpHpBuffPair(a.stats, d.stats, a.level, d.level, balance);
  const r = simulateArenaPvP(
    aStats, dStats, a.spells, d.spells, a.equipped, d.equipped, a.glyphCombat, d.glyphCombat,
    a.shield, d.shield, a.stackCtx, d.stackCtx, a.summon, d.summon, { rng, log, balance, quietTicks },
  );
  const timedOut = r.attackerHpRemaining > 0 && r.defenderHpRemaining > 0;
  const summary = {
    winner: r.attackerWon ? 'attacker' : 'defender',
    attackerWon: r.attackerWon,
    timeMs: r.totalDuration,
    timedOut,
    attackerHpLeft: r.attackerHpRemaining,
    defenderHpLeft: r.defenderHpRemaining,
    attackerMaxHp: r.attackerMaxHp,
    defenderMaxHp: r.defenderMaxHp,
    result: r,
  };
  if (log) summary.log = r.ticks;
  return summary;
}
