// PVP hit resolution: rating fraction, HP regen pulse and one swing (module 5399 helpers).
// Rules: Game/combat-pvp.md §5-§7. Entities are plain mutable objects (core/entity.js shape plus the
// status fields paralyzedMs, fearedMs, silencedMs, staggerStacks, blinded); rng is always the last
// randomness argument and draws happen in the client's order (draw order is behaviour).
import { rollStanceDaze, dazedMissChance, rollShieldBash } from '../core/stances.js';
import { PVP_RATING } from '../../game/stats.js';
import { rollAttackDamage, rollPenetrationCritMult, rollDisruption, PARALYZE_DURATION_MS, STAGGER_STUN_MS } from '../core/rolls.js';
import { absorbWithShield, regenShieldRefillAmount } from '../core/shield.js';
import { damageMinion, minionDeathMeta } from '../core/minions.js';
import { lane } from '../rng.js';
import { rampDamage, minionPierceShare } from './balance.js';
import { rollGodstoneMitigate, rollGodstoneStrikes } from '../core/godstones.js';
import { mythicCcMs, rollMythicRiposte } from '../core/mythicGlyph.js';
import { arenaBarrierSurge, shieldJustBroke, surgeExtra } from './procs.js';

/** Regen pulse period (module 5399 slot9, L1457661-1457662). */
export const REGEN_PULSE_MS = 100;
/** Pulses per second divisor (slot10, L1457663-1457664). */
export const REGEN_PULSES_PER_SECOND = 10;

// port of pvpRatingToFraction L1452748-1452763
/** `r / (r + K)` for r > 0 (K = 200), else 0. Never reaches 1. */
export function pvpRatingToFraction(rating) {
  if (rating <= 0) return 0;
  return rating / (rating + PVP_RATING.K);
}

// port of pvpRatedDamage 2.9.3 L1650262-1650306 (combat-pvp.md §5, 2.9.3 addendum): a hit on or by a minion.
/** `dmg <= 0` -> `dmg`; else × (1 + f(atk)) rounded when atk > 0, then × (1 − f(def)) rounded, min 1, when def > 0. */
export function pvpRatedDamage(dmg, atkRating, defRating) {
  if (dmg <= 0) return dmg;
  let x = dmg;
  if (atkRating > 0) x = Math.round(dmg * (1 + pvpRatingToFraction(atkRating)));
  if (defRating > 0) x = Math.max(1, Math.round(x * (1 - pvpRatingToFraction(defRating))));
  return x;
}

// port of applyRegen L1452765-1452839
/**
 * One call per tick with the accumulating regen `timer`. Below 100 ms nothing happens. At or above it
 * the timer drops by 100 and, when `hpRegen > 0`, one pulse of
 * `max(1, round(rawMaxHp * hpRegen / 100 / 10))` HP heals `e.hp` up to `buffedMaxHp` (default
 * `e.maxHp`). Mutates `e.hp`. `overflow` is the shield refill from the pulse (the part that did not fit
 * as HP, or the whole pulse with `e.shieldRegenAlwaysRefills`); at full HP it is the whole pulse
 * (not passed through the always-refills switch, as in the client).
 * Wound / mark regen reductions are the caller's (they lower `e.hpRegen` first).
 * @returns {{timer:number, healed:number, overflow:number}}
 */
export function applyRegen(e, timer, buffedMaxHp) {
  if (!(timer >= REGEN_PULSE_MS)) return { timer, healed: 0, overflow: 0 };
  const next = timer - REGEN_PULSE_MS;
  if (e.hpRegen <= 0) return { timer: next, healed: 0, overflow: 0 };
  const max = buffedMaxHp == null ? e.maxHp : buffedMaxHp;
  const amount = Math.max(1, Math.round((e.rawMaxHp * e.hpRegen) / 100 / REGEN_PULSES_PER_SECOND));
  if (!(e.hp < max)) return { timer: next, healed: 0, overflow: amount };
  const before = e.hp;
  e.hp = Math.min(max, e.hp + amount);
  const healed = e.hp - before;
  return { timer: next, healed, overflow: regenShieldRefillAmount(amount, healed, e.shieldRegenAlwaysRefills) };
}

// port of processAttack.mitigate L1452937-1453003 (same sequence on the penetration path L1453430-1453528)
// Not applyDamageReduction: the client applies DR whenever dr > 0, even for 0 damage (gives 1).
// 2.8.2 ends both copies with the fight's damage ramp (L1604232, L1604719; updates-2.8.2.md §2).
export function mitigate(x, atk, def, damageMult) {
  if (def.damageReduction > 0) x = Math.max(1, Math.round(x * (1 - def.damageReduction / 100)));
  if (atk.pvpAttack > 0) x = Math.round(x * (1 + pvpRatingToFraction(atk.pvpAttack)));
  if (def.pvpDefense > 0) x = Math.max(1, Math.round(x * (1 - pvpRatingToFraction(def.pvpDefense))));
  return rampDamage(x, damageMult);
}

// port of processAttack.applyLifesteal L1453004-1453045
// Heals from post-mitigation damage, including the part the shield absorbed. Mutates atk.hp.
function applyLifesteal(atk, dmg, maxHp) {
  if (atk.lifesteal > 0 && atk.hp > 0 && atk.hp < maxHp) {
    const heal = Math.floor((dmg * atk.lifesteal) / 100);
    if (heal > 0) atk.hp = Math.min(maxHp, atk.hp + heal);
  }
}

// Shield first, remainder to HP (no mitigation argument in PVP: 1 shield point absorbs 1 damage).
function strike(def, dmg) {
  const r = absorbWithShield(def.shieldHp, dmg);
  def.shieldHp = r.shieldHp;
  def.hp -= r.hpDamage;
}

/**
 * The Godstone and mythic glyph runtimes of one swing (3.0.2), reused from swing to swing. The two `Broke`
 * flags are set here when that side's shield breaks; the resolver clears them (Shatter).
 * @typedef {Object} SwingProcs
 * @property {Object|null} strikerGod  the swinger's Godstone runtime
 * @property {Object|null} targetGod
 * @property {Object|null} strikerMyth  the swinger's mythic glyph runtime
 * @property {Object|null} targetMyth
 * @property {number} strikerShieldBase  shieldBaseFor, the base of Barrier Surge
 * @property {number} targetShieldBase
 * @property {boolean} strikerBroke
 * @property {boolean} targetBroke
 */

// port of processAttack L1452841-1453843
/**
 * Resolves one swing of `atk` against `def` and mutates both. Check order: paralyzed, feared, blinded
 * (each loses the swing; blind is consumed), a living `defMinion` (the swing and its double hit hit the
 * minion: no avoid roll, no DR or PVP), then ONE avoid roll `rng()*100 < block + miss`, then the hit
 * or avoided path (combat-pvp.md §6). Penetration works only when the defender's miss is exactly 0.
 *
 * Draw order: [avoid roll if block+miss > 0], crit, [double hit if doubleHit > 0], then on the hit path
 * [blind], [paralyze], [disruption] (each only when its guard passes; see the guards in the body). The
 * avoided-and-penetrating path draws only the penetration crit (when critChance > 0).
 *
 * Event labels: the swing events (hit, crit, lost swing) name the swinger's side; avoid, minion and
 * proc events (blinded, paralyzed, silenced, ...) name the target's side. `attackerHpAfter` /
 * `defenderHpAfter` here are the swinger's and target's HP (clamped at 0), as processAttack builds
 * them; the resolver then re-stamps every swing row with the arena attacker's and defender's HP, as
 * the client does (see Game/combat-pvp.md §11). `log=false` skips building events (state changes are identical).
 *
 * @param {Object} atk the swinger
 * @param {Object} def the target
 * @param {number} t timestamp (ms) put on every event
 * @param {boolean} atkIsAttacker whether the swinger is the arena attacker (labels only)
 * @param {number|null} maxHp the swinger's lifesteal cap; null or undefined means `atk.maxHp`
 * @param {Object|null} defMinion the target's minion (core/minions.js), or null
 * @param {() => number} rng
 * @param {boolean} [log=true]
 * @param {number} [damageMult=1] the fight's damage ramp this tick (resolver; pvp/balance.js)
 * @param {SwingProcs|null} [procs=null] null when neither side has a Godstone or a mythic glyph
 * @param {number} [pierceFactor=0] the config's minionPierce.attackFactor (3.0.9, combat-pvp.md §5)
 * @returns {Array<Object>} events in order ([] when log is false)
 */
export function processAttack(atk, def, t, atkIsAttacker, maxHp, defMinion, rng, log = true, damageMult = 1, procs = null, pierceFactor = 0) {
  const events = [];
  const cap = maxHp == null ? atk.maxHp : maxHp;
  const S = atkIsAttacker ? 'attacker' : 'defender'; // swinger side
  const T = atkIsAttacker ? 'defender' : 'attacker'; // target side
  const X = lane(rng, S); // the swinger's lanes (engine/rng.js laneRng); a plain rng is its own lanes
  const emit = (type, damage, extra) => {
    if (!log) return;
    const ev = { timestamp: t, type, damage, attackerHpAfter: Math.max(0, atk.hp), defenderHpAfter: Math.max(0, def.hp) };
    events.push(extra ? Object.assign(ev, extra) : ev);
  };

  const strikerMyth = procs === null ? null : procs.strikerMyth;
  // after damage to a shield that had `before` HP (3.0.2 surgeAfter): the break flag, then Barrier Surge
  const surgeAfter = (entity, before) => {
    if (procs === null || !shieldJustBroke(entity, before)) return;
    const own = entity === atk;
    if (own) procs.strikerBroke = true;
    else procs.targetBroke = true;
    const surge = arenaBarrierSurge(
      entity, own ? procs.strikerGod : procs.targetGod, before, own ? procs.strikerShieldBase : procs.targetShieldBase);
    if (surge > 0) emit(`${own ? S : T}_regen`, 0, surgeExtra(entity, surge));
  };

  const rollDaze = () => {
    if (def.hp <= 0) return;
    const r = rollStanceDaze(atk, def.dazedMs ?? 0, lane(X, 'daze'));
    if (r.procced) {
      def.dazedMs = r.dazedMs;
      emit(`${T}_dazed`, 0, { dazeMs: r.durationMs });
    }
  };

  if (atk.paralyzedMs > 0) { emit(`${S}_paralyze`, 0); return events; } // L1452886-1452892, 1453817-1453841
  if (atk.fearedMs > 0) { emit(`${S}_fear`, 0); return events; } // L1452895-1452901, 1453788-1453816
  if (atk.blinded) { atk.blinded = false; emit(`${S}_blind`, 0); rollDaze(); return events; } // L1452903-1452905, 1453755-1453787

  if (defMinion && defMinion.alive) { // L1452906-1452912, 1453570-1453754
    const roll = rollAttackDamage(atk, X, strikerMyth);
    const strikes = [{ damage: roll.damage, isCrit: roll.isCrit, doubleHit: false, tag: roll.mythicGlyph }];
    if (roll.isDoubleHit) {
      const dhc = roll.doubleHitCrit === true;
      strikes.push({ damage: roll.doubleHitDamage, isCrit: dhc, doubleHit: true, tag: dhc ? 'twin_fang' : undefined });
    }
    let thorns = 0;
    // 3.0.9 L1784577-1784660: part of each strike also hits the owner, whatever the minion blocked or had left
    const pierceShare = minionPierceShare(atk.penetration, pierceFactor) * (1 - def.damageReduction / 100);
    for (const s of strikes) {
      if (!defMinion.alive) break;
      const rated = rampDamage(pvpRatedDamage(s.damage, atk.pvpAttack, def.pvpDefense), damageMult);
      const r = damageMinion(defMinion, rated, { swing: !s.doubleHit, followUp: s.doubleHit, penetration: atk.penetration }, lane(X, 'minion-block'));
      thorns += r.thorns ?? 0;
      const pierce = pierceShare > 0 && def.hp > 0 ? Math.round(rated * pierceShare) : 0;
      const shieldBefore = def.shieldHp;
      if (pierce > 0) strike(def, pierce);
      applyLifesteal(atk, r.dealt, cap);
      const extra = {};
      if (s.isCrit) extra.isCrit = true;
      if (s.doubleHit) extra.doubleHit = true;
      if (r.blocked) extra.minionBlocked = true;
      if (pierce > 0) extra.minionPierce = pierce;
      const tag = r.undying ? 'undying_servant' : s.tag;
      if (tag !== undefined) extra.mythicGlyph = tag;
      emit(`${T}_minion_damaged`, r.dealt, extra);
      if (pierce > 0) surgeAfter(def, shieldBefore);
      if (r.died) emit(`${T}_minion_dead`, 0, minionDeathMeta(defMinion));
    }
    if (thorns > 0 && atk.hp > 0 && def.hp > 0) {
      const before = atk.shieldHp;
      const absorbed = absorbWithShield(before, thorns);
      atk.shieldHp = absorbed.shieldHp;
      atk.hp -= absorbed.hpDamage;
      emit(`${T}_minion_thorns`, thorns);
      surgeAfter(atk, before);
    }
    return events;
  }

  const miss = dazedMissChance(def.missChance, def.dazedMs ?? 0, atk);
  const avoid = def.blockChance + miss;
  if (avoid > 0 && lane(X, 'avoid')() * 100 < avoid) { // L1452914-1452927: one roll for block and miss together
    // AVOIDED path L1453403-1453569
    let dealt = 0;
    const before = def.shieldHp;
    if (atk.penetration > 0 && miss === 0) {
      const base = Math.round((atk.attack * atk.penetration) / 100);
      const raw = Math.round(base * rollPenetrationCritMult(atk, X));
      dealt = mitigate(raw, atk, def, damageMult);
      strike(def, dealt);
      applyLifesteal(atk, dealt, cap);
    }
    const riposte = procs !== null && def.hp > 0 && rollMythicRiposte(procs.targetMyth);
    emit(`${T}_${miss > 0 ? 'miss' : 'block'}`, dealt, riposte ? { mythicGlyph: 'riposte' } : undefined);
    surgeAfter(def, before);
    if (miss === 0 && def.hp > 0) {
      const bash = rollShieldBash(def, lane(X, 'bash'));
      if (bash > 0) {
        const stun = procs === null ? bash : mythicCcMs(procs.targetMyth, bash);
        atk.paralyzedMs = Math.max(atk.paralyzedMs ?? 0, stun);
        emit(`${S}_paralyzed`, 0, { paralyzeMs: stun, stunSource: 'SHIELD_BASH', shieldBash: true, ...(stun !== bash ? { mythicGlyph: 'lingering_shock' } : {}) });
      }
    }
    rollDaze();
    return events;
  }

  // HIT path L1452929-1453400
  const roll = rollAttackDamage(atk, X, strikerMyth);
  let dmg = mitigate(roll.damage, atk, def, damageMult);
  let extra;
  if (procs !== null) { // Aegis cuts the main hit only
    const m = rollGodstoneMitigate(def, procs.targetGod, dmg);
    dmg = m.damage;
    if (m.id !== undefined || roll.mythicGlyph !== undefined) {
      extra = { ...(m.id !== undefined ? { godstone: m.id } : {}), ...(roll.mythicGlyph !== undefined ? { mythicGlyph: roll.mythicGlyph } : {}) };
    }
  }
  let before = def.shieldHp;
  strike(def, dmg);
  applyLifesteal(atk, dmg, cap);
  emit(`${S}_${roll.isCrit ? 'crit' : 'hit'}`, dmg, extra);
  surgeAfter(def, before);
  if (roll.isDoubleHit && def.hp > 0) { // L1453096-1453141: never re-rolls avoid, crits only with Twin Fang
    const d2 = mitigate(roll.doubleHitDamage, atk, def, damageMult);
    before = def.shieldHp;
    strike(def, d2);
    applyLifesteal(atk, d2, cap);
    if (roll.doubleHitCrit) emit(`${S}_crit`, d2, { doubleHit: true, mythicGlyph: 'twin_fang' });
    else emit(`${S}_hit`, d2, { doubleHit: true });
    surgeAfter(def, before);
  }
  if (procs !== null) { // the weapon Godstone's extra strikes (3.0.2)
    for (const g of rollGodstoneStrikes(atk, procs.strikerGod, def, def.maxHp)) {
      const d = mitigate(g.raw, atk, def, damageMult);
      before = def.shieldHp;
      strike(def, d);
      applyLifesteal(atk, d, cap);
      emit(`${S}_hit`, d, { godstone: g.id });
      surgeAfter(def, before);
    }
  }

  // On-hit procs, once per swing, after the double hit (L1453143-1453400).
  if (atk.blindChance > 0 && !def.blinded && def.hp > 0 && lane(X, 'blind')() * 100 < atk.blindChance) { // L1453143-1453191
    def.blinded = true;
    emit(`${T}_blinded`, 0);
  }
  if (atk.paralyzeChance > 0 && !(def.paralyzedMs > 0) && def.hp > 0 && lane(X, 'paralyze')() * 100 < atk.paralyzeChance) { // L1453193-1453246
    const ms = mythicCcMs(strikerMyth, PARALYZE_DURATION_MS);
    def.paralyzedMs = ms;
    emit(`${T}_paralyzed`, 0, ms !== PARALYZE_DURATION_MS ? { paralyzeMs: ms, mythicGlyph: 'lingering_shock' } : undefined);
  }
  if (atk.disruptionChance > 0 && def.hp > 0) { // L1453248-1453400
    const d = rollDisruption(atk, def.silencedMs ?? 0, def.staggerStacks ?? 0, def.fearedMs ?? 0, X, strikerMyth);
    // An unknown disruptionEffect returns undefined after drawing (the client would throw); treat as no proc.
    if (d && d.procced) {
      def.silencedMs = d.silencedMs;
      def.staggerStacks = d.staggerStacks;
      def.fearedMs = d.fearedMs;
      const tag = d.mythicGlyph === undefined ? {} : { mythicGlyph: d.mythicGlyph };
      if (d.procced === 'SILENCE') emit(`${T}_silenced`, 0, d.mythicGlyph === undefined ? undefined : { silenceMs: d.silencedMs, ...tag });
      else if (d.procced === 'STAGGER') {
        emit(`${T}_staggered`, 0, { staggerStacks: d.staggerStacks, ...(d.mythicGlyph === 'crushing_weight' ? tag : {}) });
        if (d.staggerStunned) {
          const ms = d.staggerStunMs ?? STAGGER_STUN_MS;
          def.paralyzedMs = Math.max(def.paralyzedMs ?? 0, ms);
          emit(`${T}_paralyzed`, 0, { paralyzeMs: ms, ...(ms !== STAGGER_STUN_MS ? { mythicGlyph: 'lingering_shock' } : {}) });
        }
      } else emit(`${T}_feared`, 0, { fearMs: d.fearedMs, ...tag });
    }
  }
  rollDaze();
  return events;
}
