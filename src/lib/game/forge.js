// L1 catalogue: the Forge's gems, seals and enhancement kits. Lookups only.
// Source: Game/forge.md §3 (client 3.0.4); data/professions.json `forge`.
import professionsJson from '../../data/game/professions.json';

const { forge } = professionsJson;

/** Rarities of a gem and of a temporary seal or kit, lowest first. */
export const FORGE_RARITIES = forge.rarities;
/** Rarities of a permanent seal or kit. */
export const PERMANENT_FORGE_RARITIES = forge.permanentRarities;
/** How many gems and seals with one stat the game lets into a gear set. */
export const FORGE_STAT_STACK_LIMIT = forge.statStackLimit;
/** Kit positions: `p<n>` boosts the item's secondary n + 1. */
export const KIT_POSITIONS = Object.freeze(Array.from({ length: forge.kitPositions }, (_, i) => `p${i}`));

const familyByStat = (families) => new Map(Object.entries(families).flatMap(([id, stats]) => stats.map((s) => [s, id])));
const gemFamilyOf = familyByStat(forge.gemFamilies);
const sealFamilyOf = familyByStat(forge.sealFamilies);

/** Every stat a gem can carry, family by family; a seal carries the same ones. */
export const FORGE_STATS = Object.freeze([...gemFamilyOf.keys()]);
/** 'ruby' ... 'opal': the gem whose first stat this is (each stat belongs to one), or null. */
export const gemFamily = (stat) => gemFamilyOf.get(stat) ?? null;
/** 'war' | 'guardian' | 'vital' | 'arcane': the seal that carries this stat, or null. */
export const sealFamily = (stat) => sealFamilyOf.get(stat) ?? null;

const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
/** "Ruby" for a gem's first stat. */
export const gemName = (stat) => (gemFamily(stat) ? titleCase(gemFamily(stat)) : '');
/** "War Seal of Might" for a seal's stat. */
export const sealName = (stat) => (sealFamily(stat) ? `${titleCase(sealFamily(stat))} Seal of ${forge.sealSuffix[stat]}` : '');

// port of forgeStatValue 3.0.4 L1219492
/** What a gem or seal adds for one stat; `second` is the Epic gem's second stat, one value at every rarity. */
export const forgeStatValue = (stat, rarity, second = false) => forge.values[stat]?.[second ? 'second' : rarity] ?? 0;

/** Whether a kit can boost this secondary. */
export const isKitStat = (stat) => !forge.kitBlockedStats.includes(stat) && stat in forge.kitValues;
// port of kitStatValue 3.0.4 L1219654
/** The flat value a kit adds to a secondary; 0 when it cannot be boosted. */
export const kitStatValue = (stat, rarity) => (isKitStat(stat) ? forge.kitValues[stat][rarity] ?? 0 : 0);

/** `count` stats a gem of this rarity carries. */
export const gemStatCount = (rarity) => (rarity === 'EPIC' ? 2 : 1);

// 'defId:RARITY:stat1-stat2:GROUP', 'x' for a missing part (parseStashKey 3.0.4 L1222102)
function parseKey(key) {
  if (typeof key !== 'string') return null;
  const [defId, rarity, stats] = key.split(':');
  return { defId, rarity, stats: !stats || stats === 'x' ? [] : stats.split('-') };
}

/** The gem a stash key names ('gem_ruby:EPIC:ATTACK_PERCENT-CRIT_CHANCE'), or null. Validated by model/forge.js. */
export function gemOfKey(key) {
  const k = parseKey(key);
  return k?.defId.startsWith('gem_') ? { rarity: k.rarity, stats: k.stats } : null;
}
/** The seal a stash key names ('seal_war_perm:RARE:ATTACK_PERCENT:WEAPON'), or null. */
export function sealOfKey(key) {
  const k = parseKey(key);
  return k?.defId.startsWith('seal_') ? { rarity: k.rarity, stat: k.stats[0] } : null;
}
/** The rarity of the kit a stash key names ('enhancement_kit_temp:RARE:x:ARMOR'), or null. */
export function kitOfKey(key) {
  const k = parseKey(key);
  return k?.defId.startsWith('enhancement_kit_') ? k.rarity : null;
}
