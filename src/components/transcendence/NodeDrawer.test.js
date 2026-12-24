import { it, expect, vi } from 'vitest';
import { flushSync } from 'svelte';
import NodeDrawer from './NodeDrawer.svelte';
import { setup } from '../ui/testkit.js';

const node = { kind: 'notable', name: 'Test node', stats: [], effect: 'Does a thing' };
const key = (el, k, shiftKey = false) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));

it('takes focus, closes on Escape and by its button, and gives focus back', () => {
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  opener.focus();
  const onClose = vi.fn();
  const t = setup(NodeDrawer, { node, onClose, onAllocate: () => {} });
  flushSync();
  const sheet = t.q('[role="dialog"]');
  expect(document.activeElement).toBe(sheet);
  key(sheet, 'Escape');
  t.q('[aria-label="Close"]').click();
  expect(onClose).toHaveBeenCalledTimes(2);
  t.done();
  flushSync();
  expect(document.activeElement).toBe(opener);
  opener.remove();
});

it('Tab stays inside the sheet', () => {
  const t = setup(NodeDrawer, { node, onClose: () => {}, onAllocate: () => {} });
  flushSync();
  const [first, last] = t.qa('button');
  last.focus();
  key(last, 'Tab');
  expect(document.activeElement).toBe(first);
  key(first, 'Tab', true);
  expect(document.activeElement).toBe(last);
  t.done();
});
