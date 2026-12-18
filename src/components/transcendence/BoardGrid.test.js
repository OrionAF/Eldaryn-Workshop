import { it, expect, afterEach } from 'vitest';
import BoardGrid from './BoardGrid.svelte';
import { setup } from '../ui/testkit.js';
import { transcendenceBoard } from '../../lib/game/transcendence.js';
import { boardGraph, allocCost } from '../../lib/transcendence.js';
import { boardGlyphView } from '../../lib/build/transcendenceGlyphs.js';

let mounted;
afterEach(() => {
  mounted?.done();
  mounted = null;
});

const board = transcendenceBoard('WARRIOR');
const g = boardGraph('WARRIOR');
// Two nodes in a line from the core.
const first = g.neighbors.get('core').find((id) => g.byId.get(id).kind === 'minor');
const second = g.neighbors.get(first).find((id) => id !== 'core' && g.byId.get(id).kind === 'minor');
const mount = (props) => (mounted = setup(BoardGrid, { boardKey: 'WARRIOR', nodes: board.nodes, ...props }));

it('draws the five tier bands with their labels and links adjacent allocated nodes, the core included', () => {
  const ui = mount({ allocatedIds: [first, second] });
  expect(ui.qa('.band')).toHaveLength(5);
  expect(ui.qa('.band-label').map((l) => l.textContent.replace(/\s+/g, ' ').trim())).toEqual(
    ['Tier 1 ASCENDANT', 'Tier 2 EXALTED', 'Tier 3 RADIANT', 'Tier 4 MYTHIC', 'Tier 5 TRANSCENDENT'],
  );
  expect(ui.qa('.edges line')).toHaveLength(2);
});

it('shows the Ichor cost on reachable nodes only, and none on a read-only board', () => {
  const ui = mount({ allocatedIds: [first] });
  const reachable = ui.qa('.tnode.unlockable');
  expect(reachable.length).toBeGreaterThan(0);
  expect(ui.qa('.tnode .cost')).toHaveLength(reachable.length);
  const node = ui.q(`.tnode.unlockable[aria-label*="${second.replace('n_', '')}"]`);
  expect(node.querySelector('.cost').textContent).toBe(String(allocCost('WARRIOR', [first], second)));
  expect(node.getAttribute('aria-label')).toMatch(/costs \d+ Ichor$/);
  mounted.done();
  const ro = mount({ allocatedIds: [first], readOnly: true, compact: true });
  expect(ro.qa('.tnode .cost')).toHaveLength(0);
  expect(ro.qa('.band-label')).toHaveLength(0);
});

it('sockets are inert without a glyph view and buttons with one; a glyph shows its family, rarity and state', () => {
  const sockets = board.nodes.filter((n) => n.kind === 'socket').length;
  const plain = mount({ allocatedIds: [] });
  expect(plain.qa('.tnode.socket')).toHaveLength(sockets);
  expect(plain.qa('.tnode.socket:disabled')).toHaveLength(sockets);
  mounted.done();

  const ids = ['n_0,-13', 'n_-1,-14'];
  const glyphs = { 'soc_0,-14': { family: 'focus', rarity: 'RARE', stats: ['hpPercent'] }, 'soc_9,-13': { family: 'nexus', rarity: 'EPIC', stats: [] } };
  const picked = [];
  const ui = mount({ allocatedIds: ids, glyphView: boardGlyphView(board, ids, glyphs), reachIds: new Set(['n_0,-13']), onSelect: (n) => picked.push(n.id) });
  expect(ui.qa('.tnode.socket:disabled')).toHaveLength(0);
  const awake = ui.q('.tnode.socket.filled.rarity-rare');
  expect(awake.textContent.trim()).toBe('F');
  expect(awake.getAttribute('aria-label')).toMatch(/Focus Glyph \(Rare, \+20%\), Active$/);
  const asleep = ui.q('.tnode.socket.filled.sleeping');
  expect(asleep.classList.contains('rarity-epic')).toBe(true);
  expect(asleep.textContent).toContain('Asleep');
  expect(ui.qa('.tnode.socket.open')).toHaveLength(0); // the other sockets have no allocated neighbour
  // the empowered node carries the pip, the reach ring is on the node asked for
  expect(ui.qa('.tnode .boost')).toHaveLength(1);
  expect(ui.q('.tnode .boost').parentElement.getAttribute('aria-label')).toMatch(/-1,-14, allocated, empowered by a glyph$/);
  expect(ui.qa('.tnode.in-reach')).toHaveLength(1);
  awake.click();
  expect(picked).toEqual(['soc_0,-14']);
});
