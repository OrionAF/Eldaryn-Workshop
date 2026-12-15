// Godstone procs: what a Godstone baked into the Weapon or Offhand does in a fight.
// Port of client module 4218 (3.0.2 L1139902-1140733). Rules: Game/forge.md §4.2.
//
// An entity carries up to three lists (godstoneStrike, godstoneGuard, godstoneSpell), filled from the
// sheet by godstoneEntityFields. A fight gives each side one runtime (the once-per-fight flags and the
// side's rng); a side without a proc has a null runtime, and every function here then does nothing and
// draws nothing. Each effect rolls on its own lane, so a Godstone never shifts another proc's draws.
import { godstoneEffect } from '../../game/professions.js';
import { lane } from '../rng.js';

/** @typedef {{id: string, chance: number, attackPct?: number, belowHpPct?: number, opening?: boolean, kind?: string, value?: number}} GodstoneProc */
/** @typedef {{rng: () => number, openingUsed: boolean, healUsed: boolean, barrierUsed: boolean}} GodstoneRuntime */

const LIST_OF = { strike: 'godstoneStrike', reflect: 'godstoneGuard', mitigate: 'godstoneGuard', heal: 'godstoneGuard', spell: 'godstoneSpell' };
const FIELDS = ['godstoneStrike', 'godstoneGuard', 'godstoneSpell'];
const NO_PROCS = Object.freeze([]);

const atRarity = (v, rarity) => (v != null && typeof v === 'object' ? v[rarity] : v);

// port of godstoneProc 3.0.2 (module 4420, the L1216814-1217440 key helpers)
/**
 * The proc of one Godstone, with the entity list it belongs to; null for an unknown or disabled effect
 * or a rarity it does not have.
 * @returns {{list: string, proc: GodstoneProc}|null}
 */
export function godstoneProc(effectId, rarity) {
  const e = godstoneEffect(effectId);
  const list = e ? LIST_OF[e.kind] : undefined;
  const value = e ? atRarity(e.value, rarity) : undefined;
  if (!list || value === undefined) return null;
  const chance = atRarity(e.chancePct, rarity);
  if (e.kind === 'strike') {
    return { list, proc: {
      id: e.id, chance, attackPct: value,
      ...(e.belowHpPct !== undefined ? { belowHpPct: e.belowHpPct } : {}), ...(e.opening ? { opening: true } : {}),
    } };
  }
  if (e.kind === 'heal') return { list, proc: { id: e.id, kind: 'heal', chance: 100, value, belowHpPct: e.belowHpPct } };
  return { list, proc: { id: e.id, kind: e.kind === 'spell' ? e.spell : e.kind, chance, value } };
}

// port of the Godstone half of calculateForgeBonuses 3.0.2 (L1247241-1248232)
/**
 * The three proc lists of the equipped Godstones, Weapon first. A Godstone works in either slot, and an
 * effect both slots carry counts once. Only non-empty lists are present.
 * @param {Array<{effect: string, rarity: string}|null|undefined>} godstones  [weapon, offhand]
 */
export function godstoneTotals(godstones) {
  const out = {};
  const seen = new Set();
  for (const g of godstones) {
    const p = g ? godstoneProc(g.effect, g.rarity) : null;
    if (!p || seen.has(p.proc.id)) continue;
    seen.add(p.proc.id);
    (out[p.list] ??= []).push(p.proc);
  }
  return out;
}

/** `stats` with its Godstone procs replaced by those of the equipped items (a gear swap on a typed sheet). */
export function withGodstonesOf(stats, items) {
  const out = { ...stats };
  for (const f of FIELDS) delete out[f];
  return Object.assign(out, godstoneTotals([items?.WEAPON?.godstone, items?.OFFHAND?.godstone]));
}

/** The proc lists of a sheet or entity, for copying onto an entity; {} without any. */
export function godstoneEntityFields(x) {
  const out = {};
  for (const f of FIELDS) if (x?.[f]?.length > 0) out[f] = x[f];
  return out;
}

const hasGodstoneProc = (e) => FIELDS.some((f) => e?.[f]?.length > 0);

/** A fight's Godstone runtime for one side, or null when it has no proc. `rng` is that side's rng. */
export function createGodstoneRuntime(entity, rng) {
  if (!hasGodstoneProc(entity)) return null;
  return { rng: lane(rng, 'godstone'), openingUsed: false, healUsed: false, barrierUsed: false };
}

// port of rollGodstoneChance: no draw at or below 0 or at or above 100
export function rollGodstoneChance(rng, id, chance) {
  if (!(chance > 0)) return false;
  return chance >= 100 || lane(rng, id)() * 100 < chance;
}

// port of rollGodstoneStrikes
/**
 * The weapon strikes of a landed swing, as a generator: the caller applies each `{id, raw}` (attack
 * before mitigation) before asking for the next, and the strikes stop once the target is down. Opening
 * Blow lands once per fight; an HP-gated strike reads the target's HP as it was after the swing.
 * @param {Object} entity  the swinger (its current attack)
 * @param {GodstoneRuntime|null} rt
 * @param {{hp: number}} target  read again between strikes
 * @param {number} targetMaxHp
 */
export function* rollGodstoneStrikes(entity, rt, target, targetMaxHp) {
  const strikes = rt && target.hp > 0 ? entity.godstoneStrike ?? NO_PROCS : NO_PROCS;
  const hpAtStart = target.hp;
  for (const s of strikes) {
    if (target.hp <= 0) return;
    if (s.opening) {
      if (rt.openingUsed) continue;
      rt.openingUsed = true;
    } else {
      if (s.belowHpPct !== undefined && !(targetMaxHp > 0 && (hpAtStart / targetMaxHp) * 100 < s.belowHpPct)) continue;
      if (!rollGodstoneChance(rt.rng, s.id, s.chance)) continue;
    }
    const raw = Math.max(0, Math.round((entity.attack * s.attackPct) / 100));
    if (raw > 0) yield { id: s.id, raw };
  }
}

const guardOf = (entity, kind) => entity.godstoneGuard?.find((g) => g.kind === kind) ?? null;
const spellOf = (entity, kind) => entity.godstoneSpell?.find((g) => g.kind === kind) ?? null;

/** Whether the side has a guard effect of this kind ('reflect', 'mitigate', 'heal'). */
export const hasGodstoneGuard = (entity, rt, kind) => rt !== null && guardOf(entity, kind) !== null;

/** The id of the guard effect of this kind (the log's `godstone` tag), or undefined. */
export const godstoneGuardId = (entity, kind) => guardOf(entity, kind)?.id;

// port of rollGodstoneMitigate (Aegis)
/** A hit the owner takes, after its Damage Reduction: `{damage, id?}`, with `id` when the guard cut it. */
export function rollGodstoneMitigate(entity, rt, damage) {
  const g = rt && damage > 0 ? guardOf(entity, 'mitigate') : null;
  if (!g || !rollGodstoneChance(rt.rng, g.id, g.chance)) return { damage };
  return { damage: Math.max(1, Math.round(damage * (1 - g.value / 100))), id: g.id };
}

// port of rollGodstoneReflect (Reprisal)
/** The damage one hit taken adds to the owner's thorns: a share of the owner's attack, or 0. */
export function rollGodstoneReflect(entity, rt) {
  const g = rt ? guardOf(entity, 'reflect') : null;
  if (!g || !rollGodstoneChance(rt.rng, g.id, g.chance)) return 0;
  return Math.max(0, Math.round((entity.attack * g.value) / 100));
}

// port of splitReprisalThorns
/** Splits a thorns total for the log into [the owner's own thorns, the Reprisal part]. */
export function splitReprisalThorns(total, reprisal) {
  const part = Math.max(0, Math.min(total, reprisal));
  return [total - part, part];
}

// port of godstoneSecondWind
/** The once-per-fight heal when HP is below its threshold, 0 otherwise. Marks it used. */
export function godstoneSecondWind(entity, rt, hp) {
  const g = rt && !rt.healUsed ? guardOf(entity, 'heal') : null;
  if (!g || !(hp > 0) || !(entity.maxHp > 0) || !((hp / entity.maxHp) * 100 < g.belowHpPct)) return 0;
  rt.healUsed = true;
  return Math.max(0, Math.round((entity.maxHp * g.value) / 100));
}

// port of godstoneBarrierSurge and godstoneBarrierSurgeCapped
/**
 * The shield a broken shield comes back with, once per fight: a share of `base`, at most `cap` (the shield's
 * max). Marks it used once the share is computed, so a cap of 0 draws nothing and keeps it.
 */
export function godstoneBarrierSurge(entity, rt, base, cap) {
  const g = rt && !rt.barrierUsed && cap > 0 && base > 0 ? spellOf(entity, 'barrier') : null;
  if (!g) return 0;
  rt.barrierUsed = true;
  return Math.min(Math.max(1, Math.round((base * g.value) / 100)), cap);
}

/** The id of the Barrier Surge effect, for the log. */
export const barrierSurgeId = (entity) => spellOf(entity, 'barrier')?.id ?? 'barrier_surge';

/**
 * What processSpellsTick needs of the owner's Godstones (Spell Echo, Unstable Rune, Quickening), or
 * undefined without any: the procs and the rng they roll on.
 */
export function godstoneSpellsFor(entity, rt) {
  if (!rt || !(entity.godstoneSpell?.length > 0)) return undefined;
  const echo = spellOf(entity, 'echo');
  const rune = spellOf(entity, 'rune');
  const quicken = spellOf(entity, 'quicken');
  return echo || rune || quicken ? { rng: rt.rng, echo, rune, quicken } : undefined;
}
