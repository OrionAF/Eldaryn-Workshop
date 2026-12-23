// search/boardProposals.js: the boards the driver races for a candidate. It measures what each board stat is
// worth here (one probe per stat), lets boardSolver.js pick the nodes, and returns a handful of whole boards,
// so the search no longer walks the board one node at a time. Nothing here decides a result: the driver races
// every proposal on real fights. Contract: docs/Reference/simulation.md §Board reallocation.
import { runningBoardOf } from './space.js';
import { boardKeyOf, boardCapacity, savedBoard } from './boardAllocation.js';
import { boardGraph, setTotalCost, slotWeight } from '../transcendence.js';
import { solveBoard, refillVariants } from './boardSolver.js';
import { boardStatUnits, probeAllocation, nodeValues, glyphBoosts, PROBE_NODES } from './boardWeights.js';

/**
 * Saved nodes a proposal may take off, one proposal per entry: add only, two modest changes, and no limit.
 * Removing a node is free in the client (Game/transcendence.md §7), so the limit is about how much the player
 * has to re-click, and the smaller proposals are kept as result rows of their own.
 */
export const BOARD_TIERS = Object.freeze([0, 5, 15, Infinity]);
/** Allocations near a solved board that are raced with it (boardSolver.js refillVariants), per tier that has them. */
export const REFILL_MAX = 24;

const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Two sample sets with the same outcome in every fight. */
const identical = (a, b) => a.n === b.n && a.main.length === b.main.length && a.main.every((lane, j) => lane.every((v, i) => v === b.main[j][i]));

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
  const withIds = (c, ids) => ({ ...c, boardAllocation: { boardId: board.id, allocatedNodeIds: [...new Set(ids)].sort(byString) } });
  const removedFrom = (ids) => saved.filter((id) => !ids.includes(id)).length;

  /** One minor node's worth of each board stat, in the objective's score, measured at allocation `ids`. */
  async function weigh(c, ids) {
    const base = await measure(withIds(c, ids));
    const stats = [...boardStatUnits(boardKey).keys()];
    const probes = stats.map((stat) => probeAllocation(boardKey, ids, stat, PROBE_NODES, boosts));
    const sets = await Promise.all(probes.map((p) => (p ? measure(withIds(c, p.ids)) : null)));
    const weights = new Map();
    stats.forEach((stat, i) => {
      if (!probes[i]) return;
      // a stat this target ignores gives the same fights, and is worth exactly nothing
      weights.set(stat, identical(sets[i], base) ? 0 : (objective.score(sets[i]) - objective.score(base)) / probes[i].nodes);
    });
    return { base, weights };
  }

  /** The proposals of one Ancient choice: its solved board per tier, and the allocations near the ends of that range. */
  async function solveFor(c, start, required) {
    const { weights } = await weigh(c, start);
    const values = nodeValues(boardKey, weights, boosts);
    const solved = [];
    for (const removeLimit of BOARD_TIERS) {
      // a tier solves from the incumbent's board when that is within its limit, else from the saved one
      const from = removedFrom(start) <= removeLimit ? start : [...saved.filter((id) => !isSigil(id) || required.includes(id)), ...required];
      // a looser limit also starts from what the tighter ones found, so it is never the worse board
      const ids = solveBoard({ boardKey, values, capacity, start: from, saved, required, removeLimit, seeds: solved.map((x) => x.ids) });
      if (ids && !solved.some((s) => s.ids.join() === ids.join())) solved.push({ removeLimit, ids });
    }
    // the tightest and the loosest tier are raced with the allocations near them (the rounding steps, refillVariants)
    const ends = [solved[0], solved.at(-1)];
    const groups = solved.map((s) => [s.ids, ...(ends.includes(s)
      ? refillVariants({ boardKey, values, boosts, capacity, ids: s.ids, saved, required, removeLimit: s.removeLimit, max: REFILL_MAX })
      : [])].map((ids) => withIds(c, ids)));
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
