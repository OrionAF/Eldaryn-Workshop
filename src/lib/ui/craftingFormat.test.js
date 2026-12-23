import { expect, it } from 'vitest';
import { batchText, formatCount, formatDays, formatMinutes, joinNames, makerName, productNames, recipeNames, recipeNamesWithSkill } from './craftingFormat.js';
import { CRAFT_PATHS, RECIPES, recipeDef } from '../game/crafting.js';

it('names who crafts on each path, for a sentence', () => {
  expect(CRAFT_PATHS.map(makerName).sort()).toEqual(['Artificing', 'Jewelcrafting', 'a Weaponsmith', 'an Accessory Smith', 'an Armorsmith']);
});

it('lists a product once, with its rarities', () => {
  const ruby = recipeDef('jc_gem_ruby_r');
  expect(productNames([{ recipe: ruby, quality: 'RARE' }, { recipe: recipeDef('bs_iron_ingot'), quality: null }, { recipe: ruby, quality: 'EPIC' }])).toEqual(['Ruby (Rare, Epic)', 'Iron Ingot']);
});

it('writes times, days and batches the way a person reads them', () => {
  expect([40, 60, 400, 2880, 18000].map(formatMinutes)).toEqual(['40 min', '1 h', '6 h 40 min', '2 days', '12.5 days']);
  expect([0, 1, 4.52, 9.97, 1312.4].map(formatDays)).toEqual(['under a day', '1 day', '4.5 days', '10 days', '1.312 days']);
  expect([0.2, 3, 3.0000000001, 1200.5].map(formatCount)).toEqual(['1', '3', '3', '1.201']);
  expect([batchText(80, 100), batchText(100, 100), batchText(200, 100), batchText(2901, 100)]).toEqual(['', '', '2 batches of 100', '29 batches of 100, then 1']);
  expect([joinNames([]), joinNames(['a']), joinNames(['a', 'b', 'c'], 'or')]).toEqual(['', 'a', 'a, b or c']);
});

it('names a set of recipes once', () => {
  const at = (p, skill) => RECIPES.filter((r) => r.profession === p && r.skill === skill);
  expect(recipeNames(at('BLACKSMITHING', 75))).toEqual(['Common Temporary Seals']);
  expect(recipeNamesWithSkill(at('BLACKSMITHING', 200))).toEqual(['Permanent Seals (200)', 'Rift Chisel (200)']);
  expect(recipeNames(at('JEWELCRAFTING', 200))).toEqual(['Precision Jewels']);
  expect(recipeNamesWithSkill(at('JEWELCRAFTING', 45))).toEqual(['Common Ruby (45)', 'Common Sapphire (45)']);
});
