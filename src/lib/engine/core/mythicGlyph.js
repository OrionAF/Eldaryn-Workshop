// The mythic mount glyph's property in a fight (the crafted Artificer's Glyph).
// Port of client modules 4422 (resolver, 3.0.2 L1215817-1216320) and 4220 (fight runtime,
// L1141069-1142261). Rules: Game/mounts-glyphs.md §11.
//
// A sheet or entity carries the resolved proc as `mythicGlyph`. A fight gives each side one runtime
// ({proc, rng, armed and stack state}); a side without a proc has a null runtime, and every function here
// takes that null, changes nothing and draws nothing. Each property rolls on its own lane.
import { mythicGlyphProperty } from '../../game/professions.js';
import { applyCombatCeiling, capConfig, ceilingFor } from './caps.js';
import { isLiveFeeder } from './debuffs.js';
import { lane } from '../rng.js';

/** @typedef {{id: string, value: number, capPct?: number, cooldownMs?: number, param?: number, defianceStat?: 'ATTACK_SPEED'|'SPELL_DAMAGE'}} MythicProc */
/** @typedef {{proc: MythicProc, rng: () => number, riposteArmed: boolean, momentumStacks: number, shatterReadyAt: number}} MythicRuntime */
/** @typedef {{controlled: boolean, feared: boolean}} MythicTargetState */

// ---- the resolver (module 4422) ----

// port of mythicGlyphRarityOf L1215821-1215868: below Epic is Rare, Epic and above (or unknown) is Epic
const BELOW_EPIC = new Set(['COMMON', 'UNCOMMON', 'RARE']);
export const mythicGlyphRarityOf = (rarity) => (BELOW_EPIC.has(String(rarity).toUpperCase()) ? 'RARE' : 'EPIC');

const GATES = {
  MYSTIC_MAGE: (c) => c.activeSpec === 'MYSTIC_MAGE',
  MYSTIC_DRUID: (c) => c.activeSpec === 'MYSTIC_DRUID',
  URSINE: (c) => c.form === 'BEAR',
  LUPINE: (c) => c.form === 'WOLF',
  NECROMANCER_DEATHLORD: (c) => c.activeSpec === 'NECROMANCER_DEATHLORD',
  NECROMANCER_DOOMWEAVER: (c) => c.activeSpec === 'NECROMANCER_DOOMWEAVER',
};
const gateClass = (gate) => (gate.startsWith('NECROMANCER') ? 'NECROMANCER' : 'MYSTIC');

// port of mythicGlyphGateMatches L1215893-1216077: a gate binds only its own class
/** @param {string|undefined} gate @param {{playerClass?: string, activeSpec?: string|null, form?: string|null}} ctx */
export function mythicGlyphGateMatches(gate, ctx) {
  if (gate === undefined) return true;
  const own = gateClass(gate);
  if (ctx.playerClass !== undefined && ctx.playerClass !== own) return true;
  return ctx.playerClass === own && (GATES[gate]?.(ctx) ?? false);
}

// port of defianceStatFor L1216125-1216180
function defianceStatFor(playerClass, activeSpec) {
  if (playerClass === 'NECROMANCER') return 'SPELL_DAMAGE';
  if (playerClass === 'MYSTIC') return activeSpec === 'MYSTIC_DRUID' ? 'ATTACK_SPEED' : 'SPELL_DAMAGE';
  return 'ATTACK_SPEED';
}

/**
 * The proc a socketed property gives this build, or null when the property is unknown or its gate is shut.
 * @param {string} property @param {string} rarity
 * @param {{playerClass?: string, activeSpec?: string|null, form?: 'BEAR'|'WOLF'|null}} ctx
 * @returns {MythicProc|null}
 */
export function resolveMythicGlyphProc(property, rarity, ctx) {
  const def = mythicGlyphProperty(property);
  if (!def || !mythicGlyphGateMatches(def.gate, ctx)) return null;
  const r = mythicGlyphRarityOf(rarity);
  return {
    id: def.id,
    value: def.value[r],
    ...(def.capPctTargetMaxHp !== undefined ? { capPct: def.capPctTargetMaxHp[r] } : {}),
    ...(def.cooldownMs !== undefined ? { cooldownMs: def.cooldownMs } : {}),
    ...(def.param !== undefined ? { param: def.param } : {}),
    ...(def.id === 'defiance' ? { defianceStat: defianceStatFor(ctx.playerClass, ctx.activeSpec) } : {}),
  };
}

/** The proc of a sheet or entity, for copying onto an entity; {} without one. */
export const mythicGlyphEntityFields = (x) => (x?.mythicGlyph == null ? {} : { mythicGlyph: x.mythicGlyph });

// ---- the fight runtime (module 4220) ----

/** A fight's mythic runtime for one side, or null when the entity has no property. `rng` is that side's rng. */
export function createMythicRuntime(entity, rng) {
  if (entity?.mythicGlyph == null) return null;
  return { proc: entity.mythicGlyph, rng: lane(rng, 'mythic'), riposteArmed: false, momentumStacks: 0, shatterReadyAt: -Infinity };
}

const has = (rt, id) => rt != null && rt.proc.id === id;
const boostOf = (rt) => 1 + rt.proc.value / 100;

// port of rollChance: no draw at or below 0 or at or above 100
function roll(rt, chance) {
  if (!(chance > 0)) return false;
  return chance >= 100 || lane(rt.rng, rt.proc.id)() * 100 < chance;
}

/** What the properties ask about the target. Stuns (Stagger, Shield Bash, Reap) are paralyze timers. @returns {MythicTargetState} */
export const mythicTargetState = (paralyzedMs, fearedMs, silencedMs) => ({
  controlled: paralyzedMs > 0 || fearedMs > 0 || silencedMs > 0, feared: fearedMs > 0,
});
/** mythicTargetState of a duelist. */
export const entityTargetState = (e) => mythicTargetState(e.paralyzedMs ?? 0, e.fearedMs ?? 0, e.silencedMs ?? 0);

/** Lingering Shock: the duration of a paralyze, stun, Fear or Silence the owner applies. */
export const mythicCcMs = (rt, ms) => (has(rt, 'lingering_shock') && ms > 0 ? Math.round(ms * boostOf(rt)) : ms);
/** Its log tag when it changed the duration. */
export const mythicCcTag = (rt, before, after) => (has(rt, 'lingering_shock') && after !== before ? 'lingering_shock' : undefined);

/** Crushing Weight: whether a Stagger proc adds a second stack. Not rolled when the first already stuns. */
export const rollMythicCrushingWeight = (rt, stacksAfter, max) => has(rt, 'crushing_weight') && !(stacksAfter >= max) && roll(rt, rt.proc.value);

/**
 * The spell pass's multipliers (Festering Mark, Dread Harvest, Predator's Feast), or undefined when none applies.
 * @returns {{id: string, hitMult: number, dotMult: number, vampMult: number}|undefined}
 */
export function mythicSpellMods(rt, state) {
  if (rt == null) return undefined;
  const { id } = rt.proc;
  if (id === 'festering_mark') return { id, hitMult: 1, dotMult: boostOf(rt), vampMult: 1 };
  if (id === 'dread_harvest' && state.feared) return { id, hitMult: boostOf(rt), dotMult: boostOf(rt), vampMult: 1 };
  if (id === 'predators_feast' && state.controlled) return { id, hitMult: 1, dotMult: 1, vampMult: boostOf(rt) };
  return undefined;
}

/**
 * The multiplier on the owner's bleed and poison ticks, or undefined.
 * @returns {{id: string, mult: (debuff: Object) => number}|undefined}
 */
export function mythicDebuffTickMod(rt, state) {
  if (!has(rt, 'festering_mark') && !(has(rt, 'dread_harvest') && state.feared)) return undefined;
  const boost = boostOf(rt);
  return { id: rt.proc.id, mult: () => boost };
}

/**
 * mythicDebuffTickMod on a party's shared debuffs: only an instance this member alone feeds is boosted.
 * An instance without a feeder list is the member's own when `solo`.
 */
export function mythicPartyDebuffTickMod(rt, state, slot, solo) {
  const mod = mythicDebuffTickMod(rt, state);
  if (!mod) return undefined;
  const boost = mod.mult();
  return {
    id: mod.id,
    mult: (d) => {
      if (!(d.partyFeeders?.length > 0)) return solo ? boost : 1;
      const live = d.partyFeeders.filter(isLiveFeeder);
      return live.length > 0 && live.every((f) => f.slot === slot) ? boost : 1;
    },
  };
}

/** The seats' debuff tick mods as one: the first member whose glyph boosts an instance (3.0.2 L2401546). */
export function combineMythicDebuffMods(mods) {
  const live = mods.filter(Boolean);
  if (live.length < 2) return live[0];
  let id = live[0].id;
  return {
    get id() { return id; },
    mult(d) {
      for (const m of live) {
        const x = m.mult(d);
        if (x !== 1) { id = m.id; return x; }
      }
      return 1;
    },
  };
}

/** Damage times a property's multiplier: at least 1, floored; unchanged at 1 or for no damage. */
export const mythicScaleDamage = (damage, mult) => (mult === 1 || damage <= 0 ? damage : Math.max(1, Math.floor(damage * mult)));

const NO_DEFIANCE = Object.freeze({ attackSpeedPct: 0, spellDamage: 0 });

/** Defiance: the Attack Speed percent or Spell Damage points the owner has at this HP. */
export function mythicDefiance(rt, hp, maxHp) {
  if (!has(rt, 'defiance') || !(maxHp > 0) || hp <= 0 || !((hp / maxHp) * 100 < (rt.proc.param ?? 0))) return NO_DEFIANCE;
  if (rt.proc.defianceStat === 'ATTACK_SPEED') return { attackSpeedPct: rt.proc.value, spellDamage: 0 };
  if (rt.proc.defianceStat === 'SPELL_DAMAGE') return { attackSpeedPct: 0, spellDamage: rt.proc.value };
  return NO_DEFIANCE;
}

/** Pack Hunt: the owner's attack against this target. */
export const mythicAttack = (rt, state, attack) => (has(rt, 'pack_hunt') && state.feared ? Math.floor(attack * boostOf(rt)) : attack);

// port of mythicLifestealMult and mythicDefianceAttackSpeed (the ceiling never lowers a speed already above it)
const lifestealMult = (rt, state) => (has(rt, 'predators_feast') && state.controlled ? boostOf(rt) : 1);
function defiantAttackSpeed(attackSpeed, pct) {
  if (!(pct > 0)) return attackSpeed;
  return Math.max(attackSpeed, applyCombatCeiling(attackSpeed * (1 + pct / 100), ceilingFor('ATTACK_SPEED')));
}

// port of foldMythicIntoAttacker
/** The swinger with Pack Hunt, Predator's Feast and Defiance applied: a copy, or `e` itself when nothing changes. */
export function foldMythicIntoAttacker(e, rt, state, defiance) {
  if (rt == null) return e;
  const attack = mythicAttack(rt, state, e.attack);
  const mult = lifestealMult(rt, state);
  const attackSpeed = defiantAttackSpeed(e.attackSpeed, defiance.attackSpeedPct);
  if (attack === e.attack && mult === 1 && attackSpeed === e.attackSpeed) return e;
  return { ...e, attack, lifesteal: mult !== 1 ? e.lifesteal * mult : e.lifesteal, attackSpeed };
}

/** Riposte: after a block or miss, arms a sure crit. True when it arms now. */
export function rollMythicRiposte(rt) {
  if (!has(rt, 'riposte') || rt.riposteArmed || !roll(rt, rt.proc.value)) return false;
  rt.riposteArmed = true;
  return true;
}
/** Spends an armed Riposte on the swing that lands. */
export function consumeMythicRiposte(rt) {
  if (!has(rt, 'riposte') || !rt.riposteArmed) return false;
  rt.riposteArmed = false;
  return true;
}

/** Momentum: the Crit Damage (multiplier points) the stacked crits add to the next one. */
export const mythicMomentumCritBonus = (rt) => (has(rt, 'momentum') && rt.momentumStacks > 0 ? (rt.momentumStacks * rt.proc.value) / 100 : 0);
/** A landed swing moves the stacks: +1 on a crit, back to 0 otherwise. */
export function advanceMythicMomentum(rt, isCrit) {
  if (has(rt, 'momentum')) rt.momentumStacks = isCrit ? Math.min(rt.proc.param ?? 0, rt.momentumStacks + 1) : 0;
}

/** Twin Fang: whether the double hit crits. */
export const rollMythicTwinFang = (rt, critChance) => has(rt, 'twin_fang') && roll(rt, (critChance * rt.proc.value) / 100);

/** Spiked Fury: the thorns damage after its crit roll. */
export function rollMythicSpikedFury(rt, critChance, critDamage, damage) {
  if (!has(rt, 'spiked_fury') || damage <= 0 || !roll(rt, (critChance * rt.proc.value) / 100)) return { damage, crit: false };
  return { damage: Math.round(damage * critDamage), crit: true };
}

const resistMult = (spellResist) => 1 - Math.min(Math.max(0, spellResist), capConfig('SPELL_RESIST').hard) / 100;
function capToTarget(damage, capPct, targetMaxHp) {
  if (damage <= 0) return 0;
  if (capPct === undefined || !(targetMaxHp > 0)) return damage;
  return Math.min(damage, Math.max(1, Math.floor((targetMaxHp * capPct) / 100)));
}

/** Shatter: the burst of a shield that just broke (0 without the property or on cooldown). Starts the cooldown. */
export function mythicShatter(rt, now, shieldMax, spellDamage, spellResist, targetMaxHp) {
  if (!has(rt, 'shatter') || !(shieldMax > 0) || now < rt.shatterReadyAt) return 0;
  const raw = ((shieldMax * rt.proc.value) / 100) * (1 + Math.max(0, spellDamage) / 100) * resistMult(spellResist);
  const damage = capToTarget(Math.max(1, Math.floor(raw)), rt.proc.capPct, targetMaxHp);
  if (damage > 0) rt.shatterReadyAt = now + (rt.proc.cooldownMs ?? 0);
  return damage;
}

/** Death Pact: the damage of a dead minion's burst (`raw`, from takeMinionDeathPact) on the target. */
export const mythicDeathPactDamage = (raw, spellResist, targetMaxHp, capPct) => (raw > 0
  ? capToTarget(Math.max(1, Math.floor(raw * resistMult(spellResist))), capPct, targetMaxHp) : 0);

/** Puts Undying Servant or Death Pact on the owner's minion (core/minions.js reads the fields). */
export function attachMythicGlyphToMinion(minion, rt) {
  if (!minion || rt == null) return;
  if (rt.proc.id === 'undying_servant') {
    minion.mythicUndying = { durationMs: rt.proc.value, cooldownMs: rt.proc.cooldownMs ?? 0, invulnMs: 0, cooldownLeftMs: 0 };
  } else if (rt.proc.id === 'death_pact') minion.mythicDeathPactPct = rt.proc.value;
}

/** Takes the pending Death Pact burst off a minion that died (0 when there is none). */
export function takeMinionDeathPact(minion) {
  const raw = minion?.mythicDeathPactPending ?? 0;
  if (raw > 0) minion.mythicDeathPactPending = 0;
  return raw;
}
