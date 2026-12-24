// PVP duel reactions: stack application, thorns reflection, shields and minion bookkeeping.
// Port of the closures declared inside simulateArenaPvP (L1454739-1455733). The client captures its
// registers (entities, minions, events, timestamp, stack bundles ...) in closure slots; here they are
// fields of one explicit duel-state object, so the closures become a factory over that object.
// The 14-argument mapping of simulateArenaPvP (L1454718-1456045) is documented on createDuelState.
//
// Event semantics are the client's: for miss/block events the event type names the EVADING
// side, and blind events name the BLINDED swinger (see reactToAttack, Game/combat-pvp.md §9), and damage-carrying events are sorted into "attacker dealt" / "defender
// dealt" by the two type sets below (soul-link input).
import { ARENA_CONSTANTS } from '../../game/combatPvp.js';
import { createPlayerEntity } from '../core/entity.js';
import { absorbWithShield } from '../core/shield.js';
import { lane } from '../rng.js';
import { rampDamage } from './balance.js';
import { critDownChance, woundedLifesteal } from '../core/debuffs.js';
import {
  createGodstoneRuntime, godstoneGuardId, godstoneSecondWind, godstoneSpellsFor, hasGodstoneGuard, rollGodstoneReflect, splitReprisalThorns,
} from '../core/godstones.js';
import {
  attachMythicGlyphToMinion, createMythicRuntime, entityTargetState, foldMythicIntoAttacker, mythicDeathPactDamage, mythicDefiance,
  mythicShatter, rollMythicRiposte, rollMythicSpikedFury, takeMinionDeathPact,
} from '../core/mythicGlyph.js';
import { arenaBarrierSurge, shieldJustBroke, surgeExtra } from './procs.js';
import { applyBulwarkDr, applyElusiveBuff, applySunderToTarget, createStackCombat } from '../core/stacks.js';
import {
  createMinion, killMinion, minionDeathMeta, minionSwing, mitigateMinionHit, healMinionLifesteal, soulLinkHeal,
  damageMinion, minionDeathWardLeft, rollMinionReap, REAP_STUN_SOURCE, rollMinionSwingAvoidance, minionSwingFlag,
} from '../core/minions.js';

/**
 * @typedef {Object} DuelState
 * The captured registers of simulateArenaPvP, by name.
 * @property {Object} attacker               closure slot 2: entity from createPlayerEntity(a0)
 * @property {Object} defender               closure slot 3: entity from createPlayerEntity(a1)
 * @property {Object|null} attackerMinion    slot 4
 * @property {Object|null} defenderMinion    slot 5
 * @property {Array<Object>} events          slot 1: the shared event log (mutated in place)
 * @property {number} timestamp              slot 11: ms; the main loop assigns it before each tick
 * @property {number} tickMs                 slot 0: ARENA_CONSTANTS.TICK_INTERVAL_MS
 * @property {() => number} rng              randomness for minion crits
 * @property {Object} attackerStack          slot 6: createStackCombat bundle
 * @property {Object} defenderStack          slot 7
 * @property {boolean} stacksActive          slot 8: either bundle is active (gates stack application)
 * @property {number} attackerIronBastionPercent   slot 9: Iron Bastion thorns percent (0 = none)
 * @property {number} defenderIronBastionPercent   slot 10
 * @property {Array<Object>|null} attackerSpellRuntimes   slot 12: initSpellRuntimes(...) or null
 * @property {Array<Object>|null} defenderSpellRuntimes   slot 13
 * @property {boolean} hasMinions            either side has a minion
 * @property {boolean} hasShields            either side has shieldMax > 0
 * @property {SideProcs} attackerProcs       3.0.2: Godstones and mythic glyph of each side
 * @property {SideProcs} defenderProcs
 * @property {boolean} hasProcs              either side has one; without it none of their code runs
 */

/**
 * @typedef {Object} SideProcs
 * @property {Object|null} god    Godstone runtime (core/godstones.js)
 * @property {Object|null} myth   mythic glyph runtime (core/mythicGlyph.js)
 * @property {Object|undefined} spells  godstoneSpellsFor: the procs of this side's spell pass
 * @property {number} shieldBase  shieldBaseFor, the base of Barrier Surge
 * @property {boolean} broke      this side's shield broke since the last flushMythicBlasts (Shatter)
 */

/**
 * @typedef {Object} ReactionDeps
 * Functions that live in modules this file does not import (spells.js, pvp/attack.js); the
 * resolver wires them in.
 * @property {(runtimes: Array<Object>, species: string) => boolean} isSpellBuffActive
 * @property {(runtimes: Array<Object>) => number} activeBuffThornsPercent
 * @property {(rating: number) => number} pvpRatingToFraction
 * @property {(dmg: number, atk: number, def: number) => number} pvpRatedDamage
 */

const IRON_BASTION = 'IRON_BASTION';

/**
 * Event types whose `damage` the attacker side dealt, for Soul Link (finishMinionTick's sets, 3.0.9 L1790003 and
 * L1790011). Minion thorns are in neither set.
 */
export const ATTACKER_DAMAGE_EVENTS = new Set([
  'attacker_hit', 'attacker_crit', 'defender_block', 'defender_miss', 'attacker_spell_damage',
  'attacker_spell_dot_tick', 'attacker_spell_debuff_tick', 'attacker_thorns_reflect', 'defender_minion_damaged',
]);

/** Event types whose `damage` the defender side dealt (closure slot 15). */
export const DEFENDER_DAMAGE_EVENTS = new Set([
  'defender_hit', 'defender_crit', 'attacker_block', 'attacker_miss', 'defender_spell_damage',
  'defender_spell_dot_tick', 'defender_spell_debuff_tick', 'defender_thorns_reflect', 'attacker_minion_damaged',
]);

// port of shieldBaseFor L1455714-1455733
/**
 * Base for the shield-percent: raw max HP, times PVP_SHIELD_BASE_MULTIPLIER when the entity's
 * max HP is buffed above its raw max HP (the PVP HP buff).
 */
export function shieldBaseFor(entity) {
  return entity.maxHp > entity.rawMaxHp
    ? entity.rawMaxHp * ARENA_CONSTANTS.PVP_SHIELD_BASE_MULTIPLIER
    : entity.rawMaxHp;
}

// port of the shield setup inside simulateArenaPvP L1455734-1455812
/**
 * Fills the shield fields of one entity. cfg = {hpPercent, vampAlwaysRefills?, regenAlwaysRefills?} or
 * nullish. shieldMax = floor(shieldBase * hpPercent / 100) when hpPercent > 0, else 0; shieldHp starts full.
 */
export function initEntityShield(entity, cfg) {
  entity.shieldMax = cfg && cfg.hpPercent > 0 ? Math.floor((shieldBaseFor(entity) * cfg.hpPercent) / 100) : 0;
  entity.shieldHp = entity.shieldMax;
  entity.shieldVampAlwaysRefills = cfg == null ? undefined : cfg.vampAlwaysRefills;
  entity.shieldRegenAlwaysRefills = cfg == null ? undefined : cfg.regenAlwaysRefills;
}

// port of simulateArenaPvP setup L1454718-1455812 (arguments a0-a13, positional in the client)
/**
 * Builds the duel state from the client's 14 positional arguments, named:
 *   a0 attackerStats, a1 defenderStats (ComputedStats-shaped)      a2/a3 spells (the caller builds the
 *   spell runtimes: `spells?.length ? initSpellRuntimes(spells) : null`)
 *   a4/a5 equipped sigils for stacks     a6/a7 glyph combat {stack, ironBastionThornsPercent}
 *   a8/a9 shield config                  a10/a11 stack context {playerClass, activeSpec, form}
 *   a12/a13 summon config for createMinion
 * The debuff states, the opening summon window and the swing timers (L1455813 onward) belong to the
 * resolver loop and are not created here.
 * @param {Object} a
 * @param {() => number} a.rng
 * @returns {DuelState}
 */
// port of capSummon, 2.10.1 L1727831-1727869 (Game/combat-pvp.md §3, "Minion HP cap"): a summon inherits at
// most `cap` times the owner's displayed HP, whatever PVP HP multiplier the owner's pool got. The operation
// order `(hpPercent * cap) / ratio` is the client's. Returns the same object when nothing is capped.
export function capSummon(entity, summon, cap) {
  if (!summon) return null;
  if (cap == null || !(entity.rawMaxHp > 0)) return summon;
  const ratio = entity.maxHp / entity.rawMaxHp;
  if (ratio <= cap) return summon;
  return { ...summon, hpPercent: (summon.hpPercent * cap) / ratio };
}

// the Godstone and mythic glyph side of one duelist (3.0.2); their rng is the side's own
function sideProcs(entity, minion, rng, side) {
  const own = rng ? lane(rng, side) : null;
  const god = createGodstoneRuntime(entity, own);
  const myth = createMythicRuntime(entity, own);
  attachMythicGlyphToMinion(minion, myth);
  return { god, myth, spells: godstoneSpellsFor(entity, god), shieldBase: shieldBaseFor(entity), broke: false };
}

export function createDuelState(a) {
  const attacker = createPlayerEntity(a.attackerStats);
  const defender = createPlayerEntity(a.defenderStats);
  const cap = a.minionHpMultiplierCap ?? null; // balance.minionHpMultiplierCap; null = no cap (LEGACY)
  const attackerMinion = createMinion(capSummon(attacker, a.attackerSummon ?? null, cap), attacker, a.attackerStats, 'PVP');
  const defenderMinion = createMinion(capSummon(defender, a.defenderSummon ?? null, cap), defender, a.defenderStats, 'PVP');
  initEntityShield(attacker, a.attackerShield);
  initEntityShield(defender, a.defenderShield);
  const attackerStack = createStackCombat(a.attackerEquipped, true, a.attackerGlyphCombat?.stack, a.attackerStackCtx);
  const defenderStack = createStackCombat(a.defenderEquipped, true, a.defenderGlyphCombat?.stack, a.defenderStackCtx);
  const attackerProcs = sideProcs(attacker, attackerMinion, a.rng, 'attacker');
  const defenderProcs = sideProcs(defender, defenderMinion, a.rng, 'defender');
  return {
    attacker,
    defender,
    attackerMinion,
    defenderMinion,
    events: [],
    timestamp: 0,
    tickMs: ARENA_CONSTANTS.TICK_INTERVAL_MS,
    rng: a.rng,
    attackerStack,
    defenderStack,
    stacksActive: attackerStack.active || defenderStack.active,
    attackerIronBastionPercent: a.attackerGlyphCombat?.ironBastionThornsPercent ?? 0,
    defenderIronBastionPercent: a.defenderGlyphCombat?.ironBastionThornsPercent ?? 0,
    attackerSpellRuntimes: a.attackerSpellRuntimes ?? null,
    defenderSpellRuntimes: a.defenderSpellRuntimes ?? null,
    hasMinions: attackerMinion != null || defenderMinion != null,
    hasShields: attacker.shieldMax > 0 || defender.shieldMax > 0,
    attackerProcs,
    defenderProcs,
    hasProcs: [attackerProcs, defenderProcs].some((p) => p.god !== null || p.myth !== null),
  };
}

const NOOP = () => {};

/**
 * The closures over one duel state.
 * @param {DuelState} s
 * @param {ReactionDeps} deps
 */
export function createReactions(s, deps) {
  const hpAfter = () => ({
    attackerHpAfter: Math.max(0, s.attacker.hp),
    defenderHpAfter: Math.max(0, s.defender.hp),
  });

  // port of applyStackToTarget L1454739-1454814
  /**
   * Temporarily applies the target's own Bulwark DR and the foe's Sunder to `target`'s damageReduction,
   * blindChance, blockChance and missChance. Returns an undo function restoring the four fields.
   * No-op (and a no-op undo) when neither stack bundle is active.
   */
  function applyStackToTarget(target, ownStack, foeStack) {
    if (!s.stacksActive) return NOOP;
    const saved = {
      damageReduction: target.damageReduction,
      blindChance: target.blindChance,
      blockChance: target.blockChance,
      missChance: target.missChance,
    };
    let dr = target.damageReduction;
    if (ownStack.active) dr = applyBulwarkDr(target.damageReduction, ownStack.selfModifiers());
    if (foeStack.active) {
      const sunder = applySunderToTarget(
        dr, target.blindChance, target.blockChance, target.missChance, target.hpRegen, foeStack.targetModifiers(),
      );
      dr = sunder.damageReduction;
      target.blindChance = sunder.blindChance;
      target.blockChance = sunder.blockChance;
      target.missChance = sunder.missChance;
    }
    target.damageReduction = dr;
    return () => {
      target.damageReduction = saved.damageReduction;
      target.blindChance = saved.blindChance;
      target.blockChance = saved.blockChance;
      target.missChance = saved.missChance;
    };
  }

  // port of applyElusiveToSwinger L1454816-1454895
  /**
   * Temporarily adds the swinger's Elusive buff (attack, crit chance, lifesteal, attack speed). Returns an
   * undo function. No-op unless stacks are active, the bundle is active and some Elusive percent is > 0.
   */
  function applyElusiveToSwinger(swinger, stack) {
    if (!s.stacksActive || !stack.active) return NOOP;
    const mods = stack.elusiveSelfModifiers();
    if (mods.attackPercent <= 0 && mods.critChancePercent <= 0 && mods.lifestealPercent <= 0 && mods.attackSpeedPercent <= 0) {
      return NOOP;
    }
    const saved = {
      attack: swinger.attack, critChance: swinger.critChance, lifesteal: swinger.lifesteal, attackSpeed: swinger.attackSpeed,
    };
    const b = applyElusiveBuff(swinger.attack, swinger.critChance, swinger.lifesteal, swinger.attackSpeed, mods);
    swinger.attack = b.attack;
    swinger.critChance = b.critChance;
    swinger.lifesteal = b.lifesteal;
    swinger.attackSpeed = b.attackSpeed;
    return () => {
      swinger.attack = saved.attack;
      swinger.critChance = saved.critChance;
      swinger.lifesteal = saved.lifesteal;
      swinger.attackSpeed = saved.attackSpeed;
    };
  }

  // port of applyCritDownToSwinger L1454896-1454928
  /** Temporarily lowers the swinger's crit chance by the CRIT_DOWN debuffs on it. Returns an undo function. */
  function applyCritDownToSwinger(swinger, debuffState) {
    const reduced = critDownChance(swinger.critChance, debuffState);
    if (reduced === swinger.critChance) return NOOP;
    const saved = swinger.critChance;
    swinger.critChance = reduced;
    return () => { swinger.critChance = saved; };
  }

  // port of applyWoundToSwinger 3.0.0 L1728528-1728558
  /** Temporarily cuts the swinger's lifesteal by the Wounds on it (3.0.1). Returns an undo function. */
  function applyWoundToSwinger(swinger, debuffState) {
    const cut = woundedLifesteal(swinger.lifesteal, debuffState);
    if (cut === swinger.lifesteal) return NOOP;
    const saved = swinger.lifesteal;
    swinger.lifesteal = cut;
    return () => { swinger.lifesteal = saved; };
  }

  // port of applyMythicToSwinger (3.0.2, module 6317)
  /**
   * Temporarily gives the swinger what its mythic glyph adds against this target: Pack Hunt's attack,
   * Predator's Feast's lifesteal, Defiance's attack speed. Returns an undo function.
   */
  function applyMythicToSwinger(swinger, myth, target) {
    if (myth == null) return NOOP;
    const b = foldMythicIntoAttacker(swinger, myth, entityTargetState(target), mythicDefiance(myth, swinger.hp, swinger.maxHp));
    if (b === swinger) return NOOP;
    const { attack, lifesteal, attackSpeed } = swinger;
    swinger.attack = b.attack;
    swinger.lifesteal = b.lifesteal;
    swinger.attackSpeed = b.attackSpeed;
    return () => {
      swinger.attack = attack;
      swinger.lifesteal = lifesteal;
      swinger.attackSpeed = attackSpeed;
    };
  }

  const procsOf = (side) => (side === 'attacker' ? s.attackerProcs : s.defenderProcs);
  const minionOf = (side) => (side === 'attacker' ? s.attackerMinion : s.defenderMinion);
  const other = (side) => (side === 'attacker' ? 'defender' : 'attacker');
  const bothAlive = () => s.attacker.hp > 0 && s.defender.hp > 0;

  // port of surgeOn (3.0.2)
  /** After damage to `side`'s shield, which had `before` HP: notes a break for Shatter and fires Barrier Surge. */
  function surgeOn(side, before) {
    const e = s[side];
    if (!s.hasProcs || !shieldJustBroke(e, before)) return;
    const p = procsOf(side);
    p.broke = true;
    const surge = arenaBarrierSurge(e, p.god, before, p.shieldBase);
    if (surge > 0) s.events.push({ timestamp: s.timestamp, type: `${side}_regen`, damage: 0, ...hpAfter(), ...surgeExtra(e, surge) });
  }

  // port of secondWind (3.0.2)
  /** Second Wind's once-per-duel heal on `side`, up to `maxHp` (its buffed max HP this tick). */
  function secondWind(side, maxHp) {
    const e = s[side];
    const { god } = procsOf(side);
    if (!(e.hp > 0) || !hasGodstoneGuard(e, god, 'heal')) return;
    const heal = Math.min(godstoneSecondWind(e, god, e.hp), Math.max(0, maxHp - e.hp));
    if (!(heal > 0)) return;
    e.hp += heal;
    s.events.push({ timestamp: s.timestamp, type: `${side}_regen`, damage: 0, ...hpAfter(), godstone: godstoneGuardId(e, 'heal') });
  }

  // port of mythicBlast (3.0.2)
  // A burst from `side` (Shatter, Death Pact): ramped, cut by the foe's PVP Defense, capped again at its share
  // of the foe's max HP; a living minion takes it for its owner.
  function mythicBlast({ side, raw, id, capPct }) {
    const foeSide = other(side);
    const foe = s[foeSide];
    if (!(raw > 0) || foe.hp <= 0) return;
    let damage = deps.pvpRatedDamage(rampDamage(raw, s.damageMult ?? 1), 0, foe.pvpDefense);
    if (capPct !== undefined && foe.maxHp > 0) damage = Math.min(damage, Math.max(1, Math.floor((foe.maxHp * capPct) / 100)));
    const minion = minionOf(foeSide);
    if (minion?.alive) {
      const r = damageMinion(minion, damage);
      s.events.push({ timestamp: s.timestamp, type: `${foeSide}_minion_damaged`, damage: r.dealt, ...hpAfter(), mythicGlyph: id });
      if (r.died) s.events.push({ timestamp: s.timestamp, type: `${foeSide}_minion_dead`, damage: 0, ...hpAfter(), ...minionDeathMeta(minion) });
      return;
    }
    const before = foe.shieldHp;
    const r = absorbWithShield(before, damage);
    foe.shieldHp = r.shieldHp;
    foe.hp -= r.hpDamage;
    s.events.push({ timestamp: s.timestamp, type: `${side}_spell_damage`, damage, ...hpAfter(), mythicGlyph: id });
    surgeOn(foeSide, before);
  }

  function collectShatter(side, foeResistBonus) {
    const { myth } = procsOf(side);
    if (myth === null || !bothAlive()) return null;
    const own = s[side];
    const foe = s[other(side)];
    const raw = mythicShatter(myth, s.timestamp, own.shieldMax, own.spellDamage, foe.spellResist + foeResistBonus, foe.maxHp);
    return raw > 0 ? { side, raw, id: 'shatter', capPct: myth.proc.capPct } : null;
  }

  function collectDeathPact(side, foeResistBonus) {
    const { myth } = procsOf(side);
    const pending = takeMinionDeathPact(minionOf(side));
    if (!(pending > 0) || myth === null || !bothAlive()) return null;
    const foe = s[other(side)];
    const raw = mythicDeathPactDamage(pending, foe.spellResist + foeResistBonus, foe.maxHp, myth.proc.capPct);
    return raw > 0 ? { side, raw, id: 'death_pact', capPct: myth.proc.capPct } : null;
  }

  // port of flushMythicBlasts (3.0.2)
  /**
   * Fires the bursts this tick's damage set off: Shatter for each shield that broke, Death Pact for each
   * minion that was killed. A burst can set off another, so up to three rounds run. The bonuses are the
   * Spell Resist of each side's active buffs at the start of the tick.
   */
  function flushMythicBlasts(attackerResistBonus, defenderResistBonus) {
    const pA = s.attackerProcs;
    const pD = s.defenderProcs;
    if (pA.myth === null && pD.myth === null) return;
    for (let round = 0; round < 3; round++) {
      const brokeA = pA.broke;
      const brokeD = pD.broke;
      pA.broke = false;
      pD.broke = false;
      const blasts = [
        brokeA ? collectShatter('attacker', defenderResistBonus) : null,
        brokeD ? collectShatter('defender', attackerResistBonus) : null,
        collectDeathPact('attacker', defenderResistBonus),
        collectDeathPact('defender', attackerResistBonus),
      ];
      for (const b of blasts) if (b) mythicBlast(b);
      if (!pA.broke && !pD.broke && !(s.attackerMinion?.mythicDeathPactPending > 0) && !(s.defenderMinion?.mythicDeathPactPending > 0)) return;
    }
  }

  // port of reactToAttack L1454929-1455279
  /**
   * Stack and thorns reactions to the events of one attack. Event names are from the evader's view:
   *   attacker_hit/crit      the attacker landed: attacker Sunder +1, defender takes hit (thorns, stack loss)
   *   defender_hit/crit      the same, mirrored
   *   attacker_block/miss    the ATTACKER blocked/evaded a defender swing: block reflect; miss also +Elusive
   *   defender_block/miss    mirrored
   *   attacker_blind         the attacker's swing was blinded: the DEFENDER evaded (Elusive +1)
   *   defender_blind         mirrored
   * Thorns sources per hit: stack thorns, Iron Bastion (when the Iron Bastion buff is up) and any
   * active buff thorns percent, each rounded separately. Reflected damage is absorbed by the target's
   * shield, hits the target's HP, and is logged as one `<side>_thorns_reflect` event; nothing is reflected
   * when either side is already dead. The attacker's thorns hit the defender, and are applied first.
   * Reprisal (3.0.2) adds a share of its owner's attack per hit taken, logged as its own row, and Spiked Fury
   * may crit the total.
   * @param {Iterable<Object>} events the events produced by the attack
   * @param {Object} [aView] the attacker as it fought this swing (its buffed copy)
   * @param {Object} [dView]
   */
  function reactToAttack(events, aView = s.attacker, dView = s.defender) {
    const thornsA = s.attackerSpellRuntimes ? deps.activeBuffThornsPercent(s.attackerSpellRuntimes) : 0;
    const thornsD = s.defenderSpellRuntimes ? deps.activeBuffThornsPercent(s.defenderSpellRuntimes) : 0;
    const reprisesA = hasGodstoneGuard(s.attacker, s.attackerProcs.god, 'reflect');
    const reprisesD = hasGodstoneGuard(s.defender, s.defenderProcs.god, 'reflect');
    if (!reprisesA && !reprisesD && !s.stacksActive && s.attackerIronBastionPercent === 0 && s.defenderIronBastionPercent === 0 && thornsA === 0 && thornsD === 0) {
      return;
    }
    const ironA = s.attackerIronBastionPercent > 0 && s.attackerSpellRuntimes != null
      && deps.isSpellBuffActive(s.attackerSpellRuntimes, IRON_BASTION);
    const ironD = s.defenderIronBastionPercent > 0 && s.defenderSpellRuntimes != null
      && deps.isSpellBuffActive(s.defenderSpellRuntimes, IRON_BASTION);
    let toDefender = 0; // thorns the attacker side reflects onto the defender
    let toAttacker = 0; // thorns the defender side reflects onto the attacker
    const A = s.attackerStack;
    const D = s.defenderStack;
    for (const ev of events) {
      switch (ev.type) {
        case 'attacker_hit':
        case 'attacker_crit':
          A.onHitLanded();
          toAttacker += D.hitTakenReflect(ev.damage);
          if (ironD) toAttacker += Math.round((ev.damage * s.defenderIronBastionPercent) / 100);
          if (thornsD > 0) toAttacker += Math.round((ev.damage * thornsD) / 100);
          break;
        case 'defender_hit':
        case 'defender_crit':
          D.onHitLanded();
          toDefender += A.hitTakenReflect(ev.damage);
          if (ironA) toDefender += Math.round((ev.damage * s.attackerIronBastionPercent) / 100);
          if (thornsA > 0) toDefender += Math.round((ev.damage * thornsA) / 100);
          break;
        case 'attacker_block':
        case 'attacker_miss':
          toDefender += A.blockReflect(ev.damage);
          if (ev.type === 'attacker_miss') A.onEvaded();
          break;
        case 'defender_block':
        case 'defender_miss':
          toAttacker += D.blockReflect(ev.damage);
          if (ev.type === 'defender_miss') D.onEvaded();
          break;
        case 'attacker_blind':
          D.onEvaded();
          break;
        case 'defender_blind':
          A.onEvaded();
          break;
        default:
          break;
      }
    }
    let reprisalA = 0; // Reprisal's part of toDefender
    let reprisalD = 0; // and of toAttacker
    if (reprisesA || reprisesD) {
      for (const ev of events) {
        if (reprisesD && (ev.type === 'attacker_hit' || ev.type === 'attacker_crit')) reprisalD += rollGodstoneReflect(dView, s.defenderProcs.god);
        else if (reprisesA && (ev.type === 'defender_hit' || ev.type === 'defender_crit')) reprisalA += rollGodstoneReflect(aView, s.attackerProcs.god);
      }
      toDefender += reprisalA;
      toAttacker += reprisalD;
    }
    if (toDefender > 0 && bothAlive()) reflectThorns('attacker', aView, toDefender, reprisalA);
    if (toAttacker > 0 && bothAlive()) reflectThorns('defender', dView, toAttacker, reprisalD);
  }

  // port of reflectThorns and the Spiked Fury roll before it (3.0.2)
  /** `side` (as `view`) reflects `damage` onto its foe; `reprisal` is the part Reprisal added, logged on its own row. */
  function reflectThorns(side, view, damage, reprisal) {
    const victimSide = other(side);
    const victim = s[victimSide];
    const fury = rollMythicSpikedFury(procsOf(side).myth, view.critChance, view.critDamage, damage);
    const [own, extra] = splitReprisalThorns(fury.damage, fury.crit ? Math.round(reprisal * view.critDamage) : reprisal);
    const hpBefore = victim.hp;
    const before = victim.shieldHp;
    const r = absorbWithShield(before, fury.damage);
    victim.shieldHp = r.shieldHp;
    victim.hp -= r.hpDamage;
    const row = {
      timestamp: s.timestamp, type: `${side}_thorns_reflect`, damage: own, ...hpAfter(), ...(fury.crit ? { isCrit: true, mythicGlyph: 'spiked_fury' } : {}),
    };
    if (extra > 0) {
      if (own > 0) s.events.push({ ...row, [`${victimSide}HpAfter`]: Math.max(0, hpBefore - absorbWithShield(before, own).hpDamage) });
      s.events.push({ ...row, damage: extra, godstone: godstoneGuardId(view, 'reflect') });
    } else s.events.push(row);
    surgeOn(victimSide, before);
  }

  // port of tagShieldSnapshots L1455280-1455312
  /** Stamps both shield HPs (floored at 0) onto every event from index `from` on. */
  function tagShieldSnapshots(from) {
    for (let i = from; i < s.events.length; i++) {
      s.events[i].attackerShieldHpAfter = Math.max(0, s.attacker.shieldHp);
      s.events[i].defenderShieldHpAfter = Math.max(0, s.defender.shieldHp);
    }
  }

  // port of tagMinionSnapshots L1455313-1455346 (2.8.2 L1607271-1607359 adds the Death Ward left)
  /**
   * Stamps each present minion's HP onto every event from index `from` on, and the Death Ward still in
   * each owner's shield (`<side>MinionWard`) while a dead minion has one.
   */
  function tagMinionSnapshots(from) {
    const aMin = s.attackerMinion;
    const dMin = s.defenderMinion;
    const aWard = (aMin?.deathWard ?? 0) > 0 ? minionDeathWardLeft(aMin, s.attacker.shieldHp) : null;
    const dWard = (dMin?.deathWard ?? 0) > 0 ? minionDeathWardLeft(dMin, s.defender.shieldHp) : null;
    for (let i = from; i < s.events.length; i++) {
      const ev = s.events[i];
      if (aMin) ev.attackerMinionHpAfter = aMin.hp;
      if (dMin) ev.defenderMinionHpAfter = dMin.hp;
      if (aWard !== null) ev.attackerMinionWard = aWard;
      if (dWard !== null) ev.defenderMinionWard = dWard;
    }
  }

  // port of creditDeathWards 2.8.2 L1607360-1607407
  /** Adds the Death Ward of each `<side>_minion_dead` event from index `from` on to that owner's shield pool. */
  function creditDeathWards(from) {
    for (let i = from; i < s.events.length; i++) {
      const ev = s.events[i];
      const ward = ev.minionDeathWard ?? 0;
      if (!(ward > 0)) continue;
      if (ev.type === 'attacker_minion_dead') s.attacker.shieldHp += ward;
      else if (ev.type === 'defender_minion_dead') s.defender.shieldHp += ward;
    }
  }

  // port of killMinionsOfDead L1455476-1455562
  /** Instantly kills the minion of each dead owner (no respawn) and logs `<side>_minion_dead`. */
  function killMinionsOfDead(attackerDead, defenderDead) {
    if (attackerDead && s.attackerMinion && killMinion(s.attackerMinion)) {
      s.events.push({
        timestamp: s.timestamp, type: 'attacker_minion_dead', damage: 0, ...hpAfter(), ...minionDeathMeta(s.attackerMinion),
      });
    }
    if (defenderDead && s.defenderMinion && killMinion(s.defenderMinion)) {
      s.events.push({
        timestamp: s.timestamp, type: 'defender_minion_dead', damage: 0, ...hpAfter(), ...minionDeathMeta(s.defenderMinion),
      });
    }
  }

  // port of finishMinionTick L1455347-1455475
  /**
   * End-of-tick minion work over the events from index `from` on: each minion soul-link-heals from the
   * damage its owner's side dealt (logged as `<side>_minion_heal` with the HP gained; minion-vs-minion
   * rows do not count), the Death Wards of minions that died are credited (2.8.2), then the minions of any
   * dead owner are killed. Without minions only the kill step runs (a no-op).
   */
  function finishMinionTick(from) {
    if (s.attackerMinion || s.defenderMinion) {
      let dealtByAttacker = 0;
      let dealtByDefender = 0;
      for (let i = from; i < s.events.length; i++) {
        const ev = s.events[i];
        if (ev.minionVsMinion) continue;
        if (ATTACKER_DAMAGE_EVENTS.has(ev.type)) dealtByAttacker += ev.damage;
        else if (DEFENDER_DAMAGE_EVENTS.has(ev.type)) dealtByDefender += ev.damage;
      }
      const healA = soulLinkHeal(s.attackerMinion, dealtByAttacker);
      if (healA > 0) s.events.push({ timestamp: s.timestamp, type: 'attacker_minion_heal', damage: healA, ...hpAfter() });
      const healD = soulLinkHeal(s.defenderMinion, dealtByDefender);
      if (healD > 0) s.events.push({ timestamp: s.timestamp, type: 'defender_minion_heal', damage: healD, ...hpAfter() });
      creditDeathWards(from);
    }
    killMinionsOfDead(s.attacker.hp <= 0, s.defender.hp <= 0);
  }

  // port of minionStrike L1455564-1455680 (the minion-vs-minion branch: 2.8.2 L1607894-1608046, present
  // since at least 2.7.4)
  /**
   * One minion swing. Dead minion or target hp <= 0: nothing. When the foe's minion is alive the swing
   * hits it instead (minion-vs-minion): damageMinion takes the ramped swing (a swing for the Greater
   * Demon's block, from the minion's own 'minion-block' lane), the striker lifesteals the damage dealt, and
   * the log gets `<side>_minion_hit`/`_crit` (damage 0), `<foe>_minion_damaged` and, when it dies,
   * `<foe>_minion_dead`, each flagged `minionVsMinion`. Otherwise (a swing at the owner):
   * the target's DR is read with its own Bulwark and the foe's Sunder temporarily applied, the hit is
   * mitigated by it, then by the target's PVP defense fraction (min 1), ramped by `s.damageMult`, absorbed by the target's
   * shield, and the minion lifesteals. `drTarget` is the entity whose defences are read and which
   * receives the resulting hp/shield when it is a different object from `target`.
   * Logs `<side>_minion_hit` / `_crit`. Draws one rng value iff the minion has crit chance.
   * @param {Object} minion
   * @param {'attacker'|'defender'} side the minion owner's side
   * @param {Object} target entity that takes the damage
   * @param {Object} drTarget entity whose defences apply (normally the same entity)
   * @param {Object} ownStack the target's stack bundle (Bulwark)
   * @param {Object} foeStack the minion owner's stack bundle (Sunder)
   * @param {Object|null} [foeMinion] the target's minion
   * @param {Object|null} [owner] the minion's owner: since 2.9.3 its PVP Attack boosts every minion hit
   *   (combat-pvp.md §5, 2.9.3 addendum)
   */
  function minionStrike(minion, side, target, drTarget, ownStack, foeStack, foeMinion = null, owner = null) {
    const ownerAtk = owner?.pvpAttack ?? 0;
    if (!minion.alive || target.hp <= 0) return;
    const minionLane = lane(lane(s.rng, side), 'minion');
    const swing = minionSwing(minion, s.tickMs, minionLane);
    if (!swing) return;
    if (foeMinion && foeMinion.alive) {
      const foe = side === 'attacker' ? 'defender' : 'attacker';
      const r = damageMinion(foeMinion, rampDamage(deps.pvpRatedDamage(swing.damage, ownerAtk, target.pvpDefense), s.damageMult ?? 1), { swing: true, penetration: minion.penetration }, lane(minionLane, 'minion-block'));
      healMinionLifesteal(minion, r.dealt);
      s.events.push({
        timestamp: s.timestamp, type: `${side}_minion_${swing.isCrit ? 'crit' : 'hit'}`, damage: 0, ...hpAfter(), minionVsMinion: true,
      });
      s.events.push({
        timestamp: s.timestamp, type: `${foe}_minion_damaged`, damage: r.dealt, ...hpAfter(),
        ...(swing.isCrit ? { isCrit: true } : {}), minionVsMinion: true, ...(r.blocked ? { minionBlocked: true } : {}),
        ...(r.undying ? { mythicGlyph: 'undying_servant' } : {}),
      });
      if (r.died) {
        s.events.push({ timestamp: s.timestamp, type: `${foe}_minion_dead`, damage: 0, ...hpAfter(), ...minionDeathMeta(foeMinion) });
      }
      return;
    }
    const undo = applyStackToTarget(drTarget, ownStack, foeStack);
    const dr = drTarget.damageReduction;
    // 3.0.1 (3.0.0 L1729471-1729476): Block and Miss are read with the stack modifiers still applied
    const av = rollMinionSwingAvoidance(minion, drTarget.blockChance, drTarget.missChance, lane(minionLane, 'avoid'));
    undo();
    // an avoided swing without a leak deals 0 and skips the rating and ramp steps (L1729478-1729484)
    let damage = 0;
    if (!av.avoided || av.leak > 0) {
      damage = mitigateMinionHit(av.avoided ? av.leak : swing.damage, dr);
      if (ownerAtk > 0) damage = Math.round(damage * (1 + deps.pvpRatingToFraction(ownerAtk))); // 2.9.3
      if (target.pvpDefense > 0) {
        damage = Math.max(1, Math.round(damage * (1 - deps.pvpRatingToFraction(target.pvpDefense))));
      }
      damage = rampDamage(damage, s.damageMult ?? 1); // 2.8.2 L1607780-1607782
    }
    const before = target.shieldHp;
    const r = absorbWithShield(before, damage);
    target.shieldHp = r.shieldHp;
    target.hp -= r.hpDamage;
    if (drTarget !== target) {
      drTarget.hp = target.hp;
      drTarget.shieldHp = target.shieldHp;
    }
    healMinionLifesteal(minion, damage);
    const crit = swing.isCrit && !av.avoided; // an avoided swing logs as a plain hit (L1729562-1729587)
    const type = side === 'attacker'
      ? (crit ? 'attacker_minion_crit' : 'attacker_minion_hit')
      : (crit ? 'defender_minion_crit' : 'defender_minion_hit');
    const riposte = av.avoided && target.hp > 0 && rollMythicRiposte(procsOf(other(side)).myth);
    s.events.push({
      timestamp: s.timestamp, type, damage, ...hpAfter(), ...minionSwingFlag(av), ...(riposte ? { mythicGlyph: 'riposte' } : {}),
    });
    surgeOn(other(side), before);
    if (drTarget !== target) drTarget.shieldHp = target.shieldHp;
    // Reap (Reaper's Call Dominion 4-5; 2.8.2 L1607846-1607893): stuns a target the hit left alive;
    // since 3.0.1 not after an avoided swing (L1729625-1729633)
    const reap = !av.avoided && target.hp > 0 ? rollMinionReap(minion, lane(minionLane, 'reap')) : 0;
    if (reap > 0) {
      target.paralyzedMs = Math.max(target.paralyzedMs ?? 0, reap);
      if (drTarget !== target) drTarget.paralyzedMs = target.paralyzedMs;
      s.events.push({
        timestamp: s.timestamp, type: `${side === 'attacker' ? 'defender' : 'attacker'}_paralyzed`, damage: 0, ...hpAfter(),
        paralyzeMs: reap, stunSource: REAP_STUN_SOURCE,
      });
    }
  }

  return {
    applyStackToTarget,
    applyElusiveToSwinger,
    applyCritDownToSwinger,
    applyWoundToSwinger,
    applyMythicToSwinger,
    reactToAttack,
    surgeOn,
    secondWind,
    flushMythicBlasts,
    tagShieldSnapshots,
    tagMinionSnapshots,
    finishMinionTick,
    killMinionsOfDead,
    minionStrike,
    shieldBaseFor,
  };
}
