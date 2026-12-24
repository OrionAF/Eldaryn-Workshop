import { rollStanceDaze, rollShieldBash, tickDazedMs } from '../core/stances.js';
// Celestial Trial (NORMAL and HARD): a party of 1-2 fighters against the Empyrean Gatekeeper and its
// Halo Breach adds. The fight is server-run and no client simulator exists, so this loop is built from
// the client's config (Game/pve-content.md §6) and the rules read from the 2026-10-15 server logs
// (Game/combat-pve.md §20, which also lists the per-tick order and every open item). Shared pieces are
// the PVE engine's own: spell pass, debuffs, buffs, stack sigils, Chrono Flux. Everything that differs
// from the dungeon loop lives here, so no other mode changes.
//
// Randomness: every draw goes through a `rolls` object (crit, double, blind, paralyze, avoid, add
// phase), built from the injected rng unless the caller passes its own (the replay check reveals the
// server's outcomes through it). Spell and DoT crit draws stay in the spell pass. No Math.random.
import { processSpellsTick, triggerTransformSpell, hasPendingTransform, isTransformActive, transformFireCount,
  activeBuffThornsPercent, isSpellBuffActive, computeActiveBuffModifiers } from '../core/spells.js';
import { applyBuffsToEntity, hasActiveBuffs, getBuffedMaxHp } from '../core/buffs.js';
import { initDebuffState, applyDebuff, processDebuffsTick, weakenedAttack } from '../core/debuffs.js';
import { applyBulwarkDr, applyElusiveBuff, createStackCombat } from '../core/stacks.js';
import { CHRONO_FLUX, clampChronoFlux, chronoFluxGainDivisor } from '../core/chronoFlux.js';
import { applyCombatCeiling, ceilingFor } from '../core/caps.js';
import { PARALYZE_DURATION_MS } from '../core/rolls.js';
import { lane } from '../rng.js';
import {
  isMinionAlive, minionHpPercent, summonMinion, advanceMinionRespawn, openingSummonWindowMs, openingSwingTimerStart, minionSummonMeta,
  minionSwing, mitigateMinionHit, minionCurrentLifesteal, currentSoulLink, rollMinionReap, takeMinionDamage, killMinion, minionDeathMeta,
  REAP_STUN_SOURCE,
} from '../core/minions.js';
import {
  createGodstoneRuntime, godstoneGuardId, godstoneSecondWind, godstoneSpellsFor, hasGodstoneGuard, rollGodstoneMitigate,
  rollGodstoneReflect, rollGodstoneStrikes,
} from '../core/godstones.js';
import {
  advanceMythicMomentum, attachMythicGlyphToMinion, combineMythicDebuffMods, consumeMythicRiposte, createMythicRuntime, foldMythicIntoAttacker,
  mythicAttack, mythicCcMs, mythicDeathPactDamage, mythicDefiance, mythicMomentumCritBonus, mythicPartyDebuffTickMod, mythicSpellMods,
  mythicTargetState, rollMythicRiposte, rollMythicSpikedFury, rollMythicTwinFang, takeMinionDeathPact,
} from '../core/mythicGlyph.js';
import { preparePveFighter } from './fight.js';
import { routeSpellHealToMinion } from './tick.js';
import { EngineInputError } from '../validate.js';
import { celestialDifficulty, CELESTIAL_CONSTANTS, CELESTIAL_TACTICS } from '../../game/celestial.js';

/** Tick of the server fight and the clock's first timestamp (combat-pve.md §20.1). */
export const CELESTIAL_TICK_MS = 10;
export const CELESTIAL_START_MS = 500;
/** Add swing cadence after the first swing, and the first swing's random phase range (10..1000 ms). */
export const ADD_SWING_MS = 1000;
const REGEN_GRID_MS = 100;
const C_BLOCK = ceilingFor('BLOCK_CHANCE');
const C_MISS = ceilingFor('MISS_CHANCE');
const C_DR = ceilingFor('DAMAGE_REDUCTION');

/**
 * The Mythic boss level: the duo's higher Oblivion Level (2.9.4 patch notes; pve-content.md §6 2.9.4
 * addendum). Unknown entries (null/undefined) are skipped; null when none is known.
 * @param {Array<number|null|undefined>} oblivionLevels
 */
export function celestialMythicLevel(oblivionLevels) {
  const known = (oblivionLevels ?? []).filter((l) => Number.isFinite(l));
  return known.length ? Math.max(1, ...known) : null;
}

/**
 * port of celestialRankScore (2.9.5; pve-content.md §6, 2.9.5 addendum): lower ranks first. Every
 * difficulty ranks by whole clear seconds; a tie goes to the higher Oblivion Level.
 * @param {{clearTimeMs: number, oblivionLevel?: number}} entry
 */
export function celestialRankScore(entry) {
  return celestialClearSeconds(entry.clearTimeMs) * CELESTIAL_RANK_SECOND_WEIGHT - (entry.oblivionLevel ?? 0);
}
/** port of celestialClearSeconds (2.9.5): whole seconds, never below 0. */
export const celestialClearSeconds = (ms) => Math.max(0, Math.floor(ms / 1000));
/** The per-second weight of the rank score (2.9.5). */
export const CELESTIAL_RANK_SECOND_WEIGHT = 1e6;

/** Reference-only Mythic Fury scaling; this does not enable Mythic fights (pve-content.md addendum). */
export function celestialFuryPowerMultiplier(power, difficulty = 'MYTHIC') {
  const cfg = celestialDifficulty(difficulty)?.spells?.GATEKEEPERS_BURDEN;
  if (!(cfg?.furyOblivionSqrtCoefficient > 0)) return 1;
  return 1 + cfg.furyOblivionSqrtCoefficient * Math.sqrt(Math.max(0, power));
}

export function celestialHolderFuryShare(evaded, difficulty = 'MYTHIC') {
  return evaded ? celestialDifficulty(difficulty)?.spells?.GATEKEEPERS_BURDEN?.controlHolderFuryShare ?? 1 : 1;
}

const note = (key, text) => Object.freeze({ key, text });
/** Labels for the modelling choices of the Celestial mode (combat-pve.md §20). */
export const CELESTIAL_ASSUMPTIONS = Object.freeze({
  serverFight: note('celestial-server', 'Server-run fight: rules read from five server logs (2026-10-15); not the client\'s code.'),
  addPhase: note('celestial-add-phase', 'Each add\'s first swing comes 10-1000 ms after it spawns (uniform random draw, fitted to the logs).'),
  stackPlayer: note('celestial-stack-player', 'Without per-player stack sigils (`stackSigils`), stack sigils (Bulwark, Elusive, Sunder, Siegebreaker) and thorns run for one player only, by default the one who started the run (fitted to the logs). With them, each carrier runs its own (2.9.2 client; not yet seen in a server log).'),
  overloadEnd: note('celestial-overload-end', 'Overload is assumed to end when the living adds fall below the threshold (never seen in a log).'),
  overloadJudgment: note('celestial-overload-judgment', 'Judgment Strike is assumed to take the Overload multiplier too (never seen in a log; the cautious reading).'),
  timeLimit: note('celestial-time-limit', 'The time limit is counted from 0, so the fight has 500 ms less than the limit (the cautious reading).'),
  retarget: note('celestial-retarget', 'With the tank dead every enemy, Judgment Strike included, hits the first living player.'),
  maxAlive: note('celestial-max-alive', 'No add spawns while the cap of living adds is reached (never reached in a log).'),
  furyStacking: note('celestial-fury-stacking', 'Block Fury and the per-add attack bonus multiply (no difficulty has both).'),
  enemyTactics: note('celestial-enemy-tactics', 'The boss and the adds attack the tank (the logged tactics); the "adds target everyone" tactic is not modelled.'),
  stances: note('celestial-stances', 'Warrior stances use the shared combat rules here. Their timing in Celestial has not been checked against a server log. Shield Bash requires zero Miss Chance because the combined avoid roll labels other avoids as misses.'),
  attackDown: note('celestial-attack-down', 'Attack Down uses the shared party debuff rules against the boss and Judgment Strike. This Celestial timing has not been checked against a server log.'),
  professions: note('celestial-professions', 'Godstones and the Artificer\'s Glyph follow the client\'s PVE rules here (its Crusade loop for the order of effects). No Celestial server log with either has been seen. Barrier Surge and Shatter need a shield, which this mode does not model, so they do nothing.'),
  minions: note('celestial-minions', 'A Necromancer\'s minion fights and, when its owner is the one the enemies attack, takes every boss and add hit while it lives. Read from one Normal server log (2026-12-01): the Burden raises the damage it takes and cuts its Block and damage reduction as for a hero, but does not drain its max HP. Assumed, never seen in a log: damage beyond its HP is lost, it returns after its respawn time, its Death Ward does nothing here, its heals are not cut by the Burden, and on Hard a demon block gives 1 Block Fury (the client\'s value since 2.10.2).'),
});

// ---------------------------------------------------------------------------------------------
// Boss and add stats
// ---------------------------------------------------------------------------------------------

// port of getCelestialBossStats L1156882-1157030 (2.9.4: L1183626, unchanged; rateFor, compound): the
// band of a level is the last one with fromLevel <= level; HP and attack multipliers compound from
// referenceLevel + 1 to level. MYTHIC uses the same table since 2.9.4 (pve-content.md §6 2.9.4 addendum).
/**
 * @param {number} level  the party's scaling level (MYTHIC: Oblivion Level)
 * @param {'NORMAL'|'HARD'|'MYTHIC'} difficulty
 * @param {number} [attackLevel=level]  the client's optional third argument; attack compounds to it
 * @returns {{hp: number, attack: number, attackSpeed: number, spellResist: number}}
 */
export function celestialBossStats(level, difficulty, attackLevel = level) {
  const diff = celestialDifficulty(difficulty);
  if (!diff) throw new EngineInputError(`unknown Celestial difficulty '${difficulty}'`, { kind: 'celestial', key: 'difficulty', value: difficulty });
  const sc = diff.bossScaling;
  const ref = sc.referenceLevel ?? CELESTIAL_CONSTANTS.REFERENCE_LEVEL;
  const rateFor = (l) => {
    let band;
    for (const b of sc.levelBands) {
      if (!(b.fromLevel <= l)) break;
      band = b;
    }
    return band;
  };
  const compound = (to) => {
    let hp = 1;
    let atk = 1;
    for (let l = ref + 1; l <= to; l++) {
      const b = rateFor(l);
      if (b) {
        hp *= 1 + b.hpGrowthPerLevel;
        atk *= 1 + b.attackGrowthPerLevel;
      }
    }
    return { hp, atk };
  };
  const m = compound(level);
  const atk = attackLevel === level ? m.atk : compound(attackLevel).atk;
  return {
    hp: Math.round(sc.baseHp * m.hp * diff.bossStatMultiplier),
    attack: Math.round(sc.baseAttack * atk * diff.bossStatMultiplier),
    attackSpeed: sc.attackSpeed,
    spellResist: diff.bossSpellResist,
  };
}

// port of getCelestialAddStats L1158519-1158571 (2.9.4: L1185365-1185435, adds the addHpCurve branch)
/**
 * Halo Stalker stats: HP round(boss HP * addHpFraction), or with `addHpCurve` (MYTHIC since 2.9.4)
 * round(baseHp * (1 + growthPerLevel)^max(0, level - referenceLevel)); attack round(boss attack * addAttackFraction).
 */
export function celestialAddStats(level, difficulty) {
  const boss = celestialBossStats(level, difficulty);
  const hb = celestialDifficulty(difficulty).spells.HALO_BREACH;
  const curve = hb.addHpCurve;
  const hp = curve
    ? curve.baseHp * Math.pow(1 + curve.growthPerLevel, Math.max(0, level - curve.referenceLevel))
    : boss.hp * hb.addHpFraction;
  return {
    hp: Math.round(hp),
    attack: Math.round(boss.attack * hb.addAttackFraction),
    attackSpeed: hb.addAttackSpeed,
    spellResist: boss.spellResist,
  };
}

// ---------------------------------------------------------------------------------------------
// Rolls
// ---------------------------------------------------------------------------------------------

/**
 * The draws of a Celestial fight, from the injected rng (one lane per actor and purpose). A replay
 * passes its own object with the same methods.
 * @param {() => number} rng
 */
export function celestialRolls(rng) {
  const chance = (name, pct) => pct > 0 && lane(rng, name)() * 100 < pct;
  return {
    crit: (p, pct) => chance(`p${p}:crit`, pct),
    double: (p, pct) => chance(`p${p}:double`, pct),
    blind: (p, pct) => chance(`p${p}:blind`, pct),
    paralyze: (p, pct) => chance(`p${p}:paralyze`, pct),
    /** The target avoids a boss (`addId` -1) or add swing. */
    avoid: (p, pct) => chance(`p${p}:avoid`, pct),
    /** Member `p`'s minion blocks a swing aimed at it. */
    minionBlock: (p, pct) => chance(`p${p}:minion-block`, pct),
    /** ms from an add's spawn to its first swing: 10..1000 on the 10 ms grid. */
    addPhase: () => CELESTIAL_TICK_MS * (1 + Math.floor(lane(rng, 'add:phase')() * (ADD_SWING_MS / CELESTIAL_TICK_MS))),
  };
}

// ---------------------------------------------------------------------------------------------
// Party
// ---------------------------------------------------------------------------------------------

/**
 * A party member, prepared once and reused across fights: a Fighter or a `preparePveFighter` result.
 * @param {Object} f
 */
export const prepareCelestialMember = (f) => (f?.fresh ? f : preparePveFighter(f));

/** The default tank: the first member whose spec is a tank spec, else the last member. */
export function defaultTankIndex(fighters) {
  const i = fighters.findIndex((f) => /_TANK$/.test((f.fighter ?? f)?.spec ?? ''));
  return i >= 0 ? i : fighters.length - 1;
}

/**
 * @typedef {Object} CelestialTactics
 * @property {'HOLD'|'BOSS'|'SPAWN'} [focus='HOLD']  HOLD: hit the oldest add while more than
 *   `holdCount` live, else the boss; BOSS: always the boss; SPAWN: the oldest add whenever one lives
 * @property {number|'auto'} [holdCount]  clamped to [1, min(maxAlive, addsThreshold)] (getCelestialMaxHoldCount);
 *   'auto': celestialAutoHoldCount for the party's holder (celestialHolderBody)
 * The enemy side of the client's tactics (`bossFocusesTank`, `addsTarget`) is fixed at the logged
 * values (boss and adds on the tank).
 */

/**
 * @typedef {Object} CelestialOptions
 * @property {Array<Object>} party  1-2 Fighters (or prepareCelestialMember results), in party order
 * @property {'NORMAL'|'HARD'} difficulty
 * @property {number} [level]  scaling level; default the party's highest `fighter.level`
 * @property {number} [tankIndex]  default defaultTankIndex
 * @property {number} [stackPlayerIndex=0]  legacy path: the one member whose stack sigils and thorns run
 * @property {Array<boolean|null>} [stackSigils]  per slot: the member carries its own stack sigils. Any
 *   entry other than undefined switches to the per-slot path; a truthy entry gives that member its own
 *   stacks and Iron Bastion thorns (combat-pve.md §20.7, 2.9.2 addendum)
 * @property {CelestialTactics} [tactics]  default the difficulty's finder default
 * @property {() => number} [rng]
 * @property {Object} [rolls]  overrides celestialRolls(rng)
 * @property {boolean} [log=false]  keep the event log (server tick shape)
 * @property {{overloadEnd?: 'belowThreshold'|'never', overloadJudgment?: boolean, missRows?: boolean}} [rules]
 *   missRows (default true): a member with miss chance logs the boss's avoided swing as player_miss, as the
 *   server did on 2026-12-01 (2.10.1, NORMAL); false keeps player_block, as it did on 2026-10-15 (2.7.3, HARD)
 * @property {(ts: number, state: Object) => void} [afterTick]  replay hook: may overwrite state; a boss HP of 0 set here ends the fight
 * @property {(ts: number, index: number, state: Object) => void} [beforeMember]  replay hook, before each living member's turn
 */

/** Holds that `getCelestialMaxHoldCount` allows (L1159404-1159450). */
export function celestialMaxHoldCount(difficulty) {
  const s = celestialDifficulty(difficulty).spells;
  const maxAlive = s.HALO_BREACH.maxAlive;
  return Math.max(1, Math.min(maxAlive, s.CELESTIAL_OVERLOAD.enabled ? s.CELESTIAL_OVERLOAD.addsThreshold : maxAlive));
}

// port of celestialHolderSwings 2.10.1 L1213817-1213959
/**
 * The client's estimate of how many boss swings a holder survives with `adds` adds alive: its max HP under
 * the Burden over one boss hit after its DR and avoidance (each capped at 95 %) and the Burden's damage
 * taken. A UI estimate with its own caps, not the fight rule (combat-pve.md §20.3).
 * @param {{totalHp?: number, totalDamageReduction?: number, totalBlockChance?: number, totalMissChance?: number}} stats
 */
export function celestialHolderSwings(stats, level, difficulty, adds) {
  const boss = celestialBossStats(level, difficulty);
  const B = celestialDifficulty(difficulty).spells.GATEKEEPERS_BURDEN ?? {};
  const avoid = (Math.min(95, (stats.totalBlockChance ?? 0) + (stats.totalMissChance ?? 0)) / 100) * Math.max(0, 1 - (B.blockChancePerAdd ?? 0) * adds);
  const dr = Math.max(0, (stats.totalDamageReduction ?? 0) * (1 - (B.damageReductionPerAdd ?? 0) * adds)) / 100;
  const hp = (stats.totalHp ?? 0) * Math.max(0.1, 1 - (B.hpPerAdd ?? 0) * adds);
  const hit = boss.attack * (1 - Math.min(0.95, dr)) * (1 - Math.min(0.95, avoid)) * (1 + (B.damageTakenPerAdd ?? 0) * adds);
  return hit > 0 ? hp / hit : Infinity;
}

// port of celestialAutoHoldCount 2.10.1 L1215961-1215991
/**
 * The hold count the game's tactics pick by themselves: the largest count in the difficulty's bounds
 * (NORMAL 1-3, HARD 2-4) at which the holder still survives CELESTIAL_AUTO_HOLD_MIN_SWINGS (20) boss
 * swings, else the lower bound. Null for a difficulty without bounds.
 */
export function celestialAutoHoldCount(stats, level, difficulty) {
  const bounds = CELESTIAL_TACTICS.CELESTIAL_AUTO_HOLD_BOUNDS?.[difficulty];
  if (!bounds) return null;
  for (let n = bounds.max; n > bounds.min; n--) {
    if (celestialHolderSwings(stats, level, difficulty, n) >= CELESTIAL_TACTICS.CELESTIAL_AUTO_HOLD_MIN_SWINGS) return n;
  }
  return bounds.min;
}

// port of celestialHolderBody 2.10.1 L2436644-2436683, assessNecroTank L2436484-2436640 and bastionOf L2436425
/**
 * The body the client judges as the holder: the member's own sheet, or for a Necromancer with a summon its
 * demon (max HP, the Dominion tier's Block and DR plus Infernal Bastion's weighted by its uptime, each under
 * its ceiling, miss 0).
 * @param {{class?: string}} fighter
 * @param {{maxHp: number, damageReduction: number, blockChance: number, missChance: number}} player
 * @param {Object|null} minion  createMinion's result (CELESTIAL Dominion table)
 * @param {Array<{spell: Object}>} [spellConfigs]  the member's spell configs
 */
export function celestialHolderBody(fighter, player, minion, spellConfigs = []) {
  if (fighter?.class !== 'NECROMANCER' || !minion) {
    return { totalHp: player.maxHp, totalDamageReduction: player.damageReduction, totalBlockChance: player.blockChance, totalMissChance: player.missChance };
  }
  const sp = spellConfigs.map((c) => c?.spell).find((s) => s?.minionBastion);
  const uptime = sp ? (sp.cooldownMs > 0 ? Math.min(1, sp.durationMs / sp.cooldownMs) : 1) : 0;
  return {
    totalHp: minion.maxHp,
    totalDamageReduction: Math.min(C_DR, (minion.dominion?.damageReduction ?? 0) + (sp ? sp.minionBastion.damageReduction * uptime : 0)),
    totalBlockChance: Math.min(C_BLOCK, (minion.dominion?.blockChance ?? 0) + (sp ? sp.minionBastion.blockChance * uptime : 0)),
    totalMissChance: 0,
  };
}

function resolveTactics(tactics, difficulty) {
  const def = CELESTIAL_TACTICS.CELESTIAL_FINDER_DEFAULT_TACTICS[difficulty];
  const focus = tactics?.focus ?? def.focus;
  if (!['HOLD', 'BOSS', 'SPAWN'].includes(focus)) {
    throw new EngineInputError(`unknown Celestial focus '${focus}'`, { kind: 'celestial', key: 'focus', value: focus });
  }
  const raw = tactics?.holdCount ?? def.holdCount;
  // 'auto': the game's own pick for this party's holder, set once the members are built
  if (raw === 'auto') return { focus, holdCount: 'auto', fallback: def.holdCount };
  const holdCount = Math.max(1, Math.min(celestialMaxHoldCount(difficulty), Math.round(raw)));
  return { focus, holdCount };
}

// ---------------------------------------------------------------------------------------------
// The fight
// ---------------------------------------------------------------------------------------------

/**
 * @typedef {Object} CelestialResult
 * @property {boolean} won
 * @property {boolean} timedOut
 * @property {number} timeMs  timestamp of the last tick (the server's totalDuration)
 * @property {number} bossHpLeft
 * @property {number} bossMaxHp
 * @property {number[]} playerMaxHps  the sheets' max HP
 * @property {number[]} hpLeft  per member at the end (0 when dead)
 * @property {Array<number|null>} deathMs  per member
 * @property {number} tankIndex
 * @property {number} level
 * @property {number} addsSpawned
 * @property {number} addsKilled
 * @property {number|null} overloadMs  first Overload start
 * @property {'celestial'} mode
 * @property {Array<Object>} [log]
 */

/**
 * One Celestial Trial fight.
 * @param {CelestialOptions} o
 * @returns {CelestialResult}
 */
export function simulateCelestial(o) {
  const difficulty = o.difficulty;
  const diff = celestialDifficulty(difficulty);
  // MYTHIC's enemy stats are client-computable since 2.9.4, but its Oblivion Resonance and Oblivion
  // Block Fury are applied by the server with no client code and no log (combat-pve.md §20 2.9.4 addendum)
  if (!diff || difficulty === 'MYTHIC') {
    throw new EngineInputError(`Celestial difficulty '${difficulty}' is not simulated`, { kind: 'celestial', key: 'difficulty', value: difficulty });
  }
  const party = (o.party ?? []).map(prepareCelestialMember);
  if (party.length < 1 || party.length > CELESTIAL_CONSTANTS.GROUP_SIZE) {
    throw new EngineInputError('a Celestial party has 1 or 2 members', { kind: 'celestial', key: 'party' });
  }
  const level = o.level ?? Math.max(...party.map((m) => m.fighter.level ?? 0));
  if (!(level >= 1)) throw new EngineInputError('the Celestial scaling level is missing', { kind: 'celestial', key: 'level' });
  const tankIndex = o.tankIndex ?? defaultTankIndex(party);
  const stackPlayer = o.stackPlayerIndex ?? 0;
  // resolvePartyStacks: per-slot when any member carries stackSigils, else the single-holder path
  // (combat-pve.md §20.7, 2.9.2 addendum)
  const GROUP = CELESTIAL_CONSTANTS.GROUP_SIZE;
  const legacySlot = stackPlayer >= 0 && stackPlayer < GROUP ? stackPlayer : -1;
  const perSlot = Array.isArray(o.stackSigils) && party.some((_, i) => o.stackSigils[i] !== undefined);
  const tactics = resolveTactics(o.tactics, difficulty);
  if (typeof o.rng !== 'function' && !o.rolls) throw new EngineInputError('the rng is missing', { kind: 'celestial', key: 'rng' });
  const rolls = o.rolls ?? celestialRolls(o.rng);
  // a replay without an rng: spell and DoT crit draws (none at 0 % crit) never succeed
  const rng = o.rng ?? (() => 0.999999);
  const log = o.log === true;
  const overloadEndsBelow = (o.rules?.overloadEnd ?? 'belowThreshold') === 'belowThreshold';
  const overloadJudgment = o.rules?.overloadJudgment ?? true;
  const missRows = o.rules?.missRows ?? true;
  const { afterTick = null, beforeMember = null } = o;

  const S = diff.spells;
  const HB = S.HALO_BREACH;
  const BU = S.GATEKEEPERS_BURDEN.enabled ? S.GATEKEEPERS_BURDEN : null;
  const JS = S.JUDGMENT_STRIKE.enabled ? S.JUDGMENT_STRIKE : null;
  const OV = S.CELESTIAL_OVERLOAD.enabled ? S.CELESTIAL_OVERLOAD : null;
  const per = (k) => (BU ? BU[k] ?? 0 : 0);
  // Difficulty coefficients are fixed during a fight; keep their lookups out of the tick loop.
  // See combat-pve.md §20.3 and simulation.md §Exact kernel performance.
  const maxBlockStacks = per('maxBlockStacks');
  const blockFuryDecayPerSec = per('blockFuryDecayPerSec');
  const healingReductionPerAdd = per('healingReductionPerAdd');
  const hpPerAdd = per('hpPerAdd');
  const attackPerAdd = per('attackPerAdd');
  const attackPerBlockStack = per('attackPerBlockStack');
  const blockChancePerAdd = per('blockChancePerAdd');
  const damageReductionPerAdd = per('damageReductionPerAdd');
  const damageTakenPerAdd = per('damageTakenPerAdd');
  const hpRegenPerAdd = per('hpRegenPerAdd');
  const furyOn = maxBlockStacks > 0;
  const furyDecay = (blockFuryDecayPerSec * CELESTIAL_TICK_MS) / 1000;
  const bossStats = celestialBossStats(level, difficulty);
  const addStats = celestialAddStats(level, difficulty);
  const bossInterval = Math.round(1000 / bossStats.attackSpeed);
  const ovlMult = OV ? 1 + OV.attackBuffMultiplier : 1;
  const timeLimit = diff.timeLimitMs;

  // --- members
  const M = party.map((prep, i) => {
    const f = prep.fresh();
    // 3.0.2: the member's Godstone and mythic glyph runtimes (modelled, CELESTIAL_ASSUMPTIONS.professions)
    const myth = createMythicRuntime(f.player, lane(rng, `p${i}`));
    attachMythicGlyphToMinion(f.minion, myth);
    const carries = perSlot ? Boolean(o.stackSigils[i]) : i === legacySlot;
    const stacks = carries && f.stacks ? f.stacks : null;
    return {
      i,
      player: f.player,
      god: createGodstoneRuntime(f.player, lane(rng, `p${i}`)),
      myth,
      defiance: null,
      sheetHp: f.player.maxHp,
      hp: f.player.maxHp,
      dead: false,
      deathMs: null,
      timer: 0,
      spells: f.spells,
      transforms: f.spells ? f.spells.filter((rt) => rt.config.spell.spellType === 'TRANSFORM') : null,
      debuffs: initDebuffState(),
      stacks,
      // per-slot: every member reacts (spell thorns too); legacy: the holder, only with live stacks
      reacts: perSlot || stacks != null,
      thornsPercent: (perSlot ? carries : stacks != null) ? f.thornsPercent : 0,
      snapMods: null,
      thorns: 0,
      // port of celestialChronoFluxEnabled (2.9.8 L1194096): only HARD and MYTHIC charge Chrono Flux
      chrono: difficulty === 'HARD' || difficulty === 'MYTHIC' ? f.chrono : null,
      // this tick's Chrono Flux events: own landed hits, hits taken, own avoids
      fluxHits: 0,
      fluxTaken: 0,
      fluxAvoided: 0,
      bm: null,
      view: f.player,
      buffHpPct: 0,
      // a Necromancer's minion (core/minions.js), unsummoned; `dealt` is this tick's damage for its Soul Link
      minion: f.minion ?? null,
      dealt: 0,
    };
  });
  const minionsOn = M.some((m) => m.minion != null);
  const mythOn = M.some((m) => m.myth !== null);
  if (tactics.holdCount === 'auto') {
    const t = M[tankIndex];
    const body = celestialHolderBody(party[tankIndex].fighter, t.player, t.minion, (t.spells ?? []).map((rt) => rt.config));
    tactics.holdCount = celestialAutoHoldCount(body, level, difficulty) ?? tactics.fallback;
  }
  // the opening summon (combat-pve.md §20): the clock, the first add and the time limit all wait for it
  // (a replay of one seat beside stand-ins passes the logged window: the summoner is not in its party)
  const summonWindowMs = o.summonWindowMs ?? (minionsOn ? openingSummonWindowMs(M.map((m) => m.minion)) : 0);
  const minionMaxes = M.map(() => 0);
  const minionBlockFury = per('minionBlockFury');

  // --- shared state
  let ts = minionsOn || summonWindowMs > 0 ? 0 : CELESTIAL_START_MS;
  const startMs = CELESTIAL_START_MS + summonWindowMs;
  const limitMs = timeLimit + summonWindowMs;
  let bossHp = bossStats.hp;
  let bossTimer = 0;
  const bossAttackDown = initDebuffState();
  let bossBlinded = false;
  let bossDazedMs = 0;
  let paralyzedMs = 0;
  let judgmentTimer = 0;
  let fury = 0;
  let overload = false;
  let overloadMs = null;
  let nextSpawn = startMs + HB.intervalMs;
  let addSeq = 0;
  let addsKilled = 0;
  const adds = []; // living adds, oldest first: {id, hp, nextSwingMs}
  const ticks = [];
  let tickFrom = 0;

  // the boss's control states as the tick starts (it takes no Fear or Silence here)
  let mythState = mythicTargetState(0, 0, 0);
  const SHOCK = 'lingering_shock';
  const procTags = (ev) => (ev.godstone === undefined && ev.mythicGlyph === undefined ? null : {
    ...(ev.godstone !== undefined ? { godstone: ev.godstone } : {}),
    ...(ev.godstoneValue !== undefined ? { godstoneValue: ev.godstoneValue } : {}),
    ...(ev.mythicGlyph !== undefined ? { mythicGlyph: ev.mythicGlyph } : {}),
  });

  const n = () => adds.length;
  const healMult = () => Math.max(0, 1 - healingReductionPerAdd * n());
  const baseMax = (m) => Math.round(m.sheetHp * (1 - hpPerAdd * n()));
  // the Burden on a demon (server log 2026-12-01, combat-pve.md §20.11): its HP is held under its max HP
  // less the Burden's drain (the logged minionMaxHp stays undrained), and every heal it gets is cut
  const demonCap = (mn) => Math.round(mn.maxHp * (1 - hpPerAdd * n()));
  const clampDemon = (mn) => {
    if (mn.alive) mn.hp = Math.min(mn.hp, demonCap(mn));
  };
  // its lifesteal and Soul Link stop at the drained cap (a full demon logs no heal row); a spell's heal is
  // logged whole and the HP then held under the cap (routeSpellHealToMinion, then clampDemon)
  const healDemon = (mn, raw) => {
    if (!mn.alive || !(raw > 0)) return 0;
    const healed = Math.max(0, Math.min(Math.floor(raw * healMult()), demonCap(mn) - mn.hp));
    mn.hp += healed;
    return healed;
  };
  // the add a member (and its demon) swings at under the party's tactics, or null for the boss
  const focusAdd = () => (tactics.focus === 'BOSS' ? null
    : tactics.focus === 'SPAWN' ? adds[0] ?? null
      : n() > tactics.holdCount ? adds[0] : null);
  const stackHpPct = (m) => (m.stacks ? m.stacks.selfModifiers().hpPercent : 0);
  const capOf = (m, stackPct = stackHpPct(m)) => getBuffedMaxHp(baseMax(m), m.buffHpPct + stackPct);
  const attackMult = () => (1 + attackPerAdd * n()) * (1 + attackPerBlockStack * fury);
  const hpsNow = () => M.map((m) => m.hp);
  const emit = (ev) => {
    if (!log) return ev;
    const out = { timestamp: ts, ...ev, bossHpAfter: bossHp, playerHpsAfter: hpsNow() };
    if (furyOn && ev.type !== 'add_spawn') out.blockFuryStacks = Math.round(fury);
    ticks.push(out);
    return out;
  };
  const target = () => {
    if (!M[tankIndex].dead) return M[tankIndex];
    return M.find((m) => !m.dead) ?? null;
  };
  // a swing aimed at member `t` lands on its living minion instead. Returns false when it has none.
  const swingAtMinion = (t, A, kind, add) => {
    const mn = t.minion;
    if (!isMinionAlive(mn)) return false;
    const addId = add ? add.id : -1;
    const block = applyCombatCeiling((mn.bastion?.blockChance ?? 0) + (mn.dominion?.blockChance ?? 0), C_BLOCK) * (1 - blockChancePerAdd * n());
    if (kind !== 'judgment' && block > 0 && rolls.minionBlock(t.i, block, ts, addId)) {
      if (t.i === tankIndex && furyOn) fury = Math.min(maxBlockStacks, fury + minionBlockFury);
      emit({ type: 'minion_damaged', damage: 0, playerIndex: t.i, addId, minionBlocked: true });
      return true;
    }
    const dr = applyCombatCeiling((mn.bastion?.damageReduction ?? 0) + (mn.dominion?.damageReduction ?? 0), C_DR) * (1 - damageReductionPerAdd * n());
    const mult = kind === 'judgment' ? JS.attackMultiplier : 1;
    const ovl = overload && (kind === 'boss' || (kind === 'judgment' && overloadJudgment)) ? ovlMult : 1;
    // the Burden's damage taken first, rounded, then the demon's DR (the log's order: 6578 x 3 x 1.2 = 23681,
    // then x 0.826 = 19561)
    const dmg = mitigateMinionHit(Math.round(A * mult * (1 + damageTakenPerAdd * n()) * ovl), dr);
    const r = takeMinionDamage(mn, dmg);
    if (r.died) mn.deathWard = 0; // no shield pool in Celestial: the ward is not modelled
    emit({ type: 'minion_damaged', damage: r.dealt, playerIndex: t.i, addId, ...(r.undying ? { mythicGlyph: 'undying_servant' } : {}) });
    if (r.died) {
      emit({ type: 'minion_dead', damage: 0, playerIndex: t.i, addId: -1, ...minionDeathMeta(mn) });
      const pact = takeMinionDeathPact(mn);
      if (pact > 0 && t.myth !== null && bossHp > 0) {
        const burst = mythicDeathPactDamage(pact, bossStats.spellResist, bossStats.hp, t.myth.proc.capPct);
        const before = bossHp;
        bossHp = Math.max(0, bossHp - burst);
        t.dealt += before - bossHp;
        emit({ type: 'spell_damage', damage: burst, playerIndex: t.i, addId: -1, mythicGlyph: 'death_pact' });
      }
    }
    const thornsPct = (mn.dominion?.thornsPercent ?? 0) + (mn.bastion?.thornsPercent ?? 0);
    if (kind !== 'judgment' && thornsPct > 0 && r.dealt > 0 && bossHp > 0) {
      const before = bossHp;
      // not the owner's damage, so Soul Link heals nothing from it: [assumed] from the client's dungeon, duel and
      // Crusade loops, which all leave it out (3.0.9 L1182809); no Celestial log has a minion_thorns row
      bossHp = Math.max(0, bossHp - Math.round((r.dealt * thornsPct) / 100));
      emit({ type: 'minion_thorns', damage: before - bossHp, playerIndex: t.i, addId: -1 });
    }
    return true;
  };

  // the view a member swings, casts and defends with: buffs, then the stack player's Elusive stacks
  const refreshView = (m) => {
    let v = m.bm && hasActiveBuffs(m.bm) ? applyBuffsToEntity(m.player, m.bm) : m.player;
    if (m.stacks) {
      const e = m.stacks.elusiveSelfModifiers();
      if (e.attackPercent > 0 || e.critChancePercent > 0 || e.lifestealPercent > 0 || e.attackSpeedPercent > 0) {
        const x = applyElusiveBuff(v.attack, v.critChance, v.lifesteal, v.attackSpeed, e);
        v = { ...v, attack: x.attack, critChance: x.critChance, lifesteal: x.lifesteal, attackSpeed: x.attackSpeed };
      }
    }
    if (m.myth !== null && m.defiance !== null) v = foldMythicIntoAttacker(v, m.myth, mythState, m.defiance);
    m.view = v;
  };

  const burdenUpdate = () => {
    for (const m of M) {
      if (!m.dead) m.hp = Math.min(m.hp, baseMax(m));
      if (m.minion) clampDemon(m.minion);
      emit({ type: 'burden_update', damage: 0, playerIndex: m.i, addId: -1, burdenStacks: n() });
    }
  };

  const lifesteal = (m, dmg) => {
    const ls = m.view.lifesteal;
    if (!(ls > 0) || m.dead) return;
    const cap = capOf(m);
    if (!(m.hp < cap)) return;
    const heal = Math.floor(((dmg * ls) / 100) * healMult());
    if (heal > 0) m.hp = Math.min(cap, m.hp + heal);
  };

  const result = (won, timedOut) => {
    const out = {
      won, timedOut, timeMs: ts, bossHpLeft: bossHp, bossMaxHp: bossStats.hp,
      playerMaxHps: M.map((m) => m.sheetHp), hpLeft: M.map((m) => (m.dead ? 0 : Math.max(0, m.hp))), deathMs: M.map((m) => m.deathMs), tankIndex, level,
      addsSpawned: addSeq, addsKilled, overloadMs, mode: 'celestial',
    };
    if (minionsOn) {
      out.summonWindowMs = summonWindowMs;
      out.playerMinionMaxes = minionMaxes.slice();
    }
    if (log) out.log = ticks;
    return out;
  };

  const killAdd = (a, by) => {
    adds.splice(adds.indexOf(a), 1);
    addsKilled += 1;
    emit({ type: 'add_death', damage: 0, playerIndex: by, addId: a.id, addHpAfter: 0 });
    burdenUpdate();
    if (overload && overloadEndsBelow && n() < OV.addsThreshold) {
      overload = false;
      emit({ type: 'overload_end', damage: 0, playerIndex: -1, addId: -1 });
    }
  };

  // end-of-tick fields: the legacy slot's counters, per-player counters when any member has live
  // stacks, and every Chrono Flux bar (combat-pve.md §20.1, §20.7)
  const EMPTY_SNAP = { bulwarkStacks: 0, sunderStacks: 0 };
  const snapOf = (m) => (m?.stacks ? m.stacks.snapshot() : EMPTY_SNAP);
  const perSlotOut = perSlot && M.some((m) => m.stacks != null);
  const stampTick = () => {
    if (minionsOn) for (const m of M) if (m.minion && m.minion.maxHp > minionMaxes[m.i] && m.minion.alive) minionMaxes[m.i] = m.minion.maxHp;
    if (!log) return;
    const minionHps = minionsOn ? M.map((m) => m.minion?.hp ?? 0) : null;
    const snap = snapOf(legacySlot >= 0 ? M[legacySlot] : null);
    const flux = M.map((m) => (m.chrono ? m.chrono.flux : 0));
    const snaps = perSlotOut ? M.map(snapOf) : null;
    for (let k = tickFrom; k < ticks.length; k++) {
      ticks[k].bulwarkStacks = snap.bulwarkStacks;
      ticks[k].sunderStacks = snap.sunderStacks;
      if (snaps) {
        ticks[k].playerBulwarkStacks = snaps.map((x) => x.bulwarkStacks);
        ticks[k].playerSunderStacks = snaps.map((x) => x.sunderStacks);
      }
      ticks[k].chronoFlux = flux;
      if (minionHps) ticks[k].playerMinionHps = minionHps;
    }
  };

  // --- opening: a minion is summoned at 0 and the fight waits out its cast (server log 2026-12-01); then
  // (500 ms after it) the Burden starts at 0 adds
  if (minionsOn) {
    for (const m of M) {
      if (!m.minion) continue;
      summonMinion(m.minion);
      emit({ type: 'minion_summoned', damage: 0, playerIndex: m.i, addId: -1, ...minionSummonMeta(m.minion, summonWindowMs) });
      m.minion.timer = openingSwingTimerStart(Math.round(1000 / m.minion.attackSpeed), summonWindowMs, m.minion.timer);
    }
    stampTick();
  }
  ts = startMs;
  tickFrom = ticks.length;
  for (const m of M) refreshView(m);
  burdenUpdate();
  tickFrom = ticks.length;

  // the spell pass input, refilled per member and tick
  const spellInput = {
    maxHp: 0, dtMs: CELESTIAL_TICK_MS, timestamp: 0, attack: 0, healReductionPercent: 0, hp: 0, enemyHp: 0,
    enemyMaxHp: bossStats.hp, offensiveConditions: false, selfConditionsMet: false, spellDamage: 0,
    targetSpellResist: bossStats.spellResist, spellCritChance: 0, critDamage: 1.5, spellVamp: 0, silencedMs: 0,
    healingMult: 1, healBaseMaxHp: 0, minionAlive: false, minionHpPct: undefined,
  };

  const bossDead = () => {
    emit({ type: 'boss_death', damage: 0, playerIndex: -1, addId: -1 });
    stampTick();
    return result(true, false);
  };

  // enemy-phase state: each member's Bulwark at the phase start (m.snapMods), the once-per-tick
  // bonus-HP clamp, and each member's summed thorns (m.thorns)
  let clamped = false;
  // one swing against the current target; `kind` 'boss' | 'judgment' | add
  const swingAt = (A, kind, add) => {
    if (!add) A = weakenedAttack(A, bossAttackDown);
    const t = target();
    if (!t) return;
    const sm = t.snapMods;
    if (!clamped) {
      clamped = true;
      const cap = getBuffedMaxHp(baseMax(t), t.buffHpPct + (sm ? sm.hpPercent : 0));
      if (t.hp > cap) t.hp = cap;
    }
    const addId = add ? add.id : -1;
    if (add?.paralyzedMs > 0) {
      emit({ type: 'add_paralyze', damage: 0, playerIndex: t.i, addId });
      return;
    }
    if (t.minion && swingAtMinion(t, A, kind, add)) return;
    if (kind !== 'judgment') {
      const v = t.view;
      const avoid = (applyCombatCeiling(v.blockChance, C_BLOCK) + applyCombatCeiling(v.missChance, C_MISS))
        * (1 - blockChancePerAdd * n());
      const avoided = avoid > 0 ? rolls.avoid(t.i, avoid, ts, addId) : false;
      if (avoided) {
        // (a one-seat replay answers 'minion' for a block the log gives to a stand-in's demon: its Fury)
        if (t.i === tankIndex && furyOn) fury = Math.min(maxBlockStacks, fury + (avoided === 'minion' ? minionBlockFury : 1));
        // a member with miss chance avoids the boss's swing as a miss (the Crusade's rule, crusade.js); an add's
        // avoided swing is add_block either way (server log 2026-12-01: a Sentinel holding, 32 player_miss, 2
        // add_block). The 2.7.3 logs of October name it player_block (rules.missRows; combat-pve.md §20.12)
        emit({ type: add ? 'add_block' : missRows && v.missChance > 0 ? 'player_miss' : 'player_block', damage: 0, playerIndex: t.i, addId, ...(rollMythicRiposte(t.myth) ? { mythicGlyph: 'riposte' } : {}) });
        if (t.stacks) {
          t.thorns += t.stacks.blockReflect(0);
          t.stacks.onEvaded();
        }
        if (v.missChance === 0 && t.hp > 0) {
          const bash = rollShieldBash(v, lane(rng, `p${t.i}:bash`));
          const stun = mythicCcMs(t.myth, bash);
          if (stun > 0) {
            if (add) add.paralyzedMs = Math.max(add.paralyzedMs ?? 0, stun);
            else paralyzedMs = Math.max(paralyzedMs, stun);
            emit({ type: add ? 'add_paralyzed' : 'boss_paralyzed', damage: 0, playerIndex: t.i, addId, paralyzeMs: stun, stunSource: 'SHIELD_BASH', shieldBash: true, ...(stun !== bash ? { mythicGlyph: SHOCK } : {}) });
          }
        }
        t.fluxAvoided += 1;
        return;
      }
    }
    const drBase = applyCombatCeiling(t.view.damageReduction, C_DR);
    const dr = (sm ? applyBulwarkDr(drBase, sm) : drBase) * (1 - damageReductionPerAdd * n());
    const m = kind === 'judgment' ? JS.attackMultiplier : 1;
    const ovl = overload && (kind === 'boss' || (kind === 'judgment' && overloadJudgment)) ? ovlMult : 1;
    const aegis = rollGodstoneMitigate(t.view, t.god, Math.round(A * m * (1 - dr / 100) * (1 + damageTakenPerAdd * n()) * ovl));
    const dmg = aegis.damage;
    t.hp -= dmg;
    t.fluxTaken += 1;
    if (kind !== 'judgment' && t.reacts) {
      if (t.stacks) t.thorns += t.stacks.hitTakenReflect(dmg);
      if (t.thornsPercent > 0 && t.spells && isSpellBuffActive(t.spells, 'IRON_BASTION')) {
        t.thorns += Math.round((dmg * t.thornsPercent) / 100);
      }
      if (t.spells) {
        const pct = activeBuffThornsPercent(t.spells);
        if (pct > 0) t.thorns += Math.round((dmg * pct) / 100);
      }
    }
    if (t.hp <= 0) {
      t.hp = 0;
      t.dead = true;
      t.deathMs = ts;
      emit({ type: 'player_death', damage: dmg, playerIndex: t.i, addId });
      return;
    }
    emit({ type: kind === 'boss' ? 'boss_attack' : kind === 'judgment' ? 'judgment_strike' : 'add_attack', damage: dmg, playerIndex: t.i, addId, ...(aegis.id !== undefined ? { godstone: aegis.id } : {}) });
    if (t.god !== null) {
      if (kind !== 'judgment' && hasGodstoneGuard(t.view, t.god, 'reflect')) t.thorns += rollGodstoneReflect(t.view, t.god);
      if (hasGodstoneGuard(t.view, t.god, 'heal')) {
        const heal = Math.min(Math.floor(godstoneSecondWind(t.view, t.god, t.hp) * healMult()), Math.max(0, baseMax(t) - t.hp));
        if (heal > 0) {
          t.hp += heal;
          emit({ type: 'player_regen', damage: 0, playerIndex: t.i, addId: -1, godstone: godstoneGuardId(t.view, 'heal') });
        }
      }
    }
  };

  // the replay hooks may overwrite the shared state from a log (celestialReplay.js): boss HP, a member's
  // HP or death, an add's HP, and an add another member killed
  const hookState = (afterTick || beforeMember)
    ? { members: M, adds, killAdd, get bossHp() { return bossHp; }, set bossHp(v) { bossHp = v; } } : null;

  while (ts < limitMs) {
    ts += CELESTIAL_TICK_MS;
    tickFrom = ticks.length;
    if (mythOn) mythState = mythicTargetState(paralyzedMs, 0, 0);
    if (minionsOn) {
      for (const m of M) {
        m.dealt = 0;
        if (!m.dead && m.minion && advanceMinionRespawn(m.minion, CELESTIAL_TICK_MS)) {
          clampDemon(m.minion); // [assumed] a demon that returns under the Burden returns at its drained cap
          emit({ type: 'minion_summoned', damage: 0, playerIndex: m.i, addId: -1, ...minionSummonMeta(m.minion) });
        }
      }
    }

    // 0. clocks: Block Fury decay, boss paralysis, Judgment timer (frozen while paralyzed)
    if (furyOn) fury = Math.max(0, fury - furyDecay);
    paralyzedMs = Math.max(0, paralyzedMs - CELESTIAL_TICK_MS);
    for (const add of adds) {
      add.paralyzedMs = Math.max(0, (add.paralyzedMs ?? 0) - CELESTIAL_TICK_MS);
      add.dazedMs = tickDazedMs(add.dazedMs, CELESTIAL_TICK_MS);
    }
    bossDazedMs = tickDazedMs(bossDazedMs, CELESTIAL_TICK_MS);
    if (JS && paralyzedMs <= 0) judgmentTimer += CELESTIAL_TICK_MS;

    // 1. Halo Breach
    if (ts >= nextSpawn) {
      nextSpawn += HB.intervalMs;
      if (n() < HB.maxAlive) {
        addSeq += 1;
        adds.push({ id: addSeq, hp: addStats.hp, nextSwingMs: ts + rolls.addPhase(addSeq, ts) });
        emit({ type: 'add_spawn', damage: 0, playerIndex: -1, addId: addSeq, addMaxHp: addStats.hp, addHpAfter: addStats.hp });
        burdenUpdate();
        if (OV && !overload && n() >= OV.addsThreshold) {
          overload = true;
          if (overloadMs == null) overloadMs = ts;
          emit({ type: 'overload_start', damage: 0, playerIndex: -1, addId: -1 });
        }
      }
    }

    // 2. each member in party order: regen pulse, spell pass, auto-attack
    for (const m of M) {
      if (m.dead) continue;
      if (beforeMember) beforeMember(ts, m.i, hookState);
      if (m.myth !== null) m.defiance = mythicDefiance(m.myth, m.hp, m.sheetHp);
      // 2a. regen: sheet max HP, Burden-drained, while below the cap
      if (ts % REGEN_GRID_MS === 0 && m.player.hpRegen > 0) {
        const cap = capOf(m);
        if (m.hp < cap) {
          const pulse = Math.round(((m.sheetHp * m.player.hpRegen) / 100 / 10) * (1 - hpRegenPerAdd * n()));
          m.hp = Math.min(cap, m.hp + pulse);
          emit({ type: 'player_regen', damage: 0, playerIndex: m.i, addId: -1 });
        }
      }
      // 2b. spell pass: spells and DoTs always land on the boss
      if (m.spells) {
        const mult = attackMult();
        spellInput.maxHp = baseMax(m);
        spellInput.timestamp = ts;
        spellInput.attack = Math.round((m.myth !== null ? mythicAttack(m.myth, mythState, m.player.attack) : m.player.attack) * mult);
        spellInput.godstones = godstoneSpellsFor(m.player, m.god);
        spellInput.mythicMods = m.myth !== null ? mythicSpellMods(m.myth, mythState) : undefined;
        spellInput.hp = m.hp;
        spellInput.enemyHp = bossHp;
        spellInput.spellDamage = m.player.spellDamage + (m.defiance?.spellDamage ?? 0);
        spellInput.spellCritChance = m.player.spellCritChance;
        spellInput.critDamage = m.player.critDamage;
        spellInput.spellVamp = m.player.spellVamp;
        // the spell pass heals at full value (its rows show a spell vamp heal uncut, server log 2026-12-01);
        // the Burden's healing cut is applied once, to the HP gained, below
        spellInput.minionAlive = isMinionAlive(m.minion);
        spellInput.minionHpPct = minionHpPercent(m.minion); // [assumed] of its undrained max HP, the one its rows log
        // a summoner's heals are a share of the sheet max HP, undrained (the demon's Bastion heal at one add:
        // 2% of 153,617, server log 2026-12-01); no log yet shows which base another class's heals use
        spellInput.healBaseMaxHp = m.minion ? m.sheetHp : 0;
        const res = processSpellsTick(m.spells, spellInput, rng);
        // a heal the demon gets is its owner's share of the sheet max HP, then cut by the Burden
        const minionEvents = m.minion ? routeSpellHealToMinion(m.minion, res, m.sheetHp, healMult()) : null;
        if (m.minion) clampDemon(m.minion);
        m.bm = res.buffModifiers;
        m.buffHpPct = m.bm.hpPercent;
        const totalHpPct = m.buffHpPct + stackHpPct(m);
        if (res.ownerHpDelta > 0) m.hp = Math.min(capOf(m), m.hp + res.ownerHpDelta * healMult());
        if (totalHpPct <= 0 && m.hp > baseMax(m)) m.hp = baseMax(m);
        if (res.targetHpDelta < 0) {
          const before = bossHp;
          bossHp = Math.max(0, bossHp + res.targetHpDelta);
          m.dealt += before - bossHp;
        }
        if (res.targetParalyzeMs && bossHp > 0) paralyzedMs = Math.max(paralyzedMs, mythicCcMs(m.myth, res.targetParalyzeMs));
        if (res.targetBlinded && bossHp > 0) bossBlinded = true;
        const applied = [];
        if (res.newDebuffs) for (const spec of res.newDebuffs) {
          applied.push(spec.type === 'ATTACK_DOWN'
            ? applyDebuff(bossAttackDown, spec, ts, { partySlot: m.i })
            // one instance per debuff type on the boss for the whole party: a second member's bleed stacks
            // onto the first's, which keeps ticking under the member who applied it first (server log
            // 2026-12-01, combat-pve.md §20.12)
            : applyDebuff((M.find((x) => x.debuffs.some((d) => d.type === spec.type)) ?? m).debuffs, spec, ts, { partySlot: m.i }));
        }
        if (log) {
          for (const a of applied) {
            emit({
              type: a.type === 'debuff_applied' ? 'spell_debuff_applied' : 'spell_debuff_stack', damage: 0,
              playerIndex: m.i, addId: -1, spell: a.source, debuffStacks: a.stacks, debuffMaxStacks: a.maxStacks,
              debuffPermanent: a.permanent, damagePerTick: a.damagePerTick,
            });
          }
          for (const ev of res.events) {
            emit({ type: ev.type, damage: ev.value, playerIndex: m.i, addId: -1, spell: ev.spell, ...(ev.isCrit ? { isCrit: true } : {}), ...procTags(ev) });
          }
          if (minionEvents) for (const ev of minionEvents) {
            emit({ type: ev.type, damage: ev.healed, playerIndex: m.i, addId: -1, spell: ev.spell, ...(ev.minionMaxHp !== undefined ? { minionMaxHp: ev.minionMaxHp } : {}) });
          }
        }
        refreshView(m);
        if (bossHp <= 0) return bossDead();
      } else {
        refreshView(m);
      }
      // 2c. auto-attack
      attack: {
      const interval = Math.round(1000 / m.view.attackSpeed);
      m.timer += CELESTIAL_TICK_MS;
      if (m.timer < interval) break attack;
      m.timer -= interval;
      const v = m.view;
      const A = Math.round(v.attack * attackMult());
      // 3.0.2: an armed Riposte makes the hit crit, Momentum raises the crit (rolls.js rollAttackDamage)
      const critRoll = rolls.crit(m.i, v.critChance, ts);
      const riposte = consumeMythicRiposte(m.myth);
      const crit = riposte || critRoll;
      const momentum = crit ? mythicMomentumCritBonus(m.myth) : 0;
      advanceMythicMomentum(m.myth, crit);
      const first = crit ? Math.round(A * (v.critDamage + momentum)) : A;
      const swingTag = riposte ? { mythicGlyph: 'riposte' } : momentum > 0 ? { mythicGlyph: 'momentum' } : null;
      const add = focusAdd();
      if (add) {
        m.dealt += Math.min(add.hp, first);
        add.hp = Math.max(0, add.hp - first);
        emit({ type: crit ? 'player_crit_add' : 'player_attack_add', damage: first, playerIndex: m.i, addId: add.id, isCrit: crit, addHpAfter: add.hp, ...swingTag });
        lifesteal(m, first);
        m.fluxHits += 1;
        if (add.hp <= 0) killAdd(add, m.i);
        else {
          const daze = rollStanceDaze(v, add.dazedMs ?? 0, lane(rng, `p${m.i}:daze`));
          if (daze.procced) {
            add.dazedMs = daze.dazedMs;
            emit({ type: 'add_dazed', damage: 0, playerIndex: m.i, addId: add.id, dazeMs: daze.durationMs });
          }
        }
        break attack;
      }
      const dbl = rolls.double(m.i, v.doubleHit, ts);
      m.dealt += Math.min(bossHp, first);
      bossHp = Math.max(0, bossHp - first);
      emit({ type: crit ? 'player_crit' : 'player_attack', damage: first, playerIndex: m.i, addId: -1, isCrit: crit, ...swingTag });
      lifesteal(m, first);
      m.fluxHits += 1;
      if (m.stacks) m.stacks.onHitLanded();
      if (dbl && bossHp > 0) {
        const fang = rollMythicTwinFang(m.myth, v.critChance);
        const second = fang ? Math.round(A * v.critDamage) : A;
        m.dealt += Math.min(bossHp, second);
        bossHp = Math.max(0, bossHp - second);
        emit({ type: fang ? 'player_crit' : 'player_attack', damage: second, playerIndex: m.i, addId: -1, doubleHit: true, ...(fang ? { mythicGlyph: 'twin_fang' } : {}) });
        lifesteal(m, second);
        m.fluxHits += 1;
        if (m.stacks) m.stacks.onHitLanded();
      }
      if (m.god !== null) {
        const strikeTarget = { hp: bossHp };
        for (const g of rollGodstoneStrikes({ ...v, attack: A }, m.god, strikeTarget, bossStats.hp)) {
          m.dealt += Math.min(bossHp, g.raw);
          bossHp = Math.max(0, bossHp - g.raw);
          strikeTarget.hp = bossHp;
          emit({ type: 'player_attack', damage: g.raw, playerIndex: m.i, addId: -1, godstone: g.id });
          lifesteal(m, g.raw);
          m.fluxHits += 1;
          if (m.stacks) m.stacks.onHitLanded();
        }
      }
      if (bossHp <= 0) return bossDead();
      if (v.blindChance > 0 && !bossBlinded && rolls.blind(m.i, v.blindChance, ts)) {
        bossBlinded = true;
        emit({ type: 'boss_blinded', damage: 0, playerIndex: m.i, addId: -1 });
      }
      if (v.paralyzeChance > 0 && paralyzedMs <= 0 && rolls.paralyze(m.i, v.paralyzeChance, ts)) {
        paralyzedMs = mythicCcMs(m.myth, PARALYZE_DURATION_MS);
        emit({ type: 'boss_paralyzed', damage: 0, playerIndex: m.i, addId: -1, ...(paralyzedMs !== PARALYZE_DURATION_MS ? { paralyzeMs: paralyzedMs, mythicGlyph: SHOCK } : {}) });
      }
      const daze = rollStanceDaze(v, bossDazedMs, lane(rng, `p${m.i}:daze`));
      if (daze.procced) {
        bossDazedMs = daze.dazedMs;
        emit({ type: 'boss_dazed', damage: 0, playerIndex: m.i, addId: -1, dazeMs: daze.durationMs });
      }
      }
      // 2d. the member's minion swings after its owner (the Crusade's order), at the party's focus: an add
      // or the boss (server log 2026-12-01). Its lifesteal heals it; Reap after a hit the boss survives
      if (isMinionAlive(m.minion)) {
        const mn = m.minion;
        const ML = lane(rng, `p${m.i}:minion`);
        // a replay takes the crit from the log; a run draws it from the minion's lane as before
        const sw = minionSwing(mn, CELESTIAL_TICK_MS, rolls.minionCrit ? () => (rolls.minionCrit(m.i, mn.critChance, ts) ? 0 : 1) : ML);
        const add = sw ? focusAdd() : null;
        if (add) {
          add.hp = Math.max(0, add.hp - sw.damage);
          healDemon(mn, Math.floor((sw.damage * minionCurrentLifesteal(mn)) / 100));
          emit({ type: sw.isCrit ? 'minion_crit' : 'minion_hit', damage: sw.damage, playerIndex: m.i, addId: add.id, addHpAfter: add.hp });
          if (add.hp <= 0) killAdd(add, m.i);
        } else if (sw) {
          bossHp = Math.max(0, bossHp - sw.damage);
          healDemon(mn, Math.floor((sw.damage * minionCurrentLifesteal(mn)) / 100));
          emit({ type: sw.isCrit ? 'minion_crit' : 'minion_hit', damage: sw.damage, playerIndex: m.i, addId: -1 });
          if (bossHp <= 0) return bossDead();
          const reap = rollMinionReap(m.minion, lane(ML, 'reap'));
          if (reap > 0) {
            paralyzedMs = Math.max(paralyzedMs, reap);
            emit({ type: 'boss_paralyzed', damage: 0, playerIndex: m.i, addId: -1, paralyzeMs: reap, stunSource: REAP_STUN_SOURCE });
          }
        }
      }
    }

    // 3. DoTs on the boss, per owner
    if (bossAttackDown.length > 0) {
      const d = processDebuffsTick(bossAttackDown, CELESTIAL_TICK_MS, ts, rng);
      if (log) for (const ev of d.events) emit({
        type: 'spell_debuff_expired', damage: 0, addId: -1, spell: ev.source,
        debuffStacks: ev.stacks, debuffMaxStacks: ev.maxStacks, debuffPermanent: ev.permanent, damagePerTick: 0,
      });
    }
    const mod = mythOn
      ? combineMythicDebuffMods(M.map((m) => (m.myth === null ? undefined : mythicPartyDebuffTickMod(m.myth, mythState, m.i, M.length === 1)))) : undefined;
    for (const m of M) {
      if (m.debuffs.length === 0) continue;
      const d = processDebuffsTick(m.debuffs, CELESTIAL_TICK_MS, ts, rng, mod);
      if (d.targetHpDelta < 0) {
        const before = bossHp;
        bossHp = Math.max(0, bossHp + d.targetHpDelta);
        m.dealt += before - bossHp;
      }
      if (log) {
        for (const ev of d.events) {
          emit({
            type: ev.type === 'debuff_tick' ? 'spell_debuff_tick' : 'spell_debuff_expired', damage: ev.value,
            playerIndex: m.i, addId: -1, spell: ev.source, debuffStacks: ev.stacks, debuffMaxStacks: ev.maxStacks,
            debuffPermanent: ev.permanent, damagePerTick: ev.damagePerTick, ...(ev.isCrit ? { isCrit: true } : {}), ...procTags(ev),
          });
        }
      }
      if (bossHp <= 0) return bossDead();
    }

    // 4. enemy phase: boss swing, Judgment Strike, add swings, then one combined thorns reflect per member
    for (const m of M) {
      m.snapMods = m.stacks ? m.stacks.selfModifiers() : null;
      m.thorns = 0;
    }
    clamped = false;
    bossTimer += CELESTIAL_TICK_MS;
    if (bossTimer >= bossInterval) {
      bossTimer -= bossInterval;
      const t = target();
      if (t && paralyzedMs > 0) {
        emit({ type: 'boss_paralyze', damage: 0, playerIndex: t.i, addId: -1 });
      } else if (t && bossBlinded) {
        bossBlinded = false;
        emit({ type: 'boss_blind', damage: 0, playerIndex: t.i, addId: -1 });
      } else {
        swingAt(bossStats.attack, 'boss', null);
      }
    }
    if (JS && judgmentTimer >= JS.intervalMs) {
      judgmentTimer -= JS.intervalMs;
      swingAt(bossStats.attack, 'judgment', null);
    }
    for (const a of adds) {
      if (ts < a.nextSwingMs) continue;
      a.nextSwingMs += ADD_SWING_MS;
      swingAt(addStats.attack, 'add', a);
    }
    for (const m of M) {
      if (!(m.thorns > 0 && bossHp > 0 && !m.dead)) continue;
      const spiked = rollMythicSpikedFury(m.myth, m.view.critChance, m.view.critDamage, m.thorns);
      bossHp = Math.max(0, bossHp - spiked.damage);
      emit({ type: 'thorns_reflect', damage: spiked.damage, playerIndex: m.i, addId: -1, ...(spiked.crit ? { isCrit: true, mythicGlyph: 'spiked_fury' } : {}) });
      if (bossHp <= 0) return bossDead();
    }

    // 5. end of tick: Chrono Flux per member (no gain while a transform runs; fires when full), stacks
    for (const m of M) {
      const c = m.chrono;
      if (!c) continue;
      const { fluxHits: hits, fluxTaken: taken, fluxAvoided: blocked } = m;
      m.fluxHits = 0;
      m.fluxTaken = 0;
      m.fluxAvoided = 0;
      if (m.dead) continue;
      const active = m.transforms ? isTransformActive(m.transforms) : false;
      if (!active) {
        const f = c.flameConduit + c.darkConduit;
        const e = c.earthenConduit + c.darkConduit;
        const gain = hits * f * CHRONO_FLUX.FLAME_HIT + taken * e * CHRONO_FLUX.EARTHEN_HIT + blocked * e * CHRONO_FLUX.EARTHEN_BLOCKED;
        const fires = m.transforms ? transformFireCount(m.transforms) : 0;
        c.flux = clampChronoFlux(c.flux + gain / chronoFluxGainDivisor(fires));
      }
      if (c.flux >= CHRONO_FLUX.MAX && m.spells && hasPendingTransform(m.spells)) {
        const tr = triggerTransformSpell(m.spells, ts, m.hp, baseMax(m), m.player);
        if (tr.triggered) {
          c.flux = 0;
          // the transform's effects count from the next tick on (its HP share heals nothing here)
          m.bm = computeActiveBuffModifiers(m.spells);
          m.buffHpPct = m.bm.hpPercent;
          refreshView(m);
          for (const ev of tr.events) emit({ type: ev.type, damage: 0, playerIndex: m.i, addId: -1, spell: ev.spell });
        }
      }
    }
    for (const m of M) if (m.stacks) m.stacks.tick(CELESTIAL_TICK_MS);
    if (minionsOn) {
      for (const m of M) {
        if (!m.minion) continue;
        const heal = healDemon(m.minion, Math.floor((m.dealt * currentSoulLink(m.minion)) / 100));
        if (heal > 0) emit({ type: 'minion_heal', damage: heal, playerIndex: m.i, addId: -1 });
        if (m.dead && killMinion(m.minion)) emit({ type: 'minion_dead', damage: 0, playerIndex: m.i, addId: -1 });
      }
    }
    stampTick();
    if (afterTick) {
      afterTick(ts, hookState);
      if (bossHp <= 0) return bossDead();
    }

    if (M.every((m) => m.dead)) return result(false, false);
  }
  return result(false, true);
}
