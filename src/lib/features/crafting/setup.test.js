import { expect, it } from 'vitest';
import { defaultCraftingSetup, normaliseCraftingSetup } from './setup.js';

it('keeps valid fields and drops the rest', () => {
  expect(normaliseCraftingSetup(null)).toEqual(defaultCraftingSetup());
  expect(normaliseCraftingSetup({ path: 'x', goal: 'y', target: 1, market: 1, prices: { iron_ore: 'a', 'gem_ruby:LEGENDARY': 4 }, recipe: 'z', draft: 3 })).toEqual(defaultCraftingSetup());
  const good = { ...defaultCraftingSetup(), path: 'BLACKSMITHING:ACCESSORY', goal: 'gold', target: 150, market: true, prices: { iron_ore: 12.5, 'gem_ruby:EPIC': 9000 }, recipe: 'jc_gem_ruby_r' };
  good.draft.profession = 'JEWELCRAFTING';
  expect(normaliseCraftingSetup(JSON.parse(JSON.stringify(good)))).toEqual(good);
});
