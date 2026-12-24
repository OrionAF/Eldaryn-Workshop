import { it, expect, vi } from 'vitest';
import PickCard from './PickCard.svelte';
import { setup, click, key } from './testkit.js';
import { radioKeys } from '../../lib/ui/radioKeys.js';

it('is a radio with aria-checked, name and meta', () => {
  const { q, done } = setup(PickCard, { name: 'Emberkit', meta: 'Epic · tier 3', checked: true });
  const r = q('[role=radio]');
  expect(r.getAttribute('aria-checked')).toBe('true');
  expect(q('.name').textContent).toBe('Emberkit');
  expect(q('.meta').textContent).toBe('Epic · tier 3');
  done();
});

it('click selects; unchecked reports aria-checked false', () => {
  const onselect = vi.fn();
  const { q, done } = setup(PickCard, { name: 'x', onselect });
  expect(q('[role=radio]').getAttribute('aria-checked')).toBe('false');
  click(q('[role=radio]'));
  expect(onselect).toHaveBeenCalledTimes(1);
  done();
});

it('disabled does not select', () => {
  const onselect = vi.fn();
  const { q, done } = setup(PickCard, { name: 'x', disabled: true, onselect });
  expect(q('[role=radio]').getAttribute('aria-disabled')).toBe('true');
  click(q('[role=radio]'));
  expect(onselect).not.toHaveBeenCalled();
  done();
});

it('art is decorative (empty alt)', () => {
  const { q, done } = setup(PickCard, { name: 'x', art: '/a.png' });
  expect(q('img').getAttribute('alt')).toBe('');
  done();
});

it('in a group: the chosen card is the tab stop, and arrow keys move the focus without choosing', () => {
  const onselect = vi.fn();
  const cards = [true, false, false].map((checked, i) => setup(PickCard, { name: `Card ${i}`, checked, onselect }));
  const group = document.body.appendChild(document.createElement('div'));
  cards.forEach((c) => group.append(c.target));
  group.addEventListener('keydown', radioKeys);
  const [a, b, c] = cards.map((x) => x.q('[role="radio"]'));
  expect([a, b, c].map((x) => x.tabIndex)).toEqual([0, -1, -1]);
  a.focus();
  key(a, 'ArrowDown');
  expect(document.activeElement).toBe(b);
  key(b, 'ArrowLeft');
  key(a, 'ArrowLeft');
  expect(document.activeElement).toBe(c);
  expect(onselect).not.toHaveBeenCalled();
  cards.forEach((x) => x.done());
  group.remove();
});
