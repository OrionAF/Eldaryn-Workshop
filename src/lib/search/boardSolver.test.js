import { describe, it, expect } from 'vitest';
import { boardGraph, setTotalCost, validateAllocation, canRemoveNode } from '../transcendence.js';
import { solveBoard, refillVariants } from './boardSolver.js';
import { boardStatUnits, probeAllocation, nodeValues, glyphBoosts, PROBE_NODES } from './boardWeights.js';

const KEY = 'WARRIOR';
const g = boardGraph(KEY);
// a damage target: these stats pay, every other stat is worth nothing
const DAMAGE = { attackPercent: 0.24, attackSpeedFlat: 0.1, critChanceFlat: 0.18, critDamageFlat: 0.09 };
const values = nodeValues(KEY, DAMAGE);
const total = (ids, v = values) => ids.reduce((a, id) => a + (v.get(id) ?? 0), 0);
const only = (...ids) => new Map(ids.map((id) => [id, 1]));
const statsOf = (ids) => {
  const sum = {};
  for (const id of ids) for (const s of g.byId.get(id).stats ?? []) sum[s.stat] = Math.round(((sum[s.stat] ?? 0) + s.value) * 1e6) / 1e6;
  return JSON.stringify(Object.entries(sum).sort());
};

describe('boardWeights', () => {
  it('a minor node is one unit of its stat and a notable a multiple of it', () => {
    const units = boardStatUnits(KEY);
    expect(units.get('attackPercent')).toBe(0.8);
    expect(units.get('attackSpeedFlat')).toBe(0.01);
    // Onslaught (0,-3): Attack +1.6% and Attack Speed +0.02, two units of each
    expect(values.get('not_0,-3')).toBeCloseTo(2 * 0.24 + 2 * 0.1, 10);
    expect(values.get('n_0,-1')).toBe(0); // Max HP
    expect(values.get('core')).toBe(0);
    expect(values.get('sig_13,-25')).toBe(0);
  });
  it('a probe adds unallocated nodes of the stat, or takes allocated ones off when none is left', () => {
    const add = probeAllocation(KEY, ['n_0,-1'], 'attackSpeedFlat');
    expect(add.nodes).toBe(PROBE_NODES);
    expect(add.ids).toHaveLength(1 + PROBE_NODES);
    for (const id of add.ids.slice(1)) expect(g.byId.get(id).stats).toEqual([{ stat: 'attackSpeedFlat', value: 0.01 }]);
    const every = [...g.byId.values()].filter((n) => n.kind === 'minor' && n.stats[0].stat === 'attackSpeedFlat').map((n) => n.id);
    const off = probeAllocation(KEY, every, 'attackSpeedFlat');
    expect(off.nodes).toBe(-PROBE_NODES);
    expect(off.ids).toHaveLength(every.length - PROBE_NODES);
    expect(probeAllocation(KEY, [], 'noSuchStat')).toBeNull();
  });
});

describe('glyph sockets (transcendence.md §8 "Glyphs")', () => {
  // an Epic Nexus boosts every eligible stat within two links of its socket by 25%
  const boosts = glyphBoosts(KEY, { 'soc_0,-14': { family: 'nexus', rarity: 'EPIC', stats: [] } });
  const ones = Object.fromEntries([...boardStatUnits(KEY).keys()].map((s) => [s, 1]));
  it('a node in reach of a glyph is worth that much more, any other node the same', () => {
    const plain = nodeValues(KEY, ones);
    const lit = nodeValues(KEY, ones, boosts);
    expect(lit.get('n_0,-13')).toBeCloseTo(plain.get('n_0,-13') * 1.25, 10);
    expect(lit.get('not_0,-15')).toBeCloseTo(plain.get('not_0,-15') * 1.25, 10);
    expect(lit.get('n_0,-1')).toBe(plain.get('n_0,-1'));
    expect(glyphBoosts(KEY, {}).size).toBe(0);
    expect(glyphBoosts(KEY, undefined).size).toBe(0);
  });
  it('a probe counts the boost of the nodes it moves', () => {
    const [id, stat] = [...boosts.keys()].map((k) => k.split('|')).find(([n]) => g.byId.get(n).kind === 'minor');
    // only this node of the stat is allocated away: the probe has to use it
    const others = [...g.byId.values()].filter((n) => n.kind === 'minor' && n.stats[0].stat === stat && n.id !== id).map((n) => n.id);
    expect(probeAllocation(KEY, others, stat, PROBE_NODES, boosts)).toEqual({ ids: [...others, id], nodes: 1.25 });
  });
  it('of two equal nodes the solver takes the boosted one', () => {
    const v = nodeValues(KEY, ones, boosts);
    const lit = [...boosts.keys()].map((k) => k.split('|')[0]);
    const ids = solveBoard({ boardKey: KEY, values: v, capacity: 2000, start: [] });
    const flat = solveBoard({ boardKey: KEY, values: nodeValues(KEY, ones), capacity: 2000, start: [] });
    expect(total(ids, v)).toBeGreaterThanOrEqual(total(flat, v) - 1e-9);
    expect(ids.some((id) => lit.includes(id))).toBe(true);
  });
});

describe('solveBoard', () => {
  it('crosses a node worth nothing when the node behind it pays, and adds nothing when it cannot', () => {
    // from Max HP (0,-1) the only way on is Attack (0,-2); Attack Speed (1,-2) lies behind it
    const v = only('n_1,-2');
    expect(solveBoard({ boardKey: KEY, values: v, capacity: 3, start: ['n_0,-1'] })).toEqual(['n_0,-1', 'n_0,-2', 'n_1,-2']);
    // one Ichor short of the pair: the connector alone is worth nothing, so nothing is added
    expect(solveBoard({ boardKey: KEY, values: v, capacity: 2, start: ['n_0,-1'] })).toEqual(['n_0,-1']);
  });
  it('returns a connected board within the capacity that beats the start, and the same one every time', () => {
    const start = ['n_0,-1', 'n_0,-2'];
    for (const capacity of [10, 60, 300]) {
      const ids = solveBoard({ boardKey: KEY, values, capacity, start });
      expect(validateAllocation(KEY, ids)).not.toBeNull();
      expect(setTotalCost(KEY, ids)).toBeLessThanOrEqual(capacity);
      expect(total(ids)).toBeGreaterThan(total(start));
      expect(solveBoard({ boardKey: KEY, values, capacity, start })).toEqual(ids);
    }
  });
  it('never leaves a dead end it added that is worth nothing', () => {
    const start = ['n_0,-1', 'n_0,-2'];
    const ids = solveBoard({ boardKey: KEY, values, capacity: 200, start });
    for (const id of ids) {
      if (start.includes(id) || values.get(id) > 0) continue;
      expect(canRemoveNode(KEY, ids, id), `${id} is a removable node worth nothing`).toBe(false);
    }
  });
  it('keeps required nodes, and gives null when they cannot be reached within the capacity', () => {
    const start = ['n_0,-1', 'n_0,-2'];
    const ids = solveBoard({ boardKey: KEY, values, capacity: 2000, start, required: ['sig_13,-25'] });
    expect(ids).toContain('sig_13,-25');
    expect(validateAllocation(KEY, ids)).not.toBeNull();
    expect(setTotalCost(KEY, ids)).toBeLessThanOrEqual(2000);
    expect(solveBoard({ boardKey: KEY, values, capacity: 40, start, required: ['sig_13,-25'] })).toBeNull();
    // a sigil node is never allocated unless required
    expect(solveBoard({ boardKey: KEY, values, capacity: 2000, start }).some((id) => id.startsWith('sig_'))).toBe(false);
  });
  it('the move limit caps the saved nodes taken off; a looser limit is never the worse board', () => {
    // a saved board with defence nodes a damage target would trade away
    const saved = ['n_0,-1', 'n_-1,-2', 'n_0,-2', 'n_-2,-3', 'n_-1,-3', 'n_-3,-4', 'n_-2,-4', 'n_-1,-4'];
    expect(validateAllocation(KEY, saved)).not.toBeNull();
    const capacity = setTotalCost(KEY, saved) + 6;
    const seeds = [];
    let last = -Infinity;
    for (const removeLimit of [0, 2, 4, Infinity]) {
      const ids = solveBoard({ boardKey: KEY, values, capacity, start: saved, saved, removeLimit, seeds });
      seeds.push(ids);
      expect(saved.filter((id) => !ids.includes(id)).length).toBeLessThanOrEqual(removeLimit);
      expect(setTotalCost(KEY, ids)).toBeLessThanOrEqual(capacity);
      expect(validateAllocation(KEY, ids)).not.toBeNull();
      expect(total(ids)).toBeGreaterThanOrEqual(last - 1e-9);
      last = total(ids);
    }
    expect(last).toBeGreaterThan(total(saved));
  });
  it('prices Dominion nodes as the game does', () => {
    const key = 'NECROMANCER';
    const ng = boardGraph(key);
    const v = nodeValues(key, Object.fromEntries([...boardStatUnits(key).keys()].map((s) => [s, 1])));
    const ids = solveBoard({ boardKey: key, values: v, capacity: 400, start: [] });
    expect(validateAllocation(key, ids)).not.toBeNull();
    expect(setTotalCost(key, ids)).toBeLessThanOrEqual(400);
    // every value is positive, so the board is full: no reachable minor node still fits
    const free = [...ng.byId.values()].filter((n) => n.kind === 'minor' && !ids.includes(n.id)
      && ng.neighbors.get(n.id).some((x) => x === 'core' || ids.includes(x)));
    for (const n of free) expect(setTotalCost(key, [...ids, n.id])).toBeGreaterThan(400);
  });
});

describe('refillVariants', () => {
  it('gives legal allocations with distinct stat totals, none the solved board own total', () => {
    const start = ['n_0,-1', 'n_0,-2'];
    const capacity = 40;
    const ids = solveBoard({ boardKey: KEY, values, capacity, start });
    const near = refillVariants({ boardKey: KEY, values, capacity, ids, saved: start });
    expect(near.length).toBeGreaterThan(0);
    const seen = new Set([statsOf(ids)]);
    for (const v of near) {
      expect(validateAllocation(KEY, v)).not.toBeNull();
      expect(setTotalCost(KEY, v)).toBeLessThanOrEqual(capacity);
      expect(seen.has(statsOf(v))).toBe(false);
      seen.add(statsOf(v));
    }
  });
  it('under an add-only limit every variant keeps the whole saved board', () => {
    const saved = ['n_0,-1', 'n_-1,-2', 'n_0,-2', 'n_-2,-3'];
    const capacity = setTotalCost(KEY, saved) + 4;
    const ids = solveBoard({ boardKey: KEY, values, capacity, start: saved, saved, removeLimit: 0 });
    for (const v of refillVariants({ boardKey: KEY, values, capacity, ids, saved, removeLimit: 0 })) {
      for (const id of saved) expect(v).toContain(id);
    }
  });
});
