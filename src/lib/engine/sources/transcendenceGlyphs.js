// Transcendence glyph sockets: which node stats a board's glyphs boost, and by how much.
// Port of the client's glyph rule module (3.0.6 module 4767, L1322565-1323409). Pure and synchronous:
// the caller passes the class board, as for sources/transcendence.js.
// Rules: docs/Reference/Game/transcendence.md §8. A socketed glyph is { family, rarity, stats } here;
// the game stores { key, stats } with key = '<defId>:<RARITY>' (model/gameProfile.js maps it).
import {
  TRANSCENDENCE_GLYPH_RANGE, TRANSCENDENCE_GLYPH_STRENGTH_PCT, transcendenceGlyphFamily,
} from '../../game/transcendence.js';

const CORE_NODE_ID = 'core';

/** @typedef {{family: string, rarity: string, stats: string[]}} SocketGlyph */

const graphs = new WeakMap();

/** byId, orthogonal links and socket ids of a board, built once per board object (doc §2). */
function graphOf(board) {
  let g = graphs.get(board);
  if (g) return g;
  const byId = new Map(board.nodes.map((n) => [n.id, n]));
  const byCell = new Map(board.nodes.map((n) => [`${n.col},${n.row}`, n.id]));
  const neighbors = new Map();
  for (const n of board.nodes) {
    const near = [];
    for (const [dc, dr] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const other = byCell.get(`${n.col + dc},${n.row + dr}`);
      if (other) near.push(other);
    }
    neighbors.set(n.id, near);
  }
  g = { byId, neighbors, sockets: new Set(board.nodes.filter((n) => n.kind === 'socket').map((n) => n.id)), range: new Map() };
  graphs.set(board, g);
  return g;
}

/** Socket ids of a board, in board order. */
export const socketIds = (board) => (board ? [...graphOf(board).sockets] : []);

// port of nodesInGlyphRange L1322572-1322695
/** Ids within `range` links of a socket (the socket itself excluded), nearest first. Links run through any cell. */
export function nodesInGlyphRange(board, socketId, range = TRANSCENDENCE_GLYPH_RANGE) {
  const g = graphOf(board);
  const cacheKey = `${socketId}|${range}`;
  const hit = g.range.get(cacheKey);
  if (hit) return hit;
  const dist = new Map([[socketId, 0]]);
  const queue = [socketId];
  const out = [];
  while (queue.length) {
    const cur = queue.shift();
    const d = dist.get(cur) ?? 0;
    if (d >= range) continue;
    for (const n of g.neighbors.get(cur) ?? []) {
      if (dist.has(n)) continue;
      dist.set(n, d + 1);
      out.push(n);
      queue.push(n);
    }
  }
  g.range.set(cacheKey, out);
  return out;
}

// port of isSocketUsable L1322697-1322739
/** A socket works once a linked neighbour is the core or allocated. */
export function isSocketUsable(board, socketId, allocated) {
  const g = graphOf(board);
  if (!g.sockets.has(socketId)) return false;
  return (g.neighbors.get(socketId) ?? []).some((n) => n === CORE_NODE_ID || allocated.has(n));
}

// port of isGlyphEligibleStat L1322741-1322776
/** Common and uncommon nodes only, never a Dominion node or the Dominion stat, and only a positive value. */
export function isGlyphEligibleStat(node, stat) {
  if (node.kind !== 'minor' && node.kind !== 'notable') return false;
  if (node.special != null) return false;
  if (stat.stat === 'dominionFlat') return false;
  return stat.value > 0;
}

// port of eligibleGlyphStats L1322778-1322875
/** Stat keys a glyph in this socket may pick: every eligible stat in range, allocated or not. */
export function eligibleGlyphStats(board, socketId, range = TRANSCENDENCE_GLYPH_RANGE) {
  const g = graphOf(board);
  const out = [];
  for (const id of nodesInGlyphRange(board, socketId, range)) {
    const node = g.byId.get(id);
    if (!node) continue;
    for (const s of node.stats) if (isGlyphEligibleStat(node, s) && !out.includes(s.stat)) out.push(s.stat);
  }
  return out;
}

// port of glyphInfo L1322877-1322918
/** { family, rarity, strength } of a socketed glyph, or null when its family or rarity is unknown. */
export function glyphInfo(glyph) {
  const family = transcendenceGlyphFamily(glyph?.family);
  const pct = TRANSCENDENCE_GLYPH_STRENGTH_PCT[glyph?.rarity];
  if (!family || typeof pct !== 'number') return null;
  return { family: family.family, rarity: glyph.rarity, strength: pct / 100 };
}

// port of isValidGlyphChoice L1322920-1322961
/** The family's exact number of picks, no repeats, all from the socket's eligible stats. */
export function isValidGlyphChoice(family, stats, eligible) {
  if (stats.length !== transcendenceGlyphFamily(family)?.picks) return false;
  if (new Set(stats).size !== stats.length) return false;
  return stats.every((s) => eligible.includes(s));
}

// port of resolveGlyphWinners L1322963-1323223
/**
 * The glyph that boosts each allocated node stat: Map 'nodeId|stat' -> { socketId, info }. A glyph counts
 * when its socket is usable and its picks are valid; where two reach the same node stat the stronger one
 * wins (the first on a tie), so glyphs never stack.
 * @param {Set<string>} allocated
 * @param {Record<string, SocketGlyph>|null|undefined} glyphs
 */
export function resolveGlyphWinners(allocated, glyphs, board) {
  const winners = new Map();
  if (!glyphs || !board) return winners;
  const g = graphOf(board);
  for (const [socketId, glyph] of Object.entries(glyphs)) {
    if (!glyph || !Array.isArray(glyph.stats)) continue;
    if (!isSocketUsable(board, socketId, allocated)) continue;
    const info = glyphInfo(glyph);
    if (!info) continue;
    if (!isValidGlyphChoice(info.family, glyph.stats, eligibleGlyphStats(board, socketId))) continue;
    const picked = new Set(glyph.stats);
    for (const id of nodesInGlyphRange(board, socketId)) {
      if (!allocated.has(id)) continue;
      const node = g.byId.get(id);
      if (!node) continue;
      for (const s of node.stats) {
        if (!isGlyphEligibleStat(node, s)) continue;
        if (info.family !== 'nexus' && !picked.has(s.stat)) continue;
        const key = `${id}|${s.stat}`;
        if ((winners.get(key)?.info.strength ?? 0) < info.strength) winners.set(key, { socketId, info });
      }
    }
  }
  return winners;
}

// port of resolveGlyphEffects L1323270-1323341
/** Map 'nodeId|stat' -> boost fraction (0.1 to 0.25). */
export function resolveGlyphEffects(allocated, glyphs, board) {
  const out = new Map();
  for (const [key, w] of resolveGlyphWinners(allocated, glyphs, board)) out.set(key, w.info.strength);
  return out;
}
