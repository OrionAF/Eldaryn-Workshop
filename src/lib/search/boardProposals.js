// search/boardProposals.js: the boards the driver races for a candidate. It measures what each board stat is
// worth here (one probe per stat), lets boardSolver.js pick the nodes, and returns a handful of whole boards,
// so the search no longer walks the board one node at a time. When the board's glyphs may change too, nodes and
// glyphs are solved together (solveWithGlyphs), or the glyphs alone (proposeGlyphs). Nothing here decides a result: the driver races
// every proposal on real fights. Contract: docs/Reference/simulation.md §Board reallocation and §Board glyphs.
import { runningBoardOf } from './space.js';
import { boardKeyOf, boardCapacity, savedBoard } from './boardAllocation.js';
import { boardGraph, setTotalCost, slotWeight } from '../transcendence.js';
import { transcendenceBoard } from '../game/transcendence.js';
import { socketIds } from '../engine/sources/transcendenceGlyphs.js';
import { solveBoard, refillVariants, SOLVER_ROUNDS } from './boardSolver.js';
import { boardStatUnits, probeAllocation, nodeValues, glyphBoosts, PROBE_NODES } from './boardWeights.js';
import { bestGlyphLayout, bestPicksAt, boardValue, glyphLayouts, sameLayout } from './boardGlyphs.js';

/**
 * Saved nodes a proposal may take off, one proposal per entry: add only, two modest changes, and no limit.
 * Removing a node is free in the client (Game/transcendence.md §7), so the limit is about how much the player
 * has to re-click, and the smaller proposals are kept as result rows of their own.
 */
export const BOARD_TIERS = Object.freeze([0, 5, 15, Infinity]);
/** Allocations near a solved board that are raced with it (boardSolver.js refillVariants), per tier that has them. */
export const REFILL_MAX = 24;
/** Glyph layouts near a jointly solved board that are raced with it. */
export const JOINT_LAYOUTS = 6;
/** Most turns of "best nodes for these glyphs, best glyphs for these nodes" per starting layout. */
const JOINT_TURNS = 4;
/** Annealing runs of the node solver per turn: it starts from boards already solved. */
const JOINT_ROUNDS = 4;

const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Two sample sets with the same outcome in every fight. */
const identical = (a, b) => a.n === b.n && a.main.length === b.main.length && a.main.every((lane, j) => lane.every((v, i) => v === b.main[j][i]));

/** One minor node's worth of each board stat, in the objective's score, measured at candidate `c` (its probes: `at(ids)`). */
async function weighStats({ objective, boardKey, boosts, ids, at, measure }) {
  const base = await measure(at(ids));
  const stats = [...boardStatUnits(boardKey).keys()];
  const probes = stats.map((stat) => probeAllocation(boardKey, ids, stat, PROBE_NODES, boosts));
  const sets = await Promise.all(probes.map((p) => (p ? measure(at(p.ids)) : null)));
  const weights = new Map();
  stats.forEach((stat, i) => {
    if (!probes[i]) return;
    // a stat this target ignores gives the same fights, and is worth exactly nothing
    weights.set(stat, identical(sets[i], base) ? 0 : (objective.score(sets[i]) - objective.score(base)) / probes[i].nodes);
  });
  return weights;
}

const boardWith = (boardId, ids) => ({ boardId, allocatedNodeIds: [...new Set(ids)].sort(byString) });

/**
 * The nodes and the glyph layout solved together: the best nodes for a layout, then the best layout for those
 * nodes, in turn until neither changes. `solve(values, seeds, rounds)` is the node solver under the caller's limits. The
 * solver reads every socket as usable, so its board can leave a glyph asleep; the layout step then moves that
 * glyph, and both are judged by boardValue, which counts a sleeping glyph as nothing. Two layouts start it: the
 * best for the nodes already solved, and the best if every node were allocated. The turns stop where neither half
 * improves alone, so each empty socket is then tried with the least useful glyph moved there and the nodes solved
 * around it. The turns use few solver rounds, so the nodes of the winning layout are solved once more in full.
 * @returns {{ids: string[], glyphs: Object, value: number}|null}
 */
export function solveWithGlyphs({ boardKey, weights, glyphs, ids, solve }) {
  const g = boardGraph(boardKey);
  const layoutFor = (nodes) => bestGlyphLayout({ boardKey, weights, ids: nodes, glyphs });
  const every = [...g.byId.values()].filter((n) => n.kind === 'minor' || n.kind === 'notable').map((n) => n.id);
  const nodesFor = (layout, seeds, rounds = JOINT_ROUNDS) => solve(nodeValues(boardKey, weights, glyphBoosts(boardKey, layout)), seeds, rounds);
  let best = null;
  const offer = (nodes, layout) => {
    const value = boardValue(boardKey, weights, nodes, layout);
    if (!best || value > best.value) best = { ids: nodes, glyphs: layout, value };
  };
  const tried = [];
  for (const first of [layoutFor(ids), layoutFor(every)]) {
    let layout = first;
    if (!best) offer(ids, layout);
    for (let turn = 0; turn < JOINT_TURNS && !tried.some((t) => sameLayout(t, layout)); turn++) {
      tried.push(layout);
      const nodes = nodesFor(layout, [ids, best.ids]);
      if (!nodes) break;
      layout = layoutFor(nodes);
      offer(nodes, layout);
    }
  }
  for (const socket of socketIds(transcendenceBoard(boardKey))) {
    if (best.glyphs[socket]) continue;
    const at = { ...best };
    const without = (id) => Object.fromEntries(Object.entries(at.glyphs).filter(([k]) => k !== id));
    const rest = Object.keys(at.glyphs).map((id) => ({ id, value: boardValue(boardKey, weights, at.ids, without(id)) }));
    const { id } = rest.reduce((a, b) => (b.value > a.value ? b : a));
    // its picks are chosen for the new socket's whole reach
    const layout = { ...without(id), [socket]: bestPicksAt({ boardKey, weights, ids: every, socket, glyph: at.glyphs[id] }) };
    if (tried.some((t) => sameLayout(t, layout))) continue;
    tried.push(layout);
    const nodes = nodesFor(layout, [ids, at.ids]);
    if (nodes) offer(nodes, layoutFor(nodes));
  }
  const full = nodesFor(best.glyphs, [best.ids], SOLVER_ROUNDS);
  if (full) offer(full, layoutFor(full));
  return best;
}

/**
 * The glyph layouts the driver races for a candidate, its board's nodes left as they are.
 * @param {Object} o  as proposeBoards
 * @returns {Promise<Object[]>} legal candidates, the most valuable layout first
 */
export async function proposeGlyphs({ space, objective, cand, measure }) {
  const board = runningBoardOf(space.character, cand);
  const boardKey = boardKeyOf(space.character, cand);
  if (!board || !boardGraph(boardKey) || !Object.keys(board.glyphs ?? {}).length) return [];
  const ids = board.allocatedNodeIds ?? [];
  const weights = await weighStats({
    objective, boardKey, boosts: glyphBoosts(boardKey, board.glyphs), ids, measure,
    at: (nodes) => ({ ...cand, boardAllocation: boardWith(board.id, nodes) }),
  });
  return glyphLayouts({ boardKey, weights, ids, glyphs: board.glyphs })
    .map((glyphs) => space.legalise({ ...cand, boardGlyphs: { boardId: board.id, glyphs } }));
}

/**
 * @param {Object} o
 * @param {Object} o.space       createBuildSpace(...)
 * @param {Object} o.objective   makeObjective(...): `score(set)`, higher is better
 * @param {Object} o.cand        the incumbent candidate (canonical)
 * @param {(cand: Object) => Promise<Object>} o.measure  the candidate's sample set at the probe size; called with
 *   probe candidates too, whose boards ignore connection and capacity (boardWeights.js probeAllocation)
 * @returns {Promise<{candidates: Object[], tiers: Object[][]}>}  legal candidates to race against the incumbent;
 *   `tiers`: for the incumbent's own Ancient choice, one group per BOARD_TIERS entry that gave a board of its own:
 *   the solved board first, then the allocations near it (all of them also in `candidates`)
 */
export async function proposeBoards({ space, objective, cand, measure }) {
  const none = { candidates: [], tiers: [] };
  const { character } = space;
  const board = runningBoardOf(character, cand);
  const boardKey = boardKeyOf(character, cand);
  const g = board && boardGraph(boardKey);
  if (!g) return none;
  const saved = savedBoard(character, board.id)?.allocatedNodeIds ?? [];
  const current = board.allocatedNodeIds ?? [];
  const capacity = boardCapacity(character, cand, board.id, space.boardIchorBudget);
  const boosts = glyphBoosts(boardKey, board.glyphs);
  const isSigil = (id) => g.byId.get(id)?.kind === 'sigil';
  const glyphs = board.glyphs ?? {};
  const movesGlyphs = space.toggles.boardGlyphs && Object.keys(glyphs).length > 0;
  const withIds = (c, ids, layout = null) => ({
    ...c, boardAllocation: boardWith(board.id, ids), ...(layout ? { boardGlyphs: { boardId: board.id, glyphs: layout } } : {}),
  });
  const removedFrom = (ids) => saved.filter((id) => !ids.includes(id)).length;

  /** The proposals of one Ancient choice: its solved board per tier, and the allocations near the ends of that range. */
  async function solveFor(c, start, required) {
    const weights = await weighStats({ objective, boardKey, boosts, ids: start, at: (ids) => withIds(c, ids), measure });
    const values = nodeValues(boardKey, weights, boosts);
    const solved = [];
    for (const removeLimit of BOARD_TIERS) {
      // a tier solves from the incumbent's board when that is within its limit, else from the saved one
      const from = removedFrom(start) <= removeLimit ? start : [...saved.filter((id) => !isSigil(id) || required.includes(id)), ...required];
      // a looser limit also starts from what the tighter ones found, so it is never the worse board
      const limits = { boardKey, capacity, start: from, saved, required, removeLimit };
      const ids = solveBoard({ ...limits, values, seeds: solved.flatMap((x) => [x.ids, ...(x.joint ? [x.joint.ids] : [])]) });
      if (!ids) continue;
      // nodes and glyphs together, kept next to the board with the glyphs as they are when it is worth more
      let joint = null;
      if (movesGlyphs) {
        joint = solveWithGlyphs({ boardKey, weights, glyphs, ids, solve: (v, seeds, rounds) => solveBoard({ ...limits, values: v, rounds, seeds: [...seeds, ...solved.filter((x) => x.joint).map((x) => x.joint.ids)] }) });
        if (sameLayout(joint.glyphs, glyphs) || !(joint.value > boardValue(boardKey, weights, ids, glyphs))) joint = null;
      }
      const same = (s) => s.ids.join() === ids.join() && (joint ? s.joint?.ids.join() === joint.ids.join() && sameLayout(s.joint.glyphs, joint.glyphs) : !s.joint);
      if (!solved.some(same)) solved.push({ removeLimit, ids, joint });
    }
    if (!solved.length) return { values, groups: [] };
    // the tightest and the loosest tier are raced with the allocations near them (the rounding steps, refillVariants)
    const ends = [solved[0], solved.at(-1)];
    const groups = solved.map((s) => {
      const layout = s.joint?.glyphs ?? null;
      const ids = s.joint?.ids ?? s.ids;
      const lit = layout ? glyphBoosts(boardKey, layout) : boosts;
      const near = ends.includes(s) ? refillVariants({
        boardKey, values: layout ? nodeValues(boardKey, weights, lit) : values, boosts: lit, capacity, ids, saved, required, removeLimit: s.removeLimit, max: REFILL_MAX,
      }).map((v) => withIds(c, v, layout)) : [];
      // the same nodes with the glyphs one change away: they round differently
      const layouts = layout && ends.includes(s) ? glyphLayouts({ boardKey, weights, ids, glyphs: layout, max: JOINT_LAYOUTS }).map((l) => withIds(c, ids, l)) : [];
      return [...(layout ? [withIds(c, ids, layout)] : []), withIds(c, s.ids), ...near, ...layouts];
    });
    return { values, groups };
  }

  // the incumbent's own Ancient choice
  const held = space.heldSigilNodes(cand).filter((id) => current.includes(id));
  const own = await solveFor(cand, current.filter((id) => !isSigil(id) || held.includes(id)), held);
  const proposals = [];

  // the other Ancient choices (sigils.md §9): each needs its own node, so each gets its own solved board. A choice
  // is skipped when even the best board could not make up what it loses with the incumbent's board: the bound is
  // every affordable slot holding the most valuable node.
  const scenarios = space.ancientScenarios(cand);
  if (scenarios.length) {
    const baseSet = await measure(withIds(cand, current));
    const others = space.heldSigilNodes({ ...cand, ancientSigilSpecies: null }).filter((id) => current.includes(id));
    const perSlot = Math.max(0, ...[...g.byId.values()].map((n) => (slotWeight(n.kind) > 0 ? (own.values.get(n.id) ?? 0) / slotWeight(n.kind) : 0)));
    const minors = [...g.byId.values()].filter((n) => n.kind === 'minor' && !n.special).map((n) => n.id);
    let slots = 0;
    while (slots < minors.length && setTotalCost(boardKey, minors.slice(0, slots + 1)) <= capacity) slots++;
    const headroom = perSlot * slots - current.reduce((a, id) => a + Math.max(0, own.values.get(id) ?? 0), 0);
    for (const s of scenarios) {
      const required = s.node ? [...others, s.node] : others;
      const start = [...current.filter((id) => !isSigil(id) || required.includes(id)), ...(s.node ? [s.node] : [])];
      let best = null;
      for (const c of s.candidates) {
        const score = objective.score(await measure(withIds(c, start)));
        if (!best || score > best.score) best = { c, score };
      }
      if (!best || best.score + headroom < objective.score(baseSet)) continue;
      const r = await solveFor(best.c, start, required);
      proposals.push(...r.groups.flat());
    }
  }

  const ownKey = space.key(cand);
  const seen = new Set([ownKey]);
  const legal = (list) => {
    const out = [];
    for (const p of list) {
      const c = space.legalise(p);
      const k = space.key(c);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(c);
    }
    return out;
  };
  const tiers = own.groups.map(legal).filter((group) => group.length);
  return { candidates: [...tiers.flat(), ...legal(proposals)], tiers };
}
