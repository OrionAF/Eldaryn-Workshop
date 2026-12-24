// PVE fight driver: the client's shared fight loop (`simulateFight`), the Oblivion strain state it is
// fed, the World Boss hit-back, and `simulatePve`, the wrapper the metrics call with a Fighter.
// Rules and the per-tick order: Game/combat-pve.md §2 (steps 1-11), §9, §10, §11, §13, §14, §16.
// What differs per fight mode (tick, shield mitigation, mob sequencing, caps) is the `PVE_MODES` table;
// which of its values come from the client and which are assumed is combat-pve.md §2, §13, §14.
// Draw order is behaviour (rebuild-plan §6). One tick draws, in order: the spell pass (one draw per
// spell crit roll), the debuff tick (one per crit-capable DoT tick), then processCombatTick's own draws
// (see tick.js header). Nothing here calls Math.random.
//
// Two engine paths exist in the client (combat-pve.md §10.2). This driver is the SHARED one
// (`simulateFight`): the spell pass sees `spellResist + damageReduction` as the target resist, the
// timers start at 0 and the tick is `dtMs` (the live progress loop uses 100 ms; the shared copy takes it
// as an argument). Three switches give the live progress loop's differences: `ctx.liveSpellResist` (the
// resist is `mob.spellResist` only), `opening: 'half'` (the mob's swing timer starts at half its
// interval) and `ctx.liveLoop` (the Chrono Flux transform fires at the top of the next tick, §10).
import { processSpellsTick, isTransformActive, hasPendingTransform, triggerTransformSpell, transformFireCount,
  activeBuffThornsPercent, computeActiveBuffModifiers, isSpellBuffActive, initSpellRuntimes } from '../core/spells.js';
import { applyBuffsToEntity, hasActiveBuffs, getBuffedMaxHp } from '../core/buffs.js';
import { initDebuffState, applyDebuff, processDebuffsTick, slowedAttackSpeed, weakenedAttack } from '../core/debuffs.js';
import { applySunderToTarget, applyBulwarkDr, applyElusiveBuff, createStackCombat } from '../core/stacks.js';
import { CHRONO_FLUX, clampChronoFlux, chronoFluxFromEvents } from '../core/chronoFlux.js';
import {
  createHealBudget, refillHealBudget, spendHealBudget, shieldRefillAmount,
} from '../core/shield.js';
import {
  advanceMinionRespawn, elapseMinionRespawn, resummonIfDead, expireMinionDeathWard, minionDeathWardLeft, openingSummonWindowMs, openingSwingTimerStart,
  minionSummonMeta, soulLinkHeal, killMinion, isMinionAlive, minionHpPercent, createMinion, minionSwing, minionSwingIntervalMs,
  healMinionLifesteal, minionSwingDamage, minionSwingFlag, rollMinionSwingAvoidance,
} from '../core/minions.js';
import { STANCE_FIELDS } from '../core/stances.js';
import {
  resolveRetributionKind, createRetributionState, retributionStacks, retributionFullBlockReflect, applyRetribution,
} from '../core/retribution.js';
import { getEquippedStanceConfig, stanceRuntimeFields } from '../sources/stance.js';
import { createPlayerEntity, createMobEntity } from '../core/entity.js';
import {
  buildCombatSpells, getEquippedShieldConfig, getEquippedSummonConfig, getEquippedFormConfig,
} from '../core/spellConfig.js';
import { glyphCombatMods } from '../core/glyphMods.js';
import {
  processCombatTick, routeSpellHealToMinion, bystanderSwing, shatterDamage, deathPactDamage,
} from './tick.js';
import {
  createGodstoneRuntime, godstoneEntityFields, godstoneGuardId, godstoneSpellsFor, hasGodstoneGuard, rollGodstoneReflect, splitReprisalThorns,
} from '../core/godstones.js';
import {
  attachMythicGlyphToMinion, createMythicRuntime, foldMythicIntoAttacker, mythicAttack, mythicCcMs, mythicDebuffTickMod, mythicDefiance,
  mythicGlyphEntityFields, mythicSpellMods, mythicTargetState, rollMythicSpikedFury,
} from '../core/mythicGlyph.js';
import { lane } from '../rng.js';
import { EngineInputError, assertFiniteEntity, assertPositive } from '../validate.js';
import { PVE_PROGRESS_CONSTANTS } from '../../game/combatPve.js';
import { RAID_CONSTANTS } from '../../game/fortress.js';
import { WORLD_BOSS_CONSTANTS } from '../../game/worldBoss.js';

// a damage multiplier on the player's side (as tick.js applies it to the minion's swing)
const cutBy = (d, mult) => (mult === 1 ? d : Math.round(d * mult));

/** Fight cap of the shared engine: 20 min (combat-pve.md §14, L1087922). */
export const FIGHT_CAP_MS = 1_200_000;
/** Tick of the live progress loop and of the world boss (combat-pve.md §2). */
export const DEFAULT_DT_MS = 100;
// the spell and debuff pass events whose value is damage to the enemy
const SPELL_DAMAGE_ROWS = new Set(['spell_damage', 'spell_dot_tick', 'debuff_tick']);
/** `SHIELD_MITIGATION` of the campaign and dungeon constants (combat-pve.md §13). */
export const PVE_SHIELD_MITIGATION = PVE_PROGRESS_CONSTANTS.shieldMitigation;
// DUNGEON_CONSTANTS (L1062719) are not in the synced catalogue, so their two combat values sit here
export const DUNGEON_TICK_MS = 10;
export const DUNGEON_SHIELD_MITIGATION = 0.5;
/** simulateDungeonStep's wait before every mob, the first included (L1671080-1671084). */
export const INTER_MOB_GAP_MS = 500;

/**
 * Where raid mob `index` (from 0) of `count` starts in its swing, in ms: (index + 1) / (count + 1) of the
 * interval, the same in every fight (combat-pve.md §21.1).
 */
export const raidSwingStart = (intervalMs, index, count) => Math.round((intervalMs * (index + 1)) / (count + 1));

// ---------------------------------------------------------------------------------------------
// Fight modes
// ---------------------------------------------------------------------------------------------

const note = (key, text) => Object.freeze({ key, text });
/** Labels for the modelling choices a mode makes, for the UI to show next to its results. */
export const PVE_ASSUMPTIONS = Object.freeze({
  serverFight: note('server-fight', "Server-run fight: simulated with the client's shared engine; whether the server runs it is unresolved."),
  campaignCap: note('campaign-cap', 'The campaign loop has no time limit; a fight past 20 minutes is reported as timed out.'),
  raidGroup: note('raid-group', 'Read from server logs: every living raid mob swings at once, each from a fixed point in its swing set by its place in the line-up; the shield takes hits in full; when a mob dies the next one is fought at once, with no wait, and every clock (swings, spells, minion, regen) runs on. Assumed: thorns and reflects reach only the mob being fought.'),
  oblivionConstants: note('oblivion-constants', `Oblivion floors assume the dungeon tick (${DUNGEON_TICK_MS} ms), shield mitigation (${DUNGEON_SHIELD_MITIGATION}) and ${INTER_MOB_GAP_MS} ms start gap: the floor config carries none.`),
  oblivionRift: note('oblivion-rift', 'Read from two server logs (floors 8 and 9): instability cuts your Attack, and with it your spells and the heals from your damage; the mob hits for 4% of your Max Health, at most 4 times its Attack; your Damage Reduction counts as at least 35%. Assumed from the same config: your Block, Dodge and Blind count as at most 15%, 10% and 8%.'),
  worldBossModel: note('world-boss-model', 'World Boss hit-back, ramp and rebound are modelled from the affinity record; the fight itself is server-run.'),
  customShield: note('custom-shield', `Shield mitigation ${PVE_SHIELD_MITIGATION} assumed (the campaign and dungeon value).`),
});

const A = PVE_ASSUMPTIONS;
const pveMode = (o) => Object.freeze({
  perFightCapMs: FIGHT_CAP_MS, interMobGapMs: 0, liveLoop: false, allMobsSwing: false, retribution: false, chronoFlux: true,
  capAfterSummon: false, ...o, assumptions: Object.freeze(o.assumptions),
});

/**
 * Per-mode engine settings (combat-pve.md §2, §13, §14). `chronoFlux` false: the mode never charges
 * Chrono Flux, so an Ancient transform cannot fire (raids; sigils.md §9 content list). `dtMs` the tick; `shieldMitigation` what the
 * mode's caller stamps on the player (World Boss: the affinity record's value, read at run time);
 * `interMobGapMs` the wait before each mob, the minion respawn aged by the same amount; `allMobsSwing`
 * every living mob swings from a fixed point in its swing (`raidSwingStart`), the later ones as bystanders, and the wait
 * comes only before the first mob: the next target is fought at once (combat-pve.md §21.3); `perFightCapMs`
 * each mob's own cap when the caller gives no `maxMs` window; `liveLoop` the campaign loop's own rules
 * (opening 'half', mob-only spell resist, next-tick transform); `retribution` the 2.9.7 thorns ramp runs
 * (Progress and dungeons only, combat-pve.md §23); `capAfterSummon` the fight's length counts from the end of
 * the opening summon window, so a summoner fights the whole length (World Boss, combat-pve.md §16.3);
 * `assumptions` the labels to show.
 */
export const PVE_MODES = Object.freeze({
  campaign: pveMode({
    dtMs: PVE_PROGRESS_CONSTANTS.tickIntervalMs, shieldMitigation: PVE_PROGRESS_CONSTANTS.shieldMitigation,
    liveLoop: true, retribution: true, assumptions: [A.campaignCap],
  }),
  dungeon: pveMode({
    dtMs: DUNGEON_TICK_MS, shieldMitigation: DUNGEON_SHIELD_MITIGATION, interMobGapMs: INTER_MOB_GAP_MS,
    retribution: true, assumptions: [A.serverFight],
  }),
  raid: pveMode({
    dtMs: RAID_CONSTANTS.TICK_INTERVAL_MS, shieldMitigation: 0, interMobGapMs: INTER_MOB_GAP_MS, allMobsSwing: true, chronoFlux: false,
    assumptions: [A.serverFight, A.raidGroup],
  }),
  oblivion: pveMode({
    dtMs: DUNGEON_TICK_MS, shieldMitigation: DUNGEON_SHIELD_MITIGATION, interMobGapMs: INTER_MOB_GAP_MS,
    assumptions: [A.serverFight, A.oblivionConstants, A.oblivionRift],
  }),
  worldBoss: pveMode({
    dtMs: WORLD_BOSS_CONSTANTS.tickIntervalMs, shieldMitigation: 0, capAfterSummon: true, assumptions: [A.serverFight, A.worldBossModel],
  }),
  custom: pveMode({ dtMs: DEFAULT_DT_MS, shieldMitigation: PVE_SHIELD_MITIGATION, assumptions: [A.customShield] }),
  dummy: pveMode({ dtMs: DEFAULT_DT_MS, shieldMitigation: PVE_SHIELD_MITIGATION, assumptions: [] }),
});

/**
 * The mode of a PVE run: `o.mode`, else the first mob's stamped `mode`, else what the spec itself says
 * (an `affinity` record is a World Boss, an `instability` an Oblivion floor), else 'custom'.
 * @param {{mode?: string}} o
 * @param {Object} [first]  the first MobSpec
 * @returns {string} a PVE_MODES key
 */
export function pveModeOf(o, first) {
  const id = o?.mode ?? first?.mode
    ?? (first?.affinity ? 'worldBoss' : first?.instability != null ? 'oblivion' : 'custom');
  if (!Object.hasOwn(PVE_MODES, id)) throw new EngineInputError(`unknown PVE mode '${id}'`, { kind: 'mode', key: 'mode', value: id });
  return id;
}

// ---------------------------------------------------------------------------------------------
// Oblivion strain
// ---------------------------------------------------------------------------------------------

// OBLIVION_DUNGEON constants, L1706694; output cut from the 2.9.4 config L2036778 (pve-content.md §Oblivion Dungeon)
const OBL = Object.freeze({
  pulseMs: 500,
  trueDamagePctPerPoint: 0.06,
  maxTrueDamagePctPerPulse: 12,
  rampPerSecond: 0.04,
  rampMaxMult: 2.5,
  biteMaxPct: 100,
  biteHalfPoint: 12,
  biteHealing: 0.98,
  biteRegen: 0.99,
  biteRegenHalfPoint: 6,
  outputCutMaxPct: 99,
  outputCutHalfPoint: 1,
  sustainCapPctPerSec: 1.5,
  mobAttackHpPct: 4,
  mobAttackHpCapMult: 4,
  mobAttackPerPoint: 0,
  riftDrFloor: 35,
  riftBlockCap: 15,
  riftMissCap: 10,
  riftBlindCap: 8,
});

// port of biteCurve (module 5851, L1706770-1706820): max * x / (x + half), 0 for x <= 0
const biteCurve = (x, half, max = OBL.biteMaxPct) => (x > 0 ? (max * x) / (x + half) : 0);
// port of biteMult (L1706822-1706846): clamp(1 - bite * k / 100, 0, 1)
const biteMult = (bite, k) => Math.max(0, Math.min(1, 1 - (bite * k) / 100));

// port of getInstabilityCombatState L1706880-1707000
/**
 * The Oblivion options `simulateFight` reads, built from the net strain. `effective` is
 * `oblivionEffectiveInstability(instability, power)`; `instability` is the floor's raw instability
 * (the sustain cap and the shield-overflow block are on whenever it rounds above 0).
 * `playerDamageMult` (getInstabilityOutputMult), `mobAttack*` and `defenceBand` ride along as the
 * client builds them but its shared fight loop never reads them. The server's fight does (pve-content.md
 * §11.1), so `simulatePve` applies them: `oblivionMobAttack` and `riftPlayer` (the band and the output cut).
 * @param {number} effective
 * @param {number} instability
 */
export function oblivionCombatState(effective, instability) {
  const x = Math.max(0, effective);
  const active = Math.round(instability) > 0;
  return {
    pulseMs: OBL.pulseMs,
    trueDamagePercentPerPulse: Math.min(OBL.maxTrueDamagePctPerPulse, OBL.trueDamagePctPerPoint * x),
    rampPerSecond: OBL.rampPerSecond,
    rampMaxMult: OBL.rampMaxMult,
    healingMult: biteMult(biteCurve(x, OBL.biteHalfPoint), OBL.biteHealing),
    regenMult: biteMult(biteCurve(x, OBL.biteRegenHalfPoint), OBL.biteRegen),
    playerDamageMult: Math.max(0, 1 - biteCurve(x, OBL.outputCutHalfPoint, OBL.outputCutMaxPct) / 100),
    healCapPctPerSec: active ? OBL.sustainCapPctPerSec : 0,
    blocksShieldOverflow: active,
    defenceBand: active
      ? { drFloor: OBL.riftDrFloor, blockCap: OBL.riftBlockCap, missCap: OBL.riftMissCap, blindCap: OBL.riftBlindCap }
      : null,
    mobAttackMult: 1 + x * OBL.mobAttackPerPoint,
    mobAttackHpPercent: active ? OBL.mobAttackHpPct : 0,
    mobAttackHpCapMult: OBL.mobAttackHpCapMult,
  };
}

// not the client's: read from the server's floor logs (pve-content.md §11.1)
/**
 * An Oblivion mob's hit before mitigation: `mobAttackHpPercent` % of the player's Max Health, never under
 * the mob's own Attack and at most `mobAttackHpCapMult` times it. Only the capped case is in a log.
 */
export function oblivionMobAttack(attack, playerMaxHp, obl) {
  const base = attack * (obl?.mobAttackMult ?? 1);
  if (!(obl?.mobAttackHpPercent > 0)) return base;
  const byHp = (playerMaxHp * obl.mobAttackHpPercent) / 100;
  return Math.round(Math.max(base, Math.min(byHp, base * (obl.mobAttackHpCapMult ?? 1))));
}

/**
 * The player entity on an Oblivion floor: the defence band, and the Attack times `playerDamageMult`. The
 * logs fit a cut on the Attack itself, left unrounded: a plain hit is `attack * mult` to the decimal, a
 * crit and a pierce are rounded after it, and spells, DoT ticks, Lifesteal and Spell Vamp follow.
 */
export function riftPlayer(player, obl) {
  const p = riftDefences(player, obl?.defenceBand);
  const mult = obl?.playerDamageMult ?? 1;
  return mult === 1 ? p : { ...p, attack: p.attack * mult };
}

/** The player entity inside the rift: Damage Reduction floored, Block / Miss / Blind capped (the band). */
export function riftDefences(player, band) {
  if (!band) return player;
  return {
    ...player,
    damageReduction: Math.max(band.drFloor, player.damageReduction ?? 0),
    blockChance: Math.min(band.blockCap, player.blockChance ?? 0),
    missChance: Math.min(band.missCap, player.missChance ?? 0),
    blindChance: Math.min(band.blindCap, player.blindChance ?? 0),
  };
}

// ---------------------------------------------------------------------------------------------
// simulateFight
// ---------------------------------------------------------------------------------------------

// Same values in every BuffSet field applyBuffsToEntity reads (all but hpPercent). Object.is, so that
// -0 and NaN never reuse a view; unrolled, so every read is a plain property load.
function sameBuffSet(a, b) {
  return Object.is(a.attackPercent, b.attackPercent) && Object.is(a.attackSpeed, b.attackSpeed)
    && Object.is(a.lifesteal, b.lifesteal) && Object.is(a.blockChance, b.blockChance)
    && Object.is(a.missChance, b.missChance) && Object.is(a.blindChance, b.blindChance)
    && Object.is(a.critChance, b.critChance) && Object.is(a.critDamage, b.critDamage)
    && Object.is(a.damageReduction, b.damageReduction) && Object.is(a.hpRegen, b.hpRegen)
    && Object.is(a.penetration, b.penetration) && Object.is(a.spellResist, b.spellResist);
}

/**
 * @typedef {Object} FightContext
 * @property {number} [dtMs=100]
 * @property {number} [startMs=0]       timestamp of the first tick minus dtMs
 * @property {number} [maxMs=1200000]   the fight ends when `elapsed >= maxMs` (a timeout is not a win)
 * @property {boolean} [capAfterSummon=false]  `maxMs` counts from the end of the opening summon window, not from
 *   `startMs` (World Boss, combat-pve.md §16.3)
 * @property {'zero'|'half'|{attackerTimer:number, defenderTimer:number, regenTimer:number}} [opening='zero']
 *   'zero' = the shared engine (all timers 0); 'half' = the live loop (mob swings after half its interval)
 * @property {Array<Object>|null} [spells]      initSpellRuntimes output (mutated)
 * @property {Array<Object>|null} [debuffs]     enemy debuff list (mutated); fresh when null
 * @property {{flux:number, flameConduit:number, earthenConduit:number, darkConduit:number}|null} [chrono]
 * @property {ReturnType<typeof createStackCombat>|null} [stacks]
 * @property {number} [thornsPercent=0]   Iron Bastion glyph thorns, added while that buff is active
 * @property {Object|null} [oblivion]     oblivionCombatState output
 * @property {Object|null} [minion]       Necromancer minion (mutated)
 * @property {boolean} [log=true]         false = no event array (the events still drive the stacks)
 * @property {boolean} [liveSpellResist=false]  spell resist = enemy.spellResist only (live loop)
 * @property {boolean} [piercesSpellResist=false]  the player's Penetration, buffs included, cuts the enemy's spell resist
 * @property {((elapsedMs:number) => Object|null)|null} [enemyAt]  per-tick enemy field overrides, by the time
 *   since the opening summon window ended
 * @property {((event:Object, enemy:Object) => number)|null} [reboundFor]  extra enemy damage per event
 * @property {boolean} [liveLoop=false]  the live progress loop's transform: it fires at the top of the
 *   next tick, before the spell pass, and its heal joins the clamped spell heal (L1074747-1074773,
 *   L1074900-1074909), so a lethal tick ends the fight first
 * @property {number} [outputMult=1]  not the client's: a cut on what the player side lands. Swings, the
 *   minion, thorns and rebound land this share of their damage; the spell pass gets the cut Attack instead,
 *   so spell damage, DoT ticks and the heals from them follow. `simulatePve` does not use it: an Oblivion
 *   floor cuts the player's Attack itself (`riftPlayer`, pve-content.md §11.1)
 * @property {{afterMs:number, mult:number}|null} [wrath]  World Boss wrath (2.8.2): later than `afterMs` after
 *   the opening summon window, the player's swings, spells, DoT ticks and minion land `mult` of their
 *   damage; thorns and rebound do not, and lifesteal reads the uncut hit (combat-pve.md §16)
 * @property {Array<{index:number, entity:Object, hp:number, timer:number}>|null} [bystanders]  raid: the
 *   other living mobs, each swinging at the player on its own `timer` (mutated)
 * @property {{regenTimer:number, attackerTimer:number, resume:Object|null}|null} [raidClock]  raid: receives
 *   the regen and swing timers after each combat tick, so the next target is fought on the same clocks; on a
 *   kill by the spell or debuff pass `resume` keeps that tick's views, and the next fight runs the rest of the
 *   tick (its combat part) before its own first tick (combat-pve.md §21.3) (mutated)
 *   `carryDealt` sums the minion's hits on the next target in a swing-kill tick, which that fight's start HP
 *   already holds (simulatePve adds them to the damage dealt)
 * @property {number|null} [targetIndex]  raid: this target's index among the step's mobs (stamps the trailer
 *   rows of a spell-kill tick's combat part)
 * @property {{kind:string, elapsedMs:number}|null} [retribution]  2.9.7 Retribution (createRetributionState),
 *   shared by the mobs of one level or dungeon step; its clock advances one dtMs per tick (mutated,
 *   combat-pve.md §23)
 * @property {Object|null} [mythic]  3.0.2: the player's mythic glyph runtime, shared by the mobs of one run (mutated)
 * @property {Object|null} [godstone]  3.0.2: the player's Godstone runtime, shared the same way, so a
 *   once-per-fight effect fires once per level or dungeon step (forge.md §6); default: one for this fight
 */

/**
 * @typedef {Object} FightResult
 * @property {Array<Object>} ticks        event log (empty when `log` is false)
 * @property {number} endTime             timestamp of the last tick
 * @property {boolean} attackerWon        the enemy died
 * @property {number} hp                  player HP at the end
 * @property {number} shieldHp
 * @property {number} enemyHp
 * @property {number} damageDealt         enemy HP lost (swings, spells, DoTs, minion, thorns)
 * @property {number} damageTaken         incoming swing damage (shield-effective) plus instability damage
 */

// port of finishMinionTick L1087924-1088000 (a closure in the client; a module function here, so that the
// fight loop's variables stay out of a closure context). 2.8.2 (L1098095-1098160) also stamps the Death
// Ward still in the shield pool (`shield`) as `minionWard`.
function finishMinionTick(minion, tickDealt, hp, enemyHp, ts, ticks, log, tickFrom, minionAliveAtStart, shield) {
  const heal = soulLinkHeal(minion, tickDealt);
  if (heal > 0 && log) {
    ticks.push({ timestamp: ts, type: 'minion_heal', damage: heal, attackerHp: hp, defenderHp: enemyHp });
  }
  if (hp <= 0 && killMinion(minion) && log) {
    ticks.push({ timestamp: ts, type: 'minion_dead', damage: 0, attackerHp: hp, defenderHp: enemyHp });
  }
  if (log && (minionAliveAtStart || minion.alive)) {
    for (let i = tickFrom; i < ticks.length; i++) ticks[i].minionHp = minion.hp;
  }
  if (log && (minion.deathWard ?? 0) > 0) {
    const ward = minionDeathWardLeft(minion, shield);
    for (let i = tickFrom; i < ticks.length; i++) ticks[i].minionWard = ward;
  }
}

// the 3.0.2 log tags of a spell or debuff event
const procTags = (ev) => (ev.godstone === undefined && ev.mythicGlyph === undefined ? null : {
  ...(ev.godstone !== undefined ? { godstone: ev.godstone } : {}),
  ...(ev.godstoneValue !== undefined ? { godstoneValue: ev.godstoneValue } : {}),
  ...(ev.mythicGlyph !== undefined ? { mythicGlyph: ev.mythicGlyph } : {}),
});

/** The FightResult of simulateFight. */
function fightResult(ticks, ts, attackerWon, hp, shieldHp, enemyHp, enemyHp0, damageTaken) {
  return {
    ticks,
    endTime: ts,
    attackerWon,
    hp,
    shieldHp,
    enemyHp,
    damageDealt: Math.max(0, enemyHp0 - enemyHp),
    damageTaken,
  };
}

// port of simulateFight L1087661-1089480. The client mutates `player.hp` / `player.shieldHp`; this
// returns them instead and leaves its arguments alone (apart from the objects named in FightContext).
/**
 * @param {Object} player  createPlayerEntity output (+ shieldMitigation, shieldMax, shieldHp, ...)
 * @param {Object} enemy   createMobEntity output
 * @param {FightContext} ctx
 * @param {() => number} rng
 * @returns {FightResult}
 */
export function simulateFight(player, enemy, ctx, rng) {
  const {
    dtMs = DEFAULT_DT_MS, startMs = 0, maxMs = FIGHT_CAP_MS, opening = 'zero', spells = null, chrono = null,
    stacks: stackCombat = null, thornsPercent = 0, oblivion = null, minion = null, log = true,
    liveSpellResist = false, enemyAt = null, reboundFor = null, liveLoop = false, outputMult = 1, wrath = null,
    bystanders = null, raidClock = null, retribution = null, targetIndex = null, capAfterSummon = false, mythic = null,
    piercesSpellResist = false,
  } = ctx ?? {};
  // the target's Spell Resist as the spells meet it: Adamant Scales lets Penetration cut it, a running
  // buff's included (Game/combat-pve.md §16.2). Read as the tick's spells start, so a buff cast on this
  // tick counts from the next one
  const resistMet = (resist) => {
    if (!piercesSpellResist || !(resist > 0)) return resist;
    const bm = spells ? computeActiveBuffModifiers(spells) : null;
    const pen = bm?.penetration > 0 ? buffedPlayer(bm).penetration : player.penetration;
    return resist * (1 - Math.min(Math.max(pen, 0), 100) / 100);
  };
  const godstone = ctx?.godstone ?? createGodstoneRuntime(player, rng);
  // the output cut on a landed amount (a positive number); `directMult` adds the World Boss wrath cut
  // to the direct damage (swings, minion, spells, DoT ticks) once it holds
  const cut = outputMult === 1 ? (d) => d : (d) => Math.round(d * outputMult);
  let directMult = outputMult;
  // spells and DoT ticks are already cut at their source (the spell pass's Attack), so only the wrath
  // cut is left to apply where they land
  let spellLandMult = 1;
  const cutSpell = (d) => (spellLandMult === 1 ? d : Math.round(d * spellLandMult));
  // a row's own damage under that cut. The boss loses the cut of the pass's total, so the rows of a pass can
  // add up to a point or two more or less than its HP moved, as in the server's log (§16.4)
  const rowDamage = (ev) => (SPELL_DAMAGE_ROWS.has(ev.type) ? cutSpell(ev.value) : ev.value);
  const debuffs = ctx?.debuffs ?? initDebuffState();
  const ticks = [];
  const emit = log ? (ev) => ticks.push(ev) : null;

  const chronoOn = chrono != null && (chrono.flameConduit > 0 || chrono.earthenConduit > 0 || chrono.darkConduit > 0);
  // the TRANSFORM runtimes, in order: the per-tick transform checks only ever read these
  const transforms = spells ? spells.filter((rt) => rt.config.spell.spellType === 'TRANSFORM') : null;
  const stacksOn = stackCombat != null && stackCombat.active;
  const oblivionOn = oblivion != null && (oblivion.trueDamagePercentPerPulse > 0 || oblivion.healingMult < 1 ||
    oblivion.regenMult < 1 || oblivion.healCapPctPerSec > 0 || !!oblivion.blocksShieldOverflow);
  const healingMult = oblivionOn ? oblivion.healingMult : 1;
  const healBudget = oblivionOn && oblivion.healCapPctPerSec > 0
    ? createHealBudget(player.maxHp, oblivion.healCapPctPerSec) : null;
  const blocksShieldOverflow = oblivionOn && !!oblivion.blocksShieldOverflow;

  let hp = player.hp;
  let enemyHp = enemy.hp;
  let shield = player.shieldHp ?? 0;
  let enemyShield = enemy.shieldHp ?? 0;
  const enemyHp0 = enemyHp;
  let ts = startMs;
  // the fight ends at this timestamp; an opening summon moves it with the clock when `capAfterSummon`
  let capEnd = startMs + maxMs;
  let timers = { attackerTimer: 0, defenderTimer: 0, regenTimer: 0 };
  if (opening === 'half') {
    if (enemy.attackSpeed > 0) timers.defenderTimer = Math.round(Math.round(1000 / enemy.attackSpeed) / 2);
  } else if (opening && typeof opening === 'object') {
    timers = { ...opening };
  }

  let dazedMs = 0;
  let blinded = false;
  let paralyzedMs = 0;
  let silencedMs = 0;
  let staggerStacks = 0;
  let fearedMs = 0;
  let pulseAccum = 0;
  let pulseCount = 0;
  let damageTaken = 0;
  // finishMinionTick state (closure slots 5-7 of the client): damage dealt this tick, the first event
  // index of the tick, and whether the minion was alive at the start of the tick
  let tickDealt = 0;
  let tickFrom = 0;
  let minionAliveAtStart = false;
  // raid (§21.3): the previous target died to the spell or debuff pass of this fight's start tick, so the
  // rest of that tick, its combat part, runs against this target first: no clock advances, the spell pass
  // does not run again, and its views carry over
  let resume = raidClock?.resume ?? null;
  if (raidClock) raidClock.resume = null;
  let resumedAt = null; // the tick the resume ran on

  if (!(hp > 0) || !(enemyHp > 0)) return fightResult(ticks, ts, false, hp, shield, enemyHp, enemyHp0, damageTaken);

  // --- opening: a pending minion respawn is summoned before the first tick (L1087780-1087856); its
  // Death Ward leaves the shield (2.8.2 L1097986-1097996)
  if (minion && hp > 0 && !resume && resummonIfDead(minion)) {
    shield = expireMinionDeathWard(minion, shield);
    const windowMs = openingSummonWindowMs([minion]);
    if (emit) {
      emit({
        timestamp: startMs, type: 'minion_summoned', damage: 0, attackerHp: hp, defenderHp: enemyHp,
        minionHp: minion.hp, ...minionSummonMeta(minion, startMs + windowMs),
      });
    }
    ts = startMs + windowMs;
    if (capAfterSummon) capEnd += windowMs;
    timers = {
      ...timers,
      attackerTimer: openingSwingTimerStart(Math.round(1000 / player.attackSpeed), windowMs, timers.attackerTimer),
      defenderTimer: openingSwingTimerStart(Math.round(1000 / enemy.attackSpeed), windowMs, timers.defenderTimer),
    };
    minion.timer = openingSwingTimerStart(Math.round(1000 / minion.attackSpeed), windowMs, minion.timer);
    // raid: the window caps every mob's clock, the ones behind the target too (2026-11-23 log, §21.3)
    if (bystanders) {
      for (const b of bystanders) {
        if (b.entity.attackSpeed > 0) b.timer = openingSwingTimerStart(Math.round(1000 / b.entity.attackSpeed), windowMs, b.timer);
      }
    }
  }
  // the wrath clock starts after the opening summon window (worldBossWrathStartLogMs, 2.8.2 L2021380-2021405);
  // the tick at exactly `afterMs` still lands in full (server log of 2026-12-17, combat-pve.md §16.4)
  const wrathFromTs = wrath && wrath.mult !== 1 ? ts + wrath.afterMs : Infinity;
  // the enemy's ramp (`enemyAt`) counts from the end of the window too (Necromancer logs of 2026-12-17, §16.7)
  const rampFromTs = ts;
  let wrathOn = false;

  // per-tick views the spell pass sets and the rest of the tick reads
  let enemyView = enemy;
  let playerView = player;
  let stackHpPct = 0;
  let buffHpPct = 0;
  let buffedMaxHp = player.maxHp;
  let totalHpPct = 0;
  let transformFired = false;
  let transformHeal = 0;
  // applyBuffsToEntity(player, bm) of the last buffed tick: the buff set changes only when a buff
  // starts or ends, and nothing mutates the view, so an equal set reuses it
  const tickOpts = {
    attackerMaxHp: 0, defenderBlinded: false, defenderParalyzedMs: 0, defenderSilencedMs: 0, defenderStaggerStacks: 0,
    defenderFearedMs: 0, attackerShieldHp: 0, defenderShieldHp: 0, healBudget, blocksShieldOverflow, minion,
    attackerOutputMult: outputMult, attackerReflectMult: outputMult, attackerLeechMult: outputMult, godstone, mythic,
  };
  // the spell pass input, one object per fight refilled each tick (processSpellsTick keeps nothing)
  const spellInput = {
    maxHp: player.maxHp,
    dtMs,
    timestamp: 0,
    attack: cut(player.attack),
    healReductionPercent: 0,
    hp: 0,
    enemyHp: 0,
    enemyMaxHp: enemy.maxHp,
    offensiveConditions: false,
    selfConditionsMet: false,
    spellDamage: player.spellDamage,
    targetSpellResist: 0,
    spellCritChance: player.spellCritChance,
    critDamage: player.critDamage,
    spellVamp: player.spellVamp,
    silencedMs: 0,
    healingMult: 1,
    healBaseMaxHp: 0,
    minionAlive: false,
    minionHpPct: undefined,
    godstones: godstoneSpellsFor(player, godstone),
    mythicMods: undefined,
  };
  // the target's control states and the HP line the mythic glyph reads, as the tick starts
  let mythicState = null;
  let defiance = null;
  const readMythic = () => {
    mythicState = mythicTargetState(paralyzedMs, fearedMs, silencedMs);
    defiance = mythicDefiance(mythic, hp, player.maxHp);
  };
  const shocked = (ms, was) => (ms !== was ? { mythicGlyph: 'lingering_shock' } : {});
  // the Oblivion bite's copy of a view, and the view it was made from
  let bittenFrom = null;
  let bitten = null;
  let lastBm = null;
  let lastBuffed = null;
  const buffedPlayer = (bm) => {
    if (lastBm === null || !sameBuffSet(lastBm, bm)) {
      lastBuffed = applyBuffsToEntity(player, bm);
      lastBm = bm;
    }
    return lastBuffed;
  };

  // this tick's Retribution stacks, read before the clock advances (2.9.7 L1109366-1109379, combat-pve.md §23)
  let retStacks = 0;

  while (hp > 0 && enemyHp > 0 && ts < capEnd) {
    if (resume) {
      ({ playerView, buffHpPct, buffedMaxHp, totalHpPct, stackHpPct } = resume);
      enemyView = enemy;
      transformFired = false;
      transformHeal = 0;
      if (minion) {
        tickFrom = ticks.length;
        tickDealt = resume.tickDealt ?? 0;
        minionAliveAtStart = minion.alive;
      }
      resumedAt = ts;
      resume = null;
      if (mythic !== null) readMythic();
    } else {
      ts += dtMs;
      if (retribution) {
        retStacks = retributionStacks(retribution.elapsedMs);
        retribution.elapsedMs += dtMs;
      }
      if (!wrathOn && ts > wrathFromTs) {
        wrathOn = true;
        directMult = outputMult * wrath.mult;
        spellLandMult = wrath.mult;
        tickOpts.attackerOutputMult = directMult;
      }

      // 1. minion respawn (L1088096-1088119); the Death Ward leaves the shield (2.8.2 L1098272-1098285)
      if (minion) {
        tickFrom = ticks.length;
        tickDealt = 0;
        if (advanceMinionRespawn(minion, dtMs)) {
          shield = expireMinionDeathWard(minion, shield);
          if (emit) {
            emit({
              timestamp: ts, type: 'minion_summoned', damage: 0, attackerHp: hp, defenderHp: enemyHp,
              ...minionSummonMeta(minion),
            });
          }
        }
        minionAliveAtStart = minion.alive;
      }
      // 3. heal budget refill (L1088127; runs before the instability pulse in the code)
      if (healBudget) refillHealBudget(healBudget, dtMs);

      // 2. Oblivion instability pulse (L1088142-1088208): true damage, ramping with the pulse count
      if (oblivionOn) {
        pulseAccum += dtMs;
        if (pulseAccum >= oblivion.pulseMs) {
          pulseAccum -= oblivion.pulseMs;
          const ramp = Math.min(oblivion.rampMaxMult, 1 + ((pulseCount * oblivion.pulseMs) / 1000) * oblivion.rampPerSecond);
          pulseCount += 1;
          const dmg = oblivion.trueDamagePercentPerPulse > 0
            ? Math.max(1, Math.round((player.maxHp * oblivion.trueDamagePercentPerPulse * ramp) / 100)) : 0;
          if (dmg > 0) {
            hp = Math.max(0, hp - dmg);
            damageTaken += dmg;
            if (emit) emit({ timestamp: ts, type: 'attacker_instability', damage: dmg, attackerHp: hp, defenderHp: enemyHp });
            if (hp <= 0) {
              if (emit) emit({ timestamp: ts, type: 'attacker_dead', damage: 0, attackerHp: 0, defenderHp: enemyHp });
              if (minion) finishMinionTick(minion, tickDealt, hp, enemyHp, ts, ticks, log, tickFrom, minionAliveAtStart, shield);
              return fightResult(ticks, ts, false, 0, 0, enemyHp, enemyHp0, damageTaken);
            }
          }
        }
      }

      if (mythic !== null) readMythic();

      // 4. spell pass context: Bulwark's HP share and Sunder's cut of the enemy's defences (L1088209-1088279)
      stackHpPct = stacksOn ? stackCombat.selfModifiers().hpPercent : 0;
      enemyView = enemy;
      if (stacksOn) {
        const tm = stackCombat.targetModifiers();
        if (tm.drReductionPercent > 0 || tm.blindReductionPercent > 0 || tm.blockReductionPercent > 0 ||
          tm.missReductionPercent > 0 || tm.hpRegenReductionPercent > 0) {
          const s = applySunderToTarget(
            enemy.damageReduction, enemy.blindChance, enemy.blockChance, enemy.missChance, enemy.hpRegen, tm);
          enemyView = {
            ...enemy, damageReduction: s.damageReduction, blindChance: s.blindChance, blockChance: s.blockChance,
            missChance: s.missChance, hpRegen: s.hpRegen,
          };
        }
      }

      playerView = player;
      buffHpPct = 0;
      buffedMaxHp = player.maxHp;
      totalHpPct = stackHpPct;

      // live loop: a bar filled last tick fires the transform now, before the spell pass (L1074747-1074773)
      transformFired = false;
      transformHeal = 0;
      if (liveLoop && chronoOn && spells && chrono.flux >= CHRONO_FLUX.MAX) {
        const tr = triggerTransformSpell(spells, ts, hp, player.maxHp, player);
        if (tr.triggered) {
          transformFired = true;
          transformHeal = tr.ownerHpDelta;
          chrono.flux = 0;
          if (emit) {
            for (const ev of tr.events) {
              emit({ timestamp: ts, type: ev.type, damage: ev.value, attackerHp: hp, defenderHp: enemyHp, spell: ev.spell, chronoFlux: 0 });
            }
          }
        }
      }

      // 4. the spell pass and everything it applies (L1088292-1088735); the enemy dying to a spell
      // pre-empts the swing
      if (spells) {
        spellInput.timestamp = ts;
        spellInput.hp = hp;
        spellInput.enemyHp = enemyHp;
        const resist = resistMet(enemyView.spellResist);
        spellInput.targetSpellResist = liveSpellResist ? resist : resist + enemyView.damageReduction;
        spellInput.minionAlive = isMinionAlive(minion);
        spellInput.minionHpPct = minionHpPercent(minion);
        if (mythic !== null) {
          spellInput.attack = cut(mythicAttack(mythic, mythicState, player.attack));
          spellInput.spellDamage = player.spellDamage + defiance.spellDamage;
          spellInput.mythicMods = mythicSpellMods(mythic, mythicState);
        }
        const res = processSpellsTick(spells, spellInput, rng);
        const minionEvents = routeSpellHealToMinion(minion, res, player.maxHp);
        // live loop: the transform's heal joins the spell heal and its clamp (L1074900-1074909)
        if (transformHeal > 0) res.ownerHpDelta += transformHeal;
        const bm = res.buffModifiers;
        playerView = hasActiveBuffs(bm) ? buffedPlayer(bm) : player;
        buffHpPct = bm.hpPercent;
        totalHpPct = bm.hpPercent + stackHpPct;
        buffedMaxHp = getBuffedMaxHp(player.maxHp, totalHpPct);

        if (res.ownerHpDelta > 0) {
          const prev = hp;
          const want = healingMult < 1 ? Math.floor(res.ownerHpDelta * healingMult) : res.ownerHpDelta;
          const granted = spendHealBudget(healBudget, want);
          hp = Math.min(buffedMaxHp, hp + granted);
          const refillEv = healingMult < 1
            ? {
              ownerHpDelta: granted,
              ownerVampHeal: Math.floor(res.ownerVampHeal * healingMult),
              ownerShieldRefill: Math.floor((res.ownerShieldRefill ?? 0) * healingMult),
            }
            : res;
          const raw = blocksShieldOverflow
            ? (refillEv.ownerShieldRefill ?? 0)
            : shieldRefillAmount(refillEv, hp - prev, player.shieldVampAlwaysRefills);
          const refill = spendHealBudget(healBudget, raw);
          if (refill > 0 && player.shieldMax > 0 && shield < player.shieldMax) {
            shield = Math.min(player.shieldMax, shield + refill);
          }
        }
        if (totalHpPct <= 0 && hp > player.maxHp) hp = player.maxHp;

        if (res.targetHpDelta < 0) {
          const before = enemyHp;
          enemyHp = Math.max(0, enemyHp - cutSpell(-res.targetHpDelta));
          tickDealt += before - enemyHp;
        }
        if (res.targetParalyzeMs && enemyHp > 0) {
          const ms = mythicCcMs(mythic, res.targetParalyzeMs);
          paralyzedMs = Math.max(paralyzedMs, ms);
          if (emit) {
            emit({
              timestamp: ts, type: 'defender_paralyzed', damage: 0, attackerHp: hp, defenderHp: enemyHp,
              paralyzeMs: ms, ...shocked(ms, res.targetParalyzeMs),
            });
          }
        }
        if (res.targetSilenceMs && enemyHp > 0) {
          const ms = mythicCcMs(mythic, res.targetSilenceMs);
          silencedMs = Math.max(silencedMs, ms);
          if (emit) emit({ timestamp: ts, type: 'defender_silenced', damage: 0, attackerHp: hp, defenderHp: enemyHp, ...shocked(ms, res.targetSilenceMs) });
        }
        if (res.targetFearMs && enemyHp > 0) {
          const ms = mythicCcMs(mythic, res.targetFearMs);
          fearedMs = Math.max(fearedMs, ms);
          if (emit) {
            emit({
              timestamp: ts, type: 'defender_feared', damage: 0, attackerHp: hp, defenderHp: enemyHp, fearMs: ms, ...shocked(ms, res.targetFearMs),
            });
          }
        }
        if (res.targetBlinded && enemyHp > 0) {
          if (emit) emit({ timestamp: ts, type: 'defender_blinded', damage: 0, attackerHp: hp, defenderHp: enemyHp });
          blinded = true;
        }
        // a debuff's row follows its spell's cast, as the 2026-11-23 raid log shows (spell_cast, then
        // spell_debuff_applied, §21.3); casts in a row come first, then their debuffs in cast order (the
        // 2026-11-28 log: Withering Hex and Fate Unraveled); one with no cast row in the tick follows the
        // pass's rows
        const debuffRows = [];
        if (res.newDebuffs) {
          for (const spec of res.newDebuffs) {
            const applied = applyDebuff(debuffs, spec, ts);
            if (emit) {
              debuffRows.push({
                timestamp: ts,
                type: applied.type === 'debuff_applied' ? 'spell_debuff_applied' : 'spell_debuff_stack',
                damage: 0, attackerHp: hp, defenderHp: enemyHp, spell: applied.source, debuffStacks: applied.stacks,
                debuffMaxStacks: applied.maxStacks, debuffPermanent: applied.permanent, damagePerTick: applied.damagePerTick,
              });
            }
          }
        }
        if (emit) {
          const flushDebuffs = (cast) => {
            for (const species of cast ?? [undefined]) {
              for (let k = 0; k < debuffRows.length; k++) {
                if (species !== undefined && debuffRows[k].spell?.species !== species) continue;
                emit(debuffRows[k]);
                debuffRows.splice(k--, 1);
              }
            }
          };
          const cast = [];
          res.events.forEach((ev, k) => {
            emit({
              timestamp: ev.timestamp, type: ev.type, damage: rowDamage(ev), attackerHp: hp, defenderHp: enemyHp,
              spell: ev.spell, ...(ev.isCrit ? { isCrit: true } : {}), ...procTags(ev),
              ...(res.ownerMomentumStacks !== undefined ? { momentumStacks: res.ownerMomentumStacks } : {}),
            });
            if (ev.type !== 'spell_cast' || !debuffRows.length) return;
            cast.push(ev.spell?.species);
            if (res.events[k + 1]?.type !== 'spell_cast') flushDebuffs(cast.splice(0));
          });
          flushDebuffs();
          for (const ev of minionEvents) {
            emit({
              timestamp: ev.timestamp, type: ev.type, damage: ev.healed, attackerHp: hp, defenderHp: enemyHp,
              spell: ev.spell, ...(ev.minionMaxHp !== undefined ? { minionMaxHp: ev.minionMaxHp } : {}),
            });
          }
        }
        if (enemyHp <= 0) {
          if (emit) emit({ timestamp: ts, type: 'defender_dead', damage: 0, attackerHp: hp, defenderHp: 0 });
          // raid: the Soul Link heal of this tick comes at the end of its combat part, against the next
          // target (the 2026-11-28 logs, §21.3), so its damage is carried there
          const carry = raidClock && bystanders?.some((b) => b.hp > 0) ? tickDealt : 0;
          if (minion) finishMinionTick(minion, tickDealt - carry, hp, enemyHp, ts, ticks, log, tickFrom, minionAliveAtStart, shield);
          if (raidClock) raidClock.resume = { playerView, buffHpPct, buffedMaxHp, totalHpPct, stackHpPct, tickDealt: carry };
          return fightResult(ticks, ts, true, hp, shield, enemyHp, enemyHp0, damageTaken);
        }
      }

      // 5. processDebuffsTick on the enemy (L1088736)
      if (debuffs.length > 0) {
        const d = processDebuffsTick(debuffs, dtMs, ts, rng, mythic === null ? undefined : mythicDebuffTickMod(mythic, mythicState));
        if (d.targetHpDelta < 0) {
          const before = enemyHp;
          enemyHp = Math.max(0, enemyHp - cutSpell(-d.targetHpDelta));
          tickDealt += before - enemyHp;
        }
        if (emit) {
          for (const ev of d.events) {
            emit({
              timestamp: ev.timestamp,
              type: ev.type === 'debuff_tick' ? 'spell_debuff_tick' : 'spell_debuff_expired',
              damage: rowDamage(ev), attackerHp: hp, defenderHp: enemyHp, spell: ev.source,
              debuffStacks: ev.stacks, debuffMaxStacks: ev.maxStacks, debuffPermanent: ev.permanent,
              damagePerTick: ev.damagePerTick, ...(ev.isCrit ? { isCrit: true } : {}), ...procTags(ev),
            });
          }
        }
        if (enemyHp <= 0) {
          if (emit) emit({ timestamp: ts, type: 'defender_dead', damage: 0, attackerHp: hp, defenderHp: 0 });
          // raid: the Soul Link heal of this tick comes at the end of its combat part, against the next
          // target (the 2026-11-28 logs, §21.3), so its damage is carried there
          const carry = raidClock && bystanders?.some((b) => b.hp > 0) ? tickDealt : 0;
          if (minion) finishMinionTick(minion, tickDealt - carry, hp, enemyHp, ts, ticks, log, tickFrom, minionAliveAtStart, shield);
          if (raidClock) raidClock.resume = { playerView, buffHpPct, buffedMaxHp, totalHpPct, stackHpPct, tickDealt: carry };
          return fightResult(ticks, ts, true, hp, shield, enemyHp, enemyHp0, damageTaken);
        }
      }

    }

    // 6. recompute self buffs: Bulwark DR / HP, Elusive, Oblivion bite, Slow on the enemy (L1088825-1088950)
    let view = playerView;
    if (stacksOn) {
      const selfMods = stackCombat.selfModifiers();
      const elusive = stackCombat.elusiveSelfModifiers();
      if (selfMods.drPercent > 0) {
        view = { ...view, damageReduction: applyBulwarkDr(view.damageReduction, selfMods) };
      }
      if (selfMods.hpPercent > 0) {
        buffedMaxHp = getBuffedMaxHp(player.maxHp, buffHpPct + selfMods.hpPercent);
        if (hp > buffedMaxHp) hp = buffedMaxHp;
      }
      if (elusive.attackPercent > 0 || elusive.critChancePercent > 0 || elusive.lifestealPercent > 0 ||
        elusive.attackSpeedPercent > 0) {
        const e = applyElusiveBuff(view.attack, view.critChance, view.lifesteal, view.attackSpeed, elusive);
        view = { ...view, attack: e.attack, critChance: e.critChance, lifesteal: e.lifesteal, attackSpeed: e.attackSpeed };
      }
    }
    if (oblivionOn) {
      // views are never mutated, so the bitten copy of the same view is reused
      if (view !== bittenFrom) {
        bittenFrom = view;
        bitten = { ...view, lifesteal: view.lifesteal * healingMult, hpRegen: view.hpRegen * oblivion.regenMult };
      }
      view = bitten;
    }
    let enemyNow = enemyView;
    if (enemyAt) {
      const over = enemyAt(ts - rampFromTs);
      if (over) enemyNow = { ...enemyView, ...over };
    }
    if (debuffs.length > 0) {
      const slowed = slowedAttackSpeed(enemyNow.attackSpeed, debuffs);
      const attack = weakenedAttack(enemyNow.attack, debuffs);
      if (slowed !== enemyNow.attackSpeed || attack !== enemyNow.attack) {
        const was = enemyNow;
        enemyNow = { ...was, attackSpeed: slowed, attack };
        // a weakened boss has a weaker hit to deal back (no log of one yet)
        if (was.reboundAttack > 0 && was.attack > 0) enemyNow.reboundAttack = was.reboundAttack * (attack / was.attack);
      }
    }

    if (mythic !== null) view = foldMythicIntoAttacker(view, mythic, mythicState, defiance); // 3.0.2

    // 7. processCombatTick (L1088954)
    // one options object per fight, refilled each tick (processCombatTick reads it and keeps nothing)
    tickOpts.attackerMaxHp = buffedMaxHp;
    tickOpts.defenderDazedMs = dazedMs;
    tickOpts.defenderBlinded = blinded;
    tickOpts.defenderParalyzedMs = paralyzedMs;
    tickOpts.defenderSilencedMs = silencedMs;
    tickOpts.defenderStaggerStacks = staggerStacks;
    tickOpts.defenderFearedMs = fearedMs;
    tickOpts.attackerShieldHp = shield;
    tickOpts.defenderShieldHp = enemyShield;
    tickOpts.fullBlockReflect = retribution != null && retributionFullBlockReflect(retStacks);
    const t = processCombatTick(view, enemyNow, hp, enemyHp, timers, dtMs, ts, tickOpts, rng);
    tickDealt += t.attackerDamageDealt;
    hp = t.attackerHp;
    enemyHp = t.defenderHp;
    timers = t.timers;
    dazedMs = t.defenderDazedMs;
    blinded = t.defenderBlinded;
    paralyzedMs = t.defenderParalyzedMs;
    silencedMs = t.defenderSilencedMs;
    staggerStacks = t.defenderStaggerStacks;
    fearedMs = t.defenderFearedMs;
    shield = t.attackerShieldHp;
    enemyShield = t.defenderShieldHp;
    if (raidClock) {
      raidClock.regenTimer = timers.regenTimer;
      raidClock.attackerTimer = timers.attackerTimer;
    }
    const events = t.events;
    // raid (§21.3): a swing kill does not end the tick for the minion (the port returns before the
    // minion's swing, L1086896; the 2026-11-23 log runs its clock straight through). A swing due on that
    // very tick lands on the next target in the same tick, after the mob_death row (the 2026-11-28 logs).
    // Not seen, so kept apart: a swing that would kill that target too is carried to the next tick, and
    // the swing rolls no Reap.
    if (bystanders && minion && minion.alive && enemyHp <= 0
      && !events.some((ev) => ev.type === 'minion_hit' || ev.type === 'minion_crit')) {
      const next = bystanders.find((b) => b.hp > 0);
      const minionLane = lane(rng, 'minion');
      const sw = next ? minionSwing(minion, dtMs, minionLane) : null;
      // 3.0.1: the next target's Block and Miss apply as in the tick (not seen in a raid log yet)
      const av = sw ? rollMinionSwingAvoidance(minion, next.entity.blockChance, next.entity.missChance, lane(minionLane, 'avoid')) : null;
      const dmg = sw ? cutBy(minionSwingDamage(sw.damage, av, next.entity.damageReduction), tickOpts.attackerOutputMult) : 0;
      if (sw && dmg < next.hp) {
        next.hp -= dmg;
        healMinionLifesteal(minion, dmg);
        tickDealt += dmg;
        raidClock.carryDealt += dmg;
        if (emit) {
          events.push({
            timestamp: ts, type: sw.isCrit && !av.avoided ? 'minion_crit' : 'minion_hit', damage: dmg, attackerHp: hp,
            defenderHp: next.hp, mobIndex: next.index, ...minionSwingFlag(av),
          });
        }
      } else if (sw) minion.timer += minionSwingIntervalMs(minion);
      else if (!next) {
        minion.timer += dtMs;
        if ((minion.reapCooldownMs ?? 0) > 0) minion.reapCooldownMs = Math.max(0, minion.reapCooldownMs - dtMs);
      }
    }
    // 2.8.2 (L1099196-1099235): a minion that died this tick shields its owner with its Death Ward
    if (minion && minion.deathWardPercent > 0) {
      for (const ev of events) if (ev.type === 'minion_dead' && ev.minionDeathWard) shield += ev.minionDeathWard;
    }
    for (const ev of events) {
      if (ev.type === 'defender_hit' || ev.type === 'attacker_dead' || ev.type === 'attacker_block' ||
        ev.type === 'attacker_miss') damageTaken += ev.damage;
    }
    if (emit) {
      if (player.shieldMax > 0) for (const ev of events) ev.attackerShieldHp = shield;
      if (enemy.shieldMax > 0) for (const ev of events) ev.defenderShieldHp = enemyShield;
    }

    // 8. Chrono Flux and the transform it fires (L1089035-1089180). The live loop charges the bar here
    // but fires it at the top of the next tick, and keeps the bar empty on the tick it fired
    // (L1076680-1076700).
    if (chronoOn) {
      const active = transforms ? isTransformActive(transforms) : false;
      if (!active && !transformFired) {
        const fires = transforms ? transformFireCount(transforms) : 0;
        chrono.flux = clampChronoFlux(chrono.flux + chronoFluxFromEvents(
          events, chrono.flameConduit, chrono.earthenConduit, chrono.darkConduit, fires));
      }
      if (!liveLoop && chrono.flux >= CHRONO_FLUX.MAX && spells && hasPendingTransform(spells)) {
        const tr = triggerTransformSpell(spells, ts, hp, player.maxHp, player);
        if (tr.triggered) {
          chrono.flux = 0;
          if (tr.ownerHpDelta > 0) {
            const want = healingMult < 1 ? Math.floor(tr.ownerHpDelta * healingMult) : tr.ownerHpDelta;
            hp += spendHealBudget(healBudget, want);
          }
          if (emit) {
            for (const ev of tr.events) {
              emit({
                timestamp: ts, type: ev.type, damage: ev.value, attackerHp: hp, defenderHp: enemyHp,
                spell: ev.spell, chronoFlux: chrono.flux,
              });
            }
          }
        }
      }
      if (emit) for (const ev of events) ev.chronoFlux = chrono.flux;
    }
    if (emit) for (const ev of events) ticks.push(ev);

    // 9. stack runtimes consume this tick's events (L1089199-1089300)
    let thorns = 0;
    let stackSnap = null;
    if (stacksOn) {
      for (const ev of events) {
        switch (ev.type) {
          case 'attacker_hit':
          case 'attacker_crit':
            stackCombat.onHitLanded();
            break;
          case 'defender_hit':
            thorns += stackCombat.hitTakenReflect(ev.damage);
            break;
          case 'attacker_dead':
            stackCombat.onHitTaken();
            break;
          case 'attacker_block':
            thorns += stackCombat.blockReflect(ev.unblockedDamage ?? ev.damage);
            break;
          case 'attacker_miss':
          case 'defender_blind':
            stackCombat.onEvaded();
            break;
          default:
            break;
        }
      }
      stackCombat.tick(dtMs);
      stackSnap = stackCombat.snapshot();
      if (emit) {
        for (const ev of events) {
          ev.bulwarkStacks = stackSnap.bulwarkStacks;
          ev.sunderStacks = stackSnap.sunderStacks;
        }
      }
    }
    // 10. thorns reflect on mob-hit events (L1089306-1089397); 2.9.7: also on a block that carries
    // `unblockedDamage`, which then leaves the event, and Retribution scales the sum (2.9.7 L1110620-1110785,
    // combat-pve.md §23)
    if (spells) {
      let pct = activeBuffThornsPercent(spells);
      if (thornsPercent > 0 && isSpellBuffActive(spells, 'IRON_BASTION')) pct += thornsPercent;
      if (pct > 0) {
        for (const ev of events) {
          if (ev.type === 'defender_hit') thorns += Math.round((ev.damage * pct) / 100);
          else if (ev.type === 'attacker_block' && ev.unblockedDamage !== undefined) {
            thorns += Math.round((ev.unblockedDamage * pct) / 100);
          }
        }
      }
    }
    // 3.0.2 Reprisal: each hit taken may add a share of the player's attack to the thorns
    let reprisal = 0;
    if (hasGodstoneGuard(view, godstone, 'reflect')) {
      for (const ev of events) if (ev.type === 'defender_hit') reprisal += rollGodstoneReflect(view, godstone);
      thorns += reprisal;
    }
    if (retribution) {
      if (tickOpts.fullBlockReflect) for (const ev of events) if (ev.unblockedDamage !== undefined) delete ev.unblockedDamage;
      if (thorns > 0) thorns = applyRetribution(thorns, retStacks, retribution.kind);
      if (reprisal > 0) reprisal = applyRetribution(reprisal, retStacks, retribution.kind);
    }
    let furyCrit = false;
    if (mythic !== null && thorns > 0 && enemyHp > 0 && hp > 0) { // 3.0.2 Spiked Fury
      const fury = rollMythicSpikedFury(mythic, view.critChance, view.critDamage, thorns);
      furyCrit = fury.crit;
      thorns = fury.damage;
      if (furyCrit) reprisal = Math.round(reprisal * view.critDamage);
    }
    if (reboundFor) for (const ev of events) thorns += reboundFor(ev, enemyNow);
    thorns = cut(thorns);
    if (thorns > 0 && enemyHp > 0 && hp > 0) {
      const before = enemyHp;
      enemyHp = Math.max(0, enemyHp - thorns);
      tickDealt += before - enemyHp;
      if (emit) {
        const [own, extra] = splitReprisalThorns(thorns, cut(reprisal));
        let shownHp = before;
        for (const [damage, tag] of [[own, null], [extra, { godstone: godstoneGuardId(view, 'reflect') }]]) {
          if (!(damage > 0)) continue;
          shownHp = Math.max(0, shownHp - damage);
          emit({
            timestamp: ts, type: 'thorns_reflect', damage, attackerHp: hp, defenderHp: shownHp,
            bulwarkStacks: stackSnap?.bulwarkStacks ?? 0, sunderStacks: stackSnap?.sunderStacks ?? 0,
            ...tag, ...(furyCrit ? { isCrit: true, mythicGlyph: 'spiked_fury' } : {}),
          });
        }
        if (enemyHp <= 0) {
          emit({
            timestamp: ts, type: 'defender_dead', damage: 0, attackerHp: hp, defenderHp: 0,
            bulwarkStacks: stackSnap?.bulwarkStacks ?? 0, sunderStacks: stackSnap?.sunderStacks ?? 0,
          });
        }
      }
    }
    // raid: the other living mobs swing on their own clocks (combat-pve.md §21.1). Their hits feed no
    // reflect or stack (those reach the target only), and they swing on the tick the target dies. Every
    // row of the tick then carries the shield at its end, as the 2026-11-13 log shows (§21.1).
    if (bystanders) {
      const g = swingGroup(bystanders, view, hp, shield, minion, ts, dtMs, rng, player.shieldMax, { godstone, mythic, maxHp: buffedMaxHp, healBudget });
      hp = g.hp;
      shield = g.shield;
      damageTaken += g.taken;
      if (emit) {
        for (const ev of g.events) ticks.push(ev);
        if (player.shieldMax > 0) for (const ev of [...events, ...g.events]) ev.attackerShieldHp = shield;
      }
      if (mythic !== null && hp > 0) { // a shield or minion those hits broke bursts on the target (modelled)
        const bursts = [[g.broke && enemyHp > 0 ? shatterDamage(view, enemyNow, mythic, ts) : 0, 'shatter'], [deathPactDamage(minion, enemyNow, mythic), 'death_pact']];
        for (const [raw, id] of bursts) {
          if (!(raw > 0) || enemyHp <= 0) continue;
          enemyHp = Math.max(0, enemyHp - raw);
          if (id === 'shatter') tickDealt += raw;
          if (emit) {
            emit({ timestamp: ts, type: 'spell_damage', damage: raw, attackerHp: hp, defenderHp: enemyHp, mythicGlyph: id });
            if (enemyHp <= 0) emit({ timestamp: ts, type: 'defender_dead', damage: 0, attackerHp: hp, defenderHp: 0 });
          }
        }
      }
    }
    if (minion) {
      const trailerFrom = ticks.length;
      finishMinionTick(minion, tickDealt, hp, enemyHp, ts, ticks, log, tickFrom, minionAliveAtStart, shield);
      // raid: after a kill the minion's end-of-tick rows carry the next target, its index and HP (the
      // 2026-11-28 logs, §21.3)
      if (bystanders && enemyHp <= 0 && log) {
        const next = bystanders.find((b) => b.hp > 0);
        if (next) for (let i = trailerFrom; i < ticks.length; i++) Object.assign(ticks[i], { mobIndex: next.index, defenderHp: next.hp });
      } else if (resumedAt === ts && targetIndex != null && log) {
        // the rest of a spell-kill tick: its trailer is this target's, though it follows the mob_death row
        for (let i = trailerFrom; i < ticks.length; i++) ticks[i].mobIndex = targetIndex;
      }
    }

    // 11. end check (L1089416-1089457)
    if (enemyHp <= 0) return fightResult(ticks, ts, true, hp, shield, enemyHp, enemyHp0, damageTaken);
    if (hp <= 0) return fightResult(ticks, ts, false, 0, 0, enemyHp, enemyHp0, damageTaken);
  }
  return fightResult(ticks, ts, false, hp, shield, enemyHp, enemyHp0, damageTaken);
}

// ---------------------------------------------------------------------------------------------
// Village raid group (combat-pve.md §21.1)
// ---------------------------------------------------------------------------------------------

/**
 * One tick of raid mob swings at the player, in index order: each living mob's timer steps by the tick
 * and the mob swings when it reaches its interval. Mutates the mobs (`timer`, `hp`) and the minion.
 * @returns {{hp:number, shield:number, taken:number, events:Object[], broke:boolean}}
 */
function swingGroup(mobs, view, hp, shield, minion, ts, dtMs, rng, shieldMax, procs) {
  const events = [];
  let taken = 0;
  let broke = false;
  for (const b of mobs) {
    if (hp <= 0 || b.hp <= 0 || !(b.entity.attackSpeed > 0)) continue;
    b.timer += dtMs;
    const interval = Math.round(1000 / b.entity.attackSpeed);
    if (b.timer < interval) continue;
    b.timer -= interval;
    const s = bystanderSwing(view, b, hp, shield, minion, ts, lane(rng, `mob${b.index}`), procs);
    broke ||= s.broke;
    hp = s.atkHp;
    shield = s.atkShield;
    taken += s.taken;
    for (const ev of s.events) {
      if (ev.type === 'minion_dead' && ev.minionDeathWard && minion.deathWardPercent > 0) shield += ev.minionDeathWard;
      ev.mobIndex = b.index;
      if (shieldMax > 0) ev.attackerShieldHp = shield;
      events.push(ev);
    }
  }
  return { hp, shield, taken, events, broke };
}

// ---------------------------------------------------------------------------------------------
// World boss
// ---------------------------------------------------------------------------------------------

// the boss swings whose loss rebounds: avoided ones, and (controlledSwingsRebound) ones lost to control
const AVOIDED_SWINGS = new Set(['attacker_block', 'attacker_miss']);
const CONTROLLED_LOST_SWINGS = new Set([...AVOIDED_SWINGS, 'defender_blind', 'defender_paralyze', 'defender_fear']);

/**
 * Hit-back of the World Boss, from the affinity record that `worldBossMob` carries. The fight itself is
 * [SERVER] (combat-pve.md §16: ramp formulas and rebound are [UNRESOLVED]), so these rules are modelling
 * choices, not game facts:
 *  - the boss hits for `hitDamagePctOfMaxHp` % of the player's max HP, at `baseAttackSpeed`;
 *  - from `frenzyStartMs` its damage grows by `damageRampPerSec` (a fraction per second, so 0.03 = +3 %
 *    of the base hit per second) and its attack speed by `attackSpeedRampPerSec`, up to `maxAttackSpeed`;
 *  - `avoidedReboundPct` % of every hit the player blocks or dodges is dealt back (the would-be hit,
 *    before the player's DR); with `controlledSwingsRebound` (2.8.2 Rising Wrath) also every swing lost
 *    to blind, paralyze/stun or fear. The rebound lands in full: the wrath cut does not touch it. The
 *    frenzy's damage growth counts twice in it: the hit, grown and rounded, grows once more before the
 *    percentage (`reboundAttack`; server logs of 2026-12-17, combat-pve.md §16.5);
 *  - with `wrathStartMs` > 0 (2.8.2), later than that after the opening summon window the player's
 *    direct damage (swings, spells, DoT ticks, minion) lands `wrathDirectDamagePct` % (the `wrath` ctx).
 *    Lifesteal still heals from the full hit (§16.6);
 *  - `penetrationPiercesSpellResist` is not a hook: `simulatePve` passes it to the fight as
 *    `piercesSpellResist`. A Block roll is pierced in processCombatTick, as against any mob;
 *  - the player's shield mitigation is the record's `shieldMitigation` (0), set by `simulatePve`.
 * @param {Object} affinity  world-boss.json affinity record
 * @param {number} playerMaxHp
 * @returns {{enemyAt: (elapsedMs:number) => Object|null, reboundFor: ((ev:Object, enemy:Object) => number)|null,
 *   wrath: {afterMs:number, mult:number}|null}|null}
 */
export function worldBossHooks(affinity, playerMaxHp) {
  if (!affinity) return null;
  const wrath = affinity.wrathStartMs > 0 && (affinity.wrathDirectDamagePct ?? 100) < 100
    ? { afterMs: affinity.wrathStartMs, mult: affinity.wrathDirectDamagePct / 100 }
    : null;
  if (!(affinity.hitDamagePctOfMaxHp > 0)) return wrath ? { enemyAt: null, reboundFor: null, wrath } : null;
  const base = Math.round((playerMaxHp * affinity.hitDamagePctOfMaxHp) / 100);
  const enemyAt = (elapsedMs) => {
    const frenzy = Math.max(0, elapsedMs - (affinity.frenzyStartMs ?? 0)) / 1000;
    const dmgMult = 1 + (affinity.damageRampPerSec ?? 0) * frenzy;
    const speed = Math.min(
      affinity.maxAttackSpeed > 0 ? affinity.maxAttackSpeed : Infinity,
      affinity.baseAttackSpeed + (affinity.attackSpeedRampPerSec ?? 0) * frenzy,
    );
    const attack = Math.round(base * dmgMult);
    return { attack, attackSpeed: speed, reboundAttack: attack * dmgMult };
  };
  const pct = affinity.avoidedReboundPct ?? 0;
  const lost = affinity.controlledSwingsRebound ? CONTROLLED_LOST_SWINGS : AVOIDED_SWINGS;
  const reboundFor = pct > 0
    ? (ev, enemy) => (lost.has(ev.type) ? Math.round(((enemy.reboundAttack ?? enemy.attack) * pct) / 100) : 0)
    : null;
  return { enemyAt, reboundFor, wrath };
}

// ---------------------------------------------------------------------------------------------
// Fighter -> engine inputs
// ---------------------------------------------------------------------------------------------

/**
 * The sigil slice `spellConfig` and `sigilPassive` read, from a Fighter. An Ancient counts as an
 * equipped generic sigil; a Druid's slots go to the `druid*` fields.
 * @param {import('../types.js').Fighter} fighter
 */
export function sigilStateOf(fighter) {
  const generic = (fighter.sigils ?? []).map((s) => s.species);
  const ancient = fighter.ancient ?? null;
  const equipped = ancient ? [...generic, ancient.species] : generic;
  const utility = fighter.utility ?? null;
  const owned = [...(fighter.sigils ?? []), ...(utility ? [utility] : []), ...(ancient ? [ancient] : [])]
    .map((s) => ({ species: s.species, level: s.level, activationCondition: fighter.conditions?.[s.species] }));
  const druid = fighter.class === 'MYSTIC' && fighter.spec === 'MYSTIC_DRUID';
  return {
    ownedSigils: owned,
    equippedSpecies: druid ? [] : equipped,
    druidEquippedSpecies: druid ? equipped : [],
    utilitySlotSpecies: druid ? null : utility?.species ?? null,
    druidUtilitySlotSpecies: druid ? utility?.species ?? null : null,
    altarTier: fighter.altarTier ?? 1,
  };
}

/** The player entity fields the PVE engine reads (tick, spell pass, buffs, transforms), all numbers. */
export const PVE_PLAYER_KEYS = Object.freeze([
  ...STANCE_FIELDS,
  'maxHp', 'attack', 'attackSpeed', 'doubleHit', 'critChance', 'critDamage', 'lifesteal', 'hpRegen',
  'damageReduction', 'blockChance', 'missChance', 'blindChance', 'paralyzeChance', 'penetration',
  'disruptionChance', 'spellDamage', 'spellResist', 'spellCritChance', 'spellVamp',
]);
/** The mob entity fields the PVE engine reads. */
const PVE_MOB_KEYS = Object.freeze([
  'maxHp', 'attack', 'attackSpeed', 'critChance', 'critDamage', 'lifesteal', 'hpRegen', 'damageReduction',
  'blockChance', 'missChance', 'blindChance', 'penetration', 'spellResist',
]);
// the sheet keys createMinion reads (classes.md §7)
// createMinion reads the Dominion tier from the same totals (2.8.2 L1105537-1105540)
const MINION_STAT_KEYS = Object.freeze([
  'totalMinionAttack', 'totalMinionHealth', 'totalMinionAttackSpeed', 'totalMinionCritChance',
  'totalMinionLifesteal', 'totalSoulLink', 'totalMinionPenetration', 'totalDominion',
]);

/**
 * Everything about a Fighter that does not change between fights, resolved once into `inputs`: a plain
 * object holding exactly what the fight reads (the player entity fields, spell configs after glyphs, form
 * and spec, shield, summon and the minion's sheet keys, stack config, conduits, thorns; conditions sit in
 * the spell configs). `fresh()` reads only `inputs` and returns the mutable per-fight state (player
 * entity, spell runtimes, a not-yet-summoned minion, stack combat, Chrono Flux bar). The minion is
 * summoned by the first fight's opening, with its cast window (combat-pve.md §12).
 * @param {import('../types.js').Fighter} fighter
 * @returns {{fighter: Object, formKind: string|null, inputs: Object, fresh: () => Object}}
 */
export function preparePveFighter(fighter) {
  // a frozen fighter (search/space.js shares them) cannot change, so its preparation is reused
  if (!Object.isFrozen(fighter) || fighter === null || typeof fighter !== 'object') return prepare(fighter);
  let p = preparedFrozen.get(fighter);
  if (p === undefined) {
    p = prepare(fighter);
    preparedFrozen.set(fighter, p);
  }
  return p;
}
const preparedFrozen = new WeakMap();

function prepare(fighter) {
  const stats = fighter?.stats;
  if (stats == null || typeof stats !== 'object') throw new EngineInputError('fighter.stats is missing', { kind: 'fighter', key: 'stats' });
  const cls = fighter.class;
  const spec = fighter.spec ?? null;
  const state = sigilStateOf(fighter);
  const { mods, combat } = glyphCombatMods(fighter.glyphMods ?? [], cls, spec);
  const formCfg = getEquippedFormConfig(state, cls, spec);
  const formKind = formCfg?.form ?? null;
  const entity = createPlayerEntity({ ...stats, ...stanceRuntimeFields(getEquippedStanceConfig(state, cls)) });
  assertPositive('player', entity, ['maxHp', 'attack', 'attackSpeed']);
  assertFiniteEntity('player', entity, PVE_PLAYER_KEYS);
  const player = { disruptionEffect: entity.disruptionEffect };
  for (const k of PVE_PLAYER_KEYS) player[k] = entity[k];
  Object.assign(player, godstoneEntityFields(entity), mythicGlyphEntityFields(entity)); // 3.0.2, only when equipped
  const summon = getEquippedSummonConfig(state, mods);
  const minionStats = {};
  if (summon) for (const k of MINION_STAT_KEYS) minionStats[k] = stats[k] ?? 0;
  assertFiniteEntity('player', minionStats, Object.keys(minionStats));
  const conduits = {
    flame: stats.totalFlameConduit ?? 0, earthen: stats.totalEarthenConduit ?? 0, dark: stats.totalDarkConduit ?? 0,
  };
  assertFiniteEntity('conduits', conduits, ['flame', 'earthen', 'dark']);
  const inputs = {
    player,
    spells: buildCombatSpells(state, cls, spec, formKind, mods),
    shield: getEquippedShieldConfig(state, spec, mods),
    summon,
    minionStats,
    stack: {
      equipped: state.druidEquippedSpecies.length > 0 ? state.druidEquippedSpecies : state.equippedSpecies,
      glyph: combat.stack,
      ctx: { playerClass: cls, activeSpec: spec, form: formKind },
    },
    conduits,
    thornsPercent: combat.ironBastionThornsPercent,
    retributionKind: resolveRetributionKind(state, cls, spec),
  };
  // the player's state at the start of every fight, copied per fight
  const start = { ...player, hp: player.maxHp, shieldHp: 0, shieldMax: 0 };
  if (inputs.shield.hpPercent > 0) {
    start.shieldMax = Math.floor((start.maxHp * inputs.shield.hpPercent) / 100);
    start.shieldHp = start.shieldMax;
  }
  start.shieldVampAlwaysRefills = inputs.shield.vampAlwaysRefills;
  start.shieldRegenAlwaysRefills = inputs.shield.regenAlwaysRefills;
  return {
    fighter,
    formKind,
    inputs,
    fresh() {
      const c = inputs.conduits;
      const p = { ...start };
      const sc = createStackCombat(inputs.stack.equipped, true, inputs.stack.glyph, inputs.stack.ctx);
      return {
        player: p,
        spells: inputs.spells.length > 0 ? initSpellRuntimes(inputs.spells) : null,
        minion: createMinion(inputs.summon, p, inputs.minionStats, 'PVE'),
        stacks: sc.active ? sc : null,
        chrono: c.flame > 0 || c.earthen > 0 || c.dark > 0
          ? { flux: 0, flameConduit: c.flame, earthenConduit: c.earthen, darkConduit: c.dark } : null,
        thornsPercent: inputs.thornsPercent,
      };
    },
  };
}

const isTransformRt = (rt) => rt.config.spell.spellType === 'TRANSFORM';

/**
 * Campaign level start after the previous level was won (combat-pve.md §10.7): full HP and fresh spell
 * runtimes (so the transform fire count is 0 again, resetProgressSpells L1103000), but the Chrono Flux
 * bar keeps its value (level advance L1101940-1101956) and a transform still running carries over with
 * its remaining time (carryRunningTransform L1097198-1097267). `o.leadIn` is the previous level's mobs,
 * played first on its own rng lane; a lost lead-in starts the level empty, as a retry does (the bar
 * resets on LEVEL_FAILED, L1102144-1102182). Skipped when nothing could carry (no transform or no conduit).
 */
function carriedLevelState(o, prepared) {
  const f = prepared.fresh();
  if (!f.chrono || !f.spells?.some(isTransformRt)) return f;
  const lead = prepared.fresh();
  const r = simulatePve({ ...o, enemy: o.leadIn, leadIn: null, log: false, maxMs: undefined, state: lead, rng: lane(o.rng, 'lead-in') });
  if (!r.won) return f;
  f.chrono.flux = lead.chrono.flux;
  const running = lead.spells.find((rt) => isTransformRt(rt) && rt.isEffectActive);
  const next = running && f.spells.find((rt) => isTransformRt(rt) && rt.config.species === running.config.species);
  if (next) {
    next.isEffectActive = true;
    next.effectRemaining = running.effectRemaining;
    next.transformEffects = running.transformEffects;
  }
  return f;
}

/**
 * Enemy entity from a MobSpec: createMobEntity plus the optional crit fields and any numeric
 * `stats` entry that names an entity field (spellResist, missChance, ...).
 * @param {import('../types.js').MobSpec} mob
 */
export function mobEntityOf(mob) {
  const e = createMobEntity(mob);
  if (mob.critChance != null) e.critChance = mob.critChance;
  if (mob.critDamage != null) e.critDamage = mob.critDamage;
  if (mob.missChance != null) e.missChance = mob.missChance;
  for (const [k, v] of Object.entries(mob.stats ?? {})) {
    if (typeof v === 'number' && Object.hasOwn(e, k)) e[k] = v;
  }
  return e;
}

/** A target that never hits back and does not die inside any fight length. */
export const trainingDummy = (hp = 1e15) => ({ id: 'dummy', hp, attack: 0, attackSpeed: 0 });

/**
 * @typedef {Object} PveOptions
 * @property {import('../types.js').Fighter|{fighter: Object, fresh: Function}} fighter  a Fighter, or
 *   a `preparePveFighter` result (reuse it across the fights of a metric)
 * @property {import('../types.js').MobSpec|import('../types.js').MobSpec[]|{mobs: Object[], entities: Object[]}} enemy
 *   one mob, or mobs fought in order with HP, spells, stacks and the minion carried over (a campaign level
 *   or dungeon step), or a `preparePveEnemy` result (reuse it across the fights of a metric)
 * @property {string} [mode]  a PVE_MODES key; default `pveModeOf`
 * @property {number} [maxMs]  one shared window over the whole sequence (dps / survival windows, World
 *   Boss, custom). Without it every mob gets its own cap: its `fightDurationMs`, else the mode's
 * @property {number} [dtMs]  overrides the mode's tick (tests)
 * @property {'zero'|'half'} [opening]  overrides the mode's opening (tests)
 * @property {boolean} [liveSpellResist]  overrides the mode's spell resist rule (tests)
 * @property {Object|{power?: number}|null} [oblivion]  an `oblivionCombatState`, or `{power}` to build it
 *   from the enemy's `instability` (Oblivion floor mobs)
 * @property {boolean} [retribution]  overrides the mode's Retribution switch (combat-pve.md §23)
 * @property {import('../types.js').MobSpec[]} [leadIn]  campaign only: the previous level, played first so
 *   its Chrono Flux and a running transform carry into this one (`carriedLevelState`)
 * @property {Object} [state]  internal: a `fresh()` state to run on (the lead-in reads it back)
 * @property {() => number} rng
 * @property {boolean} [log=false]
 */

/**
 * The enemy of a PVE fight resolved once: `mobs` (the MobSpecs in order) and `entities`, their validated
 * entities, copied per fight by simulatePve. Pass it as `enemy` to reuse it across the fights of a metric.
 * @param {import('../types.js').MobSpec|import('../types.js').MobSpec[]} enemy
 * @returns {{mobs: Object[], entities: Object[]}}
 */
export function preparePveEnemy(enemy) {
  const mobs = Array.isArray(enemy) ? enemy : [enemy];
  if (mobs.length === 0) throw new EngineInputError('the enemy list is empty', { kind: 'enemy' });
  const entities = mobs.map((mob, i) => {
    const kind = mobs.length > 1 ? `mob ${i + 1}` : 'mob';
    if (mob == null || typeof mob !== 'object') throw new EngineInputError(`${kind} is missing`, { kind });
    const e = mobEntityOf(mob);
    assertPositive(kind, e, ['maxHp']);
    assertFiniteEntity(kind, e, PVE_MOB_KEYS);
    return e;
  });
  return { mobs, entities };
}

// the client's shared fight, run per mode (simulateDungeonStep L1671071-1671135 for the dungeon family,
// the live progress loop L1077281-1077640 for the campaign), wrapped for the metrics (rebuild-plan §2.3)
/**
 * One PVE fight (or a sequence of mobs) between a Fighter and a MobSpec. World Boss mobs (those carrying
 * an `affinity`) get their hit-back from `worldBossHooks`.
 * @param {PveOptions} o
 * @returns {import('../types.js').PveResult}
 */
export function simulatePve(o) {
  const { mobs, entities } = o.enemy?.entities ? o.enemy : preparePveEnemy(o.enemy);
  const enemies = entities.map((e) => ({ ...e }));
  const modeId = pveModeOf(o, mobs[0]);
  const mode = PVE_MODES[modeId];
  const { rng, log = false } = o;
  // a NaN / infinite window or a non-positive tick would end the fight at once or never (plan I9)
  if (o.dtMs != null) assertPositive('options', o, ['dtMs']);
  if (o.maxMs != null) assertFiniteEntity('options', o, ['maxMs']);
  const dtMs = o.dtMs ?? mode.dtMs;
  const opening = o.opening ?? (mode.liveLoop ? 'half' : 'zero');
  const liveSpellResist = o.liveSpellResist ?? mode.liveLoop;
  const gapMs = mode.interMobGapMs;
  if (!o.fighter) throw new EngineInputError('the fighter is missing', { kind: 'fighter' });
  const prepared = o.fighter.fresh ? o.fighter : preparePveFighter(o.fighter);

  let obl = null;
  const first = mobs[0];
  if (o.oblivion) {
    obl = o.oblivion.pulseMs != null
      ? o.oblivion
      : oblivionCombatState(
        Math.max(0, Math.round(first.instability ?? 0) - Math.round(o.oblivion.power ?? 0)), first.instability ?? 0);
  }
  const f = o.state ?? (o.leadIn && mode.liveLoop ? carriedLevelState(o, prepared) : prepared.fresh());
  // the mode's caller sets the mitigation (combat-pve.md §13); the World Boss reads its affinity record
  f.player.shieldMitigation = modeId === 'worldBoss'
    ? first.affinity?.shieldMitigation ?? mode.shieldMitigation
    : mode.shieldMitigation;

  // 3.0.2: one mythic glyph state and one Godstone state for the whole run (3.0.2 L2196319, L1115151)
  const mythic = createMythicRuntime(f.player, rng);
  attachMythicGlyphToMinion(f.minion, mythic);
  const godstone = createGodstoneRuntime(f.player, rng);

  const windowMs = o.maxMs;
  // the rift's own rules (pve-content.md §11.1): the defence band, and the mob's hit from the player's Max Health
  let player = obl ? riftPlayer(f.player, obl) : f.player;
  if (obl) for (const e of enemies) e.attack = oblivionMobAttack(e.attack, player.maxHp, obl);
  let elapsed = 0;
  let damageDealt = 0;
  let damageTaken = 0;
  let defeated = 0;
  let enemyHpLeft = 0;
  const logOut = log ? [] : undefined;
  let lost = false;
  let timedOut = false;
  // raid: each mob's swing clock starts at its fixed point (raidSwingStart); when a target dies the next one is
  // fought at once, every clock running on: the mobs', the player's swing, the spells, the minion and the
  // regen pulse (combat-pve.md §21.1, §21.3)
  const raidClock = mode.allMobsSwing ? { regenTimer: 0, attackerTimer: 0, resume: null, carryDealt: 0 } : null;
  // one Retribution clock for the whole level or dungeon step, carried across its mobs (§23)
  const retKind = prepared.inputs?.retributionKind ?? null;
  const retribution = retKind && (o.retribution ?? mode.retribution) ? createRetributionState(retKind) : null;
  const group = mode.allMobsSwing
    ? enemies.map((entity, index) => ({
      index, entity, hp: entity.hp,
      timer: entity.attackSpeed > 0 ? raidSwingStart(Math.round(1000 / entity.attackSpeed), index, enemies.length) : 0,
    }))
    : null;

  for (let i = 0; i < mobs.length; i++) {
    const mob = mobs[i];
    const enemy = enemies[i];
    if (group) enemy.hp = group[i].hp;
    if (lost || timedOut) {
      enemyHpLeft += enemy.hp;
      continue;
    }
    // the dungeon family waits before every mob and ages a pending minion respawn by the same amount;
    // a living minion is left as it is in every mode (L1671080-1671084; live loop L1077281-1077640). A
    // raid waits only before its first mob (§21.3); after a kill by the spell or debuff pass the next
    // fight opens on that same tick (raidClock.resume)
    const waitMs = group && i > 0 ? 0 : gapMs;
    const startMs = elapsed + waitMs;
    if (waitMs > 0 && f.minion) elapseMinionRespawn(f.minion, waitMs);
    if (i > 0) f.stacks?.resetTarget();
    const maxMs = windowMs != null ? windowMs - startMs : mob.fightDurationMs ?? mode.perFightCapMs;
    if (!(maxMs > 0)) {
      elapsed = windowMs;
      timedOut = true;
      enemyHpLeft += enemy.hp;
      continue;
    }
    const wb = mob.affinity ? worldBossHooks(mob.affinity, player.maxHp) : null;
    const r = simulateFight(player, enemy, {
      dtMs, startMs, maxMs, spells: f.spells,
      opening: group ? { attackerTimer: raidClock.attackerTimer, defenderTimer: group[i].timer, regenTimer: raidClock.regenTimer } : opening,
      bystanders: group ? group.slice(i + 1) : null, raidClock, targetIndex: group ? i : null, chrono: mode.chronoFlux ? f.chrono : null, stacks: f.stacks,
      thornsPercent: f.thornsPercent, oblivion: obl, minion: f.minion, log, liveSpellResist,
      liveLoop: mode.liveLoop, enemyAt: wb?.enemyAt ?? null, reboundFor: wb?.reboundFor ?? null,
      wrath: wb?.wrath ?? null, retribution, capAfterSummon: mode.capAfterSummon, mythic, godstone,
      piercesSpellResist: mob.affinity?.penetrationPiercesSpellResist === true,
    }, rng);
    elapsed = r.endTime;
    damageDealt += r.damageDealt;
    // a minion swing on the next target in a swing-kill tick: its HP is that fight's start (simulateFight)
    if (raidClock) { damageDealt += raidClock.carryDealt; raidClock.carryDealt = 0; }
    damageTaken += r.damageTaken;
    enemyHpLeft += r.enemyHp;
    if (logOut) for (const ev of r.ticks) logOut.push(ev);
    player = { ...player, hp: r.hp, shieldHp: r.shieldHp };
    if (r.attackerWon) defeated += 1;
    else if (r.hp <= 0) lost = true;
    else timedOut = true;
  }

  const out = {
    won: defeated === mobs.length,
    timeMs: elapsed,
    damageDealt,
    damageTaken,
    hpLeft: player.hp,
    enemyHpLeft,
    mobsDefeated: defeated,
    timedOut,
    mode: modeId,
  };
  if (logOut) out.log = logOut;
  return out;
}
