// model/forge.js: the Forge pieces saved on gear (gems, seals, enhancement kits). Facts: Game/forge.md §2, §3.
//
//   Forge = { gem?: {rarity, stats: [main] | [main, second] (Epic)}, seal?: {rarity, stat}, kits?: {p0?, p1?, p2?: rarity} }
//
// The same shape sits in two places (data-model.md): `item.forge` holds the temporary pieces, which leave with the
// item, and `equip.forge[slot]` the permanent ones, which stay on the set's slot. Keys are there only when filled.
// The game limits how many pieces of one set carry the same stat; like the client's own totals, the model does not
// enforce it, it only reports it (forgeStackExcess). Pure; imports L1 only.
import {
  FORGE_RARITIES, PERMANENT_FORGE_RARITIES, FORGE_STAT_STACK_LIMIT, KIT_POSITIONS,
  gemFamily, sealFamily, gemStatCount, gemOfKey, sealOfKey, kitOfKey,
} from '../game/forge.js';
import { available } from '../game/classes.js';

/**
 * Any value -> a valid Forge, or null when nothing is left. `cls` drops stats the class cannot have (null: no
 * gating); `permanent` holds seals and kits to the permanent rarities.
 */
export function normaliseForge(raw, { cls = null, permanent = false } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const rarities = permanent ? PERMANENT_FORGE_RARITIES : FORGE_RARITIES;
  const usable = (stat) => !cls || available(stat, cls);
  const out = {};
  const { gem, seal, kits } = raw;
  if (gem && FORGE_RARITIES.includes(gem.rarity) && Array.isArray(gem.stats)) {
    const stats = gem.stats.slice(0, gemStatCount(gem.rarity));
    const ok = stats.length === gemStatCount(gem.rarity) && new Set(stats).size === stats.length && stats.every((s) => gemFamily(s) && usable(s));
    if (ok) out.gem = { rarity: gem.rarity, stats };
  }
  if (seal && rarities.includes(seal.rarity) && sealFamily(seal.stat) && usable(seal.stat)) out.seal = { rarity: seal.rarity, stat: seal.stat };
  const kept = Object.fromEntries(KIT_POSITIONS.filter((p) => rarities.includes(kits?.[p])).map((p) => [p, kits[p]]));
  if (Object.keys(kept).length) out.kits = kept;
  return Object.keys(out).length ? out : null;
}

/** Any value -> the permanent pieces of a set's slots, or null without any. */
export function normaliseSlotForge(raw, slots, cls = null) {
  const out = {};
  for (const slot of slots) {
    const forge = normaliseForge(raw?.[slot], { cls, permanent: true });
    if (forge) out[slot] = forge;
  }
  return Object.keys(out).length ? out : null;
}

/** The game's `item.forge` or slot block (stash keys) -> a raw Forge for normaliseForge. */
export function forgeOfState(state) {
  return {
    gem: gemOfKey(state?.socket?.gem),
    seal: sealOfKey(state?.seal),
    kits: Object.fromEntries(KIT_POSITIONS.map((p) => [p, kitOfKey(state?.kits?.[p])])),
  };
}

/**
 * How many gems and seals of this set carry each stat, as the game's limit counts them (forge.md §4.3: a gem's second
 * stat and a seal that is not working count too).
 * @returns {Map<string, number>}
 */
export function forgeStatCounts(equip) {
  const counts = new Map();
  const add = (stat) => counts.set(stat, (counts.get(stat) ?? 0) + 1);
  for (const [slot, item] of Object.entries(equip?.items ?? {})) {
    const perm = equip.forge?.[slot];
    (perm?.gem ?? item?.forge?.gem)?.stats.forEach(add);
    for (const seal of [perm?.seal, item?.forge?.seal]) if (seal) add(seal.stat);
  }
  return counts;
}

/**
 * The stats more gems and seals of this set carry than the game allows.
 * @returns {Array<{stat: string, count: number}>}
 */
export function forgeStackExcess(equip) {
  return [...forgeStatCounts(equip)].filter(([, n]) => n > FORGE_STAT_STACK_LIMIT).map(([stat, count]) => ({ stat, count }));
}
