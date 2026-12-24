import { describe, it, expect } from 'vitest';
import { stonesUsedOf, normaliseRun, runFromResult } from './runs.js';

const character = { equipment: { set1: { enchantSlots: { HEAD: 'a', RING: null, WEAPON: 'b' } }, set2: { enchantSlots: { HEAD: 'c' } }, oblivion: { enchantSlots: { HEAD: 'o' } } } };
const result = (space, candidate, { realm = 'base', rows = true } = {}) => ({
  schema: 'optimiser-result/2', request: { space, presetId: 'p1', realm },
  rows: rows ? [{ candidate }] : [], baseline: { candidate: { equipmentSet: 1 } },
});

describe('stonesUsedOf (data-model.md §runs)', () => {
  it("reads the best row's sockets, else its set's own", () => {
    expect(stonesUsedOf(character, result({ stones: true }, { equipmentSet: 1, stoneAssignment: { setKey: 'set1', slots: { HEAD: 'z', RING: 'a', WEAPON: null } } })))
      .toEqual({ pool: 'base', ids: ['z', 'a'] });
    expect(stonesUsedOf(character, result({ stones: true }, { equipmentSet: 2 }))).toEqual({ pool: 'base', ids: ['c'] });
    expect(stonesUsedOf(character, result({ stones: true }, { equipmentSet: 1 }, { realm: 'oblivion' }))).toEqual({ pool: 'oblivion', ids: ['o'] });
  });
  it("counts the stone in the Rift Core's second place, which no search moves", () => {
    const c = { equipment: { oblivion: { enchantSlots: { HEAD: 'o' }, riftSocket: { stone: 'r' } } } };
    const moved = { equipmentSet: 1, stoneAssignment: { setKey: 'oblivion', slots: { HEAD: 'x' } } };
    expect(stonesUsedOf(c, result({ stones: true }, moved, { realm: 'oblivion' }))).toEqual({ pool: 'oblivion', ids: ['x', 'r'] });
  });
  it('a saved change that names slots the old way is read with the game\'s names', () => {
    const change = { id: 'stones:set1', toStones: [{ slot: 'Helmet', head: 'h', lines: [] }, { slot: 'Ring', head: 'r', lines: [] }] };
    const run = normaliseRun({ id: 'r', kind: 'optimise', schema: 2, headline: {}, space: {}, detail: { baseline: null, rows: [{ rank: 1, candidate: { equipmentSet: 1 }, changes: [change] }] } });
    expect(run.detail.rows[0].changes[0].toStones.map((s) => s.slot)).toEqual(['Head', 'Ring']);
  });
  it('the baseline is the best build when no row beat it', () => {
    expect(stonesUsedOf(character, result({ stones: true }, null, { rows: false }))).toEqual({ pool: 'base', ids: ['a', 'b'] });
  });
  it('a run that did not search stones records nothing', () => {
    expect(stonesUsedOf(character, result({ talents: true }, { equipmentSet: 1 }))).toBeNull();
    expect(stonesUsedOf(character, null)).toBeNull();
  });
  it('a run saved before the field gets it on load when its best row set the sockets itself', () => {
    const old = { id: 'r', kind: 'optimise', schema: 2, headline: {}, space: { stones: true }, detail: { baseline: null, rows: [{ rank: 1, candidate: { equipmentSet: 1, stoneAssignment: { setKey: 'set1', slots: { HEAD: 'z', RING: null } } } }] } };
    expect(normaliseRun(old).stonesUsed).toEqual({ pool: 'base', ids: ['z'] });
    expect(normaliseRun({ ...old, detail: { baseline: null, rows: [{ rank: 1, candidate: { equipmentSet: 1 } }] } })).not.toHaveProperty('stonesUsed');
    expect(normaliseRun({ ...old, detail: null })).not.toHaveProperty('stonesUsed');
  });
  it('a saved run keeps a valid record and drops a bad one', () => {
    const run = runFromResult(result({ stones: true }, { equipmentSet: 1 }), { stonesUsed: { pool: 'base', ids: ['a', 'a', 7, ''] } });
    expect(run.stonesUsed).toEqual({ pool: 'base', ids: ['a'] });
    expect(normaliseRun({ ...run, stonesUsed: 'x' })).not.toHaveProperty('stonesUsed');
    expect(normaliseRun({ ...run, stonesUsed: { pool: 'nope', ids: [] } })).not.toHaveProperty('stonesUsed');
    expect(normaliseRun(JSON.parse(JSON.stringify(run))).stonesUsed).toEqual({ pool: 'base', ids: ['a'] });
  });
});
