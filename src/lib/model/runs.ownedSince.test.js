// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { searchedIdsOf, withOwnedSince, normaliseRuns, reconcileRuns } from './runs.js';
import { rosterStore } from '../rosterStore.svelte.js';
import { runIsStale, searchCharacter } from '../ui/optimiserSetup.js';
import { goalCharacter } from '../features/dropBatch.js';
import { metricKey } from '../engine/metrics.js';
import { normaliseCharacter } from './index.js';
import { MINOR_GLYPH_TYPES } from '../game/mountsGlyphs.js';

const minor = MINOR_GLYPH_TYPES[0].id;
const major = 'sg-warborn-cd';
const character = {
  glyphs: [
    { id: 'open', glyphType: minor, sealed: false, secondary: { stat: 'critChance', quality: 0.5 } },
    { id: 'sealed', glyphType: minor, sealed: true, secondary: null },
    { id: 'unrolled', glyphType: minor, sealed: false, secondary: null },
    { id: 'major', glyphType: major, sealed: false, secondary: null },
  ],
  enchantStones: [{ id: 's1', activated: true }, { id: 's2', activated: false }],
  oblivionEnchantStones: [{ id: 'o1', activated: true }],
};

describe('ownedSince (data-model.md §runs)', () => {
  it('takes what the search could pick, per tier and pool it searched', () => {
    expect(searchedIdsOf(character, { glyphsUsed: { minor: [], major: null } })).toEqual(['open']);
    expect(searchedIdsOf(character, { glyphsUsed: { minor: null, major: [] }, stonesUsed: { pool: 'base', ids: [] } })).toEqual(['major', 's1']);
    expect(searchedIdsOf(character, { stonesUsed: { pool: 'oblivion', ids: [] } })).toEqual(['o1']);
    expect(searchedIdsOf(character, {})).toEqual([]);
  });
  it('keeps the earliest result of each id', () => {
    const run = (at) => ({ at, glyphsUsed: { minor: [], major: null } });
    const first = withOwnedSince({}, character, run('2026-12-02T00:00:00.000Z'));
    expect(withOwnedSince(first, character, run('2026-12-05T00:00:00.000Z'))).toEqual(first);
    expect(withOwnedSince(first, character, run('2026-12-01T00:00:00.000Z'))).toEqual({ open: Date.parse('2026-12-01T00:00:00.000Z') });
  });
  it('drops bad times and things no longer owned', () => {
    expect(normaliseRuns({ ownedSince: { a: 5, b: 'x', c: -1 } }).ownedSince).toEqual({ a: 5 });
    expect(normaliseRuns({ ownedSince: 'x' }).ownedSince).toEqual({});
    const c = { ...character, ownedSince: { open: 5, gone: 6 } };
    reconcileRuns(c);
    expect(c.ownedSince).toEqual({ open: 5 });
  });
  it('a character with runs from before the record: what it can use now counts for all of them', () => {
    const { ownedSince } = normaliseRuns({ ...character, runs: [{ id: 'old' }], searched: { open: 99 } }); // `searched`: the first version's field
    expect(ownedSince).toEqual({ open: 0, major: 0, s1: 0, o1: 0 }); // not the sealed or unrolled glyph, nor the inactive stone
    expect(withOwnedSince(ownedSince, character, { at: '2026-12-05T00:00:00.000Z', glyphsUsed: { minor: [], major: null } })).toEqual(ownedSince);
    expect(normaliseRuns({ ...character, runs: [{ id: 'old' }], ownedSince: {} }).ownedSince).toEqual({}); // started: never seeded again
    expect(normaliseRuns({ ...character, runs: [] }).ownedSince).toEqual({});
  });
  it('is no search input: recording a result leaves saved runs current', () => {
    const id = rosterStore.addGlyph({ glyphType: major, rarity: 'Rare' }) ?? (rosterStore.setClass?.('WARRIOR'), rosterStore.addGlyph({ glyphType: major, rarity: 'Rare' }));
    const key = metricKey('character', searchCharacter(rosterStore.current));
    rosterStore.addRun({ id: 'r', kind: 'optimise', schema: 2, headline: {}, characterKey: key, glyphsUsed: { minor: null, major: [] } });
    expect(Object.keys(rosterStore.current.ownedSince)).toEqual([id]);
    expect(runIsStale(rosterStore.current.runs[0], rosterStore.current)).toBe(false);
    expect(goalCharacter(rosterStore.current)).not.toHaveProperty('ownedSince');
    expect(normaliseCharacter(JSON.parse(JSON.stringify(rosterStore.current))).ownedSince).toEqual(rosterStore.current.ownedSince);
  });
  it('a glyph unlocked while the run was going was not part of it', () => {
    const snapshot = JSON.parse(JSON.stringify(rosterStore.current));
    const late = rosterStore.addGlyph({ glyphType: major, rarity: 'Epic' });
    rosterStore.addRun({ id: 'r2', kind: 'optimise', schema: 2, headline: {}, glyphsUsed: { minor: null, major: [] } }, {}, snapshot);
    expect(rosterStore.current.ownedSince).not.toHaveProperty(late);
  });
});
