import { it, describe, expect, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import BuildsSheetPage from './BuildsSheetPage.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { computePresetStats } from '../../lib/build/stats.js';
import { setup, click } from '../ui/testkit.js';

let t;
function open() {
  t = setup(BuildsSheetPage, {});
}
beforeEach(() => {
  localStorage.clear();
  const id = rosterStore.addCharacter('Test', 'WARRIOR');
  for (const c of [...rosterStore.roster.characters]) if (c.id !== id) rosterStore.deleteCharacter(c.id);
  open();
});
afterEach(() => t.done());

const reopen = () => {
  t.done();
  open();
};
const btn = (label) => t.qa('button').find((b) => b.textContent.trim() === label);
const enter = (id, text) => {
  const input = t.target.querySelector(`#sheet-${id}`);
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('blur', { bubbles: true }));
  flushSync();
};
const preset = () => rosterStore.current.presets.find((p) => p.id === rosterStore.current.activePresetId);
const swordItem = {
  rarity: 'ETERNAL', itemLevel: 200, quality: 80, primaryStats: { attack: 4200, hp: 0 }, secondaryStats: [],
};

it('updates the displayed order and Fear label when the selected class changes', () => {
  const keys = () => t.qa('tr[data-key]').map((row) => row.dataset.key);
  rosterStore.setCharacterClass(rosterStore.current.id, 'MYSTIC');
  flushSync();
  expect(keys().slice(0, 7)).toEqual(['totalAttack', 'totalAttackPercent', 'totalHp', 'totalHealthPercent',
    'totalAttackSpeed', 'totalCritChance', 'totalSpellCritChance']);
  expect(t.q('#sheet-totalAttackPercent').getAttribute('aria-label')).toBe('Attack %');
  expect(t.q('#sheet-totalHealthPercent').getAttribute('aria-label')).toBe('Health %');
  rosterStore.setCharacterClass(rosterStore.current.id, 'SENTINEL');
  flushSync();
  expect(keys().indexOf('totalDoubleHit')).toBe(keys().indexOf('totalCritDamage') + 1);
  expect(t.q('#sheet-totalSpellCritChance')).toBeNull();
  rosterStore.setCharacterClass(rosterStore.current.id, 'NECROMANCER');
  flushSync();
  expect(keys().slice(0, 6)).toEqual(['totalAttack', 'totalAttackPercent', 'totalHp', 'totalHealthPercent',
    'totalAttackSpeed', 'totalSpellCritChance']);
  expect(t.q('#sheet-totalDisruptionChance').getAttribute('aria-label')).toBe('Fear Chance');
  expect(keys().indexOf('totalMinionAttackSpeed')).toBeLessThan(keys().indexOf('totalMinionCritChance'));
});

it('sheet entry reads "." as a thousands separator on flat rows and a decimal point on percent rows', () => {
  enter('totalAttack', '48.124');
  enter('totalCritChance', '6.2');
  expect(preset().sheet.values.totalAttack).toBe(48124);
  expect(preset().sheet.values.totalCritChance).toBe(6.2);
  expect(computePresetStats(rosterStore.current).effective.totalAttack).toBe(48124);
  expect(t.q('[data-testid="sheet-source"]').textContent).toContain('your in-game stats');
});

it('Attack Speed is typed as a percent and stored as a multiplier', () => {
  enter('totalAttackSpeed', '250');
  expect(preset().sheet.values.totalAttackSpeed).toBe(2.5);
});

it('an invalid entry is flagged with a message and not saved; a blank entry removes the key', () => {
  enter('totalAttack', 'abc');
  expect(preset().sheet).toBeNull();
  expect(t.q('#sheet-totalAttack').getAttribute('aria-invalid')).toBe('true');
  expect(t.q('#err-totalAttack').textContent).toContain('48.124 is 48124');
  enter('totalAttack', '1.000');
  expect(preset().sheet.values.totalAttack).toBe(1000);
  enter('totalAttack', '');
  expect(preset().sheet).toBeNull();
});

it('a focused field echoes how its text is read', () => {
  const input = t.q('#sheet-totalAttack');
  input.dispatchEvent(new Event('focus', { bubbles: true }));
  input.value = '48.124';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
  expect(t.q('#echo-totalAttack').textContent).toContain('48.124');
});

it('only shows rows the class has: Dominion never, spell crit only for casters', () => {
  expect(t.q('#sheet-totalDominion')).toBeNull();
  expect(t.q('#sheet-totalSpellCritChance')).toBeNull();
  rosterStore.setCharacterClass(rosterStore.current.id, 'MYSTIC');
  reopen();
  expect(t.q('#sheet-totalSpellCritChance')).not.toBeNull();
});

it('the table is one list: gap, tolerance and status per entered row, and an explained count', () => {
  const computed = computePresetStats(rosterStore.current).computed;
  enter('totalAttack', String(Math.round(computed.totalAttack)));
  enter('totalHp', String(Math.round(computed.totalHp) + 5000));
  expect(t.q('tr[data-key="totalAttack"]').classList.contains('ok')).toBe(true);
  expect(t.q('tr[data-key="totalHp"]').classList.contains('off')).toBe(true);
  expect(t.q('tr[data-key="totalHp"] .status').textContent).toContain('off by');
  expect(t.q('tr[data-key="totalAttack"] .status').textContent).toContain('matches');
  expect(t.q('tr[data-key="totalAttack"]').textContent).toContain('±');
  expect(t.q('[data-testid="diff-summary"]').textContent).toContain('1/2 match');
});

it('Absorb into base previews the change, writes it on confirm, and Undo restores it', () => {
  const before = computePresetStats(rosterStore.current).computed.totalAttack;
  enter('totalAttack', String(Math.round(before) + 400));
  const baseBefore = rosterStore.current.baseResidual.attack;
  click(btn('Add the difference to base stats'));
  const preview = t.q('[data-testid="absorb-preview"]');
  expect(preview.textContent).toContain('Attack');
  expect(t.q('[data-testid="absorb-reach"]').textContent).toContain(rosterStore.current.presets[0].name);
  expect(rosterStore.current.baseResidual.attack).toBe(baseBefore); // preview wrote nothing
  click(btn('Add'));
  expect(rosterStore.current.baseResidual.attack).toBeGreaterThan(baseBefore);
  const after = computePresetStats(rosterStore.current);
  expect(Math.abs(after.computed.totalAttack - after.sheet.values.totalAttack)).toBeLessThanOrEqual(1);
  click(btn('Undo'));
  expect(rosterStore.current.baseResidual.attack).toBe(baseBefore);
});

it('Absorb is disabled with a reason while the model already matches the sheet', () => {
  enter('totalAttack', String(Math.round(computePresetStats(rosterStore.current).computed.totalAttack)));
  const b = btn('Add the difference to base stats');
  expect(b.getAttribute('aria-disabled')).toBe('true');
  expect(b.title).toContain('already matches');
});

it('Clear sheet asks twice, then removes the preset sheet', () => {
  enter('totalAttack', '1.000');
  click(btn('Clear in-game stats'));
  expect(preset().sheet).not.toBeNull();
  click(btn('Confirm clear'));
  expect(preset().sheet).toBeNull();
});

it('a stale-sheet banner appears after a build edit and Confirm re-stamps the sheet', () => {
  enter('totalAttack', '1.000');
  expect(t.q('[data-testid="sheet-status"]')).toBeNull();
  expect(t.q('[data-testid="sheet-confirm"]')).toBeNull();
  rosterStore.setEquipmentItem('set1', 'WEAPON', swordItem);
  reopen();
  expect(computePresetStats(rosterStore.current).sheetStatus).toBe('stale');
  expect(t.q('[data-testid="sheet-status"]').textContent).toMatch(/out of date/);
  // the stale sheet is shown for re-entry but the model value is what applies
  expect(t.q('#sheet-totalAttack').value).toBe('1.000');
  click(t.q('[data-testid="sheet-confirm"]'));
  expect(computePresetStats(rosterStore.current).sheetStatus).toBe('fresh');
  expect(t.q('[data-testid="sheet-confirm"]')).toBeNull();
});

it('a row expands to the model value split by source, with the interaction remainder', () => {
  const row = t.q('tr[data-key="totalAttack"] .expand');
  expect(row.getAttribute('aria-expanded')).toBe('false');
  click(row);
  const list = t.q('#src-totalAttack');
  expect(list.textContent).toContain('Base stats');
  expect(list.textContent).toContain('Leftover');
  expect(list.textContent).toContain('App total');
});

it('the Oblivion realm edits the shared Oblivion sheet once unlocked and names its owner', () => {
  // the realm is the top bar's (G2): the page follows it and has no realm tabs of its own
  expect(t.qa('[role="tab"]')).toHaveLength(0);
  expect(t.q('[data-testid="sheet-realm"]').textContent).toContain('Base realm');
  rosterStore.setOblivionUnlocked(true);
  rosterStore.setActiveRealm('oblivion');
  reopen();
  expect(t.q('[data-testid="sheet-realm"]').textContent).toContain('Oblivion realm');
  enter('totalAttack', '2.000');
  expect(rosterStore.current.oblivion.sheet.values.totalAttack).toBe(2000);
  expect(preset().sheet).toBeNull();
  expect(t.q('[data-testid="oblivion-owner"]').textContent).toContain(preset().name);
});

it('an Oblivion sheet owned by another preset warns and is not applied to this one', () => {
  rosterStore.setOblivionUnlocked(true);
  const [a, b] = rosterStore.current.presets;
  rosterStore.setOblivionSheet({ totalAttack: 2000 }, a.id);
  rosterStore.setActivePreset(b.id);
  rosterStore.setActiveRealm('oblivion');
  reopen();
  expect(t.q('[data-testid="sheet-status"]').textContent).toContain('another preset');
  expect(t.q('[data-testid="oblivion-owner"]').textContent).toContain(a.name);
});

describe('copy from preset', () => {
  const others = () => rosterStore.current.presets.filter((p) => p.id !== rosterStore.current.activePresetId);
  const openMenu = () => {
    t.q('[data-testid="sheet-copy"]').click();
    flushSync();
  };
  it('is hidden while no other preset has a sheet', () => {
    expect(t.q('[data-testid="sheet-copy"]')).toBeNull();
  });
  it('lists only other presets with a sheet and copies into an empty sheet', () => {
    const other = others()[0];
    rosterStore.setPresetSheet(other.id, { totalAttack: 4321 });
    flushSync();
    openMenu();
    const items = t.qa('[role="menuitem"]');
    expect(items.map((i) => i.textContent.trim())).toEqual([other.name]);
    items[0].click();
    flushSync();
    expect(preset().sheet.values.totalAttack).toBe(4321);
    expect(preset().sheet.inputsKey).toBeNull();
  });
  it('asks before replacing an existing sheet', () => {
    const other = others()[0];
    rosterStore.setPresetSheet(other.id, { totalAttack: 4321 });
    rosterStore.setPresetSheet(preset().id, { totalAttack: 1 });
    flushSync();
    openMenu();
    t.q('[role="menuitem"]').click();
    flushSync();
    expect(preset().sheet.values.totalAttack).toBe(1);
    expect(t.q('[data-testid="sheet-copy-prompt"]')).not.toBeNull();
    t.q('[data-testid="sheet-copy-confirm"]').click();
    flushSync();
    expect(preset().sheet.values.totalAttack).toBe(4321);
  });
  it('drops the pending Replace prompt when the active preset changes', () => {
    const other = others()[0];
    rosterStore.setPresetSheet(other.id, { totalAttack: 4321 });
    rosterStore.setPresetSheet(preset().id, { totalAttack: 1 });
    flushSync();
    openMenu();
    t.q('[role="menuitem"]').click();
    flushSync();
    expect(t.q('[data-testid="sheet-copy-prompt"]')).not.toBeNull();
    rosterStore.setActivePreset(other.id);
    flushSync();
    expect(t.q('[data-testid="sheet-copy-prompt"]')).toBeNull();
  });
});

it('Paste stats merges the read lines into the preset sheet and keeps rows it does not mention', () => {
  enter('totalHp', '900');
  click(t.q('[data-testid="sheet-paste"]'));
  const area = document.querySelector('dialog textarea');
  area.value = 'Attack 48.124\nCrit Chance 6.2%\nFoo 1';
  area.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
  click(document.querySelector('[data-testid="paste-apply"]'));
  expect(preset().sheet.values).toEqual({ totalHp: 900, totalAttack: 48124, totalCritChance: 6.2 });
});

it('Undo of an absorb stays with the character it was made on', () => {
  const first = rosterStore.current.id;
  enter('totalAttack', String(Math.round(computePresetStats(rosterStore.current).computed.totalAttack) + 400));
  const baseBefore = rosterStore.current.baseResidual.attack;
  click(btn('Add the difference to base stats'));
  click(btn('Add'));
  rosterStore.addCharacter('Other', 'WARRIOR'); // the page stays mounted when the top bar switches character
  flushSync();
  expect(rosterStore.current.id).not.toBe(first);
  expect(btn('Undo')).toBeUndefined();
  rosterStore.selectCharacter(first);
  flushSync();
  click(btn('Undo'));
  expect(rosterStore.current.baseResidual.attack).toBe(baseBefore);
});

it("Undo of an absorb is gone once another tab's data is in place", () => {
  enter('totalAttack', String(Math.round(computePresetStats(rosterStore.current).computed.totalAttack) + 400));
  click(btn('Add the difference to base stats'));
  click(btn('Add'));
  expect(btn('Undo')).toBeDefined();
  const key = 'eldaryn_optimiser_state_v2';
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }));
  flushSync();
  expect(btn('Undo')).toBeUndefined();
});
