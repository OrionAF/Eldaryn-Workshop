import { it, expect, beforeEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import CharacterGearPage from './CharacterGearPage.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { field, setField } from '../gear/fieldKit.js';

let target;
beforeEach(() => {
  localStorage.clear();
  rosterStore.addCharacter('Gear Page', 'WARRIOR');
  target = document.createElement('div');
  document.body.appendChild(target);
});

const q = (label) => field(target, label);
const slotBtn = (s) => target.querySelector(`[data-slot="${s}"]`);
const change = setField;
const tab = (text) => [...target.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim().startsWith(text));
const press = (el) => {
  el.click();
  flushSync();
};
const button = (text) => [...target.querySelectorAll('button')].find((b) => b.textContent.trim() === text);

it('base realm: 9 slots, Set 1 / Set 2 tabs, editing writes to the selected set only', () => {
  const app = mount(CharacterGearPage, { target });
  flushSync();
  expect(target.querySelectorAll('.silhouette .slot')).toHaveLength(9);
  change(q('Rarity'), 'EPIC');
  change(q('Attack'), '1.500');
  expect(rosterStore.current.equipment.set1.items.WEAPON).toMatchObject({ rarity: 'EPIC', primaryStats: { attack: 1500, hp: 0 } });
  expect(rosterStore.current.equipment.set2.items.WEAPON).toBeNull();

  press(tab('Set 2'));
  press(slotBtn('RING'));
  change(q('Rarity'), 'RARE');
  expect(rosterStore.current.equipment.set2.items.RING.rarity).toBe('RARE');
  expect(rosterStore.current.equipment.set1.items.RING).toBeNull();
  unmount(app);
});

it('set tabs say which presets use them', () => {
  const app = mount(CharacterGearPage, { target });
  flushSync();
  expect(tab('Set 1').textContent).toContain('used by Preset 1');
  expect(tab('Set 2').textContent).toContain('used by Preset 2');
  unmount(app);
});

it('realm="oblivion": 12 slots, edits the Oblivion loadout and its own stone pool', () => {
  const app = mount(CharacterGearPage, { target, props: { realm: 'oblivion' } });
  flushSync();
  expect(target.querySelectorAll('.silhouette .slot')).toHaveLength(12);
  expect(tab('Set 1')).toBeUndefined();
  press(slotBtn('RIFT_CORE'));
  change(q('Rarity'), 'OBLIVION');
  change(q('Item level'), '400');
  expect(rosterStore.current.equipment.oblivion.items.RIFT_CORE).toMatchObject({ rarity: 'OBLIVION', itemLevel: 400 });
  press(tab('Enchant stones'));
  expect([...q('Stone type').options].map((o) => o.value)).toEqual(['OBLIVION']);
  unmount(app);
});

it('the Oblivion tab is locked with a reason until Oblivion is unlocked', () => {
  const app = mount(CharacterGearPage, { target });
  flushSync();
  const locked = tab('Oblivion');
  expect(locked.disabled || locked.getAttribute('aria-disabled') === 'true').toBe(true);
  expect(locked.title).toContain('Unlock Oblivion');
  rosterStore.setOblivionUnlocked(true);
  flushSync();
  press(tab('Oblivion'));
  expect(target.querySelectorAll('.silhouette .slot')).toHaveLength(12);
  expect(target.textContent).toContain('One loadout');
  unmount(app);
});

it('a stone can be added, socketed in both sets, and the Oblivion pool stays empty', () => {
  const app = mount(CharacterGearPage, { target });
  flushSync();
  const id = rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 60, stats: [] });
  flushSync();
  press(tab('Enchant stones'));
  press(target.querySelector('.stone-tile'));
  press(button('Socket in Set 1 Sword'));
  press(tab('Set 2'));
  // the selection survives the set switch: the pool is shared, so the same stone is still selected
  expect(target.querySelector('.stone-tile.selected')).not.toBeNull();
  press(button('Socket in Set 2 Sword'));
  const eq = rosterStore.current.equipment;
  expect(eq.set1.enchantSlots.WEAPON).toBe(id);
  expect(eq.set2.enchantSlots.WEAPON).toBe(id);
  expect(rosterStore.current.oblivionEnchantStones).toHaveLength(0);
  expect(target.querySelector('.stone-socketed').textContent).toBe('Set 1: Sword | Set 2: Sword');
  unmount(app);
});

it('the item panel footer shows the socketed stone and can unsocket it', () => {
  const id = rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 60, stats: [] });
  rosterStore.socketStone('set1', 'WEAPON', id);
  const app = mount(CharacterGearPage, { target });
  flushSync();
  expect(target.querySelector('.socket-line').textContent).toContain('socket:');
  press(button('Unsocket'));
  expect(rosterStore.current.equipment.set1.enchantSlots.WEAPON).toBeNull();
  unmount(app);
});

it('a stone can be switched off, which the grid marks as inactive', () => {
  const id = rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 60, stats: [] });
  const app = mount(CharacterGearPage, { target });
  flushSync();
  press(tab('Enchant stones'));
  press(target.querySelector('.stone-tile'));
  const box = [...target.querySelectorAll('input[type="checkbox"]')].find((c) => c.closest('label')?.textContent.includes('Activated'));
  expect(box.checked).toBe(true);
  press(box);
  expect(rosterStore.current.enchantStones.find((s) => s.id === id).activated).toBe(false);
  expect(target.querySelector('.stone-tile').textContent).toContain('Inactive');
  unmount(app);
});

it('the stone grid filters by type', () => {
  rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 60, stats: [] });
  rosterStore.addEnchantStone('base', { type: 'PVE_DEFENSE', quality: 40, stats: [] });
  const app = mount(CharacterGearPage, { target });
  flushSync();
  press(tab('Enchant stones'));
  expect(target.querySelectorAll('.stone-tile')).toHaveLength(2);
  const select = [...target.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.textContent === 'All types'));
  change(select, 'PVE_ATTACK');
  expect(target.querySelectorAll('.stone-tile')).toHaveLength(1);
  unmount(app);
});

const stepBtn = (name) => target.querySelector(`button[aria-label="${name}"]`);
const key = (el, k) => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  flushSync();
};

it('Next / Previous slot step through the 9 base slots and wrap', () => {
  const app = mount(CharacterGearPage, { target });
  flushSync();
  // Weapon is the 6th slot in silhouette order.
  expect(target.textContent).toContain('Slot 6 of 9');
  for (let i = 0; i < 3; i++) press(stepBtn('Next slot'));
  expect(target.textContent).toContain('Slot 9 of 9');
  press(stepBtn('Next slot'));
  expect(target.textContent).toContain('Slot 1 of 9');
  press(stepBtn('Previous slot'));
  expect(target.textContent).toContain('Slot 9 of 9');
  unmount(app);
});

it('Oblivion realm cycles 12 slots', () => {
  const app = mount(CharacterGearPage, { target, props: { realm: 'oblivion' } });
  flushSync();
  const n = Number(/Slot (\d+) of 12/.exec(target.textContent)[1]);
  for (let i = n; i < 12; i++) press(stepBtn('Next slot'));
  expect(target.textContent).toContain('Slot 12 of 12');
  press(stepBtn('Next slot'));
  expect(target.textContent).toContain('Slot 1 of 12');
  press(stepBtn('Previous slot'));
  expect(target.textContent).toContain('Slot 12 of 12');
  unmount(app);
});

it('[ and ] step slots, but are ignored while typing in a field', () => {
  const app = mount(CharacterGearPage, { target });
  flushSync();
  key(target.querySelector('.layout'), ']');
  expect(target.textContent).toContain('Slot 7 of 9');
  key(target.querySelector('.layout'), '[');
  expect(target.textContent).toContain('Slot 6 of 9');
  key(q('Attack'), ']');
  expect(target.textContent).toContain('Slot 6 of 9');
  unmount(app);
});

it('copy from the other set: disabled when empty, confirm replaces, absent in Oblivion', () => {
  const app = mount(CharacterGearPage, { target });
  flushSync();
  expect(button('Copy from Set 2').disabled).toBe(true);
  rosterStore.setEquipmentItem('set2', 'RING', { rarity: 'RARE', itemLevel: 40, quality: 50, primaryStats: { attack: 0, hp: 900 } });
  flushSync();
  press(button('Copy from Set 2'));
  expect(rosterStore.current.equipment.set1.items.RING).toBeNull(); // not yet
  expect(target.textContent).toContain('Replaces every item and stone socket in Set 1.');
  press(button('Confirm copy'));
  expect(rosterStore.current.equipment.set1.items.RING.primaryStats.hp).toBe(900);
  press(tab('Set 2'));
  expect(button('Copy from Set 1')).toBeTruthy();
  unmount(app);

  const ob = mount(CharacterGearPage, { target, props: { realm: 'oblivion' } });
  flushSync();
  expect(button('Copy from Set 1')).toBeUndefined();
  expect(button('Copy from Set 2')).toBeUndefined();
  unmount(ob);
});

it('marks stones no build can use as Surplus, totals their dust and filters to them', () => {
  const add = (crit) => rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 60, stats: [{ type: 'CRIT_CHANCE', value: crit }, { type: 'LIFESTEAL', value: 2 }] });
  for (let i = 0; i < 9; i++) add(2);
  const weak = add(1);
  const app = mount(CharacterGearPage, { target });
  flushSync();
  press(tab('Enchant stones'));
  expect(target.querySelectorAll('.stone-tile')).toHaveLength(10);
  expect(target.querySelectorAll('[data-testid="stone-verdict"]')).toHaveLength(1);
  expect(target.querySelector('[data-testid="surplus-hint"]').textContent.replace(/\s+/g, ' ')).toContain('1 stone is surplus: no build can use it, so it is free to grind for 1 Stone Dust.');
  expect(target.querySelector('[data-testid="usage-hint"]').textContent).toContain('No saved Optimiser result has searched stones yet');
  expect([...q('Show').options].map((o) => o.textContent)).toEqual(['All (10)', 'Surplus (never used) (1)', 'Never picked by the Optimiser (0)']);
  change(q('Show'), 'surplus');
  expect(target.querySelectorAll('.stone-tile')).toHaveLength(1);
  // socketing the stone takes the mark away: the game cannot grind a socketed stone
  rosterStore.socketStone('set1', 'RING', weak);
  flushSync();
  expect(target.querySelector('[data-testid="stone-verdict"]')).toBeNull();
  expect(target.textContent).toContain('No stone matches these filters.');
  unmount(app);
});

it('says how often saved Optimiser results socketed each stone', () => {
  const a = rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 60, stats: [{ type: 'CRIT_CHANCE', value: 2 }] });
  rosterStore.addEnchantStone('base', { type: 'PVE_DEFENSE', quality: 60, stats: [{ type: 'BLOCK_CHANCE', value: 1 }] });
  rosterStore.addRun({ id: 'r1', kind: 'optimise', schema: 2, headline: {}, target: { kind: 'pvp' }, stonesUsed: { pool: 'base', ids: [a] } });
  const app = mount(CharacterGearPage, { target });
  flushSync();
  press(tab('Enchant stones'));
  const lines = [...target.querySelectorAll('[data-testid="stone-usage"]')].map((el) => el.textContent.replace(/\s+/g, ' ').trim()).sort();
  expect(lines).toEqual(['Never picked in 1 result', 'Picked in 1 of 1 result']);
  expect(target.querySelector('[data-testid="usage-hint"]').textContent.replace(/\s+/g, ' ')).toContain('1 result searched stones');
  change(q('Show'), 'unpicked');
  expect(target.querySelectorAll('.stone-tile')).toHaveLength(1);
  expect(target.querySelector('.stone-tile').textContent).toContain('Verdant Wardstone');
  change(q('Show'), 'all');
  change(q('Sort'), 'picked');
  expect(target.querySelector('.stone-tile').textContent).toContain('Crimson Warstone');
  unmount(app);
});

it('scores each stone on the latest Stat weights result and sorts by it', async () => {
  const { __resetJobs, startJob, jobsStore } = await import('../../lib/jobs.svelte.js');
  const result = { label: 'Training dummy: Damage per second', unit: 'dps', scale: 'percent', stats: [{ type: 'CRIT_CHANCE', roll: 2.5, perRoll: 1, points: [] }, { type: 'BLOCK_CHANCE', roll: 2, perRoll: null, points: [] }] };
  __resetJobs({ run: () => ({ cancel() {}, promise: Promise.resolve(result) }) });
  rosterStore.addEnchantStone('base', { type: 'PVE_DEFENSE', quality: 60, stats: [{ type: 'BLOCK_CHANCE', value: 1 }] });
  rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 60, stats: [{ type: 'CRIT_CHANCE', value: 1.5 }] });
  const app = mount(CharacterGearPage, { target });
  flushSync();
  press(tab('Enchant stones'));
  expect(target.querySelector('[data-testid="worth-hint"]').textContent).toContain('Run Stat weights');
  expect(target.querySelector('[data-testid="stone-worth"]')).toBeNull();
  startJob({ tool: 'stat-weights', title: 'Stat weights', request: { characterId: rosterStore.current.id, realm: 'base', goalLabel: 'Training dummy: Damage per second', presetName: 'Preset 1' } });
  await vi.waitFor(() => expect(jobsStore.list[0].status).toBe('finished'));
  flushSync();
  expect(target.querySelector('[data-testid="worth-hint"]').textContent).toContain('Training dummy: Damage per second for Preset 1');
  change(q('Sort'), 'worth');
  const lines = () => [...target.querySelectorAll('[data-testid="stone-worth"]')].map((el) => el.textContent.replace(/\s+/g, ' ').trim());
  expect(lines()).toEqual(['Worth at Q100 +10 +1.60% Worth now +0.60%', 'Worth at Q100 +10 0.00% Worth now 0.00%']);
  // a fresh stone with the same stat ties with it at full, and trails it as it stands
  rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 1, stats: [{ type: 'CRIT_CHANCE', value: 0.5 }] });
  change(q('Sort'), 'worthNow');
  expect(lines().slice(0, 2)).toEqual(['Worth at Q100 +10 +1.60% Worth now +0.60%', 'Worth at Q100 +10 +1.60% Worth now +0.20%']);
  __resetJobs();
  unmount(app);
});

it('Oblivion stones are rated at the top rarity: a Common and an Ancient one with the same stats tie at full', async () => {
  const { __resetJobs, startJob, jobsStore } = await import('../../lib/jobs.svelte.js');
  const result = {
    label: 'Oblivion floor 20: Win chance', unit: 'p', scale: 'points', stats: [{ type: 'CRIT_CHANCE', roll: 2.5, perRoll: 1, points: [] }],
    rarity: [{ stat: 'flatAttack', type: 'FLAT_ATTACK', roll: 63500, perRoll: 4, points: [] }],
  };
  __resetJobs({ run: () => ({ cancel() {}, promise: Promise.resolve(result) }) });
  rosterStore.addEnchantStone('oblivion', { type: 'OBLIVION', quality: 100, oblivionLevel: 7, stats: [{ type: 'CRIT_CHANCE', value: 2.5 }] });
  rosterStore.addEnchantStone('oblivion', { type: 'OBLIVION', quality: 100, oblivionLevel: 1, stats: [{ type: 'CRIT_CHANCE', value: 2.5 }] });
  startJob({ tool: 'stat-weights', title: 'Stat weights', request: { characterId: rosterStore.current.id, realm: 'oblivion', goalLabel: 'Oblivion floor 20', presetName: 'Preset 1' } });
  await vi.waitFor(() => expect(jobsStore.list[0].status).toBe('finished'));
  const app = mount(CharacterGearPage, { target, props: { realm: 'oblivion' } });
  flushSync();
  press(tab('Enchant stones'));
  change(q('Sort'), 'worthNow');
  const lines = [...target.querySelectorAll('[data-testid="stone-worth"]')].map((el) => el.textContent.replace(/\s+/g, ' ').trim());
  expect(lines).toEqual(['Worth at Q100 +10 Ancient +5.60 pts Worth now +5.00 pts', 'Worth at Q100 +10 Ancient +5.60 pts Worth now +1.20 pts']);
  expect(target.querySelector('[data-testid="worth-hint"]').textContent).toContain('Rarity counts through the base Attack');
  await vi.waitFor(() => { flushSync(); expect(target.querySelector('[data-testid="grade-hint"]')).not.toBeNull(); });
  expect(target.querySelector('[data-testid="grade-hint"]').textContent).toContain('Quality, Amplify and rarity do not count');
  __resetJobs();
  unmount(app);
});

it('grades stones on their stats for the picked spec, whatever their quality', async () => {
  rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 1, stats: [{ type: 'CRIT_CHANCE', value: 0.5 }, { type: 'ATTACK_SPEED', value: 0.01 }] });
  rosterStore.addEnchantStone('base', { type: 'PVE_ATTACK', quality: 100, amplifyLevel: 9, stats: [{ type: 'CRIT_CHANCE', value: 2.5 }, { type: 'ATTACK_SPEED', value: 0.1 }] });
  const app = mount(CharacterGearPage, { target });
  flushSync();
  press(tab('Enchant stones'));
  await vi.waitFor(() => { flushSync(); expect(q('Grade for')).toBeTruthy(); });
  const grades = [...target.querySelectorAll('[data-testid="stone-grade"]')].map((el) => el.textContent.replace(/\s+/g, ' ').trim());
  expect(grades).toHaveLength(2);
  expect(grades[0]).toMatch(/^[SABCD] Stats \d+%$/);
  expect(grades[1]).toBe(grades[0]);
  expect(target.querySelector('[data-testid="grade-hint"]').textContent).toContain('Quality and Amplify do not count');
  unmount(app);
});

it('a stone in the Rift Core\'s second place is shown there and is never surplus', () => {
  const add = (crit) => rosterStore.addEnchantStone('oblivion', { type: 'OBLIVION', quality: 60, stats: [{ type: 'CRIT_CHANCE', value: crit }] });
  for (let i = 0; i < 13; i++) add(2);
  const weak = add(1);
  rosterStore.setRiftSocketOpen(true);
  rosterStore.setRiftSocketStone(weak);
  const app = mount(CharacterGearPage, { target, props: { realm: 'oblivion' } });
  flushSync();
  press(tab('Enchant stones'));
  expect(target.querySelectorAll('.stone-tile')).toHaveLength(14);
  expect(target.querySelector('[data-testid="stone-verdict"]')).toBeNull();
  expect(target.innerHTML).toContain('second place');
  unmount(app);
});
