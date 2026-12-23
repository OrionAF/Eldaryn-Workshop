import { describe, it, expect } from 'vitest';
import { fixtureCharacter } from '../build/fixtures.js';
import { normaliseCharacter } from '../model/index.js';
import { boardKeyFor, boardGraph, setTotalCost } from '../transcendence.js';
import { transcendenceBoard, TRANSCENDENCE_BOARD_KEYS } from '../game/transcendence.js';
import { socketIds, nodesInGlyphRange, isSocketUsable } from '../engine/sources/transcendenceGlyphs.js';
import { boardGlyphView } from '../build/transcendenceGlyphs.js';
import { BLOCKS, createBuildSpace, candidateOf, materialise, runningBoardOf } from './space.js';
import { bestGlyphLayout, boardValue, boardGlyphViolations, glyphLayouts, glyphNeighbours, sameLayout } from './boardGlyphs.js';
import { nodeValues, glyphBoosts } from './boardWeights.js';
import { solveBoard } from './boardSolver.js';
import { solveWithGlyphs } from './boardProposals.js';
import { legalityOf } from './legality.js';
import { changesOf, writesOf, revert, canonicalise, changeSize } from './effect.js';
import { appliedChanges } from './applied.js';
import { applyPlan, changeSummary } from '../ui/optimiserView.js';
import { defaultSetup, normaliseSetup } from '../ui/optimiserSetup.js';
import { prepare, optimize, enumerateJoint } from './search.js';

const only = (...ids) => Object.fromEntries(BLOCKS.map((id) => [id, ids.includes(id)]));
const KEY = 'WARRIOR';
const board = transcendenceBoard(KEY);
const g = boardGraph(KEY);
const glyph = (family, rarity, ...stats) => ({ family, rarity, stats });
/** The shortest path from the core to `id`, through allocatable nodes. */
function pathTo(id) {
  const from = new Map([['core', null]]);
  for (const cur of from.keys()) {
    for (const n of g.neighbors.get(cur)) if (!from.has(n) && ['minor', 'notable'].includes(g.byId.get(n).kind)) from.set(n, cur);
  }
  const out = [];
  for (let at = id; at && at !== 'core'; at = from.get(at)) out.push(at);
  return out;
}
/** Every allocatable node in reach of `socket`, with the way there. */
const areaOf = (socket) => [...new Set(nodesInGlyphRange(board, socket).filter((n) => ['minor', 'notable'].includes(g.byId.get(n).kind)).flatMap(pathTo))];
const [LEFT, RIGHT] = ['soc_-3,-9', 'soc_3,-9'];
const attackWeights = new Map([['attackPercent', 1], ['critChanceFlat', 0.5], ['critDamageFlat', 0.4], ['attackSpeedFlat', 0.6]]);

function fixture({ nodes, glyphs }) {
  const raw = structuredClone(fixtureCharacter('WARRIOR'));
  raw.level = 100;
  raw.presets.forEach((p) => { p.ancientSigilSpecies = null; });
  raw.transcendence = { activePresetId: 'default', presets: [{ id: 'default', name: 'Default', allocatedNodeIds: nodes, glyphs }] };
  return normaliseCharacter(raw);
}
const withGlyphs = (B, glyphs) => ({ ...B, boardGlyphs: { boardId: 'default', glyphs } });

describe('bestGlyphLayout', () => {
  it('no two sockets of a board reach the same node, so the layout is an assignment problem', () => {
    for (const key of TRANSCENDENCE_BOARD_KEYS) {
      const b = transcendenceBoard(key);
      const reach = socketIds(b).flatMap((s) => nodesInGlyphRange(b, s));
      expect(new Set(reach).size, key).toBe(reach.length);
    }
  });
  it('finds the best of every arrangement and pick (brute force over two glyphs)', () => {
    const ids = [...new Set([...areaOf(LEFT), ...areaOf('soc_0,-14')])];
    const glyphs = { [LEFT]: glyph('focus', 'COMMON', 'hpPercent'), [RIGHT]: glyph('harmony', 'EPIC', 'hpPercent', 'attackPercent') };
    let top = 0;
    const seen = [glyphs];
    for (let i = 0; i < seen.length && i < 400; i++) {
      top = Math.max(top, boardValue(KEY, attackWeights, ids, seen[i]));
      for (const n of glyphNeighbours({ boardKey: KEY, weights: attackWeights, ids, glyphs: seen[i] })) if (!seen.some((s) => sameLayout(s, n))) seen.push(n);
    }
    const best = bestGlyphLayout({ boardKey: KEY, weights: attackWeights, ids, glyphs });
    expect(boardValue(KEY, attackWeights, ids, best)).toBeCloseTo(top, 10);
    expect(Object.values(best).map((x) => `${x.family}:${x.rarity}`).sort()).toEqual(['focus:COMMON', 'harmony:EPIC']);
  });
  it('leaves glyphs alone when nothing pays, and never moves one into a locked socket by choice', () => {
    const glyphs = { [LEFT]: glyph('focus', 'RARE', 'attackPercent'), [RIGHT]: glyph('nexus', 'RARE') };
    expect(bestGlyphLayout({ boardKey: KEY, weights: new Map(), ids: areaOf(LEFT), glyphs })).toEqual(glyphs);
    expect(bestGlyphLayout({ boardKey: KEY, weights: attackWeights, ids: [], glyphs })).toEqual(glyphs);
    const best = bestGlyphLayout({ boardKey: KEY, weights: attackWeights, ids: areaOf(LEFT), glyphs });
    const open = (id) => isSocketUsable(board, id, new Set(areaOf(LEFT)));
    for (const id of Object.keys(best)) expect(open(id) || id === LEFT || id === RIGHT, id).toBe(true);
  });
  it('gives near layouts, one per stat total, none equal to the current one', () => {
    const ids = [...new Set([...areaOf(LEFT), ...areaOf(RIGHT)])];
    const glyphs = { [LEFT]: glyph('focus', 'RARE', 'hpPercent') };
    const list = glyphLayouts({ boardKey: KEY, weights: attackWeights, ids, glyphs, max: 5 });
    expect(list.length).toBeGreaterThan(1);
    expect(list.length).toBeLessThanOrEqual(5);
    expect(list[0]).toEqual(bestGlyphLayout({ boardKey: KEY, weights: attackWeights, ids, glyphs }));
    expect(list.some((l) => sameLayout(l, glyphs))).toBe(false);
  });
});

describe('solveWithGlyphs', () => {
  const solveAt = (capacity, start = []) => (values, seeds = [], rounds) => solveBoard({ boardKey: KEY, values, capacity, start, seeds, rounds });
  it('a tree that would put a glyph to sleep moves the glyph instead', () => {
    // the glyph sits at the top of the board, which this capacity never reaches
    const glyphs = { 'soc_-2,-19': glyph('focus', 'EPIC', 'hpPercent') };
    const solve = solveAt(200);
    const ids = solve(nodeValues(KEY, attackWeights, glyphBoosts(KEY, glyphs)));
    const asleep = (nodes, layout) => boardGlyphView(board, nodes, layout).sockets.filter((s) => s.glyph && s.state !== 'awake').length;
    expect(asleep(ids, glyphs)).toBe(1);
    const joint = solveWithGlyphs({ boardKey: KEY, weights: attackWeights, glyphs, ids, solve });
    expect(asleep(joint.ids, joint.glyphs)).toBe(0);
    expect(setTotalCost(KEY, joint.ids)).toBeLessThanOrEqual(200);
    expect(joint.value).toBeGreaterThan(boardValue(KEY, attackWeights, ids, glyphs));
  });
  it('tries every empty socket, where taking turns alone stops at a worse one', () => {
    // two glyphs at 400 Ichor: turns alone end 1.3% below the best pair of sockets (every pair solved, 2026-12-23)
    const glyphs = { 'soc_-2,-19': glyph('focus', 'EPIC', 'hpPercent'), 'soc_2,-19': glyph('nexus', 'RARE') };
    const solve = solveAt(400);
    const ids = solve(nodeValues(KEY, attackWeights, glyphBoosts(KEY, glyphs)));
    expect(solveWithGlyphs({ boardKey: KEY, weights: attackWeights, glyphs, ids, solve }).value).toBeCloseTo(37.98, 2);
  });
  it('is never worth less than the best layout on the board solved with the glyphs fixed', () => {
    const glyphs = { [LEFT]: glyph('nexus', 'EPIC'), [RIGHT]: glyph('focus', 'RARE', 'hpPercent'), 'soc_5,-14': glyph('harmony', 'RARE', 'hpPercent', 'attackPercent') };
    for (const capacity of [120, 400]) {
      const solve = solveAt(capacity);
      const ids = solve(nodeValues(KEY, attackWeights, glyphBoosts(KEY, glyphs)));
      const joint = solveWithGlyphs({ boardKey: KEY, weights: attackWeights, glyphs, ids, solve });
      const layout = bestGlyphLayout({ boardKey: KEY, weights: attackWeights, ids, glyphs });
      expect(joint.value).toBeGreaterThanOrEqual(boardValue(KEY, attackWeights, ids, layout) - 1e-9);
    }
  });
});

describe('board glyphs on a candidate', () => {
  const nodes = [...new Set([...areaOf(LEFT), ...areaOf(RIGHT)])];
  const glyphs = { [LEFT]: glyph('focus', 'RARE', 'hpPercent'), 'soc_0,-14': glyph('nexus', 'COMMON') };
  const c = fixture({ nodes, glyphs });
  const s = createBuildSpace(c, 'p1', { toggles: only('boardGlyphs', 'boardAllocation') });
  const B = s.start;
  const moved = { [RIGHT]: glyph('focus', 'RARE', 'attackPercent'), 'soc_0,-14': glyph('nexus', 'COMMON') };

  it('is on for a new setup and off for a setup saved before it existed', () => {
    expect(defaultSetup().space.boardGlyphs).toBe(true);
    expect(normaliseSetup({ space: { transcendence: true, boardAllocation: true } }, c).space.boardGlyphs).toBe(false);
    expect(prepare({ character: c, presetId: 'p1', space: { boardAllocation: true } }).space.toggles.boardGlyphs).toBe(false);
  });
  it('the saved layout is no change, whatever the order of sockets or picks', () => {
    expect(s.key(withGlyphs(B, Object.fromEntries(Object.entries(glyphs).reverse())))).toBe(s.key(B));
    expect(s.key(withGlyphs(B, moved))).not.toBe(s.key(B));
    expect(s.canonical(B)).not.toHaveProperty('boardGlyphs');
  });
  it('an old candidate without the field runs the saved glyphs', () => {
    const old = { ...candidateOf(c, 'p1'), boardAllocation: { boardId: 'default', allocatedNodeIds: nodes.slice(0, 1) } };
    expect(runningBoardOf(c, old).glyphs).toEqual(glyphs);
  });
  it('is legal only with the glyphs the board holds, at their rarity, on stats in reach', () => {
    expect(legalityOf(c, 'p1', withGlyphs(B, moved))).toMatchObject({ ok: true });
    const bad = [
      { [RIGHT]: glyph('focus', 'EPIC', 'attackPercent'), 'soc_0,-14': glyph('nexus', 'COMMON') }, // a raised rarity
      { ...glyphs, [RIGHT]: glyph('nexus', 'COMMON') }, // an invented glyph
      { [LEFT]: glyphs[LEFT] }, // a lost one
      { ...glyphs, [LEFT]: glyph('focus', 'RARE', 'noSuchStat') },
      { ...glyphs, 'soc_9,9': glyphs[LEFT] },
    ];
    for (const layout of bad) {
      expect(boardGlyphViolations(c, withGlyphs(B, layout)).length, JSON.stringify(layout)).toBe(1);
      expect(s.admissible(withGlyphs(B, layout))).toBe(false);
    }
    const off = createBuildSpace(c, 'p1', { toggles: only('boardAllocation') });
    expect(off.admissible(withGlyphs(B, moved))).toBe(false);
  });
  it('lists every glyph change, applies it, and reverts apart from the nodes', () => {
    const X = s.legalise({ ...withGlyphs(B, moved), boardAllocation: { boardId: 'default', allocatedNodeIds: [...nodes, 'n_0,-1'].filter((id, i, a) => a.indexOf(id) === i).slice(1) } });
    const Y = s.legalise(withGlyphs(B, moved));
    const [change] = changesOf(s, B, Y);
    expect(change).toMatchObject({ id: 'boardGlyphs:default', dimension: 'boardGlyphs', scope: 'character' });
    expect(change.toLines).toEqual(['Focus Glyph (Rare, +20%): Socket 1 → Socket 2, boosts Attack (was Max HP)']);
    expect(changeSize(s, B, Y, change)).toBe(1);
    expect(changeSummary([change])).toBe('1 change · Board glyphs');
    expect(s.key(revert(s, B, Y, change))).toBe(s.key(B));
    expect(canonicalise(s, B, Y).inert).toEqual([]);
    expect(materialise(c, 'p1', Y).transcendence.presets[0].glyphs).toEqual(moved);
    expect(materialise(c, 'p1', Y).transcendence.presets[0].allocatedNodeIds).toEqual(c.transcendence.presets[0].allocatedNodeIds);
    // a group of its own in Apply: leaving it out leaves the glyphs
    const row = { candidate: Y, changes: [change], writes: writesOf(s, B, Y) };
    expect(row.writes).toHaveLength(1);
    expect(applyPlan(row, [0]).cand.boardGlyphs).toBeUndefined();
    expect(applyPlan(row).cand.boardGlyphs.glyphs).toEqual(moved);
    // done once the character has it
    expect(appliedChanges(c, 'p1', row)['boardGlyphs:default'].done).toBe(false);
    expect(appliedChanges(normaliseCharacter(materialise(c, 'p1', Y)), 'p1', row)['boardGlyphs:default'].done).toBe(true);
    expect(X).toBeTruthy();
  });
  it('a character without board glyphs still gets the exhaustive search', () => {
    const bare = createBuildSpace(fixture({ nodes, glyphs: {} }), 'p1', { toggles: only('boardGlyphs', 'pet') });
    expect(enumerateJoint(bare, bare.start, new Set(['boardGlyphs', 'pet']))).not.toBeNull();
    expect(enumerateJoint(s, B, new Set(['boardGlyphs']))).toBeNull();
  });
});

describe('a real search', () => {
  // the dummy never hits back: a Max HP boost is worth nothing, an Attack one is
  const nodes = [...new Set([...areaOf(LEFT), ...areaOf(RIGHT)])];
  const effort = { level: 'quick', n0: 8, maxN: 128, randomStarts: 0 };
  it('a moved or re-picked glyph beats the fixed layout, nodes untouched', async () => {
    const c = fixture({ nodes, glyphs: { [LEFT]: glyph('focus', 'EPIC', 'hpPercent'), 'soc_2,-19': glyph('nexus', 'EPIC') } });
    const result = await optimize({ character: c, presetId: 'p1', target: { kind: 'dummy', seconds: 20 }, space: only('boardGlyphs'), effort, seed: 1 });
    expect(result.status).toBe('done');
    const top = result.rows[0];
    expect(top.vsBaseline.verdict).toBe('better');
    expect(top.changes.map((x) => x.dimension)).toEqual(['boardGlyphs']);
    expect(top.candidate.boardAllocation).toBeUndefined();
    expect(top.board?.glyphs ?? top.candidate.boardGlyphs.glyphs).toEqual(top.candidate.boardGlyphs.glyphs);
    expect(legalityOf(c, 'p1', top.candidate).ok).toBe(true);
  });
  it('a glyph the new tree would put to sleep is moved instead, for a better build', async () => {
    const c = fixture({ nodes: areaOf(LEFT), glyphs: { [LEFT]: glyph('nexus', 'EPIC') } });
    const search = (...blocks) => optimize({
      character: c, presetId: 'p1', target: { kind: 'dummy', seconds: 20 }, space: only(...blocks), boardIchorBudget: 250, effort: { ...effort, maxN: 512 }, seed: 1,
    });
    const stateOf = (row) => {
      const ran = runningBoardOf(c, row.candidate);
      expect(setTotalCost(boardKeyFor(c.class), ran.allocatedNodeIds)).toBeLessThanOrEqual(250);
      return boardGlyphView(board, ran.allocatedNodeIds, ran.glyphs).sockets.find((x) => x.glyph).state;
    };
    const [nodesOnly, both] = (await Promise.all([search('boardAllocation'), search('boardAllocation', 'boardGlyphs')])).map((r) => r.rows[0]);
    expect(stateOf(nodesOnly)).toBe('no-neighbour');
    expect(stateOf(both)).toBe('awake');
    expect(both.vsBaseline.delta).toBeGreaterThan(nodesOnly.vsBaseline.delta);
  }, 60000);
});
