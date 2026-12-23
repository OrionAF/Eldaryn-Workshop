import { describe, it, expect } from 'vitest';
import { boardGlyphView, socketStatPreview, boardBonuses, glyphLabel, glyphRarityName, isSleeping } from './transcendenceGlyphs.js';
import { transcendenceBoardForSpec } from '../game/transcendence.js';

const board = transcendenceBoardForSpec('WARRIOR_TANK');
const CENTRE = 'soc_0,-14';
// No two sockets of the client's board share a node in reach, so the overlap rule needs a board with two more.
const socket = (col, row) => ({ id: `soc_${col},${row}`, col, row, side: 'defense', kind: 'socket', tier: 3, name: 'Glyph Socket', stats: [] });
const overlapping = { ...board, nodes: [...board.nodes, socket(-9, -13), socket(-9, -16)] };
const ids = ['n_0,-13', 'n_-1,-14', 'not_0,-15']; // hpRegen 0.6 | hp 1 | hp 2 + hpRegen 1.2

describe('boardGlyphView', () => {
  it('lists the 7 sockets; an empty one is locked until a neighbour is allocated', () => {
    const view = boardGlyphView(board, [], {});
    expect(view.sockets).toHaveLength(7);
    expect(view.sockets.every((s) => s.state === 'locked' && s.glyph === null)).toBe(true);
    expect(view.sockets.map((s) => s.socketId)).toEqual(['soc_-3,-9', 'soc_3,-9', 'soc_-5,-14', 'soc_0,-14', 'soc_5,-14', 'soc_-2,-19', 'soc_2,-19']);
    expect(boardGlyphView(board, ids, {}).bySocket.get(CENTRE)).toMatchObject({ state: 'empty', allocatedInReach: 3 });
    expect(boardGlyphView(null, ids, {}).sockets).toEqual([]);
  });

  it('an awake glyph: its gain by stat, the nodes it empowers and the boost on each node', () => {
    const view = boardGlyphView(board, ids, { [CENTRE]: { family: 'focus', rarity: 'RARE', stats: ['hpPercent'] } });
    const s = view.bySocket.get(CENTRE);
    expect(s).toMatchObject({ state: 'awake', won: 2, covered: 0, picksNeeded: 1 });
    expect(s.gain.hpPercent).toBeCloseTo(0.6, 12);
    expect(Object.keys(s.gain)).toEqual(['hpPercent']);
    expect(view.boosts.get('not_0,-15')).toEqual([{ stat: 'hpPercent', strength: 0.2, socketId: CENTRE }]);
    expect(view.boosts.has('n_0,-13')).toBe(false); // HP Regen was not picked
  });

  it('sleeping states: no neighbour, picks missing, unknown glyph', () => {
    const glyph = { family: 'harmony', rarity: 'EPIC', stats: ['hpPercent'] };
    expect(boardGlyphView(board, ids, { [CENTRE]: glyph }).bySocket.get(CENTRE).state).toBe('picks');
    expect(boardGlyphView(board, [], { [CENTRE]: { family: 'nexus', rarity: 'EPIC', stats: [] } }).bySocket.get(CENTRE).state).toBe('no-neighbour');
    expect(boardGlyphView(board, ids, { [CENTRE]: { family: 'nexus', rarity: 'MYTHIC', stats: [] } }).bySocket.get(CENTRE).state).toBe('unknown');
    expect(['no-neighbour', 'picks', 'unknown'].every(isSleeping)).toBe(true);
    expect(['awake', 'empty', 'locked'].some(isSleeping)).toBe(false);
  });

  it('a weaker glyph on shared nodes reports them as covered', () => {
    const both = ['n_-9,-14', 'n_-9,-15'];
    const view = boardGlyphView(overlapping, both, {
      'soc_-9,-13': { family: 'nexus', rarity: 'COMMON', stats: [] },
      'soc_-9,-16': { family: 'nexus', rarity: 'EPIC', stats: [] },
    });
    expect(view.bySocket.get('soc_-9,-13')).toMatchObject({ state: 'awake', won: 0, covered: 2, gain: {} });
    expect(view.bySocket.get('soc_-9,-16')).toMatchObject({ state: 'awake', won: 2, covered: 0 });
  });
});

describe('socket previews and totals', () => {
  it('what each pickable stat would add at a strength', () => {
    const p = socketStatPreview(board, CENTRE, ids, 0.25);
    expect(p.hpPercent).toBeCloseTo(0.75, 12);
    expect(p.hpRegenFlat).toBeCloseTo(0.45, 12);
    expect(p.critDamageFlat).toBe(0); // in reach, nothing allocated
    expect(Object.keys(p).sort()).toEqual(['attackPercent', 'attackSpeedFlat', 'critChanceFlat', 'critDamageFlat', 'hpPercent', 'hpRegenFlat']);
  });
  it('board totals include the glyph boost and leave out zeros', () => {
    const out = boardBonuses(board, ids, { [CENTRE]: { family: 'nexus', rarity: 'EPIC', stats: [] } });
    expect(Object.keys(out).sort()).toEqual(['hpPercent', 'hpRegenFlat']);
    expect(out.hpPercent).toBeCloseTo(3.75, 12);
    expect(boardBonuses(board, ids, null).hpPercent).toBe(3);
  });
  it('labels', () => {
    expect(glyphLabel({ family: 'focus', rarity: 'RARE', stats: [] })).toBe('Focus Glyph (Rare, +20%)');
    expect(glyphLabel({ family: 'nexus', rarity: '?' })).toBe('Nexus Glyph');
    expect(glyphRarityName('EPIC')).toBe('Epic');
    expect(glyphRarityName(undefined)).toBe('');
  });
});
