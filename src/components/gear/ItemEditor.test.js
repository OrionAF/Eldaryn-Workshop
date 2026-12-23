import { it, expect, beforeEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import ItemEditor from './ItemEditor.svelte';
import { parseFlat, flatFieldText, toDisplay, fromDisplay } from './gearFormat.js';
import { field, setField } from './fieldKit.js';

let target;
beforeEach(() => {
  target = document.createElement('div');
  document.body.appendChild(target);
});

const legendary = {
  rarity: 'LEGENDARY',
  itemLevel: 100,
  quality: 80,
  primaryStats: { attack: 2750, hp: 8230 },
  secondaryStats: [{ type: 'CRIT_CHANCE', value: 3.2 }],
  conduit: null,
};

function render(props) {
  const changes = [];
  const app = mount(ItemEditor, { target, props: { slot: 'WEAPON', realm: 'base', class: 'WARRIOR', onchange: (v) => changes.push(v), ...props } });
  flushSync();
  return { app, changes };
}
const change = setField;
const q = (label) => field(target, label);

it('shows one secondary row per rarity slot (Legendary: 2) and the class weapon name', () => {
  const { app } = render({ value: legendary });
  expect(target.querySelectorAll('.secondary-row')).toHaveLength(2);
  expect(target.textContent).toContain('Sword');
  expect(target.textContent).toContain('Secondary stats (1/2)');
  unmount(app);
});

it('secondary picker is class-gated: Miss Chance is offered to a Sentinel, not a Warrior', () => {
  const w = render({ value: legendary });
  const warriorOptions = [...q('Secondary 1 stat').options].map((o) => o.value);
  expect(warriorOptions).not.toContain('MISS_CHANCE');
  expect(warriorOptions).toContain('CRIT_CHANCE');
  unmount(w.app);
  target.innerHTML = '';
  const s = render({ value: legendary, class: 'SENTINEL' });
  expect([...q('Secondary 1 stat').options].map((o) => o.value)).toContain('MISS_CHANCE');
  unmount(s.app);
});

it('a stat already chosen in another row is not offered again', () => {
  const { app } = render({ value: { ...legendary, secondaryStats: [{ type: 'CRIT_CHANCE', value: 3 }, { type: 'LIFESTEAL', value: 2 }] } });
  expect([...q('Secondary 2 stat').options].map((o) => o.value)).not.toContain('CRIT_CHANCE');
  expect([...q('Secondary 1 stat').options].map((o) => o.value)).not.toContain('LIFESTEAL');
  unmount(app);
});

it('emits the edited item on change: rarity, item level, attack with thousands separators', () => {
  const { app, changes } = render({ value: legendary });
  change(q('Rarity'), 'MYTHIC');
  expect(changes.at(-1)).toMatchObject({ rarity: 'MYTHIC', itemLevel: 100 });
  change(q('Item level'), '150');
  expect(changes.at(-1).itemLevel).toBe(150);
  change(q('Attack'), '48.124');
  expect(changes.at(-1).primaryStats).toEqual({ attack: 48124, hp: 8230 });
  unmount(app);
});

it('choosing a secondary type then a value emits {type, value}; multiplier stats are entered as percent', () => {
  const { app, changes } = render({ value: legendary });
  change(q('Secondary 2 stat'), 'ATTACK_SPEED');
  expect(changes.at(-1).secondaryStats).toEqual([{ type: 'CRIT_CHANCE', value: 3.2 }, { type: 'ATTACK_SPEED', value: 0 }]);
  unmount(app);
  target.innerHTML = '';
  const again = render({ value: { ...legendary, secondaryStats: [{ type: 'ATTACK_SPEED', value: 0.12 }] } });
  expect(q('Secondary 1 value').value).toBe('12');
  change(q('Secondary 1 value'), '15');
  expect(again.changes.at(-1).secondaryStats[0].value).toBeCloseTo(0.15);
  unmount(again.app);
});

it('conduit controls appear only where a conduit can exist', () => {
  const a = render({ value: legendary });
  expect(q('Conduit type')).toBeNull();
  unmount(a.app);
  target.innerHTML = '';
  const b = render({ value: { ...legendary, rarity: 'ETERNAL' } });
  expect(q('Conduit type')).not.toBeNull();
  change(q('Conduit type'), 'FLAME');
  expect(b.changes.at(-1).conduit).toEqual({ type: 'FLAME', value: 0 });
  unmount(b.app);
  target.innerHTML = '';
  const c = render({ value: { ...legendary, rarity: 'DIVINE' }, realm: 'oblivion', slot: 'BELT' });
  expect(q('Conduit type')).not.toBeNull();
  unmount(c.app);
});

it('Clear slot emits null and is disabled for an empty slot', () => {
  const full = render({ value: legendary });
  [...target.querySelectorAll('button')].find((b) => b.textContent === 'Clear slot').click();
  expect(full.changes.at(-1)).toBeNull();
  unmount(full.app);
  target.innerHTML = '';
  const empty = render({ value: null });
  expect([...target.querySelectorAll('button')].find((b) => b.textContent === 'Clear slot').disabled).toBe(true);
  unmount(empty.app);
});

it('an empty slot starts editable: choosing a rarity emits a full item', () => {
  const { app, changes } = render({ value: null });
  change(q('Rarity'), 'RARE');
  expect(changes.at(-1)).toMatchObject({ rarity: 'RARE', primaryStats: { attack: 0, hp: 0 }, secondaryStats: [] });
  unmount(app);
});

it('parse / format helpers', () => {
  expect(parseFlat('48.124')).toBe(48124);
  expect(parseFlat('48,124')).toBe(48124);
  expect(parseFlat('12.5')).toBe(12.5);
  expect(parseFlat('abc')).toBe(0);
  expect(flatFieldText(48124)).toBe('48.124'); // the game's "." thousands separator, as everywhere else
  expect(parseFlat(flatFieldText(48124))).toBe(48124);
  expect(flatFieldText(0)).toBe('');
  expect(toDisplay('CRIT_DAMAGE', 0.2)).toBe('20');
  expect(toDisplay('CRIT_CHANCE', 3.2)).toBe('3.2');
  expect(fromDisplay('CRIT_DAMAGE', '20')).toBeCloseTo(0.2);
  expect(fromDisplay('CRIT_CHANCE', '-3')).toBe(0);
});

it('shows the item level, quality and secondary ranges as visible text, not only a tooltip', () => {
  const { app } = render({ value: legendary });
  const text = target.textContent;
  expect(text).toMatch(/Item level \(1-\d+\)/);
  expect(text).toContain('Ranges at item level 100');
  // the secondary's range ends are visible text on its meter, not only a tooltip
  const meter = target.querySelector('.secondary-row [role="meter"]');
  expect(meter.textContent).toMatch(/[\d.]+\s*[\d.]+%/);
  expect(Number(meter.getAttribute('aria-valuemax'))).toBeGreaterThan(Number(meter.getAttribute('aria-valuemin')));
  unmount(app);
});

it('an item level above the cap is clamped and flagged instead of silently changed', () => {
  const { app, changes } = render({ value: legendary });
  change(q('Item level'), '99999');
  expect(changes.at(-1).itemLevel).toBeLessThan(99999);
  expect(target.querySelector('.flag[role="alert"]').textContent).toContain('99999 is outside 1 to');
  unmount(app);
});

it('a secondary above the highest roll at the item level is flagged and clamped to that roll', () => {
  const { app, changes } = render({ value: legendary });
  change(q('Secondary 1 value'), '99');
  expect(changes.at(-1).secondaryStats[0].value).toBeLessThan(99);
  expect(target.querySelector('.flag[role="alert"]').textContent).toContain('above the highest roll');
  unmount(app);
});

it('warns when the item level is above what the Ascension step drops', () => {
  const { app } = render({ value: { ...legendary, itemLevel: 130 }, ascension: 1 });
  expect(target.querySelector('.flag[role="status"]').textContent).toContain('above what your Ascension step drops');
  unmount(app);
});

it('lowering the item level names the secondaries it will clamp before they drop', () => {
  const high = { ...legendary, itemLevel: 100, secondaryStats: [{ type: 'CRIT_CHANCE', value: 3.2 }] };
  const { app, changes } = render({ value: high });
  change(q('Item level'), '1');
  expect(changes.at(-1).itemLevel).toBe(1);
  const note = [...target.querySelectorAll('.flag[role="status"]')].map((n) => n.textContent).join(' ');
  expect(note).toContain('Item level 1 lowers the highest roll');
  expect(note).toContain('Crit Chance 3.2 to');
  unmount(app);
});

it('raising the item level shows no clamp note', () => {
  const { app } = render({ value: { ...legendary, itemLevel: 50 } });
  change(q('Item level'), '100');
  expect(target.textContent).not.toContain('lowers the highest roll');
  unmount(app);
});

it('shows quality worked out from the secondaries, not a field to type into', () => {
  const { app } = render({ value: { ...legendary, quality: null, secondaryStats: [{ type: 'CRIT_CHANCE', value: 99 }] } });
  const cell = target.querySelector('[data-testid="item-quality"]');
  expect(cell.textContent).toContain('100');
  expect(cell.textContent).toContain("From the secondaries' rolls");
  expect(cell.querySelector('input')).toBeNull();
  unmount(app);
  const noLevel = render({ value: { ...legendary, itemLevel: null } });
  expect(target.querySelector('[data-testid="item-quality"]').textContent).toContain('Set the item level');
  unmount(noLevel.app);
});

it('offers a material only for rarities that drop as two, and resets it on a rarity change', () => {
  const { app, changes } = render({ value: legendary });
  expect(q('Material')).toBeTruthy();
  change(q('Rarity'), 'ANCIENT');
  expect(changes.at(-1)).toMatchObject({ rarity: 'ANCIENT', itemType: null });
  unmount(app);
  const ancient = render({ value: { ...legendary, rarity: 'ANCIENT' } });
  expect(target.textContent).not.toContain('Material');
  unmount(ancient.app);
});

it('shows the gear score with a roll bar per secondary', () => {
  const score = { roll: 0.5, fit: 1, score: 0.75, grade: 'A', secondaries: [{ type: 'CRIT_CHANCE', roll: 0.5, weight: 1 }] };
  const { app } = render({ value: legendary, score, specName: 'Arms' });
  const line = target.querySelector('[data-testid="gear-score"]');
  expect(line.textContent).toContain('A');
  expect(line.textContent).toContain('Score 75%');
  expect(target.querySelectorAll('.stat-fill')).toHaveLength(1);
  unmount(app);
});

it('Godstone fields: only where the page asks for them, only on the Weapon and Offhand', () => {
  const ongodstone = vi.fn();
  for (const props of [{}, { ongodstone, slot: 'CHEST' }, { ongodstone, value: null }]) {
    const { app } = render({ value: legendary, ...props });
    expect(q('Godstone effect')).toBeNull();
    unmount(app);
  }
  const { app, changes } = render({ value: legendary, ongodstone, godstoneTaken: 'aegis' });
  const effect = q('Godstone effect');
  expect([...effect.options].find((o) => o.value === 'aegis').disabled).toBe(true);
  expect(q('Godstone rarity').disabled).toBe(true);
  change(effect, 'flurry');
  expect(ongodstone.mock.lastCall[0]).toEqual({ effect: 'flurry', rarity: 'EPIC' });
  expect(changes).toHaveLength(0); // the item itself is untouched
  unmount(app);
});

it('a set Godstone says what it does, changes rarity and can be taken off', () => {
  const ongodstone = vi.fn();
  const { app } = render({ value: legendary, godstone: { effect: 'flurry', rarity: 'RARE' }, ongodstone });
  expect(target.querySelector('[data-testid="godstone-text"]').textContent).toBe('20% chance per hit to strike again for 4.2% of your Attack.');
  change(q('Godstone rarity'), 'EPIC');
  expect(ongodstone.mock.lastCall[0]).toEqual({ effect: 'flurry', rarity: 'EPIC' });
  change(q('Godstone effect'), '');
  expect(ongodstone.mock.lastCall[0] ?? null).toBeNull();
  unmount(app);
});

it('gem, seal and kits: both places on the Gear page, only an item that has some elsewhere', () => {
  for (const props of [{}, { onslotforge: vi.fn(), value: null }]) {
    const { app } = render({ value: legendary, ...props });
    expect(target.querySelector('[data-testid="forge-section"]')).toBeNull();
    unmount(app);
  }
  const { app } = render({ value: { ...legendary, forge: { seal: { rarity: 'RARE', stat: 'LIFESTEAL' } } } });
  expect(q('Temporary seal').value).toBe('LIFESTEAL');
  expect(q('Permanent seal')).toBeNull();
  unmount(app);
});

it('an Epic gem is saved once its second stat is picked; the slot and the item are saved apart', () => {
  const onslotforge = vi.fn();
  const { app, changes } = render({ value: legendary, onslotforge, slotForge: { gem: { rarity: 'RARE', stats: ['ATTACK_PERCENT'] } } });
  change(q('Permanent gem rarity'), 'EPIC');
  expect(onslotforge).not.toHaveBeenCalled();
  change(q('Permanent gem second stat'), 'CRIT_CHANCE');
  expect(onslotforge.mock.lastCall[0].gem).toEqual({ rarity: 'EPIC', stats: ['ATTACK_PERCENT', 'CRIT_CHANCE'] });
  expect(changes).toHaveLength(0);
  change(q('Temporary seal'), 'LIFESTEAL');
  expect(changes.at(-1).forge.seal).toEqual({ rarity: 'EPIC', stat: 'LIFESTEAL' });
  expect(target.querySelector('[data-testid="forge-adds"]').textContent).toContain('Attack +1.4%');
  unmount(app);
});
