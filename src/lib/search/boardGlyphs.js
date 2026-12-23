// search/boardGlyphs.js: where a Transcendence board's own glyphs sit and which stats they boost, as a search
// choice. A candidate's optional `boardGlyphs: {boardId, glyphs}` is a full layout of that board's sockets; it
// only ever rearranges the glyphs the saved board holds (the app keeps no glyph inventory).
// Contract: docs/Reference/simulation.md §Board glyphs. Glyph rules: Game/transcendence.md §8 "Glyphs".
import { boardGraph } from '../transcendence.js';
import { transcendenceBoard, transcendenceGlyphFamily } from '../game/transcendence.js';
import { effectiveTranscendencePreset } from '../model/legality.js';
import { cleanBoardGlyphs } from '../model/transcendence.js';
import { stableStringify } from '../engine/metrics.js';
import { calculateTranscendenceBonuses } from '../engine/sources/transcendence.js';
import {
  socketIds, nodesInGlyphRange, isSocketUsable, eligibleGlyphStats, isGlyphEligibleStat, glyphInfo, resolveGlyphEffects,
} from '../engine/sources/transcendenceGlyphs.js';
import { boardStatUnits, nodeValues } from './boardWeights.js';
import { savedBoard } from './boardAllocation.js';

/** Most layouts the glyph step races per visit. */
export const GLYPH_LAYOUTS_MAX = 16;
/** A glyph change worth less than this share of the best single glyph's gain is not worth the player's clicks. */
const CHANGE_COST = 1e-3;

const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const typeOf = (g) => `${g.family}:${g.rarity}`;
const sameStats = (a = [], b = []) => a.length === b.length && a.every((s) => b.includes(s));
const sameGlyph = (a, b) => (!a && !b) || (!!a && !!b && typeOf(a) === typeOf(b) && sameStats(a.stats, b.stats));

/** Two layouts put the same glyphs, with the same picks, in the same sockets. */
export const sameLayout = (a = {}, b = {}) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((id) => sameGlyph(a[id], b[id]));

/** Whether any of the character's boards holds a glyph, so there is something to move. */
export const hasBoardGlyphs = (character) => (character.transcendence?.presets ?? []).some((p) => Object.keys(p.glyphs ?? {}).length > 0);

/** The glyphs of board `boardId` in candidate `cand`. */
export const glyphsOf = (character, cand, boardId) => (cand.boardGlyphs?.boardId === boardId ? cand.boardGlyphs.glyphs : savedBoard(character, boardId)?.glyphs ?? {});

/** Null when the layout is the saved one; else sockets in board order, and the saved pick order where the picks are the same. */
export function canonicalBoardGlyphs(character, value) {
  if (!value) return null;
  const saved = savedBoard(character, value.boardId);
  const glyphs = value.glyphs;
  if (!saved || !glyphs || typeof glyphs !== 'object') return { boardId: value.boardId, glyphs };
  if (sameLayout(saved.glyphs, glyphs)) return null;
  const out = {};
  for (const id of Object.keys(glyphs).sort(byString)) {
    const g = glyphs[id];
    if (!g) continue;
    out[id] = sameGlyph(g, saved.glyphs?.[id]) ? { ...saved.glyphs[id] } : { family: g.family, rarity: g.rarity, stats: Array.isArray(g.stats) ? [...g.stats].sort(byString) : g.stats };
  }
  return { boardId: value.boardId, glyphs: out };
}

export function boardGlyphViolations(character, cand) {
  const value = cand.boardGlyphs;
  if (value == null) return [];
  if (typeof value !== 'object' || Array.isArray(value) || !value.glyphs || typeof value.glyphs !== 'object') return ['Board glyphs must be an object'];
  const running = effectiveTranscendencePreset(character, cand);
  if (!running || value.boardId !== running.id) return ['Glyphs must be on the existing board this build runs'];
  if (stableStringify(cleanBoardGlyphs(value.glyphs, character.class)) !== stableStringify(value.glyphs)) return ['Board glyphs have an unknown socket, glyph or stat'];
  const types = (glyphs) => Object.values(glyphs ?? {}).map(typeOf).sort(byString).join();
  if (types(value.glyphs) !== types(savedBoard(character, value.boardId)?.glyphs)) return ['The board does not hold these glyphs any more'];
  return [];
}

/** What an allocation is worth with a glyph layout, by the game's rule: a glyph no allocated node touches sleeps. */
export function boardValue(boardKey, weights, ids, glyphs) {
  const values = nodeValues(boardKey, weights, resolveGlyphEffects(new Set(ids), glyphs, transcendenceBoard(boardKey)));
  return ids.reduce((a, id) => a + (values.get(id) ?? 0), 0);
}

/** Per socket: whether it works with `ids`, the stats a glyph there may pick, and what boosting each fully (100%) would be worth. */
function socketTable(boardKey, weights, ids) {
  const board = transcendenceBoard(boardKey);
  const { byId } = boardGraph(boardKey);
  const units = boardStatUnits(boardKey);
  const allocated = new Set(ids);
  return socketIds(board).map((id) => {
    const worth = new Map(eligibleGlyphStats(board, id).map((s) => [s, 0]));
    for (const n of nodesInGlyphRange(board, id)) {
      if (!allocated.has(n)) continue;
      const node = byId.get(n);
      for (const s of node.stats) if (isGlyphEligibleStat(node, s)) worth.set(s.stat, worth.get(s.stat) + (weights.get(s.stat) ?? 0) * (s.value / (units.get(s.stat) || 1)));
    }
    return { id, usable: isSocketUsable(board, id, allocated), worth };
  });
}

/** `glyph` in socket `s` with the picks it has now, and the gain (0 while they are incomplete or the socket sleeps). */
function ownPicks(glyph, s) {
  const info = glyphInfo(glyph);
  const stats = glyph.stats.filter((x) => s.worth.has(x));
  const works = info && s.usable && stats.length === transcendenceGlyphFamily(info.family).picks;
  const boosted = !works ? [] : info.family === 'nexus' ? [...s.worth.keys()] : stats;
  return { stats, gain: boosted.reduce((a, x) => a + s.worth.get(x) * info.strength, 0) };
}

/** The picks that pay most for `glyph` in socket `s` (its own when none beats them), and the gain. */
function bestPicks(glyph, s) {
  const info = glyphInfo(glyph);
  const picks = info ? transcendenceGlyphFamily(info.family).picks : 0;
  const own = ownPicks(glyph, s);
  // a socket nothing touches gives nothing, and one with too few stats to pick from cannot complete the glyph
  if (!info || picks === 0 || !s.usable || s.worth.size < picks) return own;
  const stats = [...s.worth.keys()].sort((a, b) => s.worth.get(b) - s.worth.get(a) || byString(a, b)).slice(0, picks);
  const gain = ownPicks({ ...glyph, stats }, s).gain;
  return own.stats.length === picks && own.gain >= gain ? own : { stats, gain };
}

/** `glyph` with the picks that pay most in `socket` for an allocation. */
export function bestPicksAt({ boardKey, weights, ids, socket, glyph }) {
  const s = socketTable(boardKey, weights, ids).find((x) => x.id === socket);
  return { family: glyph.family, rarity: glyph.rarity, stats: [...bestPicks(glyph, s).stats] };
}

/**
 * The most valuable layout of the glyphs in `glyphs` for a given allocation. Exact: no two sockets of a board
 * reach the same node (boardGlyphs.test.js checks every board), so a glyph's gain depends on its own socket only
 * and this is an assignment problem over at most 7 sockets. Of layouts worth the same the one that changes the
 * fewest glyphs is taken, and a glyph is moved to a sleeping socket only when no other place is left (the game
 * offers no way to fill a locked socket).
 * @param {Map<string, number>} weights  what one minor node of each stat is worth
 * @returns {Record<string, {family: string, rarity: string, stats: string[]}>}
 */
export function bestGlyphLayout({ boardKey, weights, ids, glyphs }) {
  const held = Object.entries(glyphs ?? {});
  if (!held.length || !boardGraph(boardKey)) return { ...glyphs };
  const sockets = socketTable(boardKey, weights, ids);
  const picked = held.map(([, glyph]) => sockets.map((s) => bestPicks(glyph, s)));
  const unit = Math.max(0, ...picked.flat().map((o) => o.gain)) * CHANGE_COST || 1;
  const options = held.map(([home, glyph], k) => sockets.map((s, i) => {
    const b = { ...picked[k][i], cost: s.id === home || s.usable ? 1 : 20 };
    if (s.id !== home) return b;
    // where it already is, its picks change only when that pays
    const own = { stats: glyph.stats, gain: ownPicks(glyph, s).gain, cost: 0 };
    return b.gain - unit > own.gain ? b : own;
  }));
  // best[mask]: the first glyphs placed on the sockets of `mask`
  let best = new Map([[0, { score: 0, at: [] }]]);
  for (const row of options) {
    const next = new Map();
    for (const [mask, b] of best) {
      row.forEach((o, i) => {
        if (mask & (1 << i)) return;
        const score = b.score + o.gain - unit * o.cost;
        const prev = next.get(mask | (1 << i));
        if (!prev || score > prev.score) next.set(mask | (1 << i), { score, at: [...b.at, i] });
      });
    }
    best = next;
  }
  const top = [...best.values()].reduce((a, b) => (b.score > a.score ? b : a));
  return Object.fromEntries(top.at.map((i, k) => [sockets[i].id, { family: held[k][1].family, rarity: held[k][1].rarity, stats: [...options[k][i].stats] }]));
}

/** Every pick set of `n` out of `list`. */
const picksOf = (list, n) => (n === 0 ? [[]] : list.flatMap((x, i) => picksOf(list.slice(i + 1), n - 1).map((r) => [x, ...r])));

/** Layouts one change away: two sockets' glyphs swapped, a glyph moved to a free working socket, or one glyph's stats picked again. */
export function glyphNeighbours({ boardKey, weights = new Map(), ids, glyphs }) {
  if (!glyphs || !Object.keys(glyphs).length || !boardGraph(boardKey)) return [];
  const sockets = socketTable(boardKey, weights, ids);
  const put = (g, s) => ({ family: g.family, rarity: g.rarity, stats: bestPicks(g, s).stats });
  const out = [];
  sockets.forEach((s, i) => {
    const g = glyphs[s.id];
    if (!g) return;
    for (const [j, t] of sockets.entries()) {
      if (i === j || !(s.usable || t.usable)) continue;
      const h = glyphs[t.id];
      if (h && j < i) continue;
      if (h && typeOf(h) === typeOf(g)) continue; // the same glyph twice: only its picks could differ
      if (!h && !t.usable) continue;
      const { [s.id]: _a, [t.id]: _b, ...rest } = glyphs;
      out.push({ ...rest, [t.id]: put(g, t), ...(h ? { [s.id]: put(h, s) } : {}) });
    }
    const picks = transcendenceGlyphFamily(g.family)?.picks ?? 0;
    if (!s.usable || !picks) return;
    for (const stats of picksOf([...s.worth.keys()], picks)) {
      if (!sameStats(stats, g.stats)) out.push({ ...glyphs, [s.id]: { family: g.family, rarity: g.rarity, stats } });
    }
  });
  return out;
}

/**
 * The layouts worth racing for one allocation: the most valuable one, then the most valuable of those one change
 * from it, one per distinct stat total. The fight reads rounded totals (Game/stats.md §3.4) and a glyph adds
 * tenths of a percent, so which layout lands on a step shows only in a fight.
 * @returns {Array<Record<string, Object>>} at most `max`; never one with the current layout's own stat totals
 */
export function glyphLayouts({ boardKey, weights, ids, glyphs, max = GLYPH_LAYOUTS_MAX }) {
  const board = transcendenceBoard(boardKey);
  if (!board || !Object.keys(glyphs ?? {}).length) return [];
  const totals = (layout) => Object.entries(calculateTranscendenceBonuses(ids, board, layout)).map(([k, v]) => `${k}:${Math.round(v * 1e6)}`).join('|');
  const best = bestGlyphLayout({ boardKey, weights, ids, glyphs });
  const seen = new Set([totals(glyphs)]);
  const near = glyphNeighbours({ boardKey, weights, ids, glyphs: best })
    .map((layout, i) => ({ layout, i, value: boardValue(boardKey, weights, ids, layout) }))
    .sort((a, b) => b.value - a.value || a.i - b.i);
  const out = [];
  for (const { layout } of [{ layout: best }, ...near]) {
    if (out.length >= max) break;
    const k = totals(layout);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(layout);
  }
  return out;
}
