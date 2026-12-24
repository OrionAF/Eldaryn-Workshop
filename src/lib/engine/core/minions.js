// Necromancer minion state and swings. Formulas: docs/Reference/Game/classes.md §7.
// All functions mutate the passed minion in place, as the client does, unless noted.
import { applyCombatCeiling, ceilingFor, capConfig, softCapGainFromSheet } from './caps.js';
import { sigilBySpecies } from '../../game/sigils.js';

/** OPENING_FIRST_SWING_MIN_MS (module 3968 closure constant). */
export const OPENING_FIRST_SWING_MIN_MS = 400;

const CEIL_ATK_SPEED = () => ceilingFor('MINION_ATTACK_SPEED');

// port of minionAttackSpeed L1094192-1094240
/** Player attack speed plus the soft-capped minion attack-speed gain, then ceilinged. */
export function minionAttackSpeed(playerAttackSpeed, totalMinionAttackSpeed) {
  if (!(totalMinionAttackSpeed > 0)) return playerAttackSpeed;
  const cfg = capConfig('MINION_ATTACK_SPEED');
  const gain = cfg ? softCapGainFromSheet(playerAttackSpeed, totalMinionAttackSpeed, cfg) : 0;
  return applyCombatCeiling(playerAttackSpeed + gain, CEIL_ATK_SPEED());
}

/** The Dominion contexts the client keys its summon tier tables by (DOMINION_CONTEXTS, 2.9.8 L1123631). */
export const DOMINION_CONTEXTS = ['PVE', 'PVP', 'CELESTIAL'];

// port of getSummonDominionTier 2.9.8 L1123588-1123614 (clampDominionLevel L1123471-1123494)
/** The summon's Dominion bonus for `mode`, or null when the species has no table (the client's all-zero bonus). */
export function summonDominionTier(species, totalDominion, mode) {
  const tiers = sigilBySpecies(species)?.dominionTiers?.[mode];
  if (!tiers) return null;
  const level = totalDominion != null && totalDominion >= 1 ? Math.min(tiers.length, Math.floor(totalDominion)) : 1;
  return tiers[level - 1] ?? null;
}

// port of minionMaxHpWithTier 2.9.8 L1121355-1121392
/** floor(owner max HP x hpPercent x (1 + Minion Health)), times (1 + the tier's maxHpPercent) when it is above 0; at least 1. */
export function minionMaxHpWithTier(ownerMaxHp, hpPercent, stats, tierMaxHpPercent) {
  const base = ((ownerMaxHp * hpPercent) / 100) * (1 + (stats.totalMinionHealth ?? 0) / 100);
  return Math.max(1, Math.floor(tierMaxHpPercent > 0 ? base * (1 + tierMaxHpPercent / 100) : base));
}

// port of minionPenetration 3.0.2 L1144221
/**
 * A minion's Penetration: the owner's own plus the sheet's Minion Penetration, then ceilinged. With no
 * Minion Penetration the owner's passes through without a ceiling, as in the client.
 */
export function minionPenetration(ownerPenetration, totalMinionPenetration) {
  const base = ownerPenetration > 0 ? ownerPenetration : 0;
  if (!(totalMinionPenetration > 0)) return base;
  return applyCombatCeiling(base + totalMinionPenetration, ceilingFor('MINION_PENETRATION'));
}

// port of createMinion 2.9.8 L1121784-1121960
/**
 * Build a (dead, hp 0) minion from the summon config `d` and player combat stats `p`. `mode` picks the
 * Dominion table: the PVE fight passes 'PVE' (L1097364-1097378), the arena resolver 'PVP' (L1693588-1693605).
 * @param {{species?,name?,icon?,minion?,hpPercent:number,attackPercent:number,respawnCooldownMs?:number,summonCastMs?:number,deathWardPercent?:number}|null} d
 * @param {{maxHp:number, attack:number, attackSpeed:number, critDamage:number}} p
 * @param {object} stats ComputedStats-shaped (`total*` keys)
 * @param {'PVE'|'PVP'|'CELESTIAL'} [mode] the app's callers pass it; tests may leave it to PVE
 * @returns {object|null} null when there is no summon config
 */
export function createMinion(d, p, stats, mode = 'PVE') {
  if (!d) return null;
  if (!DOMINION_CONTEXTS.includes(mode)) throw new Error(`createMinion: unknown Dominion mode ${mode}`);
  const dominion = summonDominionTier(d.species, stats.totalDominion, mode);
  // a Dominion tier adds Minion Attack, attack speed, crit, Reap and (PVE pacts) max HP
  const atk = ((stats.totalMinionAttack ?? 0) + (dominion?.attackPercent ?? 0)) / 100;
  const speed = minionAttackSpeed(p.attackSpeed, stats.totalMinionAttackSpeed ?? 0);
  const crit = stats.totalMinionCritChance ?? 0;
  const penetration = minionPenetration(p.penetration ?? 0, stats.totalMinionPenetration ?? 0);
  return {
    species: d.species,
    name: d.name,
    icon: d.icon,
    kind: d.minion,
    attack: Math.max(1, Math.floor(((p.attack * d.attackPercent) / 100) * (1 + atk))),
    maxHp: minionMaxHpWithTier(p.maxHp, d.hpPercent, stats, dominion?.maxHpPercent ?? 0),
    hp: 0,
    attackSpeed: dominion?.attackSpeedPercent > 0
      ? applyCombatCeiling(speed * (1 + dominion.attackSpeedPercent / 100), CEIL_ATK_SPEED()) : speed,
    critChance: dominion?.critChance > 0 ? applyCombatCeiling(crit + dominion.critChance, ceilingFor('MINION_CRIT_CHANCE')) : crit,
    critDamage: p.critDamage,
    lifesteal: stats.totalMinionLifesteal ?? 0,
    soulLink: stats.totalSoulLink ?? 0,
    timer: 0,
    alive: false,
    respawnCooldownMs: d.respawnCooldownMs ?? 0,
    respawnMs: 0,
    summonCastMs: d.summonCastMs ?? 0,
    ...(dominion && (dominion.blockChance > 0 || dominion.damageReduction > 0 || dominion.thornsPercent > 0)
      ? { dominion: { blockChance: dominion.blockChance, damageReduction: dominion.damageReduction, thornsPercent: dominion.thornsPercent } } : {}),
    ...(dominion?.reap ? { reap: dominion.reap, reapCooldownMs: 0 } : {}),
    // 2.8.2 Death Ward glyph (L1105525-1105708): the shield the owner gets when this minion dies
    ...(d.deathWardPercent > 0 ? { deathWardPercent: d.deathWardPercent, deathWard: 0 } : {}),
    // 3.0.1, with Minion Penetration since 3.0.2 (L1145263-1145275): read when a swing is blocked
    ...(penetration > 0 ? { penetration } : {}),
  };
}

// port of deathWardInPool 2.8.2 L1105171-1105201
/** The part of the owner's shield pool that is still this minion's death ward: min(ward, pool), 0 without one. */
function deathWardInPool(m, pool) {
  const ward = m?.deathWard ?? 0;
  return ward <= 0 ? 0 : Math.max(0, Math.min(ward, pool));
}

// port of minionDeathWardLeft 2.8.2 L1105710-1105722 (the log's `minionWard`)
export const minionDeathWardLeft = (m, pool) => Math.round(deathWardInPool(m, pool));

// port of expireMinionDeathWard 2.8.2 L1105723-1105749
/**
 * The ward ends when the minion rises again: returns the owner's shield pool without what is left of
 * the ward, and clears it. Returns `pool` unchanged when there is no ward.
 */
export function expireMinionDeathWard(m, pool) {
  if (!m || !((m.deathWard ?? 0) > 0)) return pool;
  const left = deathWardInPool(m, pool);
  m.deathWard = 0;
  return pool - left;
}

// port of tickMinionUndying 3.0.9 L1194243-1194280: Undying Servant's two timers
function tickMinionUndying(m, dtMs) {
  const u = m.mythicUndying;
  if (!u) return;
  u.invulnMs = Math.max(0, u.invulnMs - dtMs);
  u.cooldownLeftMs = Math.max(0, u.cooldownLeftMs - dtMs);
}

// port of summonMinion (module 3968 closure slot 3)
export function summonMinion(m) {
  m.hp = m.maxHp;
  m.timer = 0;
  m.alive = true;
  m.respawnMs = 0;
}

// port of advanceMinionRespawn 3.0.9 L1195499-1195534: counts down (Undying's timers too); summons at <= 0.
// Returns true when it summoned.
export function advanceMinionRespawn(m, dtMs) {
  if (!m || m.alive || !(m.respawnMs > 0)) return false;
  tickMinionUndying(m, dtMs);
  m.respawnMs -= dtMs;
  if (m.respawnMs > 0) return false;
  summonMinion(m);
  return true;
}

// port of elapseMinionRespawn: counts down, floored at 0, never summons. Undying's timers stand still here.
export function elapseMinionRespawn(m, dtMs) {
  if (!m || m.alive || !(m.respawnMs > 0)) return;
  m.respawnMs = Math.max(0, m.respawnMs - dtMs);
}

// port of resummonIfDead L1094677-1094700: summons a dead minion that has no respawn pending (a fresh
// createMinion, or one whose countdown ran out between fights); a pending countdown is left to
// advanceMinionRespawn.
export function resummonIfDead(m) {
  if (!m || m.alive || m.respawnMs > 0) return false;
  summonMinion(m);
  return true;
}

export const isMinionAlive = (m) => m != null && m.alive;

/** A living minion's HP in percent, else undefined: the spell pass's `minionHpPct` (conditionHpPercent, spells.js). */
export const minionHpPercent = (m) => (isMinionAlive(m) && m.maxHp > 0 ? (m.hp / m.maxHp) * 100 : undefined);

// port of minionSummonMeta
export function minionSummonMeta(m, summonReadyMs) {
  const meta = { minionMaxHp: m.maxHp, spell: { name: m.name, icon: m.icon, species: m.species } };
  if (summonReadyMs !== undefined) meta.summonReadyMs = summonReadyMs;
  return meta;
}

// port of openingSwingTimerStart L1094757-1094789. Callers (L1087885) pass round(1000 / attackSpeed): a
// positive summon window caps the timer at swingInterval - 400, so the first swing after the window comes
// no sooner than 400 ms; no window returns the fallback.
export function openingSwingTimerStart(swingIntervalMs, windowMs, fallback = 0) {
  return windowMs > 0 ? Math.min(fallback, swingIntervalMs - OPENING_FIRST_SWING_MIN_MS) : fallback;
}

// port of openingSummonWindowMs: largest summonCastMs among the minions
export function openingSummonWindowMs(minions) {
  let w = 0;
  for (const m of minions) if (m && m.summonCastMs > w) w = m.summonCastMs;
  return w;
}

// port of minionSwingIntervalMs. The ceiling applies only when a frenzy attack-speed percent > 0.
export function minionSwingIntervalMs(m) {
  const pct = m.frenzy?.attackSpeedPercent ?? 0;
  const x = pct > 0 ? applyCombatCeiling(m.attackSpeed * (1 + pct / 100), CEIL_ATK_SPEED()) : m.attackSpeed;
  return Math.round(1000 / x);
}

// port of minionMsUntilSwing
export function minionMsUntilSwing(m) {
  if (!m.alive || !(m.attackSpeed > 0)) return Infinity;
  return Math.max(0, minionSwingIntervalMs(m) - m.timer);
}

// port of minionCurrentAttack
export function minionCurrentAttack(m) {
  const pct = m.frenzy?.attackPercent ?? 0;
  return pct > 0 ? Math.floor(m.attack * (1 + pct / 100)) : m.attack;
}

// port of minionCurrentLifesteal
export function minionCurrentLifesteal(m) {
  const pct = m.frenzy?.lifesteal ?? 0;
  return pct > 0 ? applyCombatCeiling(m.lifesteal + pct, ceilingFor('MINION_LIFESTEAL')) : m.lifesteal;
}

// port of currentSoulLink
export function currentSoulLink(m) {
  const b = m.soulLinkBonus ?? 0;
  return b > 0 ? applyCombatCeiling(m.soulLink + b, ceilingFor('SOUL_LINK')) : m.soulLink;
}

// port of minionSwing L1094420-1094480. Adds dt to the timer; when it reaches the swing interval,
// subtracts one interval and rolls a hit. Exactly 1 rng draw iff critChance > 0 (rng() * 100 < critChance),
// 0 draws otherwise. Returns null when no swing happens (dead, attackSpeed <= 0, timer short).
// At most one swing per call, as in the client.
export function minionSwing(m, dtMs, rng) {
  if (!m.alive) return null;
  tickMinionUndying(m, dtMs);
  if (!(m.attackSpeed > 0)) return null;
  if ((m.reapCooldownMs ?? 0) > 0) m.reapCooldownMs = Math.max(0, m.reapCooldownMs - dtMs);
  m.timer += dtMs;
  const interval = minionSwingIntervalMs(m);
  if (!(m.timer >= interval)) return null;
  m.timer -= interval;
  const isCrit = m.critChance > 0 ? rng() * 100 < m.critChance : false;
  const base = minionCurrentAttack(m);
  return { damage: isCrit ? Math.round(base * m.critDamage) : base, isCrit };
}

// port of mitigateMinionHit: max(1, round(damage * (1 - dr/100))) when both > 0.
export function mitigateMinionHit(damage, drPercent) {
  if (!(drPercent > 0) || !(damage > 0)) return damage;
  return Math.max(1, Math.round(damage * (1 - drPercent / 100)));
}

const SWING_LANDED = Object.freeze({ avoided: false, isMiss: false, leak: 0 });
const SWING_MISSED = Object.freeze({ avoided: true, isMiss: true, leak: 0 });

// port of rollMinionSwingAvoidance 3.0.0 L1144309-1144372 (Math.random in the client; a lane here)
/**
 * Whether the target's Block and Miss stop a minion swing (combat-pve.md §12, 3.0.1). Chances at or below 0
 * count as 0; one draw when their sum is above 0, none otherwise. An avoided swing is flagged a miss
 * whenever the target has any Miss Chance, and only a swing that is not a miss leaks
 * round(the minion's current attack x its Penetration / 100).
 * @returns {{avoided: boolean, isMiss: boolean, leak: number}} shared frozen objects: do not mutate
 */
export function rollMinionSwingAvoidance(m, blockChance, missChance, rng) {
  const block = blockChance > 0 ? blockChance : 0;
  const miss = missChance > 0 ? missChance : 0;
  const total = block + miss;
  if (total <= 0 || !(rng() * 100 < total)) return SWING_LANDED;
  if (miss > 0) return SWING_MISSED;
  const pen = m.penetration ?? 0;
  return { avoided: true, isMiss: false, leak: pen > 0 ? Math.round((minionCurrentAttack(m) * pen) / 100) : 0 };
}

/**
 * The damage of a minion swing after rollMinionSwingAvoidance and the target's Damage Reduction: a
 * landed swing is mitigated as before, an avoided one deals its mitigated leak, or 0 without one
 * (3.0.0 L1133851-1133870, the same in the duel and the Crusade).
 */
export function minionSwingDamage(swingDamage, avoidance, drPercent) {
  if (!avoidance.avoided) return mitigateMinionHit(swingDamage, drPercent);
  return avoidance.leak <= 0 ? 0 : mitigateMinionHit(avoidance.leak, drPercent);
}

/** The log flag of an avoided swing (`swingBlocked` / `swingMissed`), or null for a landed one. */
export const minionSwingFlag = (avoidance) => (!avoidance.avoided ? null
  : avoidance.isMiss ? { swingMissed: true } : { swingBlocked: true });

// port of healMinion: returns the HP actually gained.
export function healMinion(m, amount) {
  if (!(amount > 0) || !(m.hp < m.maxHp)) return 0;
  const before = m.hp;
  m.hp = Math.min(m.maxHp, m.hp + amount);
  return m.hp - before;
}

// port of healMinionLifesteal: floor(dealt * lifesteal / 100), only while alive.
export function healMinionLifesteal(m, dealt) {
  const ls = minionCurrentLifesteal(m);
  if (!m.alive || !(ls > 0) || !(dealt > 0)) return 0;
  return healMinion(m, Math.floor((dealt * ls) / 100));
}

// port of soulLinkHeal: floor(damage * soulLink / 100) heals the live minion.
export function soulLinkHeal(m, damage) {
  if (!m || !m.alive || !(damage > 0)) return 0;
  const sl = currentSoulLink(m);
  if (!(sl > 0)) return 0;
  return healMinion(m, Math.floor((damage * sl) / 100));
}

// port of minionBaseMaxHp 2.9.8 L1121394-1121408
/** Max HP without a running empower's bonus. */
export const minionBaseMaxHp = (m) => m.maxHp - (m.empowerBonusHp ?? 0);

// port of minionTieBreakHp 2.9.9 L1117897-1117930
/**
 * The owner's HP for the PvP timeout tie-break (combat-pvp.md Â§10): without a minion or a credit for its
 * species, `ownerHp`; else `ownerHp` plus `credit` x the living minion's HP, capped at its base max HP
 * (a dead minion adds nothing).
 */
export function minionTieBreakHp(ownerHp, m, credit) {
  if (!m || credit === undefined) return ownerHp;
  const base = minionBaseMaxHp(m);
  const left = m.alive ? Math.max(0, Math.min(m.hp, base)) : 0;
  return ownerHp + credit * left;
}

// port of endMinionEmpower: removes the empower bonus HP; true when an empower was active.
export function endMinionEmpower(m) {
  if (m) delete m.empowerSpell;
  const bonus = m?.empowerBonusHp ?? 0;
  if (!m || !(bonus > 0)) return false;
  m.maxHp -= bonus;
  m.empowerBonusHp = 0;
  if (m.hp > m.maxHp) m.hp = m.maxHp;
  return true;
}

// port of endMinionFrenzy
export function endMinionFrenzy(m) {
  if (m) delete m.frenzySpell;
  if (!m?.frenzy) return false;
  delete m.frenzy;
  return true;
}

// port of endMinionBastion 2.8.2 L1105444-1105475
export function endMinionBastion(m) {
  if (m) delete m.bastionSpell;
  if (!m?.bastion) return false;
  delete m.bastion;
  return true;
}

/** The Reap stun's source tag on the paralyze event (REAP_STUN_SOURCE, 2.8.2 L1107172). */
export const REAP_STUN_SOURCE = 'REAP';

// port of rollMinionReap 2.8.2 L1105750-1105797 (Math.random in the client; a lane here)
/**
 * After a minion hit that leaves its target alive: a Reap-tier minion off cooldown stuns with
 * `reap.chancePercent` %, then waits `reap.cooldownMs`. One draw when it rolls, none otherwise.
 * @returns {number} the stun in ms (0: none)
 */
export function rollMinionReap(m, rng) {
  const r = m.reap;
  if (!r || !m.alive || (m.reapCooldownMs ?? 0) > 0) return 0;
  if (!(r.chancePercent > 0) || !(r.paralyzeMs > 0)) return 0;
  if (!(rng() * 100 < r.chancePercent)) return 0;
  m.reapCooldownMs = r.cooldownMs;
  return r.paralyzeMs;
}

// port of damageMinion: clamps to hp; on death ends buffs, starts the respawn timer and (2.8.2,
// L1106990-1107060) sets a Death Ward of max(1, floor(maxHp * deathWardPercent / 100)), returned as `deathWard`.
export function damageMinion(m, amount, context = null, rng = null) {
  if (!m.alive || !(amount > 0) || m.mythicUndying?.invulnMs > 0) return { dealt: 0, died: false };
  let blocked = false;
  const { dominion, bastion } = m;
  if (dominion || bastion) {
    // Infernal Bastion (2.8.2 L1106755-1106900) adds its Block and DR to the Dominion tier's, then the ceilings
    const block = applyCombatCeiling((bastion?.blockChance ?? 0) + (dominion?.blockChance ?? 0), ceilingFor('BLOCK_CHANCE'));
    if (context?.swing && block > 0 && rng() * 100 < block) {
      blocked = true;
      amount = context.penetration > 0 ? Math.round(amount * context.penetration / 100) : 0;
    }
    amount = mitigateMinionHit(amount, applyCombatCeiling((bastion?.damageReduction ?? 0) + (dominion?.damageReduction ?? 0), ceilingFor('DAMAGE_REDUCTION')));
  }
  if (!(amount > 0)) return { dealt: 0, died: false, ...(blocked ? { blocked: true } : {}) };
  const thornsPct = (dominion?.thornsPercent ?? 0) + (bastion?.thornsPercent ?? 0);
  const thorns = thornsPct > 0 && !blocked && (context?.swing || context?.followUp) ? Math.round(amount * thornsPct / 100) : 0;
  return { ...takeMinionDamage(m, amount), ...(blocked ? { blocked: true } : {}), ...(thorns > 0 ? { thorns } : {}) };
}

/**
 * The last step of damageMinion on its own: `amount` already mitigated, clamped to the minion's HP; on
 * death the buffs end, the respawn timer starts and the Death Ward is set. Celestial uses it directly,
 * because the Gatekeeper's Burden changes the demon's Block and DR before the hit (combat-pve.md §20).
 */
export function takeMinionDamage(m, amount) {
  if (!m.alive || !(amount > 0)) return { dealt: 0, died: false };
  const undying = m.mythicUndying; // 3.0.2 (mounts-glyphs.md §11): a killing blow leaves 1 HP, off cooldown
  if (undying) {
    if (undying.invulnMs > 0) return { dealt: 0, died: false };
    if (amount >= m.hp && undying.cooldownLeftMs <= 0 && undying.durationMs > 0) {
      const taken = Math.max(0, m.hp - 1);
      m.hp = 1;
      undying.invulnMs = undying.durationMs;
      undying.cooldownLeftMs = undying.cooldownMs;
      return { dealt: taken, died: false, undying: true };
    }
  }
  const dealt = Math.min(m.hp, amount);
  m.hp -= dealt;
  if (m.hp > 0) return { dealt, died: false };
  endMinionEmpower(m);
  endMinionFrenzy(m);
  endMinionBastion(m);
  m.hp = 0;
  m.alive = false;
  m.respawnMs = m.respawnCooldownMs;
  const ward = (m.deathWardPercent ?? 0) > 0 ? Math.max(1, Math.floor((m.maxHp * m.deathWardPercent) / 100)) : 0;
  if (ward > 0) m.deathWard = ward;
  // 3.0.2 Death Pact: the caller takes the burst with takeMinionDeathPact and applies it
  if (m.mythicDeathPactPct > 0) m.mythicDeathPactPending = Math.max(1, Math.floor((m.maxHp * m.mythicDeathPactPct) / 100));
  return { dealt, died: true, ...(ward > 0 ? { deathWard: ward } : {}) };
}

// port of killMinion: instant kill with no respawn timer and no Death Ward (2.8.2 clears a pending one).
// Returns true if it was alive.
export function killMinion(m) {
  if (!m) return false;
  m.respawnMs = 0;
  if ((m.deathWard ?? 0) > 0) m.deathWard = 0;
  endMinionEmpower(m);
  endMinionFrenzy(m);
  endMinionBastion(m);
  if (!m.alive) return false;
  m.hp = 0;
  m.alive = false;
  return true;
}

// port of minionDeathMeta (2.8.2 L1107115-1107157 adds the dead minion's Death Ward)
export function minionDeathMeta(m) {
  const meta = m.respawnMs > 0 ? { minionRespawnMs: m.respawnMs } : {};
  if (!m.alive && (m.deathWard ?? 0) > 0) meta.minionDeathWard = m.deathWard;
  return meta;
}

// port of carryMinionIntoNewFight: returns the buff-restore records for a surviving minion, clears the
// soul-link bonus, and resets hp/timer via summonMinion. [] when dead or missing. The client calls it only
// between boss phases (L1863431); no PVE mode here uses it (combat-pve.md §14).
export function carryMinionIntoNewFight(m) {
  if (!m || !m.alive) return [];
  const out = [];
  const empower = m.empowerSpell;
  if (endMinionEmpower(m) && empower) out.push({ spell: empower, minionMaxHp: m.maxHp });
  const frenzy = m.frenzySpell;
  if (endMinionFrenzy(m) && frenzy) out.push({ spell: frenzy, minionMaxHp: m.maxHp });
  const bastion = m.bastionSpell;
  if (endMinionBastion(m) && bastion) out.push({ spell: bastion, minionMaxHp: m.maxHp });
  if ((m.soulLinkBonus ?? 0) !== 0) m.soulLinkBonus = 0;
  summonMinion(m);
  return out;
}
