import { it, expect, beforeEach, afterEach, describe } from 'vitest';
import { flushSync } from 'svelte';
import ToolsOpponentsPage from './ToolsOpponentsPage.svelte';
import { loadUi } from '../../lib/uiState.js';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { setup, click } from '../ui/testkit.js';

let view;
beforeEach(() => {
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
  rosterStore.addCharacter('Duelist', 'WARRIOR');
  view = setup(ToolsOpponentsPage);
});
afterEach(() => view.done());

const buttonByText = (re) => view.qa('button').find((b) => re.test(b.textContent));
const opp = () => rosterStore.current.opponents;

it('the empty library has its own empty state', () => {
  expect(view.q('[data-testid="opponent-picker"]').textContent).toContain('No saved opponents yet');
  expect(view.q('[data-testid="opponent-editor"]')).toBeNull();
});

it('a new opponent opens its editor with the Needs line and a blank-row list', () => {
  click(buttonByText(/\+ New opponent/));
  expect(opp()).toHaveLength(1);
  expect(view.q('[data-testid="opponent-editor"]')).not.toBeNull();
  expect(view.q('[data-testid="opponent-needs"]').textContent).toContain('HP, Attack, Attack Speed');
  expect(view.q('[data-testid="opponent-defaulted"]').textContent).toContain('Crit Chance');
  expect(view.q('[data-testid="opponent-picker"]').textContent).toContain('Needs HP, Attack, Attack Speed');
});

it('entering the three required stats clears the Needs line and marks the opponent Ready', () => {
  click(buttonByText(/\+ New opponent/));
  rosterStore.setOpponentSheet(opp()[0].id, { totalHp: 800, totalAttack: 30, totalAttackSpeed: 1, totalCritChance: 0.1 });
  flushSync();
  expect(view.q('[data-testid="opponent-needs"]')).toBeNull();
  expect(view.q('[data-testid="opponent-picker"]').textContent).toContain('Ready');
  expect(view.q('[data-testid="opponent-defaulted"]').textContent).not.toContain('Crit Chance');
});

it('clones a preset as another spec, duplicates and deletes', () => {
  click(buttonByText(/^Copy as opponent$/));
  expect(opp()).toHaveLength(1);
  click(buttonByText(/^Duplicate$/));
  expect(opp()).toHaveLength(2);
  expect(view.q('[data-testid="opponent-count"]').textContent).toContain('2 of 12');
  click(buttonByText(/^Delete$/));
  click(buttonByText(/Confirm delete/));
  expect(opp()).toHaveLength(1);
});

it('the editor edits spec and sigils and keeps the store normalised', () => {
  click(buttonByText(/\+ New opponent/));
  const chip = (label) => view.qa('.chip').find((b) => b.textContent.trim() === label);
  click(chip('Berserk Aura'));
  expect(opp()[0].sigils).toEqual([{ species: 'BERSERK_STANCE', level: 1 }]);
  click(chip('Mystic · Arcanum'));
  expect(opp()[0]).toMatchObject({ class: 'MYSTIC', spec: 'MYSTIC_MAGE', sigils: [] });
});

it('the stat sheet is the shared SheetTable: typing a flat value commits it with "." as thousands', () => {
  click(buttonByText(/\+ New opponent/));
  const input = view.q('[data-testid="opponent-editor"] table.sheet input[aria-label="Health"]');
  expect(input).not.toBeNull();
  input.value = '48.124';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('blur', { bubbles: true }));
  flushSync();
  expect(opp()[0].sheet.values.totalHp).toBe(48124);
});

it('Clone defaults "as spec" to the preset\'s own talent-set spec, and follows the preset picked', () => {
  rosterStore.setTalentSetSpec(0, 'WARRIOR_TANK');
  rosterStore.setTalentSetSpec(1, 'WARRIOR_DPS');
  flushSync();
  const selectFor = (text) => document.getElementById([...view.qa('label')].find((l) => l.textContent.trim() === text).htmlFor);
  expect(selectFor('as spec').value).toBe('WARRIOR_TANK');
  const second = rosterStore.current.presets.find((p) => p.talentSet === 1);
  const presetSelect = selectFor('Copy my preset');
  presetSelect.value = second.id;
  presetSelect.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
  expect(selectFor('as spec').value).toBe('WARRIOR_DPS');
  presetSelect.value = rosterStore.current.presets.find((p) => p.talentSet === 0).id;
  presetSelect.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
  click(buttonByText(/^Copy as opponent$/));
  expect(opp()[0].spec).toBe('WARRIOR_TANK');
});

it('the cloned opponent\'s sheet table has no empty Model column', () => {
  click(buttonByText(/^Copy as opponent$/));
  const heads = view.qa('[data-testid="opponent-editor"] thead th').map((th) => th.textContent.trim());
  expect(heads).not.toContain('App');
  expect(heads).toContain('In-game stats');
});

it('the Rankings import line shows only while game-data import is switched on', async () => {
  const { setPrefs, applyPrefs } = await import('../../lib/prefs.svelte.js');
  expect(view.target.querySelector('[data-testid="rankings-import-note"]')).toBeNull();
  setPrefs({ showImport: true });
  flushSync();
  expect(view.q('[data-testid="rankings-import-note"] a').textContent).toContain('Import a player from Rankings');
  localStorage.clear();
  applyPrefs();
});

describe('order, filter and remembered selection', () => {
  const names = () => view.qa('[data-testid="opponent-picker"] .row .name').map((n) => n.textContent);
  const field = (text) => document.getElementById([...view.qa('label')].find((l) => l.textContent.trim() === text).htmlFor);
  const seed = () => {
    const a = rosterStore.addOpponent('WARRIOR_DPS', 'Mia');
    const b = rosterStore.addOpponent('MYSTIC_MAGE', 'Zed');
    const c = rosterStore.addOpponent('WARRIOR_DPS', 'Amy');
    const d = rosterStore.addOpponent('WARRIOR_DPS', 'Bob');
    rosterStore.setOpponentSheet(b, { totalHp: 800, totalAttack: 30, totalAttackSpeed: 1 });
    rosterStore.setOpponentSheet(d, { totalHp: 800, totalAttack: 30, totalAttackSpeed: 1 });
    flushSync();
    return { a, b, c, d };
  };
  const choose = (sel, v) => {
    sel.value = v;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
  };

  it('has no controls with fewer than two opponents', () => {
    rosterStore.addOpponent('WARRIOR_DPS', 'Solo');
    flushSync();
    expect(view.qa('label').some((l) => l.textContent.trim() === 'Order')).toBe(false);
  });

  it('sorts view-only: newest, name and ready first', () => {
    seed();
    expect(names()).toEqual(['Mia', 'Zed', 'Amy', 'Bob']);
    choose(field('Order'), 'newest');
    expect(names()).toEqual(['Bob', 'Amy', 'Zed', 'Mia']);
    choose(field('Order'), 'name');
    expect(names()).toEqual(['Amy', 'Bob', 'Mia', 'Zed']);
    choose(field('Order'), 'ready');
    expect(names()).toEqual(['Zed', 'Bob', 'Mia', 'Amy']);
    expect(opp().map((o) => o.name)).toEqual(['Mia', 'Zed', 'Amy', 'Bob']);
  });

  it('filters by name or spec and shows an empty state when nothing matches', () => {
    seed();
    const f = field('Filter');
    f.value = 'zed';
    f.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(names()).toEqual(['Zed']);
    f.value = 'arcanum';
    f.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(names()).toEqual(['Zed']);
    f.value = 'zzz';
    f.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(view.q('[data-testid="opponent-picker"]').textContent).toContain('No opponent matches');
  });

  it('remembers the order and the opened opponent after a remount', () => {
    seed();
    choose(field('Order'), 'name');
    click(view.qa('.row').find((r) => r.textContent.includes('Mia')));
    view.done();
    view = setup(ToolsOpponentsPage);
    expect(names()).toEqual(['Amy', 'Bob', 'Mia', 'Zed']);
    expect(view.q('.row.is-sel .name').textContent).toBe('Mia');
    expect(field('Order').value).toBe('name');
  });

  it('opening an opponent records it as the last viewed of this character', () => {
    const { b } = seed();
    expect(loadUi().lastOpponents).toEqual({}); // the one shown by default was not opened
    click(view.qa('.row').find((r) => r.textContent.includes('Zed')));
    expect(loadUi().lastOpponents).toEqual({ [rosterStore.current.id]: { id: b, at: expect.any(Number), applied: false } });
  });

  it('removing the selected opponent clears the stored selection', () => {
    const { a } = seed();
    click(view.qa('.row').find((r) => r.textContent.includes('Mia')));
    expect(JSON.parse(localStorage.getItem('eldaryn_ui_v1')).opponents.selectedId).toBe(a);
    click(buttonByText(/^Delete$/));
    click(buttonByText(/Confirm delete/));
    expect(JSON.parse(localStorage.getItem('eldaryn_ui_v1')).opponents.selectedId).toBeNull();
  });

  it('falls back to the first displayed opponent when the remembered one is gone and survives broken storage', () => {
    localStorage.setItem('eldaryn_ui_v1', JSON.stringify({ opponents: { order: 'bogus', selectedId: 'gone' } }));
    view.done();
    seed();
    view = setup(ToolsOpponentsPage);
    expect(field('Order').value).toBe('added');
    expect(view.q('.row.is-sel .name').textContent).toBe('Mia');
    choose(field('Order'), 'name');
    expect(view.q('.row.is-sel .name').textContent).toBe('Amy');
  });
});

it('Remove all asks once, then empties the library; with no opponents there is no such button', () => {
  expect(buttonByText(/^Remove all$/)).toBeUndefined();
  rosterStore.addOpponent('WARRIOR_DPS', 'Mia');
  rosterStore.addOpponent('MYSTIC_MAGE', 'Zed');
  flushSync();
  click(buttonByText(/^Remove all$/));
  expect(rosterStore.current.opponents).toHaveLength(2); // the first press only asks
  expect(view.target.textContent).toContain('Remove all 2 saved opponents?');
  click(buttonByText(/^Confirm remove all$/));
  expect(rosterStore.current.opponents).toHaveLength(0);
  expect(view.q('[data-testid="opponent-count"]').textContent).toContain('0 of');
  expect(buttonByText(/^Remove all$/)).toBeUndefined();
});
