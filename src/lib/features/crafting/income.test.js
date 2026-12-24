import { expect, it } from 'vitest';
import { RAIDS } from '../../game/crafting.js';
import { dailyIncome, firstSources } from './income.js';

it('adds Progress and the raid steps that still drop materials', () => {
  const { gold, items, rows } = dailyIncome({ band: 'D', raid: 'raid_3', raidSteps: 8 });
  // 144 ten-minute units at 13 %, and 6 of the 8 steps at 1-2 ore each
  expect(items.iron_ore).toBeCloseTo(144 * 0.13 + 6 * 1.5);
  expect(items.cobalt_ore).toBeCloseTo(144 * 0.062 + 6 * 0.45);
  // Arcane Dust from Progress: always a second piece since 3.0.9
  expect(items.arcane_dust).toBeCloseTo(144 * 0.114 * 2 + 6 * 0.55);
  expect(items.sunstone).toBeCloseTo(144 * 0.007); // Progress only
  expect(items.binding_essence).toBe(0);
  // Gold has no daily limit on steps: 240 + 10 a step
  expect(gold).toBe(120 * 24 + 8 * 240 + 10 * 28);
  expect(rows.find((r) => r.id === 'iron_ore')).toMatchObject({ raid: 9 });
});

it('a village camp pays x1.1 raid Gold, rounded on every step (raidStepReward 3.0.9 L2375952)', () => {
  const day = { band: 'D', raid: 'raid_1', raidSteps: 8 };
  const plain = dailyIncome(day), camped = dailyIncome({ ...day, villageCamp: true });
  const [first, rise] = RAIDS.find((r) => r.id === 'raid_1').gold;
  const steps = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => Math.round((first + rise * i) * 1.1));
  expect(camped.gold).toBe(plain.gold - (8 * first + 28 * rise) + steps.reduce((a, b) => a + b));
  expect(camped.gold).toBeGreaterThan(plain.gold);
  expect(camped.items).toEqual(plain.items);
});

it('gives nothing without sources', () => {
  const { gold, items } = dailyIncome({ band: null, raid: null, raidSteps: 6 });
  expect(gold).toBe(0);
  expect(Object.values(items).every((v) => v === 0)).toBe(true);
});

it('knows where a material first drops', () => {
  expect(firstSources('cobalt_ore')).toMatchObject({ band: { id: 'B' }, raid: { id: 'raid_2' } });
  expect(firstSources('moonstone')).toMatchObject({ band: { id: 'C' }, raid: null });
  expect(firstSources('astral_shard')).toMatchObject({ band: { id: 'E' }, raid: { id: 'raid_5' } });
});
