// model/transcendence.js (B7). Persisted character field: transcendence. Shape: rebuild-plan §3.
//   transcendence: { presets: [{id, name, allocatedNodeIds: string[], glyphs}] (1..4, 'default' first), activePresetId,
//     ichorEarned: number|null }   (the game's `mythicIchorEarned`: total Mythic Ichor capacity; null = not known)
//   glyphs: { [socketId]: { family: 'focus'|'harmony'|'nexus', rarity: 'COMMON'..'EPIC', stats: string[] } }, the
//     glyph in each socket of that board (data-model.md "Transcendence glyphs"; rules transcendence.md §8).
// Game rules: docs/Reference/Game/transcendence.md §7-§9. Allocations are validated against the class
// board's geometry, which is identical for every board of a class, so a spec swap never loses nodes
// (doc §4: ids missing from the new board simply contribute nothing).
import { boardKeyFor, sanitiseAllocation, nodeIdAt } from '../transcendence.js';
import {
  TRANSCENDENCE_CONSTANTS, TRANSCENDENCE_BOARD_KEYS, TRANSCENDENCE_GLYPH_RARITIES, transcendenceBoard, transcendenceGlyphFamily,
} from '../game/transcendence.js';
import { eligibleGlyphStats, socketIds } from '../engine/sources/transcendenceGlyphs.js';

export const MAX_TRANSCENDENCE_PRESETS = TRANSCENDENCE_CONSTANTS.presetMaxSlots;
export const TRANSCENDENCE_NAME_MAX = TRANSCENDENCE_CONSTANTS.presetNameMax;
export const DEFAULT_TRANSCENDENCE_ID = 'default';

export function defaultTranscendence() {
  return { transcendence: { presets: [{ id: 'default', name: 'Default', allocatedNodeIds: [], glyphs: {} }], activePresetId: 'default', ichorEarned: null } };
}

/** Stats a glyph in this socket may pick on any board of the class (Mystic has two): the model keeps a pick valid on either. */
function pickableStats(cls, socketId) {
  const out = new Set();
  for (const key of TRANSCENDENCE_BOARD_KEYS) {
    if (key.split('/')[0] !== cls) continue;
    for (const stat of eligibleGlyphStats(transcendenceBoard(key), socketId)) out.add(stat);
  }
  return out;
}

/**
 * One socketed glyph, cleaned: a known family and rarity, and at most the family's number of picks, each a
 * stat in the socket's reach. Fewer picks than the family needs is kept (the glyph then does nothing, as in
 * the game, until the picks are complete). Null when it is not a glyph.
 */
export function cleanSocketGlyph(raw, cls, socketId) {
  if (!raw || typeof raw !== 'object') return null;
  const family = transcendenceGlyphFamily(raw.family);
  if (!family || !TRANSCENDENCE_GLYPH_RARITIES.includes(raw.rarity)) return null;
  const allowed = pickableStats(cls, socketId);
  const stats = [];
  for (const s of Array.isArray(raw.stats) ? raw.stats : []) {
    if (stats.length < family.picks && allowed.has(s) && !stats.includes(s)) stats.push(s);
  }
  return { family: family.family, rarity: raw.rarity, stats };
}

/** A board's glyphs by socket id, in board order; entries on unknown sockets or that are not glyphs are dropped. */
export function cleanBoardGlyphs(raw, cls) {
  const out = {};
  const boardKey = boardKeyFor(cls, null);
  if (!boardKey || !raw || typeof raw !== 'object') return out;
  for (const socketId of socketIds(transcendenceBoard(boardKey))) {
    const glyph = cleanSocketGlyph(raw[socketId], cls, socketId);
    if (glyph) out[socketId] = glyph;
  }
  return out;
}

/** Earned Mythic Ichor as the game reports it (transcendence.md §1): a whole number from 0, else null. */
export const cleanIchorEarned = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/** Trimmed, length-capped preset name; falls back when empty. */
export function cleanPresetName(raw, fallback) {
  const s = typeof raw === 'string' ? raw.trim().slice(0, TRANSCENDENCE_NAME_MAX) : '';
  return s || fallback;
}

export function normaliseTranscendence(rawCharacter, ctx) {
  const raw = rawCharacter?.transcendence;
  const cls = ctx?.class ?? rawCharacter?.class ?? null;
  const boardKey = boardKeyFor(cls, null);
  const seen = new Set();
  const presets = [];
  for (const p of Array.isArray(raw?.presets) ? raw.presets : []) {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    presets.push({
      id: p.id,
      name: cleanPresetName(p.name, p.id === DEFAULT_TRANSCENDENCE_ID ? 'Default' : `Preset ${presets.length + 1}`),
      allocatedNodeIds: boardKey ? sanitiseAllocation(boardKey, p.allocatedNodeIds) : [],
      glyphs: cleanBoardGlyphs(p.glyphs, cls),
    });
  }
  let def = presets.find((p) => p.id === DEFAULT_TRANSCENDENCE_ID);
  if (!def) def = { id: DEFAULT_TRANSCENDENCE_ID, name: 'Default', allocatedNodeIds: [], glyphs: {} };
  const ordered = [def, ...presets.filter((p) => p !== def)].slice(0, MAX_TRANSCENDENCE_PRESETS);
  const wanted = raw?.activePresetId;
  const activePresetId = ordered.some((p) => p.id === wanted) ? wanted : DEFAULT_TRANSCENDENCE_ID;
  return { transcendence: { presets: ordered, activePresetId, ichorEarned: cleanIchorEarned(raw?.ichorEarned) } };
}

/**
 * v1 `transcendence.unlockedPositions` ("col:row", 1-indexed, start 14:25) -> default preset ids.
 * v1 row r is v2 row r-26 and v1 col c is v2 col c-14 (v1 has no core cell; its start 14:25 is v2
 * `n_0,-1`). Positions with no v2 cell are dropped; normalise then gates by class and connectivity.
 * idMap['*'] = 'default' so every migrated build preset links to the default board.
 */
export function migrateTranscendenceFromV1(v1Character) {
  const out = defaultTranscendence();
  const positions = v1Character?.transcendence?.unlockedPositions;
  const ids = [];
  for (const pos of Array.isArray(positions) ? positions : []) {
    const m = typeof pos === 'string' ? /^(\d+):(\d+)$/.exec(pos) : null;
    if (!m) continue;
    const id = nodeIdAt('WARRIOR', Number(m[1]) - 14, Number(m[2]) - 26);
    if (id && id !== 'core' && !ids.includes(id)) ids.push(id);
  }
  out.transcendence.presets[0].allocatedNodeIds = ids;
  return { value: out, idMap: { '*': DEFAULT_TRANSCENDENCE_ID } };
}

/** Build-preset links are repaired in reconcilePresets; here only the active id. */
export function reconcileTranscendence(character) {
  const t = character.transcendence;
  if (!t) return;
  if (!t.presets.some((p) => p.id === t.activePresetId)) t.activePresetId = DEFAULT_TRANSCENDENCE_ID;
}
