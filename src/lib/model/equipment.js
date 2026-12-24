// model/equipment.js (B1): the three equipment sets (set1, set2, oblivion) and their stone sockets.
// Persisted character field: equipment. Shape: rebuild-plan §3 Equip/Item.
//
//   Equip = { items: Record<Slot, Item|null>, enchantSlots: Record<Slot, stoneId|null>,   (one socket per slot of the realm)
//             godstones?: { WEAPON?: {effect, rarity}, OFFHAND?: {effect, rarity} }, forge?: Record<Slot, Forge>,
//             riftSocket?: { stone: stoneId|null } }   (Oblivion set only)
//   Item  = { rarity: RarityId|null, itemType: ItemType|null, itemLevel: int|null, quality: 1..100|null,
//             primaryStats: {attack, hp}, secondaryStats: [{type, value}], conduit: {type, value}|null, forge?: Forge }
//
// `godstones` (forge.md §6) belong to the set's slots, not to the items: a replaced item leaves its slot's
// Godstone behind. The key is absent without any. build/presetInputs.js hands them to the engine.
// `forge` (model/forge.js) holds gems, seals and kits: the permanent ones on the set's slots, the temporary ones on
// the item, so replacing an item loses the temporary ones. Both keys are absent without any.
// `riftSocket` is the Rift Core's second Enchant Stone place, which a Rift Chisel opens for good (forge.md §1). The key
// is there only once the place is open; `stone` is null while it is empty.
//
// `quality` is derived, never entered: the game's calculateItemQuality over the secondaries at the
// item's level (gear.md §5), null without an item level or secondaries. `itemType` is the cosmetic
// material (gear.md §1 ITEM_TYPES_BY_RARITY) that picks the item's art; null means the rarity's first.
//
// set1/set2 hold the 9 base slots, `oblivion` the 12 Oblivion-realm slots (gear.md §1); every set
// has the 9 base sockets (stones.md §4). `rarity` may be null only for migrated v1 gear, where it
// was never recorded. Secondary values use the engine's units (stats.md §1.3): Attack Speed, Crit
// Damage and Minion Attack Speed are multipliers (0.12 = 12%), everything else percent points.
// Pure; imports L1 only.
import {
  RARITY_IDS,
  isRarityAtLeast,
  secondaryStatCount,
  slotsForRealm,
  BASE_SLOTS,
  SECONDARY_STAT_POOL,
  secondaryPoolFor,
  CONDUIT,
  OBLIVION_PRESTIGE,
  MAX_ITEM_LEVEL_BY_ASCENSION,
  itemStatLevel,
  secondaryStatCeiling,
  calculateItemQuality,
  itemTypesFor,
} from '../game/gear.js';
import { GODSTONE_RARITIES, GODSTONE_SLOTS, godstoneEffect } from '../game/professions.js';
import { normaliseForge, normaliseSlotForge } from './forge.js';

export { itemStatLevel };

/** The three persisted sets and the realm each one belongs to. */
export const EQUIP_SETS = [
  { key: 'set1', realm: 'base', label: 'Set 1' },
  { key: 'set2', realm: 'base', label: 'Set 2' },
  { key: 'oblivion', realm: 'oblivion', label: 'Oblivion' },
];
export const EQUIP_SET_KEYS = EQUIP_SETS.map((s) => s.key);

export function realmOfSet(setKey) {
  return EQUIP_SETS.find((s) => s.key === setKey)?.realm ?? null;
}

// gear.md §6: the item-level cap is the Ascension skill's step (gear.json maxItemLevelByAscension,
// indexed by max(1, ascension) - 1). `maxItemLevel(realm)` with no ascension is the TOP step, the
// bound for stored items (an owned item may predate a respec); drops use the character's step.
export function maxItemLevel(realm, ascension = null) {
  const table = MAX_ITEM_LEVEL_BY_ASCENSION[realm === 'oblivion' ? 'oblivion' : 'regular'];
  if (ascension == null) return Math.max(...table);
  const i = Math.min(table.length, Math.max(1, Math.floor(Number(ascension)) || 1)) - 1;
  return table[i];
}

/** Warnings (not clamps) for an owned item: its level above what the character's Ascension step drops. */
export function itemWarnings(item, { realm = 'base', ascension = null } = {}) {
  const out = [];
  if (item?.itemLevel != null && ascension != null && item.itemLevel > maxItemLevel(realm, ascension)) {
    out.push({ kind: 'itemLevelAboveAscension', itemLevel: item.itemLevel, cap: maxItemLevel(realm, ascension) });
  }
  return out;
}


/**
 * Highest value a secondary can roll at an item stat level (gear.md §4 secondaryStatMaxValue, rounded
 * to the stat's decimals like calculateStatQuality's cmax). Null for a type outside the pool.
 */
export function secondaryStatMaxValue(type, statLevel) {
  const def = SECONDARY_STAT_POOL.find((s) => s.type === type);
  if (!def) return null;
  return parseFloat(secondaryStatCeiling(def, statLevel).toFixed(def.decimals));
}

/**
 * The item at Quality 100: every secondary at the highest value it can roll at the item's level, which is what
 * Quality 100 means (gear.md §5.1: only an item whose every stat is at 100). Attack, Health and the Conduit are
 * kept: Quality is computed from the secondaries alone. Null when nothing would change (no item level, no
 * secondaries, or every one already at its ceiling).
 */
export function itemAtFullQuality(item, realm = 'base') {
  if (!item || item.itemLevel == null || !item.secondaryStats?.length) return null;
  const L = itemStatLevel(item.itemLevel, realm);
  let raised = false;
  const secondaryStats = item.secondaryStats.map((s) => {
    const max = secondaryStatMaxValue(s.type, L);
    if (max == null || !(max > s.value)) return s;
    raised = true;
    return { ...s, value: max };
  });
  if (!raised) return null;
  return { ...item, secondaryStats, quality: calculateItemQuality({ secondaryStats, itemLevel: item.itemLevel, realm }) };
}

// stats.md §1.3: stored as multipliers, shown as percent
const MULTIPLIER_STATS = new Set(['ATTACK_SPEED', 'CRIT_DAMAGE', 'MINION_ATTACK_SPEED']);
export function isMultiplierStat(type) {
  return MULTIPLIER_STATS.has(type);
}

const UNKNOWN_RARITY_SECONDARY_CAP = 3; // gear.md §2 maximum

function nonNeg(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
function intIn(v, lo, hi) {
  if (v == null || v === '') return null;
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null;
}

/**
 * Conduit types an item of this rarity can carry in this realm (gear.md §7 rollConduitForRarity,
 * L677825-677900): Oblivion realm and rarity >= DARK_CONDUIT_MIN_RARITY -> DARK; otherwise ETERNAL ->
 * FLAME/EARTHEN; OBLIVION rarity -> DARK; any other rarity none. Unknown rarity (migrated) is permissive.
 */
export function conduitTypesFor(rarity, realm) {
  if (rarity == null) return [...CONDUIT.types];
  if (realm === 'oblivion' && isRarityAtLeast(rarity, OBLIVION_PRESTIGE.DARK_CONDUIT_MIN_RARITY)) return ['DARK'];
  if (rarity === 'ETERNAL') return ['FLAME', 'EARTHEN'];
  if (rarity === 'OBLIVION') return ['DARK'];
  return [];
}

/** Whether an item of this rarity may carry a Conduit in this realm. */
export function conduitAllowed(rarity, realm) {
  return conduitTypesFor(rarity, realm).length > 0;
}

/** How many secondary rows an item of this rarity can hold. */
export function secondarySlots(rarity) {
  return rarity == null ? UNKNOWN_RARITY_SECONDARY_CAP : secondaryStatCount(rarity);
}

export function emptyItem() {
  return { rarity: null, itemType: null, itemLevel: null, quality: null, primaryStats: { attack: 0, hp: 0 }, secondaryStats: [], conduit: null };
}

/**
 * Any value -> the Godstones of a set's slots, or null without any. Unknown effects and rarities are dropped, and
 * so is an Offhand that repeats the Weapon's effect (the game refuses the same one twice).
 */
export function normaliseGodstones(raw) {
  const out = {};
  for (const slot of GODSTONE_SLOTS) {
    const g = raw?.[slot];
    if (!godstoneEffect(g?.effect) || !GODSTONE_RARITIES.includes(g.rarity)) continue;
    if (Object.values(out).some((x) => x.effect === g.effect)) continue;
    out[slot] = { effect: g.effect, rarity: g.rarity };
  }
  return Object.keys(out).length ? out : null;
}

/** The Godstone effect the other of the two slots holds. Null when none. */
export function otherGodstoneEffect(equip, slot) {
  const other = GODSTONE_SLOTS.find((s) => s !== slot);
  return GODSTONE_SLOTS.includes(slot) ? equip?.godstones?.[other]?.effect ?? null : null;
}

/**
 * Any value -> a valid Item or null. `cls` gates the secondary pool (game/classes available());
 * a null class applies no class gating. Idempotent. Secondary values above the item-level ceiling are
 * clamped and illegal conduits dropped; `ascension` (Drop Check callers) caps the item level at the
 * character's own step, owned gear leaves it null (top step, see itemWarnings); both push an entry to `report` (an array) when given.
 */
export function normaliseItem(raw, { cls = null, realm = 'base', report = null, slot = null, ascension = null } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const rarity = RARITY_IDS.includes(raw.rarity) ? raw.rarity : null;
  const itemLevel = intIn(raw.itemLevel, 1, maxItemLevel(realm, ascension));
  const pool = new Set((cls ? secondaryPoolFor(cls) : SECONDARY_STAT_POOL).map((s) => s.type));
  const seen = new Set();
  const secondaryStats = [];
  for (const s of Array.isArray(raw.secondaryStats) ? raw.secondaryStats : []) {
    if (!s || !pool.has(s.type) || seen.has(s.type)) continue;
    let value = Number(s.value);
    if (!Number.isFinite(value) || value < 0) continue;
    const ceiling = secondaryStatMaxValue(s.type, itemStatLevel(itemLevel ?? maxItemLevel(realm), realm));
    if (ceiling != null && value > ceiling) {
      report?.push({ kind: 'secondaryClamped', realm, slot, type: s.type, from: value, to: ceiling });
      value = ceiling;
    }
    seen.add(s.type);
    secondaryStats.push({ type: s.type, value });
  }
  secondaryStats.length = Math.min(secondaryStats.length, secondarySlots(rarity));
  let conduit = null;
  const c = raw.conduit;
  if (c && CONDUIT.types.includes(c.type)) {
    if (!conduitTypesFor(rarity, realm).includes(c.type)) {
      report?.push({ kind: 'conduitDropped', realm, slot, rarity, type: c.type });
    } else {
      const value = Number(c.value);
      if (Number.isFinite(value) && value >= 0) conduit = { type: c.type, value };
    }
  }
  const itemType = itemTypesFor(rarity).some((t) => t.type === raw.itemType) ? raw.itemType : null;
  const forge = normaliseForge(raw.forge, { cls });
  return {
    rarity,
    itemType,
    itemLevel,
    quality: itemLevel == null ? null : calculateItemQuality({ secondaryStats, itemLevel, realm }),
    primaryStats: { attack: nonNeg(raw.primaryStats?.attack), hp: nonNeg(raw.primaryStats?.hp) },
    secondaryStats,
    conduit,
    ...(forge ? { forge } : {}),
  };
}

/**
 * The ids of the stones a set wears, each once: its sockets first, then the Rift Core's second place
 * (port of socketedStoneIds 3.0.9 L990349-990413; riftSocketOf L990271).
 */
export function socketedStoneIds(equip) {
  const ids = new Set(Object.values(equip?.enchantSlots ?? {}).filter(Boolean));
  if (equip?.riftSocket?.stone) ids.add(equip.riftSocket.stone);
  return ids;
}

export function emptyEquip(realm = 'base') {
  const items = {};
  for (const slot of slotsForRealm(realm)) items[slot] = null;
  const enchantSlots = {};
  for (const slot of slotsForRealm(realm)) enchantSlots[slot] = null;
  return { items, enchantSlots };
}

function normaliseEquip(raw, realm, cls, report) {
  const out = emptyEquip(realm);
  for (const slot of Object.keys(out.items)) out.items[slot] = normaliseItem(raw?.items?.[slot], { cls, realm, report, slot });
  for (const slot of Object.keys(out.enchantSlots)) {
    const id = raw?.enchantSlots?.[slot];
    out.enchantSlots[slot] = typeof id === 'string' && id ? id : null;
  }
  const godstones = normaliseGodstones(raw?.godstones);
  if (godstones) out.godstones = godstones;
  const forge = normaliseSlotForge(raw?.forge, slotsForRealm(realm), cls);
  if (forge) out.forge = forge;
  if (realm === 'oblivion' && raw?.riftSocket && typeof raw.riftSocket === 'object') {
    const { stone } = raw.riftSocket;
    out.riftSocket = { stone: typeof stone === 'string' && stone ? stone : null };
  }
  return out;
}

export function defaultEquipment() {
  return { equipment: { set1: emptyEquip('base'), set2: emptyEquip('base'), oblivion: emptyEquip('oblivion') } };
}

export function normaliseEquipment(rawCharacter, ctx) {
  const raw = rawCharacter?.equipment;
  const equipment = {};
  for (const { key, realm } of EQUIP_SETS) equipment[key] = normaliseEquip(raw?.[key], realm, ctx?.class ?? null, ctx?.report ?? null);
  return { equipment };
}

// v1 OffensiveStats key -> SecondaryStatType (the v1 STAT_FIELDS). v1 holds percent points
// for every pct key, so the three multiplier stats are divided by 100 on the way in.
// pvp_attack / pvp_defense were never gear stats and attack / health become primaryStats.
export const V1_STAT_TO_SECONDARY = {
  attack_pct: 'ATTACK_PERCENT',
  health_pct: 'HEALTH_PERCENT',
  speed: 'ATTACK_SPEED',
  crit: 'CRIT_CHANCE',
  crit_mult: 'CRIT_DAMAGE',
  double_hit: 'DOUBLE_HIT',
  spell_damage: 'SPELL_DAMAGE',
  lifesteal: 'LIFESTEAL',
  hp_regen: 'HP_REGEN',
  miss_chance: 'MISS_CHANCE',
  blind_chance: 'BLIND_CHANCE',
  paralyze_chance: 'PARALYZE_CHANCE',
  dmg_reduction: 'DAMAGE_REDUCTION',
  spell_resist: 'SPELL_RESIST',
  block_chance: 'BLOCK_CHANCE',
  penetration: 'PENETRATION',
};
const V1_SLOT = Object.fromEntries(
  ['Head', 'Shoulders', 'Chest', 'Leggings', 'Boots', 'Weapon', 'Offhand', 'Ring', 'Trinket'].map((n) => [n, n.toUpperCase()]),
);

function itemFromV1(gear) {
  if (!gear || typeof gear !== 'object') return null;
  const secondaryStats = [];
  for (const [k, type] of Object.entries(V1_STAT_TO_SECONDARY)) {
    const v = Number(gear[k]);
    if (Number.isFinite(v) && v > 0) secondaryStats.push({ type, value: isMultiplierStat(type) ? v / 100 : v });
  }
  const attack = nonNeg(gear.attack);
  const hp = nonNeg(gear.health);
  if (!secondaryStats.length && !attack && !hp) return null;
  return { rarity: null, itemType: null, itemLevel: null, quality: null, primaryStats: { attack, hp }, secondaryStats, conduit: null };
}

export function migrateEquipmentFromV1(v1Character) {
  const value = defaultEquipment();
  const loadouts = Array.isArray(v1Character?.loadouts) ? v1Character.loadouts : [];
  ['set1', 'set2'].forEach((key, i) => {
    const l = loadouts[i];
    if (!l) return;
    for (const [v1Slot, slot] of Object.entries(V1_SLOT)) {
      value.equipment[key].items[slot] = itemFromV1(l.gear?.[v1Slot]);
      const stoneId = l.socketedStones?.[v1Slot];
      if (typeof stoneId === 'string' && stoneId) value.equipment[key].enchantSlots[slot] = stoneId;
    }
  });
  return { value, idMap: {} };
}

/** Sockets must point at a stone in the set's own pool, and one stone fills one place per set (the Rift Core's second place gives way). */
export function reconcileEquipment(character) {
  const eq = character?.equipment;
  if (!eq) return;
  for (const { key } of EQUIP_SETS) {
    const set = eq[key];
    if (!set) continue;
    const stones = (key === 'oblivion' ? character.oblivionEnchantStones : character.enchantStones) ?? [];
    const pool = new Set(stones.map((s) => s.id));
    const used = new Set();
    for (const slot of Object.keys(set.enchantSlots)) {
      const id = set.enchantSlots[slot];
      if (id == null) continue;
      if (!pool.has(id) || used.has(id)) set.enchantSlots[slot] = null;
      else used.add(id);
    }
    const rift = set.riftSocket;
    if (rift?.stone && (!pool.has(rift.stone) || used.has(rift.stone))) rift.stone = null;
  }
}
