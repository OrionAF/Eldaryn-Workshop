import { describe, it, expect } from 'vitest';
import {
  nodesInGlyphRange, isSocketUsable, isGlyphEligibleStat, eligibleGlyphStats, glyphInfo, isValidGlyphChoice,
  resolveGlyphWinners, resolveGlyphEffects, socketIds,
} from './transcendenceGlyphs.js';
import { calculateTranscendenceBonuses } from './transcendence.js';
import { transcendenceBoardForSpec } from '../../game/transcendence.js';

const warrior = transcendenceBoardForSpec('WARRIOR_TANK');
const CENTRE = 'soc_0,-14';
// No two sockets of the client's board share a node in reach, so the overlap rule needs a board with two more.
const socket = (col, row) => ({ id: `soc_${col},${row}`, col, row, side: 'defense', kind: 'socket', tier: 3, name: 'Glyph Socket', stats: [] });
const overlapping = { ...warrior, nodes: [...warrior.nodes, socket(-9, -13), socket(-9, -16)] };
const nz = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== 0));

describe('glyph sockets: reach and eligibility (transcendence.md §8)', () => {
  it('every board has the 7 sockets of the client since 3.0.2 (transcendence.md §2)', () => {
    const cells = ['soc_-2,-19', 'soc_-3,-9', 'soc_-5,-14', 'soc_0,-14', 'soc_2,-19', 'soc_3,-9', 'soc_5,-14'];
    for (const spec of ['WARRIOR_TANK', 'SENTINEL_DISRUPTION', 'MYSTIC_MAGE', 'MYSTIC_DRUID', 'NECROMANCER_DEATHLORD']) {
      expect(socketIds(transcendenceBoardForSpec(spec)).sort(), spec).toEqual(cells);
    }
    expect(socketIds(null)).toEqual([]);
  });
  it('reach is every cell within 2 links, the socket itself left out', () => {
    expect([...nodesInGlyphRange(warrior, CENTRE)].sort()).toEqual([
      'n_-1,-13', 'n_-1,-14', 'n_-1,-15', 'n_0,-12', 'n_0,-13', 'n_0,-16', 'n_1,-13', 'n_1,-14', 'n_1,-15', 'not_0,-15',
    ]);
    expect([...nodesInGlyphRange(warrior, CENTRE, 1)].sort()).toEqual(['n_-1,-14', 'n_0,-13', 'n_1,-14', 'not_0,-15']);
  });
  it('a socket is usable once a linked neighbour is allocated', () => {
    expect(isSocketUsable(warrior, CENTRE, new Set())).toBe(false);
    expect(isSocketUsable(warrior, CENTRE, new Set(['n_0,-12']))).toBe(false); // two links away
    expect(isSocketUsable(warrior, CENTRE, new Set(['n_0,-13']))).toBe(true);
    expect(isSocketUsable(warrior, 'n_0,-13', new Set(['n_0,-12']))).toBe(false); // not a socket
  });
  it('eligible stats: common and uncommon nodes, no Dominion, positive values', () => {
    expect(isGlyphEligibleStat({ kind: 'minor' }, { stat: 'hpPercent', value: 1 })).toBe(true);
    expect(isGlyphEligibleStat({ kind: 'notable' }, { stat: 'hpPercent', value: 2 })).toBe(true);
    expect(isGlyphEligibleStat({ kind: 'sigil' }, { stat: 'hpPercent', value: 1 })).toBe(false);
    expect(isGlyphEligibleStat({ kind: 'minor', special: 'DOMINION' }, { stat: 'hpPercent', value: 1 })).toBe(false);
    expect(isGlyphEligibleStat({ kind: 'minor' }, { stat: 'dominionFlat', value: 1 })).toBe(false);
    expect(isGlyphEligibleStat({ kind: 'minor' }, { stat: 'hpPercent', value: 0 })).toBe(false);
  });
  it('the pick list is every eligible stat in reach, allocated or not', () => {
    expect([...eligibleGlyphStats(warrior, CENTRE)].sort()).toEqual(
      ['attackPercent', 'attackSpeedFlat', 'critChanceFlat', 'critDamageFlat', 'hpPercent', 'hpRegenFlat'],
    );
  });
  it('strength by rarity: 10, 15, 20, 25 percent', () => {
    expect(['COMMON', 'UNCOMMON', 'RARE', 'EPIC'].map((rarity) => glyphInfo({ family: 'focus', rarity, stats: [] }).strength)).toEqual([0.1, 0.15, 0.2, 0.25]);
    expect(glyphInfo({ family: 'focus', rarity: 'MYTHIC', stats: [] })).toBeNull();
    expect(glyphInfo({ family: 'chaos', rarity: 'RARE', stats: [] })).toBeNull();
    expect(glyphInfo(null)).toBeNull();
  });
  it('picks: Focus 1, Harmony 2, Nexus 0, no repeats, only eligible stats', () => {
    const eligible = ['hpPercent', 'hpRegenFlat'];
    expect(isValidGlyphChoice('focus', ['hpPercent'], eligible)).toBe(true);
    expect(isValidGlyphChoice('focus', [], eligible)).toBe(false);
    expect(isValidGlyphChoice('focus', ['attackPercent'], eligible)).toBe(false);
    expect(isValidGlyphChoice('harmony', ['hpPercent', 'hpRegenFlat'], eligible)).toBe(true);
    expect(isValidGlyphChoice('harmony', ['hpPercent', 'hpPercent'], eligible)).toBe(false);
    expect(isValidGlyphChoice('harmony', ['hpPercent'], eligible)).toBe(false);
    expect(isValidGlyphChoice('nexus', [], eligible)).toBe(true);
    expect(isValidGlyphChoice('nexus', ['hpPercent'], eligible)).toBe(false);
  });
});

describe('glyph boosts on the Transcendence sum', () => {
  const ids = ['n_0,-13', 'n_-1,-14', 'not_0,-15']; // hpRegen 0.6 | hp 1 | hp 2 + hpRegen 1.2
  const sum = (glyphs, allocated = ids, board = warrior) => nz(calculateTranscendenceBonuses(allocated, board, glyphs));

  it('no glyphs, null or an empty object leave the plain sum', () => {
    const plain = { hpPercent: 3, hpRegenFlat: 0.6 + 1.2 };
    expect(sum(undefined)).toEqual(plain);
    expect(sum(null)).toEqual(plain);
    expect(sum({})).toEqual(plain);
  });
  it('Focus boosts only its picked stat on allocated nodes in reach', () => {
    const out = sum({ [CENTRE]: { family: 'focus', rarity: 'RARE', stats: ['hpPercent'] } });
    expect(out.hpPercent).toBeCloseTo(3 * 1.2, 12);
    expect(out.hpRegenFlat).toBeCloseTo(1.8, 12);
  });
  it('Harmony boosts its two picks', () => {
    const out = sum({ [CENTRE]: { family: 'harmony', rarity: 'COMMON', stats: ['hpPercent', 'hpRegenFlat'] } });
    expect(out.hpPercent).toBeCloseTo(3.3, 12);
    expect(out.hpRegenFlat).toBeCloseTo(1.98, 12);
  });
  it('Nexus boosts every eligible stat', () => {
    const out = sum({ [CENTRE]: { family: 'nexus', rarity: 'EPIC', stats: [] } });
    expect(out.hpPercent).toBeCloseTo(3.75, 12);
    expect(out.hpRegenFlat).toBeCloseTo(2.25, 12);
  });
  it('nodes outside the reach keep their value', () => {
    const out = sum({ [CENTRE]: { family: 'nexus', rarity: 'EPIC', stats: [] } }, [...ids, 'n_0,-1']); // + hp 1, far away
    expect(out.hpPercent).toBeCloseTo(3.75 + 1, 12);
  });
  it('an invalid or incomplete choice does nothing', () => {
    const plain = sum(null);
    expect(sum({ [CENTRE]: { family: 'harmony', rarity: 'EPIC', stats: ['hpPercent'] } })).toEqual(plain);
    expect(sum({ [CENTRE]: { family: 'focus', rarity: 'EPIC', stats: ['blockChanceFlat'] } })).toEqual(plain); // not in reach
    expect(sum({ [CENTRE]: { family: 'focus', rarity: 'LEGENDARY', stats: ['hpPercent'] } })).toEqual(plain);
    expect(sum({ [CENTRE]: { family: 'focus', rarity: 'EPIC' } })).toEqual(plain);
    expect(sum({ 'n_0,-12': { family: 'nexus', rarity: 'EPIC', stats: [] } })).toEqual(plain); // not a socket
  });
  it('an unusable socket does nothing, even with allocated nodes in reach', () => {
    const only = ['n_0,-12']; // two links from the socket, not next to it
    expect(sum({ [CENTRE]: { family: 'nexus', rarity: 'EPIC', stats: [] } }, only)).toEqual(sum(null, only));
  });
  it('two glyphs on one node stat: the stronger wins, they never stack', () => {
    const both = ['n_-9,-14', 'n_-9,-15']; // DR 0.4 | block 0.4; in reach of soc_-9,-13 and soc_-9,-16
    const glyphs = {
      'soc_-9,-13': { family: 'nexus', rarity: 'COMMON', stats: [] },
      'soc_-9,-16': { family: 'nexus', rarity: 'EPIC', stats: [] },
    };
    const winners = resolveGlyphWinners(new Set(both), glyphs, overlapping);
    expect(winners.get('n_-9,-14|damageReductionFlat').socketId).toBe('soc_-9,-16');
    expect(resolveGlyphEffects(new Set(both), glyphs, overlapping).get('n_-9,-15|blockChanceFlat')).toBe(0.25);
    const out = sum(glyphs, both, overlapping);
    expect(out.damageReductionFlat).toBeCloseTo(0.5, 12);
    expect(out.blockChanceFlat).toBeCloseTo(0.5, 12);
  });
});
