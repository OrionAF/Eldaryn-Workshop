import { afterEach, expect, it, vi } from 'vitest';
import RecipesTab from './RecipesTab.svelte';
import { button, fakeState } from './testState.js';
import { click, setup, type } from '../ui/testkit.js';

let view;
afterEach(() => view.done());

const rows = () => view.qa('tbody tr');
const open = (o) => { const onopen = vi.fn(); view = setup(RecipesTab, { s: fakeState(o), onopen }); return onopen; };

it('marks what is still locked, and can leave it out', () => {
  open({ me: { skill: 50 } });
  const all = rows().length;
  const locked = view.qa('tr.locked');
  expect(locked.length).toBeGreaterThan(0);
  expect(locked.every((r) => Number(r.querySelector('.skill').textContent) > 50 && r.textContent.includes('locked'))).toBe(true);
  click(view.q('input[type="checkbox"]'));
  expect(rows()).toHaveLength(all - locked.length);
});

it('says how many crafts the stash covers once something is in it', () => {
  open({ me: { stash: { iron_ore: 8 } } });
  expect(view.q('[data-label="Stash covers"]').textContent).toBe('4');
  view.done();
  open();
  expect(view.q('[data-label="Stash covers"]')).toBeNull();
});

it('stays a table for a screen reader when it is laid out as cards', () => {
  open();
  const roles = { table: 'table', 'thead, tbody': 'rowgroup', tr: 'row', 'thead th': 'columnheader', 'tbody th': 'rowheader', td: 'cell' };
  for (const [tag, role] of Object.entries(roles)) expect(view.qa(tag).every((x) => x.getAttribute('role') === role), tag).toBe(true);
});

it('labels every figure, because a phone shows the rows as cards without the table head', () => {
  open({ me: { skill: 50 } });
  expect([...rows()[0].querySelectorAll('[data-label]')].map((x) => x.dataset.label)).toEqual(['Skill', 'Time', 'XP at 50']);
});

it('finds recipes by material and opens one', () => {
  const onopen = open();
  type(view.q('input[type="search"]'), 'binding resin');
  expect(rows().every((r) => r.textContent.includes('Binding Resin'))).toBe(true);
  click(button(view, 'Calculate'));
  expect(onopen).toHaveBeenCalledTimes(1);
});
