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

// port of mythicGlyphPoolForClass 3.0.2 L1142306-1142333
/** The properties a class can roll. */
export const mythicGlyphPoolForClass = (playerClass) => MYTHIC_GLYPH_PROPERTIES.filter((p) => p.classes.includes(playerClass));
