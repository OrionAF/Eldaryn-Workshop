// search/boardWeights.js: what a board node is worth, from one measured weight per stat. Pure: which nodes a
// probe uses and how weights become node values; boardProposals.js runs the fights.
// Contract: docs/Reference/simulation.md §Board reallocation.
import { boardGraph, isAllocatableKind } from '../transcendence.js';
import { transcendenceBoard } from '../game/transcendence.js';
import { resolveGlyphEffects } from '../engine/sources/transcendenceGlyphs.js';

/** Nodes a probe adds (or takes off) per stat: several at once, so a rounding step of the stat averages out. */
export const PROBE_NODES = 4;

/**
 * What the board's socketed glyphs add to each node stat, as if every node were allocated: Map 'nodeId|stat' ->
 * fraction (transcendence.md §8 "Glyphs"). A socket no allocated node touches gives nothing in the fight, so this
 * can overrate a node beside one; the race on real fights settles that.
 */
export function glyphBoosts(boardKey, glyphs) {
  const g = boardGraph(boardKey);
  if (!g || !glyphs || !Object.keys(glyphs).length) return new Map();
  const all = new Set([...g.byId.values()].filter((n) => isAllocatableKind(n.kind)).map((n) => n.id));
  return resolveGlyphEffects(all, glyphs, transcendenceBoard(boardKey));
}

const unitCache = new Map();
/** Per stat on the board, the value one minor node gives (a notable's stats are multiples of it): Map<stat, number>. */
export function boardStatUnits(boardKey) {
  if (unitCache.has(boardKey)) return unitCache.get(boardKey);
  const g = boardGraph(boardKey);
  const units = new Map();
  if (g) {
    for (const n of g.byId.values()) if (n.kind === 'minor') for (const s of n.stats ?? []) if (!units.has(s.stat)) units.set(s.stat, s.value);
    // a stat only notables carry: its smallest value stands in
    const minorStats = new Set(units.keys());
    for (const n of g.byId.values()) {
      for (const s of n.stats ?? []) if (!minorStats.has(s.stat) && !(units.get(s.stat) <= s.value)) units.set(s.stat, s.value);
    }
  }
  unitCache.set(boardKey, units);
  return units;
}

/**
 * The allocation a stat's probe fights with: `ids` plus up to PROBE_NODES unallocated single-stat minor nodes of
 * `stat`, or, when none is left, `ids` minus that many allocated ones. A probe ignores connection and capacity:
 * it only measures the stat, and is never a result. Nodes no glyph boosts are used first.
 * @param {Map<string, number>} [boosts]  glyphBoosts(...)
 * @returns {{ids: string[], nodes: number}|null}  `nodes`: minor nodes' worth added (negative: taken off); null: no node to probe with
 */
export function probeAllocation(boardKey, ids, stat, count = PROBE_NODES, boosts = new Map()) {
  const g = boardGraph(boardKey);
  if (!g) return null;
  const have = new Set(ids);
  const boostOf = (id) => boosts.get(`${id}|${stat}`) ?? 0;
  const worth = (list) => list.reduce((a, id) => a + 1 + boostOf(id), 0);
  const single = [...g.byId.values()].filter((n) => n.kind === 'minor' && n.stats?.length === 1 && n.stats[0].stat === stat)
    .sort((a, b) => boostOf(a.id) - boostOf(b.id));
  const free = single.filter((n) => !have.has(n.id)).slice(0, count).map((n) => n.id);
  if (free.length) return { ids: [...ids, ...free], nodes: worth(free) };
  const held = single.filter((n) => have.has(n.id)).slice(0, count).map((n) => n.id);
  if (held.length) return { ids: ids.filter((id) => !held.includes(id)), nodes: -worth(held) };
  return null;
}

/**
 * What each node is worth: the sum over its stats of the stat's weight times how many minor nodes' worth it gives.
 * @param {Map<string, number>|Object} weights  per stat, the objective's gain from one minor node of it
 * @param {Map<string, number>} [boosts]  glyphBoosts(...): a boosted node stat counts that much more
 * @returns {Map<string, number>} node id -> value (the core, sockets and sigil nodes: 0)
 */
export function nodeValues(boardKey, weights, boosts = new Map()) {
  const g = boardGraph(boardKey);
  const units = boardStatUnits(boardKey);
  const w = weights instanceof Map ? weights : new Map(Object.entries(weights ?? {}));
  const out = new Map();
  if (!g) return out;
  for (const n of g.byId.values()) {
    let v = 0;
    for (const s of n.stats ?? []) v += (w.get(s.stat) ?? 0) * (s.value / (units.get(s.stat) || s.value || 1)) * (1 + (boosts.get(`${n.id}|${s.stat}`) ?? 0));
    out.set(n.id, v);
  }
  return out;
}
