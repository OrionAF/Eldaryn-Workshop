// L1 catalogue: what Professions adds to a fight, Godstones and the mythic mount glyph. Lookups only.
// Sources: Game/forge.md §4.2, Game/mounts-glyphs.md §11; data/professions.json (client 3.0.2).
import professionsJson from '../../data/game/professions.json';

const { godstone, mythicGlyph } = professionsJson;

/** Rarities a Godstone can have, lowest first. */
export const GODSTONE_RARITIES = godstone.rarities;
/** The slots a Godstone can be baked into. */
export const GODSTONE_SLOTS = Object.freeze(['WEAPON', 'OFFHAND']);
/** The 11 effects the client has switched on (the 7 plain stat effects are off). */
export const GODSTONE_EFFECTS = godstone.enabled ? godstone.effects.filter((e) => e.enabled) : [];

const godstoneById = new Map(GODSTONE_EFFECTS.map((e) => [e.id, e]));

/** An enabled Godstone effect by id, or null. */
export const godstoneEffect = (id) => godstoneById.get(id) ?? null;

/**
 * The Godstone a server stash key names ('godstone_weapon:RARE:flurry', then an optional group), or null for
 * another product, a sealed stone, or an effect or rarity the catalogue does not have (parseStashKey and
 * resolveGodstone, 3.0.2 L1216486-1216560, L1247504-1247546).
 * @returns {{effect: string, rarity: string}|null}
 */
export function godstoneOfKey(key) {
  if (typeof key !== 'string') return null;
  const [defId, rarity, effect] = key.split(':');
  if (defId !== 'godstone_weapon' && defId !== 'godstone_offhand') return null;
  return godstoneEffect(effect) && GODSTONE_RARITIES.includes(rarity) ? { effect, rarity } : null;
}

const atRarity = (v, rarity) => (v != null && typeof v === 'object' ? v[rarity] : v);

/**
 * The Godstones behind a stat block's resolved procs (a server sheet names the effect and its numbers, not the
 * rarity): the rarity whose value and chance match, else none.
 * @param {{godstoneStrike?: Object[], godstoneGuard?: Object[], godstoneSpell?: Object[]}|null|undefined} stats
 * @returns {Array<{effect: string, rarity: string}>}
 */
export function godstonesOfStats(stats) {
  const procs = ['godstoneStrike', 'godstoneGuard', 'godstoneSpell'].flatMap((f) => (Array.isArray(stats?.[f]) ? stats[f] : []));
  return procs.flatMap((p) => {
    const e = godstoneEffect(p?.id);
    if (!e) return [];
    const value = p.attackPct ?? p.value;
    const rarity = GODSTONE_RARITIES.find((r) => atRarity(e.value, r) === value && (e.chancePct === undefined || atRarity(e.chancePct, r) === p.chance));
    return rarity ? [{ effect: e.id, rarity }] : [];
  });
}

/** The names of the fight effects a log row is tagged with (`godstone`, `mythicGlyph`), in that order. */
export const fightEffectNames = (ev) =>
  [godstoneEffect(ev?.godstone)?.name, propertyById.get(ev?.mythicGlyph)?.name].filter(Boolean);

/** The crafted mythic mount glyph type ('g-artificer'). */
export const MYTHIC_GLYPH_TYPE = mythicGlyph.glyphType;
/** Its rarities, lowest first. */
export const MYTHIC_GLYPH_RARITIES = mythicGlyph.rarities;
/** Stats it may carry as a secondary (SecondaryStatType names). */
export const MYTHIC_GLYPH_STATS = mythicGlyph.secondaryStats;
/** Its 14 properties. */
export const MYTHIC_GLYPH_PROPERTIES = mythicGlyph.enabled ? mythicGlyph.properties : [];

const propertyById = new Map(MYTHIC_GLYPH_PROPERTIES.map((p) => [p.id, p]));

/** A mythic glyph property by id, or null. */
export const mythicGlyphProperty = (id) => propertyById.get(id) ?? null;

/** The glyph behind a stat block's resolved `mythicGlyph` proc, its rarity read from the value; null without one. */
export function mythicGlyphOfStats(stats) {
  const p = mythicGlyphProperty(stats?.mythicGlyph?.id);
  const rarity = p ? MYTHIC_GLYPH_RARITIES.find((r) => p.value[r] === stats.mythicGlyph.value) : undefined;
  return rarity ? { property: p.id, rarity } : null;
}

// port of mythicGlyphPoolForClass 3.0.2 L1142306-1142333
/** The properties a class can roll. */
export const mythicGlyphPoolForClass = (playerClass) => MYTHIC_GLYPH_PROPERTIES.filter((p) => p.classes.includes(playerClass));
