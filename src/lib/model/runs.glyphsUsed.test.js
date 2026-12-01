import { describe, it, expect } from 'vitest';
import { glyphsUsedOf, normaliseRun, runFromResult } from './runs.js';

const character = { mounts: [{ id: 'm1', glyphs: { minor: ['a', null, 'b'], major: ['x', null], mythic: [null] } }] };
const result = (space, candidate, rows = true) => ({
  schema: 'optimiser-result/2', request: { space, presetId: 'p1' },
  rows: rows ? [{ candidate }] : [], baseline: { candidate: { mountId: 'm1', mountGlyphs: null } },
});

describe('glyphsUsedOf (data-model.md §runs)', () => {
  it("reads the best row's sockets, else the mount's own, per tier the run searched", () => {
    expect(glyphsUsedOf(character, result({ minorGlyphs: true }, { mountId: 'm1', mountGlyphs: { minor: ['c', 'a', null], major: ['x', null], mythic: [null] } })))
      .toEqual({ minor: ['c', 'a'], major: null });
    expect(glyphsUsedOf(character, result({ mount: true }, { mountId: 'm1', mountGlyphs: null }))).toEqual({ minor: ['a', 'b'], major: ['x'] });
  });
  it('the baseline is the best build when no row beat it; no mount means no glyphs', () => {
    expect(glyphsUsedOf(character, result({ majorGlyphs: true }, null, false))).toEqual({ minor: null, major: ['x'] });
    expect(glyphsUsedOf(character, result({ mount: true }, { mountId: null, mountGlyphs: null }))).toEqual({ minor: [], major: [] });
  });
  it('a run that searched no glyph tier records nothing', () => {
    expect(glyphsUsedOf(character, result({ talents: true }, { mountId: 'm1', mountGlyphs: null }))).toBeNull();
    expect(glyphsUsedOf(character, null)).toBeNull();
  });
  it('a run saved before the field gets it on load when its best row set the sockets itself', () => {
    const old = { id: 'r', kind: 'optimise', schema: 2, headline: {}, space: { mount: true }, detail: { baseline: null, rows: [{ rank: 1, candidate: { mountId: 'm1', mountGlyphs: { minor: ['c', null, null], major: [null, null], mythic: [null] } } }] } };
    expect(normaliseRun(old).glyphsUsed).toEqual({ minor: ['c'], major: [] });
    const unchanged = { ...old, detail: { baseline: null, rows: [{ rank: 1, candidate: { mountId: 'm1', mountGlyphs: null } }] } };
    expect(normaliseRun(unchanged)).not.toHaveProperty('glyphsUsed');
    expect(normaliseRun({ ...old, detail: null })).not.toHaveProperty('glyphsUsed');
  });
  it('a saved run keeps a valid record and drops a bad one', () => {
    const run = runFromResult(result({ mount: true }, { mountId: 'm1', mountGlyphs: null }), { glyphsUsed: { minor: ['a', 'a', 7, ''], major: null } });
    expect(run.glyphsUsed).toEqual({ minor: ['a'], major: null });
    expect(normaliseRun({ ...run, glyphsUsed: 'x' })).not.toHaveProperty('glyphsUsed');
    expect(normaliseRun({ ...run, glyphsUsed: { minor: null, major: null } })).not.toHaveProperty('glyphsUsed');
    expect(normaliseRun(JSON.parse(JSON.stringify(run))).glyphsUsed).toEqual({ minor: ['a'], major: null });
  });
});
