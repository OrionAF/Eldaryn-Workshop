import { describe, expect, it } from 'vitest';
import { cleanCrafting, defaultCrafting, normaliseCrafting } from './crafting.js';
import { normaliseCharacter } from './index.js';
import { mergeProfileIntoCharacter } from './merge.js';

const base = () => defaultCrafting().crafting;

describe('model/crafting', () => {
  it('gives an old save the defaults', () => {
    expect(normaliseCrafting({}).crafting).toEqual(base());
    expect(normaliseCharacter({ id: 'a', name: 'A', class: 'WARRIOR' }).crafting).toEqual(base());
    for (const junk of [null, 7, 'x', []]) expect(cleanCrafting(junk)).toEqual(base());
  });

  it('keeps a valid record as it is', () => {
    const good = { profession: 'BLACKSMITHING', specialization: 'ARMORSMITHING', skill: 87, xp: 120, forge: { hearth: 2, bellows: 3, masterTouch: 1, smelting: 6, longWatch: 5, tradeLicense: 2 }, stash: { iron_ore: 400, iron_frame: 3, gold: 125000 }, band: 'E', raid: null, raidSteps: 8, villageCamp: true };
    expect(cleanCrafting(good)).toEqual(good);
    expect(cleanCrafting(JSON.parse(JSON.stringify(cleanCrafting(good))))).toEqual(good);
  });

  it('drops what the catalogue does not have and clamps numbers', () => {
    const c = cleanCrafting({ profession: 'ALCHEMY', skill: 900, xp: 5, forge: { hearth: 9, bellows: 'x' }, stash: { iron_ore: -4, gem_ruby: 2, nope: 3, cobalt_ore: 2.9 }, band: 'Z', raid: 'raid_9', raidSteps: 99 });
    expect(c).toMatchObject({ profession: null, specialization: null, skill: 200, xp: 0, stash: { cobalt_ore: 2 }, band: 'D', raid: 'raid_3', raidSteps: 24 });
    expect(c.forge).toMatchObject({ hearth: 3, bellows: 1 });
    expect(cleanCrafting({ villageCamp: 'yes' }).villageCamp).toBe(false);
  });

  it('a Blacksmith needs a known specialization; the others carry none', () => {
    expect(cleanCrafting({ profession: 'BLACKSMITHING', specialization: 'x' }).profession).toBeNull();
    expect(cleanCrafting({ profession: 'JEWELCRAFTING', specialization: 'ARMORSMITHING' })).toMatchObject({ profession: 'JEWELCRAFTING', specialization: null });
  });

  it('survives an update from a game profile', () => {
    const mine = normaliseCharacter({ id: 'a', name: 'A', class: 'WARRIOR', crafting: { profession: 'ARTIFICING', skill: 60 } });
    const incoming = normaliseCharacter({ id: 'b', name: 'B', class: 'WARRIOR' });
    expect(mergeProfileIntoCharacter(mine, incoming).crafting).toMatchObject({ profession: 'ARTIFICING', skill: 60 });
  });
});
