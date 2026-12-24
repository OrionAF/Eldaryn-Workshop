import { it, expect } from 'vitest';
import { nodeInDirection } from './boardKeys.js';
import { boardGraph } from '../../lib/transcendence.js';
import { TRANSCENDENCE_BOARD_KEYS } from '../../lib/game/transcendence.js';

const at = (id, col, row) => ({ id, col, row });
const nodes = [at('core', 0, 0), at('up', 0, -1), at('upLeft', -1, -2), at('left', -2, 0), at('far', 5, -1)];

it('goes to the nearest node that way, straight ahead before sideways', () => {
  expect(nodeInDirection('ArrowUp', nodes[0], nodes).id).toBe('up');
  expect(nodeInDirection('ArrowLeft', nodes[0], nodes).id).toBe('left');
  expect(nodeInDirection('ArrowRight', nodes[0], nodes).id).toBe('far');
  expect(nodeInDirection('ArrowDown', nodes[0], nodes)).toBeNull();
  expect(nodeInDirection('Enter', nodes[0], nodes)).toBeNull();
});

it('every node of a real board can be reached with the arrow keys', () => {
  for (const key of TRANSCENDENCE_BOARD_KEYS) {
    const all = [...boardGraph(key).byId.values()];
    const seen = new Set([boardGraph(key).coreId]);
    const queue = [boardGraph(key).byId.get(boardGraph(key).coreId)];
    while (queue.length) {
      const from = queue.pop();
      for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
        const n = nodeInDirection(k, from, all);
        if (n && !seen.has(n.id)) { seen.add(n.id); queue.push(n); }
      }
    }
    expect(all.filter((n) => !seen.has(n.id)).map((n) => n.id)).toEqual([]);
  }
});
