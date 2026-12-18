// The Duel page's Fortress boss: the spec it shares with the Optimiser, the credit and the stats shown.
import { describe, it, expect } from 'vitest';
import { defaultBossSpec, resolveBoss, bossDamage, fortressColumns, bossOutcomeText } from './fortressDuel.js';
import { bossJobChips, shortDamage } from '../ui/duelFormat.js';

describe('resolveBoss', () => {
  it('a new pick is the Top fortress at one star on the character\'s server, credited x 1', () => {
    const b = resolveBoss(defaultBossSpec({ server: 11 }));
    expect(b).toMatchObject({ group: 'TOP', name: 'Fortress Guardian', error: '' });
    expect(b.spec).toMatchObject({ kind: 'fortressBoss', group: 'TOP', stars: 1, aliveDefenders: 0, server: 11, kills: 0 });
    expect(b.fortress.total).toBe(1);
    expect(b.assumptions.length).toBeGreaterThan(0);
  });

  it('13 alive of an 18 cap and 5 kills: shield 46.1%, credit x 0.67 (the Optimiser picker\'s figures)', () => {
    const { fortress } = resolveBoss({ group: 'TOP', stars: 1, aliveDefenders: 13, server: 11, kills: 5 });
    expect(fortress.clanCap).toBe(18);
    expect(fortress.shieldPercent).toBeCloseTo(46.1, 1);
    expect(fortress.contributionBonus).toBe(1.25);
    expect(fortress.total.toFixed(2)).toBe('0.67');
  });

  it('stars raise the credit, the Core has none, and a field out of range is an error', () => {
    expect(resolveBoss({ group: 'BOTTOM', stars: 3, aliveDefenders: 0, kills: 0 }).fortress.starVulnerability).toBe(3);
    expect(resolveBoss({ group: 'CORE', aliveDefenders: 0, kills: 0 }).fortress.starVulnerability).toBe(1);
    expect(resolveBoss({ group: 'CORE', aliveDefenders: 0, kills: 0 }).name).toBe('Core Overlord');
    const bad = resolveBoss({ group: 'TOP', stars: 9, aliveDefenders: 0, kills: 0 });
    expect(bad.spec).toBeNull();
    expect(bad.error).toMatch(/stars/);
  });

  it('a typed shield percent replaces the alive-defenders figure', () => {
    expect(resolveBoss({ group: 'TOP', stars: 1, aliveDefenders: 18, shieldPercent: 20, kills: 0 }).fortress.total).toBeCloseTo(0.8, 12);
  });
});

describe('bossDamage', () => {
  const s = { n: 10, mean: 1000.4, lo: 900, hi: 1100, p10: 800, p90: 1200 };
  it('raw is the summary rounded; credited is every figure times the multiplier', () => {
    const d = bossDamage(s, { total: 2.5 });
    expect(d.raw).toEqual({ mean: 1000, lo: 900, hi: 1100, p10: 800, p90: 1200 });
    expect(d.credited).toEqual({ mean: 2501, lo: 2250, hi: 2750, p10: 2000, p90: 3000 });
    expect(d.multiplier).toBe(2.5);
    // all three siege tokens on the boss: three times the credit shown
    expect(d.attacks).toBe(3);
    expect(d.creditedAll).toEqual({ mean: 7503, lo: 6750, hi: 8250 });
  });
  it('no fights, no figures', () => {
    expect(bossDamage({ n: 0, mean: null }, { total: 1 })).toBeNull();
    expect(bossDamage(null, { total: 1 })).toBeNull();
  });
  it('the job chips name both figures in short form', () => {
    expect(bossJobChips({ ...s, mean: 1.3287e9, lo: 1, hi: 2, p10: 1, p90: 2 }, { total: 0.5 }).map((c) => c.text)).toEqual(['1.33B raw', '664M credited']);
    expect(bossJobChips({ n: 0, mean: null }, { total: 1 })).toEqual([]);
    expect([shortDamage(950), shortDamage(12345), shortDamage(2e10), shortDamage(null)]).toEqual(['950', '12.3K', '20B', 'n/a']);
  });
});

describe('fortressColumns', () => {
  const mine = {
    class: 'WARRIOR', spec: null, sigils: [], level: 85,
    stats: { totalHp: 2000, totalAttack: 300, totalAttackSpeed: 1.2, totalPvpAttack: 216, totalPvpDefense: 197, totalBlindChance: 0.05 },
  };
  const row = (rows, key) => rows.find((r) => r.key === key);
  it('my side is the sheet under the Fortress rules; the boss shows only its own numbers', () => {
    const rows = fortressColumns(mine, 'CORE');
    expect(row(rows, 'totalHp')).toMatchObject({ mine: 2000, theirs: 2.7e10 }); // no arena HP buff
    expect(row(rows, 'totalAttack')).toMatchObject({ mine: 300, theirs: 800 });
    expect(row(rows, 'totalAttackSpeed')).toMatchObject({ mine: 1.2, theirs: 1.2 });
    expect(row(rows, 'totalPvpAttack')).toMatchObject({ mine: 0, theirs: null });
    expect(row(rows, 'totalBlindChance')).toMatchObject({ mine: 0, theirs: null });
    expect(row(rows, 'totalSpellResist').theirs).toBe(40);
    expect(row(rows, 'totalCritChance').mineDefaulted).toBe(true);
    expect(rows.every((r) => r.theirsDefaulted === false)).toBe(true);
  });
});

it('bossOutcomeText names how the sample fight ended', () => {
  expect(bossOutcomeText({ playerDied: true, bossHpLeft: 5 })).toBe('you die');
  expect(bossOutcomeText({ playerDied: false, bossHpLeft: 0 })).toBe('the boss dies');
  expect(bossOutcomeText({ playerDied: false, bossHpLeft: 5 })).toBe('time runs out');
  expect(bossOutcomeText(null)).toBe('');
});
