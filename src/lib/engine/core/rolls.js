// Per-swing random rolls and the flat damage-reduction step. Every roll takes the rng as its last
// argument and draws in the client's order (draw order is behaviour, rebuild-plan §6). Each draw
// reads its purpose's lane of that rng ('crit', 'double', 'disrupt'); a plain rng is its own lanes.

import { lane } from '../rng.js';
import {
  advanceMythicMomentum, consumeMythicRiposte, mythicCcMs, mythicCcTag, mythicMomentumCritBonus, rollMythicCrushingWeight, rollMythicTwinFang,
} from './mythicGlyph.js';

// Status constants: L1089570-1089584 (module 3963); values in Game/combat-pve.md §8.1.
export const DISRUPTION_SILENCE_MS = 3000;
export const STAGGER_STACKS_TO_STUN = 3;
export const STAGGER_STUN_MS = 2000;
export const FEAR_DURATION_MS = 1000;
/** Code value 1000 ms; the in-game tooltip says 2 s (combat-pve.md §8.1, UNRESOLVED server-side). */
export const PARALYZE_DURATION_MS = 1000;

// port of applyDamageReduction L1085970-1085997
/**
 * `max(1, round(damage * (1 - dr/100)))` when both `dr` and `damage` are above 0, else `damage`.
 * No rng.
 */
export function applyDamageReduction(damage, damageReductionPercent) {
  if (damageReductionPercent > 0 && damage > 0) {
    return Math.max(1, Math.round(damage * (1 - damageReductionPercent / 100)));
  }
  return damage;
}

// port of rollAttackDamage L1085998-1086047
/**
 * One swing. Draw 1 (always): crit, `rng()*100 < critChance`; crit damage is `round(attack*critDamage)`.
 * Draw 2 (only when doubleHit > 0): double hit, `rng()*100 < doubleHit`.
 * `mrt` is the swinger's mythic glyph runtime (3.0.2): an armed Riposte replaces the crit roll, Momentum
 * raises a crit's damage, and Twin Fang rolls a crit for the double hit (`doubleHitCrit`). `mythicGlyph` is the
 * log tag of the first two.
 * @param {{attack:number, critChance:number, critDamage:number, doubleHit:number}} e
 * @param {() => number} rng
 * @param {import('./mythicGlyph.js').MythicRuntime|null} [mrt]
 * @returns {{damage:number, isCrit:boolean, isDoubleHit:boolean, doubleHitDamage:number, doubleHitCrit?:true, mythicGlyph?:string}}
 */
export function rollAttackDamage(e, rng, mrt = null) {
  if (mrt !== null) return rollMythicAttackDamage(e, rng, mrt);
  const isCrit = lane(rng, 'crit')() * 100 < e.critChance;
  const damage = isCrit ? Math.round(e.attack * e.critDamage) : e.attack;
  const isDoubleHit = e.doubleHit > 0 ? lane(rng, 'double')() * 100 < e.doubleHit : false;
  return { damage, isCrit, isDoubleHit, doubleHitDamage: isDoubleHit ? e.attack : 0 };
}

// rollAttackDamage with a mythic glyph (3.0.2). The client skips the crit draw of an armed Riposte; here it is
// drawn and dropped, so the crit lane stays aligned between two builds.
function rollMythicAttackDamage(e, rng, mrt) {
  const critRoll = lane(rng, 'crit')() * 100 < e.critChance;
  const riposte = consumeMythicRiposte(mrt);
  const isCrit = riposte || critRoll;
  const bonus = isCrit ? mythicMomentumCritBonus(mrt) : 0;
  const damage = isCrit ? Math.round(e.attack * (e.critDamage + bonus)) : e.attack;
  advanceMythicMomentum(mrt, isCrit);
  const isDoubleHit = e.doubleHit > 0 ? lane(rng, 'double')() * 100 < e.doubleHit : false;
  const doubleHitCrit = isDoubleHit && rollMythicTwinFang(mrt, e.critChance);
  const out = {
    damage, isCrit, isDoubleHit, doubleHitDamage: !isDoubleHit ? 0 : doubleHitCrit ? Math.round(e.attack * e.critDamage) : e.attack,
  };
  if (doubleHitCrit) out.doubleHitCrit = true;
  if (riposte) out.mythicGlyph = 'riposte';
  else if (bonus > 0) out.mythicGlyph = 'momentum';
  return out;
}

// port of rollPenetrationCrit 2.10.2 L1127215-1127236
/** Whether a penetrating (blocked or missed) hit crits. Draws once only when critChance > 0. */
export function rollPenetrationCrit(e, rng) {
  return e.critChance > 0 && lane(rng, 'crit')() * 100 < e.critChance;
}

// port of rollPenetrationCritMult L1086048-1086072 (2.10.2 L1127199-1127213 calls rollPenetrationCrit: same draw)
/**
 * Crit multiplier for a penetrating (blocked) hit: `critDamage` on a crit, else 1.
 * Draws once only when critChance > 0.
 */
export function rollPenetrationCritMult(e, rng) {
  if (e.critChance > 0 && lane(rng, 'crit')() * 100 < e.critChance) return e.critDamage;
  return 1;
}

const tagged = (id) => (id === undefined ? null : { mythicGlyph: id });

// port of rollDisruption L1086073-1086166
/**
 * Disruption proc. `procced` is null when nothing happened, else 'SILENCE' | 'STAGGER' | 'FEAR'.
 * No draw when disruptionChance <= 0, or SILENCE with silencedMs > 0, or FEAR with fearedMs > 0.
 * Otherwise one draw: `rng()*100 >= disruptionChance` is a miss.
 * SILENCE sets silencedMs 3000; FEAR sets fearedMs 1000; STAGGER adds a stack and at 3 stacks
 * stuns (staggerStunned true, stacks reset to 0). Applying the stun duration (STAGGER_STUN_MS) is the
 * caller's job. An unknown effect draws and then returns undefined, as in the client.
 * @param {{disruptionChance:number, disruptionEffect:string}} e
 * `mrt` is the swinger's mythic glyph runtime (3.0.2): Lingering Shock lengthens the Silence, Fear or stun
 * (`staggerStunMs`), Crushing Weight adds two stacks; `mythicGlyph` is the log tag.
 * @returns {{procced:string|null, silencedMs:number, staggerStacks:number, fearedMs:number, staggerStunned:boolean,
 *   staggerStunMs?:number, mythicGlyph?:string}|undefined}
 */
export function rollDisruption(e, silencedMs, staggerStacks, fearedMs, rng, mrt = null) {
  const none = { procced: null, silencedMs, staggerStacks, fearedMs, staggerStunned: false };
  if (e.disruptionChance <= 0) return none;
  const effect = e.disruptionEffect;
  if (effect === 'SILENCE' && silencedMs > 0) return none;
  if (effect === 'FEAR' && fearedMs > 0) return none;
  if (lane(rng, 'disrupt')() * 100 >= e.disruptionChance) return none;
  if (effect === 'SILENCE') {
    const ms = mythicCcMs(mrt, DISRUPTION_SILENCE_MS);
    return { procced: 'SILENCE', silencedMs: ms, staggerStacks, fearedMs, staggerStunned: false, ...tagged(mythicCcTag(mrt, DISRUPTION_SILENCE_MS, ms)) };
  }
  if (effect === 'STAGGER') {
    const heavy = rollMythicCrushingWeight(mrt, staggerStacks + 1, STAGGER_STACKS_TO_STUN);
    const stacks = staggerStacks + (heavy ? 2 : 1);
    const stunned = stacks >= STAGGER_STACKS_TO_STUN;
    const ms = mythicCcMs(mrt, STAGGER_STUN_MS);
    const tag = heavy ? 'crushing_weight' : stunned ? mythicCcTag(mrt, STAGGER_STUN_MS, ms) : undefined;
    return {
      procced: 'STAGGER', silencedMs, staggerStacks: stunned ? 0 : stacks, fearedMs, staggerStunned: stunned,
      ...(stunned && ms !== STAGGER_STUN_MS ? { staggerStunMs: ms } : {}), ...tagged(tag),
    };
  }
  if (effect === 'FEAR') {
    const ms = mythicCcMs(mrt, FEAR_DURATION_MS);
    return { procced: 'FEAR', silencedMs, staggerStacks, fearedMs: ms, staggerStunned: false, ...tagged(mythicCcTag(mrt, FEAR_DURATION_MS, ms)) };
  }
  return undefined;
}
