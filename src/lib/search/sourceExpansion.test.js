import { describe, it, expect } from 'vitest';
import { fixtureCharacter, equipAncient } from '../build/fixtures.js';
import { normaliseCharacter } from '../model/index.js';
import { boardKeyFor, boardGraph, canAllocateNode, canRemoveNode, setTotalCost, transcendenceBonuses, validateAllocation } from '../transcendence.js';
import { sigilBySpecies } from '../game/sigils.js';
import { AWAKENING_PATHS } from '../game/awakening.js';
import { awakeningPointsForLevel, effectiveTranscendencePreset } from '../model/legality.js';
import { BLOCKS, createBuildSpace, candidateOf, materialise, runningBoardOf } from './space.js';
import { canonicalBoardAllocation, boardCapacity, normaliseIchorBudget } from './boardAllocation.js';
import { awakeningCap } from './awakeningChoices.js';
import { legalityOf } from './legality.js';
import { changesOf, writesOf, revert, addChange, canonicalise } from './effect.js';
import { defaultSetup, normaliseSetup, requestOf, setupFromRun } from '../ui/optimiserSetup.js';
import { applyPlan, freesNodesText, resultText, sideEffectsOf, viewResult, viewRun } from '../ui/optimiserView.js';
import { applyCandidate } from './patch.js';
import { prepare, optimize, optimizeMore, enumerateJoint } from './search.js';
import { estimateRun } from './estimate.js';
import { normaliseRun, runFromResult } from '../model/runs.js';

const IDLE = 'sig_13,-25';
/** The Warrior fixture: its default board holds an Ancient node that no preset equips. */
function idleNodeRow(pickOf, options = {}) {
  const c = fixtureCharacter('WARRIOR');
  const s = createBuildSpace(c, 'p1', { toggles: only('relics', 'boardAllocation'), ...options });
  const X = pickOf(s);
  const changes = changesOf(s, s.start, X);
  const row = { key: s.key(X), rank: 1, candidate: X, changes, writes: writesOf(s, s.start, X, changes) };
  const nodesAfter = (plan) => applyCandidate(c, 'p1', plan.cand, { include: plan.include }).transcendence.presets[0].allocatedNodeIds;
  return { c, s, X, row, nodesAfter, group: row.writes.findIndex((g) => g.owner.freesNodes) };
}

const only = (...ids) => Object.fromEntries(BLOCKS.map((id) => [id, ids.includes(id)]));
const start = 'n_0,-1', middle = 'n_0,-2';
function fixture(cls = 'WARRIOR') {
  const raw = structuredClone(fixtureCharacter(cls));
  raw.level = 100;
  raw.presets.forEach((p) => { p.ancientSigilSpecies = null; });
  const graph = boardGraph(boardKeyFor(cls));
  const left = graph.neighbors.get(middle).find((id) => ![start, 'core'].includes(id) && id !== 'n_0,-3');
  raw.transcendence = { activePresetId: 'default', presets: [
    { id: 'default', name: 'Default', allocatedNodeIds: [start, middle, left] },
    { id: 'other', name: 'Other', allocatedNodeIds: [start] },
  ] };
  return normaliseCharacter(raw);
}
const spaceOf = (c = fixture(), options = {}) => createBuildSpace(c, 'p1', { toggles: only('boardAllocation', 'awakening'), ...options });
const domain = (s, id, cand = s.start) => s.blocks.find((b) => b.id === id).domain(cand);

describe('board reallocation and Awakening search', { timeout: 120000 }, () => {
  it('enables new board reallocation only for fresh setups and keeps Awakening opt-in', () => {
    const c = fixture();
    expect(defaultSetup().space).toMatchObject({ boardAllocation: true, awakening: false });
    expect(normaliseSetup({ space: { transcendence: true } }, c).space).toMatchObject({ boardAllocation: false, awakening: false });
    expect(prepare({ character: c, presetId: 'p1', space: { transcendence: true } }).space.toggles.boardAllocation).toBe(false);
    expect(normaliseIchorBudget(-1)).toBeNull();
    expect(normaliseIchorBudget(1.5)).toBeNull();
    expect(normaliseIchorBudget(0)).toBe(0);
  });
  it('canonicalises unchanged allocations and Awakening; allocations are sets, not click order', () => {
    const c = fixture(), s = spaceOf(c), B = s.start;
    expect(canonicalBoardAllocation(c, { boardId: 'default', allocatedNodeIds: [...c.transcendence.presets[0].allocatedNodeIds].reverse() })).toBeNull();
    expect(s.key({ ...B, awakening: { ...c.awakening } })).toBe(s.key(B));
  });
  it('reuses only saved Ichor by default, permits explicit capacity and never creates a board', () => {
    const c = fixture(), s = spaceOf(c), key = boardKeyFor(c.class);
    const capacity = setTotalCost(key, c.transcendence.presets[0].allocatedNodeIds);
    expect(boardCapacity(c, s.start, 'default', null)).toBe(capacity);
    expect(domain(s, 'boardAllocation').length).toBeGreaterThan(0);
    for (const cand of domain(s, 'boardAllocation')) {
      const ids = runningBoardOf(c, cand).allocatedNodeIds;
      expect(validateAllocation(key, ids)).not.toBeNull();
      expect(setTotalCost(key, ids)).toBeLessThanOrEqual(capacity);
      expect(legalityOf(c, 'p1', cand)).toMatchObject({ ok: true });
      expect(materialise(c, 'p1', cand).transcendence.presets).toHaveLength(2);
    }
    const expanded = spaceOf(c, { boardIchorBudget: capacity + 100 });
    expect(domain(expanded, 'boardAllocation').some((cand) => setTotalCost(key, runningBoardOf(c, cand).allocatedNodeIds) > capacity)).toBe(true);
  });
  it('offers compound routes to notables with legal leaf trimming rather than needing path nodes to win alone', () => {
    const c = fixture(), s = spaceOf(c, { boardIchorBudget: 100 });
    const graph = boardGraph(boardKeyFor(c.class));
    const moves = domain(s, 'boardAllocation');
    expect(moves.some((cand) => cand.boardAllocation?.allocatedNodeIds.some((id) => graph.byId.get(id).kind === 'notable'))).toBe(true);
    for (const cand of moves) expect(validateAllocation(boardKeyFor(c.class), cand.boardAllocation?.allocatedNodeIds ?? c.transcendence.presets[0].allocatedNodeIds)).not.toBeNull();
  });
  it('drops board moves that another move, or the current board, matches or beats on every stat (simulation.md §Build space, Dominance)', () => {
    const c = fixture(), s = spaceOf(c, { boardIchorBudget: 100 });
    const all = domain(createBuildSpace(c, 'p1', { toggles: only('boardAllocation', 'awakening'), boardIchorBudget: 100, pruneDominated: false }), 'boardAllocation');
    const kept = domain(s, 'boardAllocation');
    const pruned = s.pruned('boardAllocation', s.start);
    expect(pruned.length).toBeGreaterThan(0);
    expect(kept.length + pruned.length).toBe(all.length);
    const totals = (alloc) => s.fighterOf(alloc === null ? s.start : s.legalise({ ...s.start, boardAllocation: alloc })).stats;
    for (const p of pruned) {
      expect(p.reason).toBe('dominated');
      const [me, by] = [totals(p.id), totals(p.by)];
      for (const [k, v] of Object.entries(me)) if (typeof v === 'number') expect(by[k], k).toBeGreaterThanOrEqual(v);
    }
  });
  it("says what a board change does to the board's stats, gains first, counting every node that moves", () => {
    const c = fixture(), s = spaceOf(c, { boardIchorBudget: 100 }), key = boardKeyFor(c.class);
    const builds = [s.start, ...domain(s, 'boardAllocation')], bonuses = (cand) => transcendenceBonuses(key, runningBoardOf(c, cand).allocatedNodeIds);
    let both = 0;
    for (let i = 1; i < builds.length; i++) { // from each board to the next, so nodes come off as well as go on
      const change = changesOf(s, builds[i - 1], builds[i], { bundles: false }).find((x) => x.dimension === 'boardAllocation');
      const was = bonuses(builds[i - 1]), now = bonuses(builds[i]);
      const moved = [...new Set([...Object.keys(was), ...Object.keys(now)])].map((k) => (now[k] ?? 0) - (was[k] ?? 0)).filter((d) => Math.abs(d) > 1e-9);
      const signs = change.net === 'the same stats' ? [] : change.net.split(', ').map((t) => (/ \+[\d.]+%?$/.test(t) ? 1 : / −[\d.]+%?$/.test(t) ? -1 : 0));
      expect(signs).toEqual([...moved.filter((d) => d > 0).map(() => 1), ...moved.filter((d) => d < 0).map(() => -1)]);
      if (new Set(signs).size === 2) both++;
    }
    expect(both).toBeGreaterThan(0);
  });
  it.each(['WARRIOR', 'SENTINEL', 'MYSTIC', 'NECROMANCER'])('has legal candidates in both realms and modes for %s', (cls) => {
    const c = fixture(cls);
    for (const realm of ['base', 'oblivion']) for (const mode of ['pve', 'pvp']) {
      const s = spaceOf(c, { realm, mode });
      for (const cand of [...domain(s, 'boardAllocation'), ...domain(s, 'awakening')]) expect(legalityOf(c, 'p1', cand)).toMatchObject({ ok: true });
    }
  });
  it('rejects duplicate, disconnected, socket, core and unknown nodes, nonexistent boards and wrong selected boards', () => {
    const c = fixture(), B = candidateOf(c, 'p1'), graph = boardGraph(boardKeyFor(c.class));
    const socket = [...graph.byId.values()].find((n) => n.kind === 'socket').id;
    for (const allocatedNodeIds of [[start, start], [middle], [socket], ['core'], ['missing'], 'bad']) {
      expect(legalityOf(c, 'p1', { ...B, boardAllocation: { boardId: 'default', allocatedNodeIds } }).ok).toBe(false);
    }
    for (const boardId of ['missing', 'other']) expect(legalityOf(c, 'p1', { ...B, boardAllocation: { boardId, allocatedNodeIds: [] } }).ok).toBe(false);
  });
  it('uses the actual active board below link unlock and respects the board unlock gate', () => {
    const c = fixture(); c.level = 54;
    expect(domain(spaceOf(c), 'boardAllocation')).toEqual([]);
    c.level = 56; c.presets[0].transcendencePresetId = 'other';
    const s = spaceOf(c);
    expect(effectiveTranscendencePreset(c, c.presets[0]).id).toBe('default');
    for (const cand of domain(s, 'boardAllocation')) expect(cand.boardAllocation.boardId).toBe('default');
  });
  it('preserves the node of an equipped Ancient and its connectivity through all generated moves', () => {
    const c = equipAncient(fixtureCharacter('WARRIOR'), 'FLAMEBORN'), s = spaceOf(c);
    const required = sigilBySpecies(s.start.ancientSigilSpecies).transcendenceNode;
    expect(required).toBeTruthy();
    for (const cand of domain(s, 'boardAllocation')) {
      expect(runningBoardOf(c, cand).allocatedNodeIds).toContain(required);
      expect(cand.ancientSigilSpecies).toBe(s.start.ancientSigilSpecies);
    }
  });
  it('one move paths to an Ancient node and equips it (the node grants it); one frees the node and unequips it', () => {
    const raw = structuredClone(fixtureCharacter('WARRIOR'));
    const node = sigilBySpecies('FLAMEBORN').transcendenceNode;
    for (const b of raw.transcendence.presets) b.allocatedNodeIds = b.allocatedNodeIds.filter((id) => !id.startsWith('sig_'));
    for (const sp of ['FLAMEBORN', 'EARTHWARDEN']) delete raw.sigils.owned[sp];
    const c = normaliseCharacter(raw);
    expect(c.sigils.owned.FLAMEBORN).toBeUndefined();
    const s = createBuildSpace(c, 'p1', { toggles: only('boardAllocation', 'ancient'), boardIchorBudget: 1e6 });
    expect(s.start.ancientSigilSpecies).toBeNull();
    const joint = domain(s, 'boardAllocation').filter((x) => x.ancientSigilSpecies === 'FLAMEBORN');
    expect(joint.length).toBeGreaterThan(0);
    for (const x of joint) {
      expect(runningBoardOf(c, x).allocatedNodeIds).toContain(node);
      expect(x.sigilSpecies).toHaveLength(2); // the Ancient takes one of the three slots
      expect(legalityOf(c, 'p1', x).ok).toBe(true);
      expect(materialise(c, 'p1', x).sigils.owned.FLAMEBORN).toEqual({ level: 1 });
    }
    // the reverse: from the equipped Ancient, a single move gives up the node and the Ancient together
    const from = joint[0];
    const back = domain(s, 'boardAllocation', from).filter((x) => x.ancientSigilSpecies === null);
    expect(back.length).toBeGreaterThan(0);
    for (const x of back) expect(runningBoardOf(c, x).allocatedNodeIds).not.toContain(node);
  });
  it('never writes a board holding an Ancient node its build does not equip; unequipping gives the node back', () => {
    const raw = structuredClone(fixtureCharacter('WARRIOR'));
    for (const b of raw.transcendence.presets) b.allocatedNodeIds = b.allocatedNodeIds.filter((id) => !id.startsWith('sig_'));
    for (const sp of ['FLAMEBORN', 'EARTHWARDEN']) delete raw.sigils.owned[sp];
    raw.presets[1].ancientSigilSpecies = null;
    const c = normaliseCharacter(raw);
    const s = createBuildSpace(c, 'p1', { toggles: only('boardAllocation', 'ancient'), boardIchorBudget: 1e6 });
    const idle = (x) => (runningBoardOf(c, x).allocatedNodeIds ?? []).filter((id) => id.startsWith('sig_')
      && id !== sigilBySpecies(x.ancientSigilSpecies)?.transcendenceNode);
    const moves = domain(s, 'boardAllocation');
    expect(moves.length).toBeGreaterThan(0);
    for (const x of moves) expect(idle(x)).toEqual([]);
    // equipped, then unequipped through the ancient block: the node goes too
    const equipped = moves.find((x) => x.ancientSigilSpecies === 'FLAMEBORN');
    const off = domain(s, 'ancient', equipped).find((x) => x.ancientSigilSpecies === null);
    expect(idle(off)).toEqual([]);
    expect(runningBoardOf(c, off).allocatedNodeIds).not.toContain(sigilBySpecies('FLAMEBORN').transcendenceNode);
  });
  it('dropping an equipped Ancient frees its node in the same change; canonicalise cannot put the node back', () => {
    const raw = equipAncient(structuredClone(fixtureCharacter('WARRIOR')), 'FLAMEBORN');
    raw.presets[1].ancientSigilSpecies = null;
    const c = normaliseCharacter(raw);
    const node = sigilBySpecies('FLAMEBORN').transcendenceNode;
    const s = createBuildSpace(c, 'p1', { toggles: only('boardAllocation', 'ancient', 'sigils') });
    expect(s.start.ancientSigilSpecies).toBe('FLAMEBORN');
    const off = domain(s, 'ancient').find((x) => x.ancientSigilSpecies === null);
    expect(runningBoardOf(c, off).allocatedNodeIds).not.toContain(node);
    const { candidate } = canonicalise(s, s.start, off);
    expect(candidate.ancientSigilSpecies).toBeNull();
    expect(runningBoardOf(c, candidate).allocatedNodeIds).not.toContain(node);
    // a node the saved board already leaves idle (no preset equips its Ancient) is given back by the start
    // itself, so every result carries the freeing; the Ancient block can still take it back with the Ancient
    const idle = normaliseCharacter({ ...structuredClone(c), presets: c.presets.map((p) => ({ ...p, ancientSigilSpecies: null })) });
    expect(runningBoardOf(idle, candidateOf(idle, idle.presets[0])).allocatedNodeIds).toContain(node);
    const t = createBuildSpace(idle, 'p1', { toggles: only('boardAllocation', 'ancient', 'sigils') });
    expect(runningBoardOf(idle, t.start).allocatedNodeIds).not.toContain(node);
    for (const x of domain(t, 'sigils')) expect(runningBoardOf(idle, x).allocatedNodeIds).not.toContain(node);
    const back = domain(t, 'ancient').find((x) => x.ancientSigilSpecies === 'FLAMEBORN');
    expect(runningBoardOf(idle, back).allocatedNodeIds).toContain(node);
    // with board reallocation off the board is never touched
    const u = createBuildSpace(idle, 'p1', { toggles: only('sigils') });
    for (const x of domain(u, 'sigils')) expect(x.boardAllocation ?? null).toBeNull();
  });
  it('materialises only the chosen existing board and Awakening immutably, with shared-preset effects', () => {
    const c = fixture(), before = structuredClone(c), s = spaceOf(c, { boardIchorBudget: 10 });
    const X = { ...domain(s, 'boardAllocation')[0], awakening: { path: 'RADIANT', level: awakeningCap(c) } };
    const next = materialise(c, 'p1', X);
    expect(next.transcendence.presets[1]).toBe(c.transcendence.presets[1]);
    expect(next.transcendence.activePresetId).toBe(c.transcendence.activePresetId);
    expect(next.awakening).toEqual(X.awakening);
    expect(c).toEqual(before);
    const changes = changesOf(s, s.start, X);
    for (const change of changes) {
      expect(change.scope).toBe('character');
      expect(change.sideEffects.some((e) => e.presetId === 'p2')).toBe(true);
      expect(change.costNote).toMatch(/unknown|earned/);
      expect(legalityOf(c, 'p1', s.legalise(addChange(s, s.start, X, change))).ok).toBe(true);
    }
    expect(s.fighterOf(X).stats).not.toEqual(s.fighterOf(s.start).stats);
  });
  it('can exclude board and Awakening groups independently of each other and of sigil conditions', () => {
    const c = fixture(), s = spaceOf(c, { boardIchorBudget: 10 });
    const X = { ...domain(s, 'boardAllocation')[0], awakening: { path: 'RADIANT', level: 15 } };
    const changes = changesOf(s, s.start, X), writes = writesOf(s, s.start, X, changes);
    const row = { candidate: X, changes, writes };
    const bi = writes.findIndex((g) => g.owner.boardId), ai = writes.findIndex((g) => g.changeIds.includes('awakening'));
    expect(applyPlan(row, [bi]).cand.boardAllocation).toBeUndefined();
    expect(applyPlan(row, [bi]).cand.awakening).toEqual(X.awakening);
    expect(applyPlan(row, [ai]).cand.boardAllocation).toEqual(X.boardAllocation);
    expect(applyPlan(row, [ai]).cand.awakening).toBeUndefined();
    expect(s.key(revert(s, s.start, X, 'awakening'))).toBe(s.key(domain(s, 'boardAllocation')[0]));
  });
  it('says that a row without a board change also frees an idle Ancient node, and Apply can leave that out', () => {
    const { c, s, X, row, nodesAfter, group } = idleNodeRow((s) => domain(s, 'relics')[0]);
    expect(c.transcendence.presets[0].allocatedNodeIds).toContain(IDLE);
    expect(row.changes.map((x) => x.id)).toEqual(['relics']); // not a change: it alters no fight and is not counted
    expect(row.writes).toHaveLength(2);
    expect(row.writes[group]).toMatchObject({ scope: 'character', changeIds: [], owner: { boardId: 'default', freesNodes: [{ id: IDLE, at: '(13, -25)' }] } });
    expect(freesNodesText(row.writes[group])).toBe('Also frees idle Ancient node (13, -25): no preset on this board equips its sigil.');
    expect(sideEffectsOf(row).map((e) => e.presetId)).toEqual(['p2']);
    expect(nodesAfter(applyPlan(row))).not.toContain(IDLE);
    const without = applyPlan(row, [group]);
    expect(without).toMatchObject({ include: ['preset'], writesCount: 1 });
    expect(without.cand.boardAllocation).toBeUndefined();
    expect(legalityOf(c, 'p1', without.cand).ok).toBe(true);
    expect(nodesAfter(without)).toContain(IDLE);
    // the row's own candidate keeps the freeing, so Run more still finds it by its key
    expect(s.key(row.candidate)).toBe(s.key(X));
    expect(row.candidate.boardAllocation.allocatedNodeIds).not.toContain(IDLE);
  });
  it('a row that does change the board names the idle node among the removed ones instead', () => {
    const { row, group } = idleNodeRow((s) => domain(s, 'boardAllocation').find((x) => x.boardAllocation), { boardIchorBudget: 1e6 });
    expect(group).toBe(-1);
    const board = row.changes.find((x) => x.id === 'board:default');
    expect(board.from).toMatch(/\(13, -25\)/);
    // the Ichor in use before is the saved board's, the idle node included
    const saved = fixtureCharacter('WARRIOR').transcendence.presets[0].allocatedNodeIds;
    expect(board.costNote).toContain(`Ichor in use: ${setTotalCost(boardKeyFor('WARRIOR'), saved)} →`);
  });
  it('a row that ends with the saved board lists no board change, for its own board or the one it leaves', () => {
    const raw = structuredClone(fixtureCharacter('WARRIOR'));
    raw.transcendence.presets.push({ id: 'other', name: 'Other', allocatedNodeIds: [] });
    const c = normaliseCharacter(raw);
    const s = createBuildSpace(c, 'p1', { toggles: only('sigils', 'ancient', 'transcendence', 'boardAllocation') });
    const picks = {
      ancient: domain(s, 'ancient').find((x) => x.ancientSigilSpecies === 'FLAMEBORN'), // its node is on the saved board
      transcendence: domain(s, 'transcendence').find((x) => x.transcendencePresetId === 'other'),
    };
    for (const [id, X] of Object.entries(picks)) {
      const changes = changesOf(s, s.start, X), writes = writesOf(s, s.start, X, changes);
      expect(changes.map((x) => x.id)).toContain(id);
      expect(changes.some((x) => x.id.startsWith('board:'))).toBe(false);
      expect(writes.map((g) => g.scope)).toEqual(['preset']);
      const plan = applyPlan({ candidate: X, changes, writes });
      const after = applyCandidate(c, 'p1', plan.cand, { include: plan.include });
      expect(after.transcendence.presets.map((p) => p.allocatedNodeIds)).toEqual(c.transcendence.presets.map((p) => p.allocatedNodeIds));
      // taking the change back gives the start's board again, not the saved one with the idle node on it
      const back = changes.reduce((x, ch) => s.legalise(revert(s, s.start, x, ch)), X);
      expect(back.boardAllocation).toEqual(s.start.boardAllocation);
    }
  });
  it('no entry when the board may not change, or under a Combat Power floor, where the node is kept', () => {
    expect(idleNodeRow((s) => domain(s, 'relics')[0], { toggles: only('relics') }).group).toBe(-1);
    expect(idleNodeRow((s) => domain(s, 'relics')[0], { powerFloor: 1 }).group).toBe(-1);
  });
  it('the entry survives a saved run; a run saved before it existed applies as it did', () => {
    const { c, row, nodesAfter, group } = idleNodeRow((s) => domain(s, 'relics')[0]);
    const request = prepare({ character: c, presetId: 'p1', space: only('relics', 'boardAllocation') }).requestEcho;
    const save = (r) => normaliseRun(JSON.parse(JSON.stringify(runFromResult({ schema: 'optimiser-result/2', request, rows: [r] }))));
    const saved = viewRun(save(row)).rows[0];
    expect(saved.writes).toEqual(row.writes);
    expect(nodesAfter(applyPlan(saved, [group]))).toContain(IDLE);
    const old = viewRun(save({ ...row, writes: row.writes.filter((_, i) => i !== group) })).rows[0];
    expect(old.writes.map(freesNodesText)).toEqual(['']);
    expect(applyPlan(old)).toMatchObject({ writesCount: 1, include: ['preset', 'character', 'mount'] });
    expect(nodesAfter(applyPlan(old))).not.toContain(IDLE);
  });
  it('an optimiser result lists it on every row that leaves the board alone, also as text', async () => {
    const raw = structuredClone(fixtureCharacter('WARRIOR'));
    raw.presets[0].relicIds = [];
    const c = normaliseCharacter(raw);
    const r = await optimize({ character: c, presetId: 'p1', target: { kind: 'dummy', seconds: 10 }, space: only('relics', 'boardAllocation'), effort: { level: 'quick', n0: 8, maxN: 16, randomStarts: 0, delta: 0.1 }, seed: 1 });
    const alone = r.rows.filter((x) => !x.changes.some((ch) => ch.id.startsWith('board:')));
    expect(alone.length).toBeGreaterThan(0);
    for (const x of alone) expect(x.writes.filter((g) => g.owner.freesNodes)).toHaveLength(1);
    expect(resultText(viewResult(r))).toMatch(/- Also frees idle Ancient node \(13, -25\)/);
    const more = await optimizeMore({ character: c, result: r, rowKeys: [alone[0].key], targetN: 32 });
    expect(more.more.rowKeys).toEqual([alone[0].key]);
    expect(more.rows.find((x) => x.key === alone[0].key).writes).toEqual(alone[0].writes);
  });
  it('bundles selecting a new board with its allocation and prevents splitting them in Apply', () => {
    const c = fixtureCharacter('WARRIOR');
    c.transcendence.presets.push({ id: 'other', name: 'Other', allocatedNodeIds: [] });
    const s = spaceOf(c, { boardIchorBudget: 100000 });
    const X = s.legalise({ ...s.start, transcendencePresetId: 'other', boardAllocation: {
      boardId: 'other', allocatedNodeIds: [...c.transcendence.presets[0].allocatedNodeIds] } });
    expect(legalityOf(c, 'p1', X).ok).toBe(true);
    const changes = changesOf(s, s.start, X), writes = writesOf(s, s.start, X, changes);
    const board = changes.find((c) => c.id === 'board:other');
    expect(board.bundle).toContain('transcendence');
    expect(legalityOf(c, 'p1', s.legalise(addChange(s, s.start, X, board))).ok).toBe(true);
    const row = { candidate: X, changes, writes };
    const i = writes.findIndex((g) => g.owner.boardId);
    expect(applyPlan(row, [i]).blockReason).toMatch(/together/);
    expect(applyPlan(row, writes.map((_, i) => i)).blockReason).toBeUndefined();
  });
  it.each([44, 45, 50, 59, 100])('searches valid actual Awakening levels at character level %i', (level) => {
    const c = fixture(); c.level = level; c.awakening = { path: null, level: 0 };
    const s = spaceOf(c), values = domain(s, 'awakening');
    expect(values).toHaveLength(Object.keys(AWAKENING_PATHS).length * awakeningPointsForLevel(level));
    for (const cand of values) expect(legalityOf(c, 'p1', cand).violations.filter((v) => v.gate === 'awakening')).toEqual([]);
  });
  it('rejects invalid paths, locked/fractional/too-high levels and same-path downgrades', () => {
    const c = fixture(), B = candidateOf(c, 'p1');
    for (const awakening of [{ path: 'BAD', level: 1 }, { path: 'SHADOW', level: 0 }, { path: 'SHADOW', level: 9 },
      { path: 'RADIANT', level: 1.5 }, { path: 'RADIANT', level: 16 }, []]) expect(legalityOf(c, 'p1', { ...B, awakening }).ok).toBe(false);
    c.level = 44;
    expect(legalityOf(c, 'p1', { ...B, awakening: { path: 'RADIANT', level: 1 } }).ok).toBe(false);
  });
  it('rejects disallowed progression and over-capacity candidates without changing the engine rules', () => {
    const c = fixture(), enabled = spaceOf(c, { boardIchorBudget: 100 });
    const board = domain(enabled, 'boardAllocation').find((x) => x.boardAllocation.allocatedNodeIds.length > 3);
    expect(board).toBeTruthy();
    expect(spaceOf(c, { boardIchorBudget: 0 }).admissible(board)).toBe(false);
    const disabled = createBuildSpace(c, 'p1', { toggles: only() });
    expect(disabled.admissible(board)).toBe(false);
    expect(disabled.admissible({ ...disabled.start, awakening: { path: 'RADIANT', level: 15 } })).toBe(false);
  });
  it('preserves capacities/permissions in request keys, history, reruns and local estimates', () => {
    const c = fixture(), setup = normaliseSetup({ ...defaultSetup(), boardIchorBudget: 100, space: only('boardAllocation', 'awakening') }, c);
    const req = requestOf(setup, c), prep = prepare(req);
    expect(prep.requestEcho.boardIchorBudget).toBe(100);
    expect(prepare({ ...req, boardIchorBudget: 99 }).requestKey).not.toBe(prep.requestKey);
    expect(enumerateJoint(prep.space, prep.space.start, new Set(['boardAllocation']))).toBeNull();
    expect(estimateRun(req).strategy).toBe('local');
    const X = domain(prep.space, 'boardAllocation')[0], changes = changesOf(prep.space, prep.space.start, X);
    const run = runFromResult({ schema: 'optimiser-result/2', request: prep.requestEcho, rows: [{ candidate: X, changes, writes: writesOf(prep.space, prep.space.start, X, changes) }] });
    expect(run.boardIchorBudget).toBe(100);
    expect(run.detail.rows[0].changes[0].costNote).toMatch(/Ichor/);
    expect(setupFromRun(run, c)).toMatchObject({ boardIchorBudget: 100, space: { boardAllocation: true, awakening: true } });
  });
  it('confirms real board and Awakening proposals and retains them in Run more', async () => {
    const c = fixture(); c.transcendence.presets[0].allocatedNodeIds = []; c.awakening = { path: null, level: 0 };
    const req = { character: c, presetId: 'p1', target: { kind: 'dummy', seconds: 2 },
      space: only('boardAllocation', 'awakening'), boardIchorBudget: 5, effort: { level: 'quick', n0: 4, maxN: 16, randomStarts: 0 }, seed: 1 };
    const result = await optimize(req);
    expect(result.status).toBe('done');
    expect(result.search.strategy).toBe('local');
    expect(result.rows.length).toBeGreaterThan(0);
    for (const row of result.rows) {
      expect(legalityOf(c, 'p1', row.candidate).ok).toBe(true);
      expect(row.changes.some((c) => c.dimension === 'awakening' || c.dimension === 'boardAllocation')).toBe(true);
      expect(row.changes.every((c) => c.costNote)).toBe(true);
      expect(applyPlan(row).blockReason).toBeUndefined();
      expect(canonicalise(prepare(req).space, candidateOf(c, 'p1'), row.candidate).inert).toEqual([]);
    }
    const more = await optimizeMore({ character: c, result, rowKeys: [result.rows[0].key], targetN: 32 });
    expect(more.request.boardIchorBudget).toBe(5);
    expect(more.rows[0].changes.some((c) => c.costNote)).toBe(true);
  });
  it('with Ichor to spare on a damage target no row adds a dead-end node that does nothing for it', async () => {
    // the training dummy never hits back, so Max HP, HP Regen, Damage Reduction and Block change no fight
    const idle = new Set(['hpPercent', 'hpRegenFlat', 'damageReductionFlat', 'blockChanceFlat']);
    const c = fixture(), key = boardKeyFor(c.class), graph = boardGraph(key);
    const saved = c.transcendence.presets[0].allocatedNodeIds;
    const req = { character: c, presetId: 'p1', target: { kind: 'dummy', seconds: 10 },
      space: only('boardAllocation'), boardIchorBudget: setTotalCost(key, saved) + 40, effort: { level: 'quick', n0: 8, maxN: 64, randomStarts: 0 }, seed: 1 };
    const result = await optimize(req);
    expect(result.status).toBe('done');
    const rows = result.rows.filter((r) => r.candidate.boardAllocation);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const ids = row.candidate.boardAllocation.allocatedNodeIds;
      expect(setTotalCost(key, ids)).toBeLessThanOrEqual(req.boardIchorBudget);
      for (const id of ids) {
        if (saved.includes(id) || !graph.byId.get(id).stats.every((st) => idle.has(st.stat))) continue;
        expect(canRemoveNode(key, ids, id), `${id} only adds a stat the dummy ignores, and nothing hangs off it`).toBe(false);
      }
    }
    // the search spends the spare Ichor on the board: the best row adds nodes that pay
    expect(result.rows[0].candidate.boardAllocation.allocatedNodeIds.length).toBeGreaterThan(saved.length);
  });
});
