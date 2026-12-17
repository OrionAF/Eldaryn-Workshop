// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { rosterStore } from '../rosterStore.svelte.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { loadRoster } from '../storage.js';

beforeEach(() => {
  localStorage.clear();
  const c = fixtureCharacter('WARRIOR');
  rosterStore.roster.characters.splice(0, rosterStore.roster.characters.length, c);
  rosterStore.roster.currentId = c.id;
});

it('patches the profession, merges Forge levels and replaces the stash', () => {
  expect(rosterStore.setCrafting({ profession: 'ARTIFICING', skill: 12, forge: { hearth: 2 }, stash: { iron_ore: 5 } })).toBe(true);
  rosterStore.setCrafting({ forge: { bellows: 3 }, stash: { gold: 7 } });
  expect(rosterStore.current.crafting).toMatchObject({ profession: 'ARTIFICING', skill: 12, forge: { hearth: 2, bellows: 3 }, stash: { gold: 7 } });
  expect(rosterStore.current.crafting.stash.iron_ore).toBeUndefined();
});

it('validates what it stores, and saves it', () => {
  rosterStore.setCrafting({ profession: 'ALCHEMY', skill: 999, stash: { nonsense: 4 } });
  expect(rosterStore.current.crafting).toMatchObject({ profession: null, skill: 200, stash: {} });
  expect(loadRoster().characters[0].crafting.skill).toBe(200);
});
