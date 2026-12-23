// What a board's glyphs do, for display: each socket's state, reach and gain, and which nodes are boosted.
// The rules are the engine's (engine/sources/transcendenceGlyphs.js, transcendence.md §8); nothing here decides a stat.
import {
  nodesInGlyphRange, isSocketUsable, eligibleGlyphStats, glyphInfo, isValidGlyphChoice, isGlyphEligibleStat,
  resolveGlyphWinners, socketIds,
} from '../engine/sources/transcendenceGlyphs.js';
import { calculateTranscendenceBonuses } from '../engine/sources/transcendence.js';
import { statLabel } from './transcendenceText.js';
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

/** Each socket's number as the pages show it: from the core outwards, left to right (Socket 1 to 7). */
export function socketNumbers(board) {
  const byId = new Map(board.nodes.map((n) => [n.id, n]));
  const ordered = [...socketIds(board)].sort((a, b) => byId.get(b).row - byId.get(a).row || byId.get(a).col - byId.get(b).col);
  return new Map(ordered.map((id, i) => [id, i + 1]));
}

/**
 * What the player does to get from one glyph layout to another, one entry per glyph moved or picked again.
 * Glyphs have no ids: one that stays in its socket is matched first, then equal glyphs by their picks.
 * @returns {{glyph: object, from: string|null, to: string|null, fromStats: string[], toStats: string[]}[]} in the order of the `to` sockets
 */
export function glyphMoves(board, before, after) {
  const same = (a, b) => a.family === b.family && a.rarity === b.rarity;
  const picks = (g) => [...g.stats].sort().join();
  const numbers = socketNumbers(board);
  const out = [];
  const left = [];
  const placed = [];
  for (const id of numbers.keys()) {
    const a = before?.[id], b = after?.[id];
    if (a && b && same(a, b)) {
      if (picks(a) !== picks(b)) out.push({ glyph: b, from: id, to: id, fromStats: a.stats, toStats: b.stats });
      continue;
    }
    if (a) left.push({ id, g: a });
    if (b) placed.push({ id, g: b });
  }
  for (const exact of [true, false]) {
    for (const p of [...placed]) {
      const i = left.findIndex((l) => same(l.g, p.g) && (!exact || picks(l.g) === picks(p.g)));
      if (i < 0) continue;
      const [l] = left.splice(i, 1);
      placed.splice(placed.indexOf(p), 1);
      out.push({ glyph: p.g, from: l.id, to: p.id, fromStats: l.g.stats, toStats: p.g.stats });
    }
  }
  for (const p of placed) out.push({ glyph: p.g, from: null, to: p.id, fromStats: [], toStats: p.g.stats });
  for (const l of left) out.push({ glyph: l.g, from: l.id, to: null, fromStats: l.g.stats, toStats: [] });
  return out.sort((a, b) => (numbers.get(a.to) ?? 99) - (numbers.get(b.to) ?? 99));
}

/** A glyph move as text: "Focus Glyph (Rare, +20%): Socket 2 → Socket 5, boosts Attack Speed (was Attack)". */
export function glyphMoveText(board, m) {
  const numbers = socketNumbers(board);
  const socket = (id) => (id ? `Socket ${numbers.get(id)}` : 'no socket');
  const list = (stats) => stats.map(statLabel).join(' and ') || 'nothing picked';
  const place = m.from === m.to ? socket(m.to) : `${socket(m.from)} → ${socket(m.to)}`;
  const repicked = [...m.fromStats].sort().join() !== [...m.toStats].sort().join();
  const stats = m.glyph.family === 'nexus' ? '' : `, boosts ${list(m.toStats)}${repicked ? ` (was ${list(m.fromStats)})` : ''}`;
  return `${glyphLabel(m.glyph)}: ${place}${stats}`;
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
  const sockets = [...socketNumbers(board).keys()].map((socketId) => {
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
