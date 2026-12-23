// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { rosterStore as store } from '../rosterStore.svelte.js';
import { KEY } from '../storage.js';
import { computePresetStats } from '../build/stats.js';

const SOCKET = 'soc_0,-14';
// A legal path on the Warrior board from the core to n_0,-13, the node under the centre socket.
const PATH = [
  'n_0,-1', 'n_0,-2', 'not_0,-3', 'n_0,-4', 'n_0,-5', 'n_-1,-5', 'n_-2,-5', 'n_-2,-6', 'n_-3,-6', 'n_-3,-7', 'not_-4,-7',
  'n_-4,-8', 'n_-4,-9', 'n_-4,-10', 'n_-4,-11', 'n_-4,-12', 'n_-4,-13', 'n_-3,-13', 'n_-2,-13', 'n_-1,-13', 'n_0,-13',
];

function reset() {
  const id = store.addCharacter('Glyphs', 'WARRIOR');
  for (const c of [...store.roster.characters]) if (c.id !== id) store.deleteCharacter(c.id);
  localStorage.clear();
}
const board = () => store.current.transcendence.presets.find((p) => p.id === store.current.transcendence.activePresetId);
const saved = () => JSON.parse(localStorage.getItem(KEY)).characters[0].transcendence.presets;

describe('setTranscendenceGlyph', () => {
  beforeEach(reset);

  it('puts a cleaned glyph in a socket of the active board and saves it', () => {
    expect(store.setTranscendenceGlyph(SOCKET, { family: 'focus', rarity: 'RARE', stats: ['hpPercent', 'hpRegenFlat'], extra: 1 })).toBe('ok');
    expect(board().glyphs).toEqual({ [SOCKET]: { family: 'focus', rarity: 'RARE', stats: ['hpPercent'] } });
    expect(saved()[0].glyphs).toEqual({ [SOCKET]: { family: 'focus', rarity: 'RARE', stats: ['hpPercent'] } });
  });

  it('null empties the socket', () => {
    store.setTranscendenceGlyph(SOCKET, { family: 'nexus', rarity: 'EPIC', stats: [] });
    expect(store.setTranscendenceGlyph(SOCKET, null)).toBe('ok');
    expect(board().glyphs).toEqual({});
  });

  it('refuses a cell that is not a socket, a bad glyph and an unknown board', () => {
    expect(store.setTranscendenceGlyph('n_0,-13', { family: 'nexus', rarity: 'EPIC', stats: [] })).toBe('not-socket');
    expect(store.setTranscendenceGlyph(SOCKET, { family: 'nexus', rarity: 'MYTHIC', stats: [] })).toBe('invalid');
    expect(store.setTranscendenceGlyph(SOCKET, { family: 'nexus', rarity: 'EPIC', stats: [] }, 'ghost')).toBe('no-preset');
    expect(board().glyphs).toEqual({});
  });

  it('writes to the board named, not the active one', () => {
    const other = store.addTranscendencePreset('Other');
    store.setActiveTranscendencePreset('default');
    store.setTranscendenceGlyph(SOCKET, { family: 'nexus', rarity: 'EPIC', stats: [] }, other);
    expect(board().glyphs).toEqual({});
    expect(store.current.transcendence.presets.find((p) => p.id === other).glyphs[SOCKET].family).toBe('nexus');
  });

  it('Duplicate copies the glyphs; Reset board clears the nodes and leaves the glyphs asleep', () => {
    for (const id of PATH) expect(store.allocateTranscendenceNode(id)).toBe('ok');
    store.setTranscendenceGlyph(SOCKET, { family: 'nexus', rarity: 'EPIC', stats: [] });
    const copy = store.duplicateTranscendencePreset('default');
    const dup = store.current.transcendence.presets.find((p) => p.id === copy);
    expect(dup.glyphs).toEqual(store.current.transcendence.presets[0].glyphs);
    store.setTranscendenceGlyph(SOCKET, null, copy);
    expect(store.current.transcendence.presets[0].glyphs[SOCKET]).toBeTruthy(); // not shared with the copy
    store.resetTranscendencePreset('default');
    expect(store.current.transcendence.presets[0]).toMatchObject({ allocatedNodeIds: [], glyphs: { [SOCKET]: { family: 'nexus' } } });
  });

  it('a glyph next to allocated nodes raises the preset stats; an asleep one does not', () => {
    const stat = () => computePresetStats(store.current, store.current.presets[0].id).computed;
    for (const id of PATH.slice(0, -1)) expect(store.allocateTranscendenceNode(id)).toBe('ok'); // n_-1,-13 is in reach, but no neighbour yet
    const asleepBase = stat();
    store.setTranscendenceGlyph(SOCKET, { family: 'nexus', rarity: 'EPIC', stats: [] });
    expect(stat()).toEqual(asleepBase);
    expect(store.allocateTranscendenceNode('n_0,-13')).toBe('ok'); // next to the socket: the glyph wakes
    const awake = stat();
    store.setTranscendenceGlyph(SOCKET, null);
    const plain = stat();
    expect(awake).not.toEqual(plain);
  });
});
