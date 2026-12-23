// search/boardSolver.js: which nodes of a Transcendence board to allocate, given what each node is worth.
// Pure and deterministic: no fights, and its only randomness is a fixed-seed generator. The values come from
// boardProposals.js (measured per stat); every board this returns is still raced on real fights by the driver.
// Contract: docs/Reference/simulation.md §Board reallocation. Graph and cost rules: Game/transcendence.md §6-§8.
import { boardGraph, slotPrice, slotWeight, isDominionNode, dominionNodeCost } from '../transcendence.js';
import { TRANSCENDENCE_CONSTANTS } from '../game/transcendence.js';

const PATH_DEPTH = 6;
const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const slotTotals = [0];
/** Ichor of the first `n` filled slots. */
function slotsCost(n) {
  while (slotTotals.length <= n) slotTotals.push(slotTotals.at(-1) + slotPrice(slotTotals.length));
  return slotTotals[n];
}
const dominionTotals = [0];
/** Ichor of the first `n` Dominion nodes. */
function dominionsCost(n) {
  while (dominionTotals.length <= n) dominionTotals.push(dominionTotals.at(-1) + dominionNodeCost(dominionTotals.length - 1));
  return dominionTotals[n];
}

const indexCache = new Map();
/** The board as index arrays (ids in catalogue order), built once per board key. */
function indexBoard(boardKey) {
  if (indexCache.has(boardKey)) return indexCache.get(boardKey);
  const g = boardGraph(boardKey);
  if (!g) return null;
  const ids = [...g.byId.keys()];
  const at = new Map(ids.map((id, i) => [id, i]));
  const board = {
    ids,
    at,
    adj: ids.map((id) => g.neighbors.get(id).map((n) => at.get(n))),
    kind: ids.map((id) => g.byId.get(id).kind),
    // what a node adds to the cost counters: slots (minor 1, notable 3), or a Dominion or sigil price of its own
    slots: ids.map((id) => (isDominionNode(g.byId.get(id)) ? 0 : slotWeight(g.byId.get(id).kind))),
    dominion: ids.map((id) => (isDominionNode(g.byId.get(id)) ? 1 : 0)),
    sigil: ids.map((id) => (g.byId.get(id).kind === 'sigil' ? 1 : 0)),
    stats: ids.map((id) => g.byId.get(id).stats ?? []),
    core: at.get(g.coreId),
  };
  indexCache.set(boardKey, board);
  return board;
}

/**
 * The solver's working state over one board: the allocated set, what each node is worth, and the limits.
 * `removed` counts saved nodes that are not allocated (the move limit is on those).
 */
function createState({ boardKey, values, capacity, start, saved, required, removeLimit }) {
  const B = indexBoard(boardKey);
  if (!B) return null;
  const n = B.ids.length;
  const val = new Float64Array(n);
  let vmax = 0;
  for (let i = 0; i < n; i++) {
    val[i] = values.get(B.ids[i]) ?? 0;
    vmax = Math.max(vmax, Math.abs(val[i]));
  }
  const eps = vmax * 1e-9;
  const req = new Uint8Array(n);
  for (const id of required) if (B.at.has(id)) req[B.at.get(id)] = 1;
  const isSaved = new Uint8Array(n);
  for (const id of saved) if (B.at.has(id)) isSaved[B.at.get(id)] = 1;
  // a sigil node is allocated only when required: it has no stats and costs a flat price (transcendence.md §6)
  const usable = (i) => B.kind[i] === 'minor' || B.kind[i] === 'notable' || req[i] === 1;

  const inS = new Uint8Array(n);
  let list = [];
  let removed = saved.filter((id) => B.at.has(id)).length;
  // the cost depends only on how many slots, Dominion nodes and sigil nodes are filled (transcendence.md §6),
  // so three counters price any set
  let slots = 0;
  let dominions = 0;
  let sigils = 0;
  const add = (i) => {
    inS[i] = 1;
    list.push(i);
    slots += B.slots[i];
    dominions += B.dominion[i];
    sigils += B.sigil[i];
    if (isSaved[i]) removed--;
  };
  const remove = (i) => {
    inS[i] = 0;
    list = list.filter((x) => x !== i);
    slots -= B.slots[i];
    dominions -= B.dominion[i];
    sigils -= B.sigil[i];
    if (isSaved[i]) removed++;
  };
  for (const id of start) {
    const i = B.at.get(id);
    if (i !== undefined && i !== B.core && !inS[i] && usable(i)) add(i);
  }

  const idsOf = () => list.map((i) => B.ids[i]);
  /** Ichor in use by the set, with the nodes in `extra` added (setTotalCost of the same ids). */
  const cost = (extra) => {
    let s = slots;
    let d = dominions;
    let g = sigils;
    if (extra) for (const i of extra) { s += B.slots[i]; d += B.dominion[i]; g += B.sigil[i]; }
    return slotsCost(s) + dominionsCost(d) + g * TRANSCENDENCE_CONSTANTS.sigilIchorCost;
  };
  const value = () => list.reduce((a, i) => a + val[i], 0);

  /** Does every allocated node but `skip` still reach the core through allocated nodes? */
  const connectedWithout = (skip) => {
    const seen = new Uint8Array(n);
    const queue = [B.core];
    let reached = 0;
    while (queue.length) {
      const cur = queue.pop();
      for (const nb of B.adj[cur]) {
        if (!inS[nb] || nb === skip || seen[nb]) continue;
        seen[nb] = 1;
        reached++;
        queue.push(nb);
      }
    }
    return reached === list.length - (skip >= 0 && inS[skip] ? 1 : 0);
  };
  const canRemove = (i) => inS[i] === 1 && !req[i] && (!isSaved[i] || removed < removeLimit) && connectedWithout(i);

  /** Is node `i` next to the core or an allocated node? */
  const touches = (i) => B.adj[i].some((nb) => nb === B.core || inS[nb] === 1);

  /** Unallocated usable nodes next to the core or the allocated set, in index order. */
  const frontier = () => {
    const out = [];
    const seen = new Uint8Array(n);
    for (const s of [B.core, ...list]) {
      for (const nb of B.adj[s]) {
        if (inS[nb] || seen[nb] || nb === B.core || !usable(nb)) continue;
        seen[nb] = 1;
        out.push(nb);
      }
    }
    return out.sort((a, b) => a - b);
  };

  /**
   * Per node within `depth` steps of the set, the most valuable of its shortest paths from the set:
   * Map<index, {val, path}>. `through(i)` says which unallocated nodes a path may use.
   */
  const pathsOut = (depth, through = usable) => {
    const out = new Map();
    let layer = new Map(frontier().filter(through).map((i) => [i, { val: val[i], path: [i] }]));
    for (let d = 1; d <= depth && layer.size; d++) {
      for (const [i, p] of layer) out.set(i, p);
      const next = new Map();
      for (const [i, p] of layer) {
        for (const nb of B.adj[i]) {
          if (inS[nb] || nb === B.core || out.has(nb) || !through(nb)) continue;
          const v = p.val + val[nb];
          const prev = next.get(nb);
          if (!prev || v > prev.val) next.set(nb, { val: v, path: [...p.path, nb] });
        }
      }
      layer = next;
    }
    return out;
  };

  return {
    B, val, eps, vmax, req, isSaved, usable, capacity, removeLimit,
    get list() { return list; },
    get removed() { return removed; },
    inS, add, remove, cost, value, canRemove, touches, frontier, pathsOut, idsOf,
    snapshot: () => [...list],
    restoreTo(snap) {
      for (const i of [...list]) remove(i);
      for (const i of snap) add(i);
    },
  };
}

/** Connect every required node that is not allocated yet, by the most valuable shortest path. False: unreachable. */
function connectRequired(st) {
  for (let i = 0; i < st.req.length; i++) {
    if (!st.req[i] || st.inS[i]) continue;
    const p = st.pathsOut(st.B.ids.length).get(i);
    if (!p) return false;
    for (const j of p.path) st.add(j);
  }
  return true;
}

/** Take the least valuable removable nodes off until the set fits the capacity. False: it cannot be made to fit. */
function trimToCapacity(st) {
  while (st.cost() > st.capacity) {
    let pick = -1;
    for (const i of [...st.list].sort((a, b) => a - b)) {
      if (!st.canRemove(i)) continue;
      if (pick < 0 || st.val[i] < st.val[pick]) pick = i;
    }
    if (pick < 0) return false;
    st.remove(pick);
  }
  return true;
}

/**
 * Add, one at a time, the path with the best value per Ichor that fits the capacity, until none adds value.
 * A path may cross nodes worth nothing when what lies behind them pays for the whole path.
 */
function grow(st) {
  for (;;) {
    const c0 = st.cost();
    let best = null;
    for (const p of st.pathsOut(PATH_DEPTH).values()) {
      if (!(p.val > st.eps)) continue;
      const dc = st.cost(p.path) - c0;
      if (c0 + dc > st.capacity) continue;
      const ratio = dc > 0 ? p.val / dc : Infinity;
      if (!best || ratio > best.ratio || (ratio === best.ratio && p.path.length < best.path.length)) best = { ratio, path: p.path };
    }
    if (!best) return;
    for (const i of best.path) st.add(i);
  }
}

/** Take off every removable node the solver itself added that is worth nothing (a dead end it no longer needs). */
function prune(st) {
  for (let changed = true; changed;) {
    changed = false;
    for (const i of [...st.list].sort((a, b) => a - b)) {
      if (st.isSaved[i] || st.val[i] > st.eps || !st.canRemove(i)) continue;
      st.remove(i);
      changed = true;
    }
  }
}

/** Put back saved nodes the search took off without needing their Ichor, so the board changes no more than it must. */
function restoreSaved(st) {
  for (let changed = true; changed;) {
    changed = false;
    for (const i of st.frontier()) {
      if (!st.isSaved[i] || st.val[i] < -st.eps || st.cost([i]) > st.capacity) continue;
      st.add(i);
      changed = true;
    }
  }
}

/**
 * Take one removable node off and let the freed Ichor go where it pays best; keep the change when the total
 * rises, and repeat until no single node does. Finds the one-for-one improvements annealing leaves behind.
 */
function polish(st) {
  for (let improved = true; improved;) {
    improved = false;
    const before = st.value();
    const loose = [...st.list].filter((i) => st.canRemove(i)).sort((a, b) => st.val[a] - st.val[b] || a - b);
    for (const i of loose) {
      const snap = st.snapshot();
      st.remove(i);
      grow(st);
      if (st.value() > before + st.eps) {
        improved = true;
        break;
      }
      st.restoreTo(snap);
    }
  }
}

/** A fixed-seed generator (the solver must give the same board for the same inputs). */
function lcg(seed) {
  let s = (seed * 2654435761) >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Simulated annealing over add-a-frontier-node and remove-a-node moves; leaves the best set seen. */
function anneal(st, seed, iterations) {
  if (!(st.vmax > 0)) return;
  const rnd = lcg(seed);
  let cur = st.value();
  let best = cur;
  let bestSnap = st.snapshot();
  for (let k = 0; k < iterations; k++) {
    const temp = st.vmax * 0.5 * 0.02 ** (k / iterations); // geometric cooling, half a top node down to a hundredth
    const accept = (delta) => delta >= 0 || rnd() < Math.exp(delta / temp);
    if (rnd() < 0.5) {
      const list = st.list;
      if (!list.length) continue;
      const i = list[Math.floor(rnd() * list.length)];
      if (!accept(-st.val[i]) || !st.canRemove(i)) continue;
      st.remove(i);
      cur -= st.val[i];
    } else {
      // any unallocated usable node that touches the set (drawn from all nodes: about one in three does)
      const i = Math.floor(rnd() * st.B.ids.length);
      if (st.inS[i] || i === st.B.core || !st.usable(i) || !st.touches(i)) continue;
      if (!accept(st.val[i]) || st.cost([i]) > st.capacity) continue;
      st.add(i);
      cur += st.val[i];
    }
    if (cur > best + st.eps) {
      best = cur;
      bestSnap = st.snapshot();
    }
  }
  st.restoreTo(bestSnap);
}

/** Annealing runs of a full solve. */
export const SOLVER_ROUNDS = 16;

/**
 * The best connected allocation found for the given node values.
 * @param {Object} o
 * @param {string} o.boardKey
 * @param {Map<string, number>} o.values   what each node is worth (boardWeights.js nodeValues); missing: 0
 * @param {number} o.capacity              total Ichor the allocation may use
 * @param {string[]} o.start               the allocation to start from
 * @param {string[]} [o.saved]             the saved board: the move limit counts its nodes taken off (default: start)
 * @param {string[]} [o.required]          nodes that must be allocated (an equipped Ancient's node); never removed
 * @param {number} [o.removeLimit]         most saved nodes that may be taken off (0: add only; default: no limit)
 * @param {string[][]} [o.seeds]           other allocations to start from as well (a smaller limit's solution);
 *   one that breaks the capacity or the limit is ignored
 * @param {number} [o.rounds]              annealing runs, each from its own fixed seed and the best board so far
 * @param {number} [o.iterations]          moves per annealing run
 * @returns {string[]|null} node ids, sorted; null when the required nodes cannot be reached within the capacity and limit
 */
export function solveBoard({ boardKey, values, capacity, start, saved = start, required = [], removeLimit = Infinity, seeds = [], rounds = SOLVER_ROUNDS, iterations = 20000 }) {
  const make = () => createState({ boardKey, values, capacity, start, saved, required, removeLimit });
  const first = make();
  if (!first || !connectRequired(first) || !trimToCapacity(first)) return null;
  const base = first.snapshot();
  const score = (st) => [st.value(), -st.removed, -st.cost()];
  const better = (a, b) => {
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > first.eps) return a[i] > b[i];
    return false;
  };
  // every allocation the caller already knows fits is a place to start from; each round then anneals from the
  // best so far, so a later round refines what an earlier one found
  const starts = [base];
  for (const ids of seeds) {
    const st = createState({ boardKey, values, capacity, start: ids, saved, required, removeLimit });
    if (st && connectRequired(st) && st.removed <= removeLimit && st.cost() <= capacity) starts.push(st.snapshot());
  }
  let best = null;
  const offer = (st) => {
    prune(st);
    grow(st);
    polish(st);
    prune(st);
    restoreSaved(st);
    const s = score(st);
    if (!best || better(s, best.s)) best = { s, snap: st.snapshot(), ids: st.idsOf() };
  };
  const st = make();
  for (const snap of starts) {
    st.restoreTo(snap);
    grow(st);
    offer(st);
  }
  for (let k = 1; k <= rounds; k++) {
    st.restoreTo(best.snap);
    anneal(st, k, iterations);
    offer(st);
  }
  return best.ids.sort(byString);
}

/** The stat totals of an allocation as a string: two allocations with the same totals fight the same. */
function signatureOf(B, list, boosts) {
  const sum = new Map();
  for (const i of list) for (const s of B.stats[i]) sum.set(s.stat, (sum.get(s.stat) ?? 0) + s.value * (1 + (boosts?.get(`${B.ids[i]}|${s.stat}`) ?? 0)));
  return [...sum].sort((a, b) => byString(a[0], b[0])).map(([k, v]) => `${k}:${Math.round(v * 1e6)}`).join('|');
}

/**
 * Allocations near a solved one, for the driver to race: up to `drop` of its least valuable removable nodes taken
 * off and up to `add` valued nodes put on instead, one allocation per distinct stat total (the one that changes
 * the saved board least). The fight reads rounded stat totals (Game/stats.md §3.4), so a node's gain arrives in
 * steps and only a fight shows which of these lands on one.
 * `boosts`: what the board's glyphs add per node stat (boardWeights.js glyphBoosts).
 * @returns {string[][]} allocations, the most valuable first, at most `max`; never `ids`' own stat total
 */
export function refillVariants({ boardKey, values, boosts = null, capacity, ids, saved = ids, required = [], removeLimit = Infinity, drop = 2, pool = 6, add = 2, max = 32 }) {
  const st = createState({ boardKey, values, capacity, start: ids, saved, required, removeLimit });
  if (!st) return [];
  const { B } = st;
  const own = signatureOf(B, st.list, boosts);
  const savedSet = new Set(saved);
  const found = new Map();
  const note = () => {
    const list = st.list;
    const sig = signatureOf(B, list, boosts);
    if (sig === own) return;
    const idsNow = st.idsOf().sort(byString);
    const moved = idsNow.filter((id) => !savedSet.has(id)).length + st.removed;
    const prev = found.get(sig);
    if (!prev || moved < prev.moved) found.set(sig, { ids: idsNow, moved, value: st.value() });
  };
  const fills = (left, from) => {
    note();
    if (!left) return;
    const before = new Set(st.frontier());
    for (const i of before) {
      // a second node is tried after the first only in index order, unless the first is what opened it
      if (i < from || !(st.val[i] > st.eps) || st.cost([i]) > st.capacity) continue;
      st.add(i);
      fills(left - 1, i + 1);
      if (left > 1) {
        for (const j of st.frontier()) {
          if (before.has(j) || !(st.val[j] > st.eps) || st.cost([j]) > st.capacity) continue;
          st.add(j);
          note();
          st.remove(j);
        }
      }
      st.remove(i);
    }
    // a node worth nothing that opens a valued one behind it
    if (left > 1) {
      for (const i of before) {
        if (st.val[i] > st.eps || st.cost([i]) > st.capacity) continue;
        st.add(i);
        for (const j of st.frontier()) {
          if (before.has(j) || !(st.val[j] > st.eps) || st.cost([j]) > st.capacity) continue;
          st.add(j);
          note();
          st.remove(j);
        }
        st.remove(i);
      }
    }
  };
  const loose = [...st.list].filter((i) => st.canRemove(i)).sort((a, b) => st.val[a] - st.val[b] || a - b).slice(0, pool);
  const drops = (left, from) => {
    fills(add, 0);
    if (!left) return;
    for (let k = from; k < loose.length; k++) {
      const i = loose[k];
      if (!st.canRemove(i)) continue;
      st.remove(i);
      drops(left - 1, k + 1);
      st.add(i);
    }
  };
  drops(drop, 0);
  return [...found.values()].sort((a, b) => b.value - a.value || a.moved - b.moved || byString(a.ids.join(), b.ids.join())).slice(0, max).map((v) => v.ids);
}
