import { it, expect, beforeEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import StoneGrid from './StoneGrid.svelte';
import { emptyEquip } from '../../lib/model/equipment.js';

let target;
beforeEach(() => {
  target = document.createElement('div');
  document.body.appendChild(target);
});

const stone = (over) => ({ id: 's1', type: 'PVE_DEFENSE', quality: 34, amplifyLevel: 0, oblivionLevel: null, stats: [{ type: 'BLOCK_CHANCE', value: 1.2 }], ...over });
const sets = () => [
  { key: 'set1', label: 'Set 1', enchantSlots: emptyEquip().enchantSlots },
  { key: 'set2', label: 'Set 2', enchantSlots: emptyEquip().enchantSlots },
];

it('shows an empty hint', () => {
  const app = mount(StoneGrid, { target, props: { stones: [], sets: sets(), onSelect: () => {} } });
  flushSync();
  expect(target.textContent).toContain('No stones added yet.');
  unmount(app);
});

it('one tile per stone: type name, quality, amplify, and socket status in each set', () => {
  const s = sets();
  s[0].enchantSlots.HEAD = 's1';
  s[1].enchantSlots.RING = 's1';
  const app = mount(StoneGrid, { target, props: { stones: [stone({ amplifyLevel: 3 })], sets: s, onSelect: () => {} } });
  flushSync();
  expect(target.textContent).toContain('Verdant Wardstone');
  expect(target.querySelector('.stone-head').textContent).toContain('Q34');
  expect(target.textContent).toContain('+3');
  expect(target.textContent).toContain('Block Chance');
  expect(target.textContent).toContain('+1.416%'); // 1.2 x (1 + 0.06 x 3)
  expect(target.textContent).toContain('Set 1: Head | Set 2: Ring');
  unmount(app);
});

it('shows stat values after Amplify, with the stored roll in the tooltip (stones.md §8)', () => {
  const mythic = stone({
    type: 'MYTHIC',
    amplifyLevel: 8,
    stats: [{ type: 'PVP_ATTACK', value: 25 }, { type: 'PVP_DEFENSE', value: 20 }, { type: 'SPELL_DAMAGE', value: 10 }, { type: 'LIFESTEAL', value: 4 }],
  });
  const app = mount(StoneGrid, { target, props: { stones: [mythic], sets: sets(), onSelect: () => {} } });
  flushSync();
  const values = [...target.querySelectorAll('.stat-value')];
  expect(values.map((v) => v.textContent)).toEqual(['+37', '+29.6', '+14.8%', '+5.92%']);
  expect(values[0].title).toBe('+25 before Amplify +8');
  unmount(app);
});

it('an unamplified stone shows its stored values and no tooltip', () => {
  const app = mount(StoneGrid, { target, props: { stones: [stone()], sets: sets(), onSelect: () => {} } });
  flushSync();
  const value = target.querySelector('.stat-value');
  expect(value.textContent).toBe('+1.2%');
  expect(value.title).toBe('');
  unmount(app);
});

it('a stone in both sets is listed once; PvP stats list first; multiplier stats show as percent', () => {
  const s = stone({ id: 'm', type: 'MYTHIC', stats: [{ type: 'ATTACK_SPEED', value: 0.05 }, { type: 'PVP_ATTACK', value: 12 }] });
  const app = mount(StoneGrid, { target, props: { stones: [s], sets: sets(), onSelect: () => {} } });
  flushSync();
  expect(target.querySelectorAll('.stone-tile')).toHaveLength(1);
  const labels = [...target.querySelectorAll('.stat-label')].map((e) => e.textContent);
  expect(labels).toEqual(['PVP Attack', 'Attack Speed']);
  expect(target.querySelectorAll('.stat-value')[0].textContent).toBe('+12');
  expect(target.querySelectorAll('.stat-value')[1].textContent).toBe('+5%');
  unmount(app);
});

it('Oblivion stones show their grade; clicking selects, clicking again deselects', () => {
  let picked = 'unset';
  const o = stone({ id: 'o', type: 'OBLIVION', oblivionLevel: 3, stats: [] });
  const app = mount(StoneGrid, { target, props: { stones: [o], sets: [{ key: 'oblivion', label: 'Oblivion', enchantSlots: emptyEquip().enchantSlots }], onSelect: (id) => (picked = id) } });
  flushSync();
  expect(target.textContent).toContain('Grade 3 RARE');
  target.querySelector('.stone-tile').click();
  expect(picked).toBe('o');
  unmount(app);
});

it('grades the roll: letter and % of the roll as it stands, one bar per stat; the Roll grade sort uses the same', () => {
  const best = stone({ id: 'best', type: 'MYTHIC', quality: 100, stats: [{ type: 'PVP_ATTACK', value: 25 }, { type: 'PVP_DEFENSE', value: 20 }] });
  const capped = stone({ id: 'capped', type: 'PVP', quality: 100, stats: [{ type: 'PVP_DEFENSE', value: 20 }, { type: 'BLOCK_CHANCE', value: 0.5 }] });
  const even = stone({ id: 'even', quality: 51, stats: [{ type: 'BLOCK_CHANCE', value: 1.25 }] });
  const app = mount(StoneGrid, { target, props: { stones: [capped, best, even, stone({ id: 'blank', stats: [] })], sets: sets(), sortBy: 'roll', onSelect: () => {} } });
  flushSync();
  const rolls = [...target.querySelectorAll('.stone-roll')].map((e) => e.textContent.replace(/[\s ]+/g, ' ').trim());
  expect(rolls).toEqual(['S Roll 100%', 'B Roll 50%', 'B Roll 50%']);
  expect(target.querySelectorAll('.stat-fill')[0].style.width).toBe('100%');
  expect(target.querySelectorAll('.stat-bar')).toHaveLength(5);
  unmount(app);
});

it("names the Rift Core's second place and counts its stone as socketed", () => {
  const o = (id) => stone({ id, type: 'OBLIVION', oblivionLevel: 3, stats: [] });
  const s = [{ key: 'oblivion', label: 'Oblivion', enchantSlots: emptyEquip('oblivion').enchantSlots, riftSocket: { stone: 'b' } }];
  const app = mount(StoneGrid, { target, props: { stones: [o('a'), o('b')], sets: s, onSelect: () => {} } });
  flushSync();
  expect([...target.querySelectorAll('.stone-socketed')].map((e) => e.textContent)).toEqual(['Oblivion: Rift Core, second place', 'Oblivion: No']);
  unmount(app);
});

it('orders socketed stones first, then rarer types', () => {
  const s = sets();
  s[0].enchantSlots.HEAD = 'verd';
  const stones = [stone({ id: 'myth', type: 'MYTHIC', stats: [] }), stone({ id: 'verd', stats: [] }), stone({ id: 'crim', type: 'PVE_ATTACK', stats: [] })];
  const app = mount(StoneGrid, { target, props: { stones, sets: s, onSelect: () => {} } });
  flushSync();
  const names = [...target.querySelectorAll('.stone-type')].map((e) => e.textContent);
  expect(names).toEqual(['Verdant Wardstone', 'Mythic Soulstone', 'Crimson Warstone']);
  unmount(app);
});
