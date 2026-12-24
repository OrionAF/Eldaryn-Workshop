import { describe, it, expect } from 'vitest';
import { stoneGrade } from './stoneGrade.js';
import { gradeLetter } from '../format.js';

const weights = new Map([['ATTACK_PERCENT', 1], ['CRIT_CHANCE', 0.8], ['PENETRATION', 0.6], ['LIFESTEAL', 0.4], ['BLOCK_CHANCE', 0.2], ['HP_REGEN', 0]]);
const stone = (type, stats, over = {}) => ({ id: 's', type, activated: true, quality: 50, amplifyLevel: 0, stats: Object.entries(stats).map(([t, value]) => ({ type: t, value })), ...over });
const fit = (s, cls = 'WARRIOR') => stoneGrade(s, weights, cls)?.fit;

describe('stoneGrade', () => {
  it('a fresh low roll and a built stone with the same stats grade the same', () => {
    const fresh = stone('PVE_ATTACK', { ATTACK_PERCENT: 0.9, LIFESTEAL: 0.5 }, { quality: 1 });
    const built = stone('PVE_ATTACK', { ATTACK_PERCENT: 7.5, LIFESTEAL: 4 }, { quality: 100, amplifyLevel: 9 });
    expect(stoneGrade(fresh, weights, 'WARRIOR')).toEqual(stoneGrade(built, weights, 'WARRIOR'));
    expect(fit(fresh)).toBeCloseTo(1.4 / 1.8);
  });

  it('a fresh stone with better stats grades above a built one with worse', () => {
    const fresh = stone('PVE_ATTACK', { ATTACK_PERCENT: 0.9, CRIT_CHANCE: 0.5 }, { quality: 1 });
    const built = stone('PVE_ATTACK', { PENETRATION: 3, LIFESTEAL: 4 }, { quality: 100, amplifyLevel: 10 });
    expect(stoneGrade(fresh, weights, 'WARRIOR')).toEqual({ fit: 1, grade: 'S', unrated: [] });
    expect(fit(built)).toBeCloseTo(1 / 1.8);
  });

  it('measures against the best any stone can draw, so a defence stone does not top out on its own pool', () => {
    const f = fit(stone('PVE_DEFENSE', { BLOCK_CHANCE: 2, HP_REGEN: 2 }));
    expect(f).toBeCloseTo(0.2 / 1.8);
    expect(gradeLetter(f)).toBe('D');
  });

  it('PVP stats and Oblivion Power are left out; the best is over as many stats as the stone draws', () => {
    expect(fit(stone('ULTIMATE', { PVP_ATTACK: 5, PVP_DEFENSE: 5, CRIT_CHANCE: 1 }))).toBeCloseTo(0.8);
    expect(fit(stone('PVP', { PVP_DEFENSE: 5, ATTACK_PERCENT: 1 }))).toBe(1);
    expect(fit(stone('MYTHIC', { PVP_ATTACK: 5, PVP_DEFENSE: 5, ATTACK_PERCENT: 1, BLOCK_CHANCE: 1 }))).toBeCloseTo(1.2 / 1.8);
    expect(stoneGrade(stone('ULTIMATE', { PVP_ATTACK: 25, PVP_DEFENSE: 20 }), weights, 'WARRIOR')).toBeNull();
  });

  it('a stat the class cannot use counts 0; one it uses without leaderboard data is unrated and left out', () => {
    expect(fit(stone('PVE_ATTACK', { ATTACK_PERCENT: 1, MINION_ATTACK: 10 }))).toBeCloseTo(1 / 1.8);
    const necro = stoneGrade(stone('PVE_ATTACK', { CRIT_DAMAGE: 0.1, MINION_PENETRATION: 3 }), new Map([['CRIT_DAMAGE', 0.5], ['SPELL_DAMAGE', 1]]), 'NECROMANCER');
    expect(necro).toEqual({ fit: 0.5, grade: 'B', unrated: ['MINION_PENETRATION'] });
    expect(stoneGrade(stone('PVE_ATTACK', { MINION_PENETRATION: 3 }), new Map([['CRIT_DAMAGE', 0.5]]), 'NECROMANCER')).toBeNull();
  });

  it('a stat not entered yet counts 0; no weights or no stats: no grade', () => {
    expect(fit(stone('PVE_ATTACK', { ATTACK_PERCENT: 1 }))).toBeCloseTo(1 / 1.8);
    expect(stoneGrade(stone('PVE_ATTACK', { ATTACK_PERCENT: 1 }), null, 'WARRIOR')).toBeNull();
    expect(stoneGrade(stone('PVE_ATTACK', {}), weights, 'WARRIOR')).toBeNull();
  });
});
