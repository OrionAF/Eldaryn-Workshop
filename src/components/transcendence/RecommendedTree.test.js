import { it, expect, afterEach } from 'vitest';
import RecommendedTree from './RecommendedTree.svelte';
import { setup } from '../ui/testkit.js';
import { boardGraph } from '../../lib/transcendence.js';

let mounted;
afterEach(() => {
  mounted?.done();
  mounted = null;
});

const g = boardGraph('WARRIOR');
const first = g.neighbors.get('core').find((id) => g.byId.get(id).kind === 'minor');
const tree = (glyphs) => ({ boardKey: 'WARRIOR', name: 'Default', allocatedNodeIds: [first], ...(glyphs ? { glyphs } : {}) });
const focus = (stat) => ({ family: 'focus', rarity: 'RARE', stats: [stat] });
const text = (id) => document.querySelector(`[data-testid="${id}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null;
const mount = (board, baseline) => (mounted = setup(RecommendedTree, { board, baseline }));

it('lists each glyph the build moves or picks again', () => {
  mount(tree({ 'soc_3,-9': focus('attackPercent') }), tree({ 'soc_-3,-9': focus('hpPercent') }));
  expect(text('tree-glyphs')).toContain('1 changed vs current');
  expect(text('tree-glyph-changes')).toBe('Focus Glyph (Rare, +20%): Socket 1 → Socket 2, boosts Attack (was Max HP)');
});
it('says so when the glyphs stay as they are', () => {
  mount(tree({ 'soc_3,-9': focus('attackPercent') }), tree({ 'soc_3,-9': focus('attackPercent') }));
  expect(text('tree-glyphs')).toContain('same as current');
  expect(text('tree-glyph-changes')).toBeNull();
});
it('compares nothing with a run saved before glyphs were recorded', () => {
  mount(tree(null), tree(null));
  expect(text('tree-glyphs')).toBe('Glyphs were not recorded in this run');
  expect(text('tree-glyph-changes')).toBeNull();
});
