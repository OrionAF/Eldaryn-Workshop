// L1 catalogue: transcendence boards, tiers, cost brackets and socket positions. Lookups only.
// Imported statically and read synchronously by the stat pipeline and the build layer (rebuild-plan §8 Size).
// Sources: Game/transcendence.md; data/transcendence.json (2.9.8 module L1257979-1261700).
import transcendenceJson from '../../data/game/transcendence.json';

export const TRANSCENDENCE_CONSTANTS = transcendenceJson.constants;
export const TRANSCENDENCE_TIERS = transcendenceJson.tiers;
export const TRANSCENDENCE_COST_BRACKETS = transcendenceJson.costBrackets;
export const TRANSCENDENCE_ALLOC_TIERS = transcendenceJson.allocTiers;
export const TRANSCENDENCE_SOCKET_POSITIONS = transcendenceJson.socketPositions;
export const TRANSCENDENCE_MINOR_STAT_POOLS = transcendenceJson.minorStatPools;
export const TRANSCENDENCE_NOTABLE_BASE = transcendenceJson.notableBase;
export const TRANSCENDENCE_NOTABLE_OVERRIDES = transcendenceJson.notableOverrides;
export const TRANSCENDENCE_SIGIL_BASE = transcendenceJson.sigilBase;
export const TRANSCENDENCE_SIGIL_OVERRIDES = transcendenceJson.sigilOverrides;
/** Necromancer Dominion cells and value (transcendence.md §5). */
export const TRANSCENDENCE_NECRO_DOMINION = transcendenceJson.necroDominion;

/** Glyph sockets (transcendence.md §8): reach in links, boost percent by rarity, and the three glyph families. */
export const TRANSCENDENCE_GLYPH_RANGE = transcendenceJson.constants.glyphRangeEdges;
export const TRANSCENDENCE_GLYPH_STRENGTH_PCT = transcendenceJson.constants.glyphStrengthPct;
export const TRANSCENDENCE_GLYPH_RARITIES = Object.keys(TRANSCENDENCE_GLYPH_STRENGTH_PCT);
export const TRANSCENDENCE_GLYPH_FAMILIES = transcendenceJson.constants.glyphFamilies;
/** { family, defId, name, picks } for a family key, or null. */
export const transcendenceGlyphFamily = (family) => TRANSCENDENCE_GLYPH_FAMILIES.find((f) => f.family === family) ?? null;

/** The five boards, keyed 'CLASS' or 'CLASS/FLAVOR' (only Mystic's specs split: boardFlavor 2.9.8 L1258167). */
export const TRANSCENDENCE_BOARDS = transcendenceJson.boards;
export const TRANSCENDENCE_BOARD_KEYS = Object.keys(TRANSCENDENCE_BOARDS);

const BOARD_KEY_BY_SPEC = {
  WARRIOR_TANK: 'WARRIOR',
  WARRIOR_DPS: 'WARRIOR',
  SENTINEL_MARKSMANSHIP: 'SENTINEL',
  SENTINEL_DISRUPTION: 'SENTINEL',
  MYSTIC_MAGE: 'MYSTIC/MAGE',
  MYSTIC_DRUID: 'MYSTIC/DRUID',
  NECROMANCER_DEATHLORD: 'NECROMANCER',
  NECROMANCER_DOOMWEAVER: 'NECROMANCER',
};

/** Board key for a spec key (see classes.js SPECS), or null. */
export const transcendenceBoardKeyForSpec = (specKey) => BOARD_KEY_BY_SPEC[specKey] ?? null;

/** Board object ({ flavor, nodeCount, nodes }) for a board key, or null. */
export const transcendenceBoard = (boardKey) => TRANSCENDENCE_BOARDS[boardKey] ?? null;

/** Board for a spec key, or null. */
export function transcendenceBoardForSpec(specKey) {
  const key = transcendenceBoardKeyForSpec(specKey);
  return key ? transcendenceBoard(key) : null;
}
