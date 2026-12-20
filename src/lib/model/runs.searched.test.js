// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { searchedIdsOf, withSearched, normaliseRuns, reconcileRuns } from './runs.js';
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

describe('searched (data-model.md §runs)', () => {
  it('takes what the search could pick, per tier and pool it searched', () => {
    expect(searchedIdsOf(character, { glyphsUsed: { minor: [], major: null } })).toEqual(['open']);
    expect(searchedIdsOf(character, { glyphsUsed: { minor: null, major: [] }, stonesUsed: { pool: 'base', ids: [] } })).toEqual(['major', 's1']);
    expect(searchedIdsOf(character, { stonesUsed: { pool: 'oblivion', ids: [] } })).toEqual(['o1']);
    expect(searchedIdsOf(character, {})).toEqual([]);
  });
  it('keeps the earliest result of each id', () => {
    const run = (at) => ({ at, glyphsUsed: { minor: [], major: null } });
    const first = withSearched({}, character, run('2026-12-02T00:00:00.000Z'));
    expect(withSearched(first, character, run('2026-12-05T00:00:00.000Z'))).toEqual(first);
    expect(withSearched(first, character, run('2026-12-01T00:00:00.000Z'))).toEqual({ open: Date.parse('2026-12-01T00:00:00.000Z') });
  });
  it('drops bad times and things no longer owned', () => {
    expect(normaliseRuns({ searched: { a: 5, b: 'x', c: -1 } }).searched).toEqual({ a: 5 });
    expect(normaliseRuns({ searched: 'x' }).searched).toEqual({});
    const c = { ...character, searched: { open: 5, gone: 6 } };
    reconcileRuns(c);
    expect(c.searched).toEqual({ open: 5 });
  });
  it('is no search input: recording a result leaves saved runs current', () => {
    const id = rosterStore.addGlyph({ glyphType: major, rarity: 'Rare' }) ?? (rosterStore.setClass?.('WARRIOR'), rosterStore.addGlyph({ glyphType: major, rarity: 'Rare' }));
    const key = metricKey('character', searchCharacter(rosterStore.current));
    rosterStore.addRun({ id: 'r', kind: 'optimise', schema: 2, headline: {}, characterKey: key, glyphsUsed: { minor: null, major: [] } });
    expect(Object.keys(rosterStore.current.searched)).toEqual([id]);
    expect(runIsStale(rosterStore.current.runs[0], rosterStore.current)).toBe(false);
    expect(goalCharacter(rosterStore.current)).not.toHaveProperty('searched');
    expect(normaliseCharacter(JSON.parse(JSON.stringify(rosterStore.current))).searched).toEqual(rosterStore.current.searched);
  });
  it('a glyph unlocked while the run was going was not part of it', () => {
    const snapshot = JSON.parse(JSON.stringify(rosterStore.current));
    const late = rosterStore.addGlyph({ glyphType: major, rarity: 'Epic' });
    rosterStore.addRun({ id: 'r2', kind: 'optimise', schema: 2, headline: {}, glyphsUsed: { minor: null, major: [] } }, {}, snapshot);
    expect(rosterStore.current.searched).not.toHaveProperty(late);
  });
});
