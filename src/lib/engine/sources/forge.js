// Forge source: the gem, seal and enhancement kits of each worn slot. Pure. Facts: Game/forge.md §2, §4.
//
// Pieces sit in two places: on the item (temporary, `item.forge`) and on the gear set's slot (permanent). Both have
// the shape { gem?: {rarity, stats}, seal?: {rarity, stat}, kits?: {p0?, p1?, p2?: rarity} } (model/forge.js).
import { FORGE_RARITIES, KIT_POSITIONS, forgeStatValue, isKitStat, kitStatValue } from '../../game/forge.js';
import { SLOT_ORDER } from '../../game/gear.js';

// port of strongerFirst 3.0.4 L1252922: the higher rarity works; on a tie the slot's (permanent) piece
const slotWins = (itemRarity, slotRarity) => !itemRarity || (!!slotRarity && FORGE_RARITIES.indexOf(slotRarity) >= FORGE_RARITIES.indexOf(itemRarity));

// port of resolveSlotForge 3.0.4 L1253179
/**
 * The pieces that work on a worn item, or null when none does: one gem (the slot's permanent socket is used before
 * the item's), one seal, and per secondary the stronger kit. A kit without a secondary it can boost is left out.
 * @param {import('../types.js').Item|null} item
 * @param {Object|null|undefined} slotForge  the permanent pieces of the slot
 * @returns {import('../types.js').ForgePieces|null}
 */
export function resolveSlotForge(item, slotForge) {
  if (!item) return null;
  const own = item.forge;
  const out = {};
  const gem = slotForge?.gem ?? own?.gem;
  if (gem) out.gem = gem;
  const seal = slotWins(own?.seal?.rarity, slotForge?.seal?.rarity) ? slotForge?.seal : own.seal;
  if (seal) out.seal = seal;
  const kits = {};
  KIT_POSITIONS.forEach((p, i) => {
    const a = own?.kits?.[p];
    const b = slotForge?.kits?.[p];
    const kit = slotWins(a, b) ? b : a;
    if (kit && isKitStat(item.secondaryStats?.[i]?.type)) kits[p] = kit;
  });
  if (Object.keys(kits).length) out.kits = kits;
  return Object.keys(out).length ? out : null;
}

/** The stats resolved pieces add to the item they work on, in the client's order: gem, seal, kits. */
export function forgePieceStats(pieces, item) {
  if (!pieces) return [];
  const out = (pieces.gem?.stats ?? []).map((type, i) => ({ type, value: forgeStatValue(type, pieces.gem.rarity, i > 0) }));
  if (pieces.seal) out.push({ type: pieces.seal.stat, value: forgeStatValue(pieces.seal.stat, pieces.seal.rarity) });
  KIT_POSITIONS.forEach((p, i) => {
    const type = item.secondaryStats?.[i]?.type;
    if (pieces.kits?.[p] && type) out.push({ type, value: kitStatValue(type, pieces.kits[p]) });
  });
  return out;
}

// port of calculateForgeBonuses 3.0.4 L1253449 (the Godstone half is core/godstones.js)
/**
 * The summed stats of every worn item's working pieces (`item.upgrades`, build/presetInputs.js wornItems).
 * @param {Object<string, import('../types.js').Item|null>} equipment
 * @returns {Array<{type: string, value: number}>}
 */
export function calculateForgeBonuses(equipment) {
  const sums = new Map();
  for (const slot of SLOT_ORDER) {
    const item = equipment?.[slot];
    for (const { type, value } of forgePieceStats(item?.upgrades, item)) sums.set(type, (sums.get(type) ?? 0) + value);
  }
  return [...sums].map(([type, value]) => ({ type, value }));
}
