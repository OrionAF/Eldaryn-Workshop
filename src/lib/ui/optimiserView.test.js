import { describe, it, expect } from 'vitest';
import {
  orientContrast, orientRow, viewResult, viewRun, legacyRows, progressSegments, progressLine, bestLine, canStopEarly, effortPlan,
  changeSummary, changeIdLabel, bundleText, onlyWith, dimensionLabel,
  setGroup, enabledCount, toggleTotal, SPACE_GROUPS, applyPlan, sideEffectsOf, fmtDuration, optimiserJobChips, resultText, realmText, goalWinRate,
} from './optimiserView.js';
import { runFromResult } from '../model/runs.js';
import { BLOCKS } from '../search/space.js';
import { dpsResult, ttkResult, richResult, legacyRun, pushResult } from '../__fixtures__/optimiser/index.js';

describe('orientContrast', () => {
  it('flips a time contrast so positive means faster, swapping the bounds', () => {
    const c = orientContrast({ delta: -300, lo: -500, hi: -100, pct: -0.1, higherIsBetter: false, basis: 'quantile', verdict: 'better' });
    expect(c).toMatchObject({ delta: 300, lo: 100, hi: 500, pct: 0.1, verdict: 'better' });
  });
  it('leaves a higher-is-better contrast as it is', () => {
    const c = { delta: 5, lo: 1, hi: 9, higherIsBetter: true, verdict: 'better' };
    expect(orientContrast(c)).toBe(c);
  });
  it('a win-rate fallback never lands in the time table: numbers move to winRate', () => {
    const c = orientContrast({ delta: 0.2, lo: 0.1, hi: 0.3, higherIsBetter: true, basis: 'winRate', verdict: 'better' });
    expect(c.delta).toBeNull();
    expect(c.lo).toBeNull();
    expect(c.winRate).toEqual({ delta: 0.2, lo: 0.1, hi: 0.3 });
  });
  it('keeps null contrasts null (provisional rows)', () => {
    expect(orientContrast(null)).toBeNull();
    expect(orientRow({ vsBaseline: null, changes: [{ own: null, needed: null }], remainder: null }).changes[0].own).toBeNull();
  });
});

describe('viewResult', () => {
  it('a recorded TTK result reads positive (faster) in its own unit, and the domain covers every mark', () => {
    const r = ttkResult();
    expect(r.rows[0].vsBaseline.delta).toBeLessThan(0); // raw: ms of the quantile difference
    const v = viewResult(r);
    expect(v.unit).toBe('ms');
    expect(v.rows[0].vsBaseline.delta).toBeGreaterThan(0);
    expect(v.domain.max).toBeGreaterThanOrEqual(v.rows[0].vsBaseline.hi);
    expect(v.domain.min).toBeLessThanOrEqual(0);
  });
  it('withholds a row that lists no change and says how many', () => {
    const r = dpsResult();
    r.rows[1].changes = [];
    const v = viewResult(r);
    expect(v.rows).toHaveLength(2);
    expect(v.withheld).toBe(1);
    expect(v.rows.every((row) => row.changes.length > 0)).toBe(true);
  });
  it('gives the baseline a changes array so the row renders', () => {
    const r = dpsResult();
    delete r.baseline.changes;
    expect(viewResult(r).baseline.changes).toEqual([]);
  });
  it('a baseline with no value says why, and an all-win-rate fallback draws the axis in win-rate points (backlog §6)', () => {
    const r = ttkResult();
    r.baseline.value = { ...r.baseline.value, est: null, lo: null, hi: null };
    r.baseline.aux = { ...(r.baseline.aux ?? {}), winRate: { est: 0.18, lo: 0.1, hi: 0.28, n: 64 } };
    r.rows.forEach((row, i) => {
      row.aux = { ...(row.aux ?? {}), winRate: { est: 0.4 + i / 100, lo: 0.3, hi: 0.5, n: 64 } };
      row.vsBaseline = { ...row.vsBaseline, basis: 'winRate', delta: 0.2, lo: 0.1, hi: 0.3 };
    });
    const v = viewResult(r);
    expect(v.baseline.valueNote).toBe('Rarely clears: 18% win rate; compared by win rate');
    expect(v.unit).toBe('p');
    expect(v.rows[0].vsBaseline).toMatchObject({ delta: 0.2, lo: 0.1, hi: 0.3 });
    expect(v.rows[0].value.est).toBeCloseTo(0.4);
    expect(v.baseline.value.est).toBeCloseTo(0.18);
    expect(v.domain.max).toBeGreaterThanOrEqual(0.3);
  });
  it('a baseline with no value and rows still on time keeps the time axis but says why', () => {
    const r = ttkResult();
    r.baseline.value = { ...r.baseline.value, est: null, lo: null, hi: null };
    r.baseline.aux = { ...(r.baseline.aux ?? {}), winRate: { est: 0.18, lo: 0.1, hi: 0.28, n: 64 } };
    const v = viewResult(r);
    expect(v.unit).toBe('ms');
    expect(v.baseline.valueNote).toMatch(/^Rarely clears: 18% win rate/);
  });
  it('a DPS run with a fight length reads as damage per fight: every figure times the seconds, pct unchanged', () => {
    const r = dpsResult();
    const raw = viewResult(r);
    expect(raw.unit).toBe('dps');
    expect(raw.window).toBeNull();
    r.objective = { ...r.objective, window: 20 };
    const v = viewResult(r);
    expect(v.unit).toBe('damage');
    expect(v.window).toBe(20);
    expect(v.baseline.value.est).toBeCloseTo(raw.baseline.value.est * 20);
    expect(v.rows[0].value.hi).toBeCloseTo(raw.rows[0].value.hi * 20);
    expect(v.rows[0].vsBaseline.delta).toBeCloseTo(raw.rows[0].vsBaseline.delta * 20);
    expect(v.rows[0].vsBaseline.lo).toBeCloseTo(raw.rows[0].vsBaseline.lo * 20);
    expect(v.rows[0].vsBaseline.pct).toBe(raw.rows[0].vsBaseline.pct);
    expect(v.domain.max).toBeGreaterThanOrEqual(v.rows[0].vsBaseline.hi);
  });
  it('a failed result has no rows', () => {
    expect(viewResult({ status: 'failed', objective: { unit: 'dps' }, rows: [], baseline: null }).rows).toEqual([]);
  });
});

describe('saved runs', () => {
  it('a schema 2 run renders as recorded', () => {
    const run = runFromResult(richResult(), { id: 'r1' });
    const v = viewRun(run);
    expect(v.rows).toHaveLength(3);
    expect(v.rows[0].changes[0].own.verdict).toBe('better');
  });
  it('a legacy run keeps its numbers, has no per-change effect and maps significance to a verdict', () => {
    const v = viewRun({ ...legacyRun(), schema: 1 });
    expect(v.legacy).toBe(true);
    expect(v.rows[0].changes[0].own).toBeNull();
    expect(v.rows[0].vsBaseline.verdict).toBe('better');
    expect(v.rows[0].value.est).toBe(1050);
  });
  it('a compacted run has no view', () => {
    expect(viewRun({ ...legacyRun(), detail: null })).toBeNull();
  });
  it('a legacy entry that was not significant is "unresolved", never better or worse', () => {
    const run = legacyRun();
    run.detail.results[0].vsBaseline.significant = false;
    expect(legacyRows(run.detail, 'dps').rows[0].vsBaseline.verdict).toBe('unresolved');
  });
});

describe('progress', () => {
  const phases = [
    { id: 'screen', label: 'Screen', state: 'done', done: 1, total: 1 },
    { id: 'search', label: 'Search', state: 'current', done: 40, total: 100 },
    { id: 'confirm', label: 'Confirm', state: 'queued', done: 0, total: 0 },
  ];
  it('maps a live report: current becomes active', () => {
    expect(progressSegments({ progress: { phases }, status: 'running' }).map((s) => s.state)).toEqual(['done', 'active', 'queued']);
  });
  it('a cancelled run shows the interrupted phase as cancelled', () => {
    expect(progressSegments({ progress: { phases }, status: 'cancelled' })[1].state).toBe('cancelled');
  });
  it("the running Search fills from the search's own steps, leaving out the skipped ones", () => {
    const searchSteps = [
      { id: 'gear', state: 'done' }, { id: 'talents', state: 'done' }, { id: 'relics', state: 'running' },
      { id: 'pet', state: 'queued' }, { id: 'mount', state: 'skipped', reason: 'off' },
    ];
    // the search itself reports no count (search.js progress)
    const open = phases.map((p) => ({ ...p, done: null, total: null }));
    const segs = progressSegments({ progress: { phases: open, searchSteps }, status: 'running' });
    expect(segs.find((s) => s.id === 'search')).toMatchObject({ state: 'active', done: 2, total: 4, text: 'step 3 of 4' });
    expect(segs[0]).not.toHaveProperty('text');
    // a search that does report a count keeps it
    expect(progressSegments({ progress: { phases, searchSteps }, status: 'running' })[1]).toMatchObject({ done: 40, total: 100 });
  });
  it('a finished run shows the result phases with their fight counts', () => {
    const segs = progressSegments({ result: dpsResult(), status: 'finished' });
    expect(segs.map((s) => s.id)).toEqual(['screen', 'search', 'minimise', 'confirm', 'attribute']);
    expect(segs.every((s) => s.state === 'done')).toBe(true);
    expect(segs[1].text).toBe('19.248 fights');
  });
  it('prints what the search is doing', () => {
    expect(progressLine({ phases, block: 'relics', counts: { evaluated: 12, fights: 3400 } })).toBe('Search, relics: 12 builds tried, 3.400 fights');
    expect(progressLine(null)).toBe('Starting');
  });
});

describe('bestLine', () => {
  const p = (best) => ({ best });
  it('prints a proportion as itself beside the current build', () => {
    expect(bestLine(p({ unit: 'p', est: 0.875, baseEst: 0.62, isBaseline: false }))).toBe('Best so far: 87.5% (current build 62.0%)');
    expect(bestLine(p({ unit: 'p', est: 0.62, baseEst: 0.62, isBaseline: true }))).toBe('Best so far: the current build, 62.0%');
  });
  it('prints anything else as the change from the current build, oriented', () => {
    expect(bestLine(p({ unit: 'dps', est: 1042, baseEst: 1000, higherIsBetter: true }))).toBe('Best so far: 4.2% better than the current build');
    expect(bestLine(p({ unit: 'ms', est: 9000, baseEst: 10000, higherIsBetter: false }))).toBe('Best so far: 10.0% better than the current build');
    expect(bestLine(p({ unit: 'dps', est: 1000, baseEst: 1000, isBaseline: true }))).toBe('Best so far: the current build');
  });
  it('is empty without a reading', () => {
    expect(bestLine(null)).toBe('');
    expect(bestLine(p({ unit: 'p', est: null }))).toBe('');
  });
});

describe('effortPlan', () => {
  it('prints δ, n0 and maxN for each level; no time cap anywhere', () => {
    const q = effortPlan('quick', { kind: 'dps' });
    expect(q).toMatchObject({ zone: '1%', n0: 8, maxN: 8192, relative: true });
    const t = effortPlan('thorough', { kind: 'pvp-winrate' });
    expect(t).toMatchObject({ zone: '0.5 points', n0: 32, maxN: 131072, relative: false });
    expect(Object.keys(q)).not.toContain('maxMs');
    // the Crusade stones objective's zone is in stones per run, not probability points
    expect(effortPlan('standard', { kind: 'stones' })).toMatchObject({ zone: '0.01 stones', relative: false });
  });

  it('Fastest clear is relative like dps (its zone is a share of the time)', () => {
    expect(effortPlan('quick', { kind: 'fastest-clear', tries: 10 })).toMatchObject({ zone: '1%', relative: true });
  });
});

describe('allowed-to-change groups', () => {
  it('cover every search block exactly once', () => {
    const keys = SPACE_GROUPS.flatMap((g) => g.items.map(([k]) => k)).sort();
    expect(keys).toEqual([...BLOCKS].sort());
    expect(toggleTotal).toBe(BLOCKS.length);
  });
  it('all/none per group and overall', () => {
    const all = Object.fromEntries(BLOCKS.map((b) => [b, true]));
    const off = setGroup(all, 'sigils', false);
    expect([off.sigils, off.utility, off.ancient, off.conditions]).toEqual([false, false, false, false]);
    expect(off.relics).toBe(true);
    expect(enabledCount(setGroup(all, null, false))).toBe(0);
  });
});

describe('applyPlan', () => {
  const row = () => richResult().rows[0];
  it('with nothing excluded writes every scope, so the store checks the whole candidate', () => {
    const p = applyPlan(row(), []);
    expect(p.include).toEqual(['preset', 'character', 'mount']);
    expect(p.writesCount).toBe(2);
    expect(p.cand.talentAllocation).not.toBeNull();
  });
  it('excluding the preset group leaves the character write', () => {
    const p = applyPlan(row(), [1]);
    expect(p.include).toEqual(['character']);
    expect(p.writesCount).toBe(1);
  });
  it('excluding the talent group resets the allocation to "equal to saved" and keeps the preset scope', () => {
    const p = applyPlan(row(), [0]);
    expect(p.include).toEqual(['preset']);
    expect(p.cand.talentAllocation).toBeNull();
  });
  it('excluding only the talent group when sigil conditions are also written keeps the character scope', () => {
    const r = row();
    r.writes.push({ scope: 'character', title: 'Sigil conditions', owner: { species: ['CATACLYSM'] }, changeIds: ['condition:CATACLYSM'], sideEffects: [] });
    r.candidate.sigilConditions = { CATACLYSM: 'ENEMY_HP_BELOW_40' };
    const p = applyPlan(r, [0]);
    expect(p.include).toContain('character');
    expect(p.cand.talentAllocation).toBeNull();
    expect(p.cand.sigilConditions).toEqual({ CATACLYSM: 'ENEMY_HP_BELOW_40' });
    const q = applyPlan(r, [2]);
    expect(q.cand.sigilConditions).toEqual({});
    expect(q.cand.talentAllocation).not.toBeNull();
  });
  it('lists every side effect of the groups that stay on', () => {
    expect(sideEffectsOf(row(), []).map((s) => s.name)).toEqual(['Boss build']);
    expect(sideEffectsOf(row(), [0])).toEqual([]);
  });
});

describe('goalWinRate', () => {
  const row = (est, k, meetsTarget) => ({ changes: Array(k).fill({}), aux: { winRate: { est }, meetsTarget } });
  it('reads the build the headline names: the fewest changes that reach the target, else the first row', () => {
    const goal = { status: 'reached', target: 1 };
    expect(goalWinRate({ goal, rows: [row(1, 5, true), row(0.999, 1, true), row(0.5, 0, false)] })).toBe(0.999);
    expect(goalWinRate({ goal: { status: 'not-reached', target: 1 }, rows: [row(0.6, 2, false), row(0.5, 1, false)] })).toBe(0.6);
  });
});

describe('text helpers', () => {
  it('formats durations', () => {
    expect(fmtDuration(400)).toBe('0.4 s');
    expect(fmtDuration(38_000)).toBe('38 s');
    expect(fmtDuration(134_000)).toBe('2m 14s');
    expect(fmtDuration(null)).toBe('n/a');
  });
  it('job chips say what was found', () => {
    expect(optimiserJobChips(richResult())).toEqual([{ tone: 'up', text: '2 better' }, { tone: 'warn', text: '1 too close to call' }]);
    expect(optimiserJobChips({ status: 'failed' })).toEqual([{ tone: 'warn', text: 'Could not run' }]);
    expect(optimiserJobChips({ status: 'done', headline: { better: 0, unresolved: 0 } })).toEqual([{ text: 'Nothing beat the current build' }]);
  });
});

describe('change labels (no internal id reaches the UI)', () => {
  const glyph = (i) => ({ id: `glyph:bb55b082-1082-43da-ba9d-bd6b1633c75d:minor:${i}`, dimension: 'minorGlyphs', label: `Wolf minor socket ${i + 1}` });
  const changes = [
    { id: 'spec', dimension: 'spec', label: 'Talent set' },
    { id: 'talents:0', dimension: 'talents', label: 'Talents (Set A)' },
    { id: 'mount', dimension: 'mount', label: 'Mount' },
    glyph(0), glyph(1), glyph(2),
  ];

  it('summarises each dimension once, with the glyph sockets counted together', () => {
    expect(changeSummary(changes)).toBe('6 changes · Talent set, Talents, Mount, 3 glyph sockets');
    expect(changeSummary([glyph(0)])).toBe('1 change · 1 glyph socket');
    expect(changeSummary(changes)).not.toMatch(/minorGlyphs/);
  });

  it('free fills are not changes: the count leaves them out and names them last', () => {
    const free = { ...glyph(2), free: true, keptBecause: 'free' };
    expect(changeSummary([...changes.slice(0, 5), free])).toBe('5 changes · Talent set, Talents, Mount, 2 glyph sockets · fills 1 empty socket');
    expect(changeSummary([changes[0], free, { ...glyph(1), free: true }])).toBe('1 change · Talent set · fills 2 empty sockets');
  });
  it('names a dimension, never its key', () => {
    expect(dimensionLabel('minorGlyphs')).toBe('Minor glyphs');
    expect(dimensionLabel('talents')).toBe('Talents');
    expect(dimensionLabel('somethingNew')).toBe('Other');
  });
  it('maps a change id to its label, from the row or from the id shape', () => {
    expect(changeIdLabel('talents:0', changes)).toBe('Talents (Set A)');
    expect(changeIdLabel('talents:1')).toBe('Talents (Set B)');
    expect(changeIdLabel('glyph:abc:minor:2')).toBe('Minor glyph socket 3');
    expect(changeIdLabel('condition:BERSERK_STANCE')).toBe('Sigil condition');
    expect(changeIdLabel('relics')).toBe('Relics');
    expect(changeIdLabel('zzz:9')).toBe('Another change');
  });
  it('writes the Comes with text from labels, counting sockets', () => {
    const t = bundleText(['talents:0', glyph(0).id, glyph(1).id, glyph(2).id], changes);
    expect(t).toBe('Talents (Set A), 3 glyph sockets');
    expect(t).not.toMatch(/glyph:|talents:\d|[0-9a-f]{8}-/);
  });
});

describe('onlyWith', () => {
  const z = { delta: 0, lo: 0, hi: 0 };
  const need = { delta: -5, lo: -6, hi: -4 };
  const changes = [
    { id: 'mount', label: 'Mount', bundle: ['glyph:m:minor:0'], own: { delta: 3, lo: 1, hi: 5 }, needed: need },
    { id: 'glyph:m:minor:0', label: 'Minor glyph socket 1', bundle: [], own: z, needed: need },
    { id: 'pet', label: 'Pet', bundle: [], own: z, needed: null },
  ];
  it('names the change whose bundle forces a zero-own change; null otherwise', () => {
    expect(onlyWith(changes[1], changes)).toBe('Mount');
    expect(onlyWith(changes[0], changes)).toBeNull();
    expect(onlyWith(changes[2], changes)).toBeNull();
  });
});

describe('resultText', () => {
  it('lists the objective, the current value and one block per build with its changes', () => {
    const view = viewResult(richResult());
    const text = resultText(view, 'Main');
    expect(text).toMatch(/^Optimiser result for Main/);
    expect(text).toMatch(/Current build: /);
    expect(text).toMatch(/Rank 1=: /);
    expect(text).toMatch(/Rank 3: .*Too close to call/);
    expect(text.match(/^Rank /gm)).toHaveLength(view.rows.length);
    expect(text).toMatch(/^- .+: /m);
  });
  it('says no changes when nothing is listed', () => {
    const r = dpsResult();
    for (const row of r.rows) row.changes = [];
    expect(resultText(viewResult(r), 'Main')).toMatch(/No changes suggested\.$/);
  });
  it('writes a Push result', () => {
    expect(resultText(viewResult(pushResult()), 'Main')).toMatch(/Rank 1/);
  });
});

describe('canStopEarly', () => {
  it('only during an optimiser search phase', () => {
    expect(canStopEarly({ phase: 'search' })).toBe(true);
    for (const p of [null, undefined, { phase: 'screen' }, { phase: 'minimise' }, { phase: 'confirm' }, { phase: 'climb' }]) expect(canStopEarly(p)).toBe(false);
  });
});

describe('realmText', () => {
  const side = (est) => ({ key: 'k', value: { est, lo: est, hi: est } });
  const realms = (contrast, base = 1000, oblivion = 1100) => ({ current: 'base', base: side(base), oblivion: side(oblivion), contrast: { basis: null, n: 4096, ...contrast } });
  it('names the realm that did better and by how much', () => {
    expect(realmText(realms({ verdict: 'better', delta: 100 }), 'dps')).toMatch(/^Oblivion gear is better by 10\.0%: Oblivion gear .*, Base gear /);
    expect(realmText(realms({ verdict: 'worse', delta: -100 }, 1100, 1000), 'dps')).toMatch(/^Base gear is better by 10\.0%: Base gear .*, Oblivion gear /);
    expect(realmText(realms({ verdict: 'better', delta: null }), 'dps')).toMatch(/^Oblivion gear is better: /);
  });
  it('shows damage as the results under it do: per fight when the length is known', () => {
    expect(realmText(realms({ verdict: 'better', delta: 100 }), 'dps', 60)).toMatch(/: Oblivion gear 66\.000 damage in 60 s, Base gear 60\.000\.$/);
    expect(realmText(realms({ verdict: 'better', delta: 100 }), 'dps')).toMatch(/: Oblivion gear 1\.100 damage per second, Base gear 1\.000\.$/);
  });
  it('does not name a winner it cannot show', () => {
    expect(realmText(realms({ verdict: 'equivalent', delta: 1 }), 'dps')).toMatch(/about the same/);
    expect(realmText(realms({ verdict: 'inconclusive', delta: 5 }), 'dps')).toMatch(/too close to call after 4\.096 fights/);
    expect(realmText(realms({ verdict: 'better', delta: 0.1, basis: 'margin' }, 0, 0), 'p')).toMatch(/gets further in the fight, but neither realm's win rate/);
  });
  it('says nothing when only one realm was tried', () => {
    expect(realmText(null, 'dps')).toBe('');
    expect(realmText({ ...realms({ verdict: 'better', delta: 1 }), oblivion: null }, 'dps')).toBe('');
  });
});
