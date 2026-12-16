// @vitest-environment jsdom
import { it, expect, beforeEach } from 'vitest';
import { noteOpponentViewed, defaultOpponentIds, applyViewedOpponent } from './lastOpponent.js';
import { loadUi, saveUi } from '../uiState.js';

const opponents = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const character = { id: 'me', opponents };
const pvp = (...opponentIds) => ({ seed: 3, target: { kind: 'pvp', opponentIds, seats: 'both' } });
const idsAfter = (setup, c = character) => applyViewedOpponent(setup, c).target.opponentIds;

beforeEach(() => localStorage.clear());

it('choosing PVP preselects the opponent viewed last, per character, else the first', () => {
  expect(defaultOpponentIds('me', opponents)).toEqual(['a']);
  noteOpponentViewed('me', 'b');
  noteOpponentViewed('other', 'c');
  expect(defaultOpponentIds('me', opponents)).toEqual(['b']);
  expect(defaultOpponentIds('me', [{ id: 'a' }])).toEqual(['a']); // b was deleted
  expect(defaultOpponentIds('me', [])).toEqual([]);
  expect(defaultOpponentIds(undefined, opponents)).toEqual(['a']);
});

it('a view moves a one-opponent PVP setup once, so a later choice by hand stays', () => {
  noteOpponentViewed('me', 'b');
  expect(applyViewedOpponent(pvp('a'), character)).toEqual(pvp('b'));
  expect(idsAfter(pvp('c'))).toEqual(['c']);
  expect(defaultOpponentIds('me', opponents)).toEqual(['b']);
  noteOpponentViewed('me', 'a');
  expect(idsAfter(pvp('c'))).toEqual(['a']);
});

it('keeps several opponents, another fight, and a setup whose viewed opponent was deleted', () => {
  noteOpponentViewed('me', 'c');
  expect(idsAfter(pvp('a', 'b'))).toEqual(['a', 'b']);
  noteOpponentViewed('me', 'gone');
  expect(idsAfter(pvp('a'))).toEqual(['a']);
  noteOpponentViewed('me', 'c', Date.now() + 1);
  const dummy = { target: { kind: 'dummy', seconds: 60 } };
  expect(applyViewedOpponent(dummy, character)).toBe(dummy);
  expect(idsAfter(pvp('a'))).toEqual(['a']); // spent while another fight was chosen
});

it('a view reported again, or older than the one kept, changes nothing', () => {
  noteOpponentViewed('me', 'b', 1000);
  expect(idsAfter(pvp('a'))).toEqual(['b']);
  noteOpponentViewed('me', 'b', 1000);
  noteOpponentViewed('me', 'c', 999);
  expect(idsAfter(pvp('a'))).toEqual(['a']);
  noteOpponentViewed('me', 'b', 1001); // opened again
  expect(idsAfter(pvp('a'))).toEqual(['b']);
});

it('clearing the selection is not a view, and broken storage is ignored', () => {
  noteOpponentViewed('me', 'b');
  noteOpponentViewed('me', null);
  expect(defaultOpponentIds('me', opponents)).toEqual(['b']);
  saveUi({ lastOpponents: { me: { id: 5 }, x: null } });
  expect(loadUi().lastOpponents).toEqual({});
  expect(idsAfter(pvp('a'))).toEqual(['a']);
});