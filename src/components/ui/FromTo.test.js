import { describe, it, expect } from 'vitest';
import FromTo from './FromTo.svelte';
import { setup } from './testkit.js';
import { boardSwap } from '../../lib/ui/optimiserView.js';

const nodes = (n, name) => Array.from({ length: n }, (_, i) => `${name} (${i}, 0): ${name} +1%`).join('; ');
const board = (from, to, extra = {}) => ({ id: 'board:a', dimension: 'boardAllocation', label: 'Board allocation (A)', from, to, ...extra });
const draw = (c, look) => {
  const d = setup(FromTo, { c });
  look(d.target);
  d.done();
};
const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();

describe('FromTo', () => {
  it('writes an ordinary change as the old value, then the new', () => {
    draw({ id: 'm', dimension: 'mount', label: 'Mount', from: 'Moth', to: 'Drake' }, (el) => expect(text(el)).toBe('Mount: Moth → Drake'));
  });

  it('sums up a board change that moves many nodes, and keeps every node behind the button', () => {
    draw(board(nodes(9, 'Attack'), nodes(8, 'Speed'), { net: 'Speed +8%, Attack −9%' }), (el) => {
      const fold = el.querySelector('details');
      expect(fold.open).toBe(false);
      expect(fold.querySelectorAll('li')).toHaveLength(17);
      expect([...el.childNodes].filter((n) => n !== fold).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim()).toBe('Board allocation (A): 9 nodes off, 8 nodes on→ Speed +8%, Attack −9%');
    });
  });

  it('a small board change stays written out; a run saved without the net still sums up', () => {
    expect(boardSwap(board(nodes(1, 'Attack'), nodes(1, 'Speed')))).toBeNull();
    expect(boardSwap(board('No removed nodes', nodes(12, 'Speed')))).toMatchObject({ off: [], net: '' });
    expect(boardSwap({ dimension: 'talents', from: nodes(9, 'a'), to: '' })).toBeNull();
  });
});
