import { afterEach, expect, it, vi } from 'vitest';
import ScrollRegion from './ScrollRegion.svelte';
import { html, setup } from './testkit.js';

let view;
afterEach(() => { view.done(); vi.restoreAllMocks(); });
const region = () => view.q('[role="region"]');

it('names the region and stays out of the Tab order while everything fits', () => {
  view = setup(ScrollRegion, { label: 'Recipes', children: html('<b>x</b>') });
  expect(region().getAttribute('aria-label')).toBe('Recipes');
  expect(region().hasAttribute('tabindex')).toBe(false);
  expect(region().textContent).toBe('x');
});

it('is a Tab stop when it has something to scroll', () => {
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(700);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300);
  view = setup(ScrollRegion, { label: 'Recipes', children: html('x') });
  expect(region().getAttribute('tabindex')).toBe('0');
});
