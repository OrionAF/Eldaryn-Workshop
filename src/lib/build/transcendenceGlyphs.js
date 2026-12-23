// What a board's glyphs do, for display: each socket's state, reach and gain, and which nodes are boosted.
// The rules are the engine's (engine/sources/transcendenceGlyphs.js, transcendence.md §8); nothing here decides a stat.
import {
  nodesInGlyphRange, isSocketUsable, eligibleGlyphStats, glyphInfo, isValidGlyphChoice, isGlyphEligibleStat,
  resolveGlyphWinners, socketIds,
} from '../engine/sources/transcendenceGlyphs.js';
import { calculateTranscendenceBonuses } from '../engine/sources/transcendence.js';
import {
  TRANSCENDENCE_GLYPH_RANGE, TRANSCENDENCE_GLYPH_STRENGTH_PCT, transcendenceGlyphFamily,
} from '../game/transcendence.js';

export const GLYPH_RANGE = TRANSCENDENCE_GLYPH_RANGE;

const title = (s) => s[0] + s.slice(1).toLowerCase();

/** "Focus Glyph (Rare, +20%)", or the bare family name for an unknown rarity. */
export function glyphLabel(glyph) {
  const name = transcendenceGlyphFamily(glyph?.family)?.name ?? 'Glyph';
  const pct = TRANSCENDENCE_GLYPH_STRENGTH_PCT[glyph?.rarity];
  return pct == null ? name : `${name} (${title(glyph.rarity)}, +${pct}%)`;
}

/** Rarity name as format.js rarityClass takes it ('RARE' -> 'Rare'). */
export const glyphRarityName = (rarity) => (typeof rarity === 'string' && rarity ? title(rarity) : '');

/**
 * The state of one socket:
 *   'locked'  empty, no allocated neighbour        'empty'   empty, ready for a glyph
 *   'awake'   the glyph works                      'no-neighbour' | 'picks' | 'unknown'   the glyph sleeps
 */
function stateOf(glyph, info, usable, complete) {
  if (!glyph) return usable ? 'empty' : 'locked';
  if (!info) return 'unknown';
  if (!usable) return 'no-neighbour';
  return complete ? 'awake' : 'picks';
}

export const SOCKET_STATE_TEXT = {
  locked: 'Locked: allocate a node next to this socket',
  empty: 'Empty socket',
  awake: 'Active',
  'no-neighbour': 'Sleeping: allocate a node next to this socket to wake it',
  picks: 'Sleeping: pick the stats it should empower',
  unknown: 'Sleeping: this glyph is not known',
};

/** Whether a socket state is a glyph that does nothing. */
export const isSleeping = (state) => state === 'no-neighbour' || state === 'picks' || state === 'unknown';

/**
 * @returns {{
 *   sockets: {socketId: string, node: object, glyph: object|null, state: string, reach: string[], allocatedInReach: number,
 *     eligible: string[], picksNeeded: number, gain: Record<string, number>, won: number, covered: number}[],
 *   bySocket: Map<string, object>,
 *   boosts: Map<string, {stat: string, strength: number, socketId: string}[]>,   // by node id
 * }}
 * `won` counts the allocated nodes the glyph empowers; `covered` the ones a stronger glyph takes from it.
 */
export function boardGlyphView(board, allocatedIds, glyphs) {
  const empty = { sockets: [], bySocket: new Map(), boosts: new Map() };
  if (!board) return empty;
  const allocated = new Set(allocatedIds ?? []);
  const byId = new Map(board.nodes.map((n) => [n.id, n]));
  const winners = resolveGlyphWinners(allocated, glyphs, board);
  const boosts = new Map();
  for (const [key, w] of winners) {
    const cut = key.lastIndexOf('|');
    const nodeId = key.slice(0, cut);
    if (!boosts.has(nodeId)) boosts.set(nodeId, []);
    boosts.get(nodeId).push({ stat: key.slice(cut + 1), strength: w.info.strength, socketId: w.socketId });
  }
  // Numbered for the reader from the core outwards, left to right: the page calls them Socket 1 to 7.
  const ordered = socketIds(board).sort((a, b) => byId.get(b).row - byId.get(a).row || byId.get(a).col - byId.get(b).col);
  const sockets = ordered.map((socketId) => {
    const glyph = glyphs?.[socketId] ?? null;
    const reach = nodesInGlyphRange(board, socketId);
    const eligible = eligibleGlyphStats(board, socketId);
    const info = glyph ? glyphInfo(glyph) : null;
    const usable = isSocketUsable(board, socketId, allocated);
    const complete = !!info && Array.isArray(glyph.stats) && isValidGlyphChoice(info.family, glyph.stats, eligible);
    const state = stateOf(glyph, info, usable, complete);
    const gain = {};
    const wonNodes = new Set();
    const coveredNodes = new Set();
    if (state === 'awake') {
      const picked = new Set(glyph.stats);
      for (const id of reach) {
        const node = byId.get(id);
        if (!node || !allocated.has(id)) continue;
        for (const s of node.stats) {
          if (!isGlyphEligibleStat(node, s) || (info.family !== 'nexus' && !picked.has(s.stat))) continue;
          if (winners.get(`${id}|${s.stat}`)?.socketId === socketId) {
            gain[s.stat] = (gain[s.stat] ?? 0) + s.value * info.strength;
            wonNodes.add(id);
          } else coveredNodes.add(id);
        }
      }
    }
    return {
      socketId, node: byId.get(socketId), glyph, state, reach, eligible,
      allocatedInReach: reach.filter((id) => allocated.has(id)).length,
      picksNeeded: info ? transcendenceGlyphFamily(info.family).picks : 0,
      gain, won: wonNodes.size, covered: [...coveredNodes].filter((id) => !wonNodes.has(id)).length,
    };
  });
  return { sockets, bySocket: new Map(sockets.map((s) => [s.socketId, s])), boosts };
}

/**
 * What each stat a glyph could pick would add in this socket at a boost fraction, ignoring other glyphs:
 * stat -> sum of the allocated in-reach node values * strength. Stats with nothing allocated give 0.
 */
export function socketStatPreview(board, socketId, allocatedIds, strength) {
  const allocated = new Set(allocatedIds ?? []);
  const byId = new Map(board.nodes.map((n) => [n.id, n]));
  const out = Object.fromEntries(eligibleGlyphStats(board, socketId).map((s) => [s, 0]));
  for (const id of nodesInGlyphRange(board, socketId)) {
    const node = byId.get(id);
    if (!node || !allocated.has(id)) continue;
    for (const s of node.stats) if (isGlyphEligibleStat(node, s)) out[s.stat] += s.value * strength;
  }
  return out;
}

/** The board's non-zero bonuses with its glyphs applied, as { stat: value }. */
export function boardBonuses(board, allocatedIds, glyphs) {
  const all = calculateTranscendenceBonuses(allocatedIds ?? [], board, glyphs ?? null);
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== 0));
}
