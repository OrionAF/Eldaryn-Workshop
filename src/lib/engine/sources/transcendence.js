// Transcendence source (a9). Pure and synchronous: the caller passes the class board
// (game/transcendence.js transcendenceBoardForSpec); this module never imports the catalogue.
// See docs/Reference/Game/transcendence.md §8.
import { zeroBonuses } from './talents.js';
import { resolveGlyphEffects } from './transcendenceGlyphs.js';

const CORE_NODE_ID = 'core';

// port of calculateTranscendenceBonuses 3.0.6 L1318712-1318921 (module 4765)
/**
 * @param {string[]} allocatedNodeIds
 * @param {{nodes: {id: string, stats: {stat: string, value: number}[]}[]}|null} board
 *   Unknown ids (e.g. after a spec swap) and the core are skipped; a null board gives zeros.
 * @param {Record<string, import('./transcendenceGlyphs.js').SocketGlyph>|null} [glyphs]
 *   The board's socketed glyphs by socket id. A boosted node stat counts value * (1 + boost), unrounded.
 * @returns {import('../types.js').TranscendenceBonuses}
 */
export function calculateTranscendenceBonuses(allocatedNodeIds, board, glyphs = null) {
  const out = zeroBonuses();
  if (!board) return out;
  const byId = new Map();
  for (const n of board.nodes) byId.set(n.id, n);
  const boost = glyphs && Object.keys(glyphs).length > 0
    ? resolveGlyphEffects(new Set(allocatedNodeIds ?? []), glyphs, board)
    : null;
  for (const id of allocatedNodeIds ?? []) {
    if (id === CORE_NODE_ID) continue;
    const node = byId.get(id);
    if (!node) continue;
    for (const s of node.stats) {
      const b = boost?.get(`${id}|${s.stat}`) ?? 0;
      out[s.stat] = (out[s.stat] ?? 0) + (b > 0 ? s.value * (1 + b) : s.value);
    }
  }
  return out;
}
