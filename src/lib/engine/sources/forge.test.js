// Forge pieces in the stats: which ones work, what they add, and what a gear swap keeps. Rules: Game/forge.md §2 to §4.
import { describe, it, expect } from 'vitest';
import { resolveSlotForge, forgePieceStats, calculateForgeBonuses } from './forge.js';
import { FORGE_STATS, FORGE_RARITIES, forgeStatValue, gemName, isKitStat, kitStatValue, sealName } from '../../game/forge.js';
import { calculateTotalStats } from '../pipeline/totals.js';
import { wornItems } from '../../build/presetInputs.js';
import { computePresetStats, sheetInputsKey } from '../../build/stats.js';
import { changesRawDelta, prepareSwap } from '../../features/swap.js';
import { fixtureCharacter } from '../../build/fixtures.js';
import { normaliseCharacter } from '../../model/index.js';

const item = (secondaries, forge) => ({
  primaryStats: { attack: 100, hp: 0 }, secondaryStats: secondaries.map((type) => ({ type, value: 1 })), conduit: null, ...(forge ? { forge } : {}),
});
const gem = (rarity, ...stats) => ({ rarity, stats });

describe('the catalogue', () => {
  it('every stat has a gem, a seal and rising values', () => {
    expect(FORGE_STATS).toHaveLength(29);
    for (const s of FORGE_STATS) {
      expect(gemName(s)).toMatch(/^[A-Z][a-z]+$/);
      expect(sealName(s)).toMatch(/^[A-Z][a-z]+ Seal of /);
      const main = FORGE_RARITIES.map((r) => forgeStatValue(s, r));
      expect([...main].sort((a, b) => a - b)).toEqual(main);
      expect(forgeStatValue(s, 'EPIC', true)).toBeLessThan(main[3]);
      expect(isKitStat(s)).toBe(!['PARALYZE_CHANCE', 'DISRUPTION_CHANCE', 'FEAR_CHANCE'].includes(s));
    }
    expect(forgeStatValue('CRIT_DAMAGE', 'EPIC')).toBe(0.038);
    expect(kitStatValue('MINION_PENETRATION', 'EPIC')).toBe(0.6); // 3.0.2
    expect(kitStatValue('OBLIVION_POWER', 'EPIC')).toBe(0);
  });
});

describe('resolveSlotForge', () => {
  it('uses the permanent socket first, and the rarer seal and kit, the permanent one on a tie', () => {
    const own = { gem: gem('EPIC', 'CRIT_CHANCE', 'ATTACK_PERCENT'), seal: { rarity: 'EPIC', stat: 'LIFESTEAL' }, kits: { p0: 'RARE', p1: 'UNCOMMON' } };
    const slot = { gem: gem('COMMON', 'ATTACK_PERCENT'), seal: { rarity: 'RARE', stat: 'CRIT_CHANCE' }, kits: { p0: 'RARE', p1: 'EPIC' } };
    const it0 = item(['CRIT_CHANCE', 'LIFESTEAL'], own);
    expect(resolveSlotForge(it0, slot)).toEqual({ gem: slot.gem, seal: own.seal, kits: { p0: 'RARE', p1: 'EPIC' } });
    expect(resolveSlotForge(it0, { seal: { rarity: 'EPIC', stat: 'CRIT_CHANCE' } }).seal.stat).toBe('CRIT_CHANCE');
    expect(resolveSlotForge(it0, null)).toEqual(own);
  });
  it('leaves out a kit without a secondary it can boost, and everything on an empty slot', () => {
    const kits = { p0: 'EPIC', p1: 'EPIC', p2: 'EPIC' };
    expect(resolveSlotForge(item(['PARALYZE_CHANCE', 'BLOCK_CHANCE']), { kits })).toEqual({ kits: { p1: 'EPIC' } });
    expect(resolveSlotForge(item([]), { kits })).toBeNull();
    expect(resolveSlotForge(null, { gem: gem('RARE', 'LIFESTEAL') })).toBeNull();
  });
  it('adds the gem, the seal and the kits', () => {
    const it0 = item(['CRIT_CHANCE']);
    expect(forgePieceStats({ gem: gem('EPIC', 'ATTACK_PERCENT', 'PVP_ATTACK'), seal: { rarity: 'RARE', stat: 'CRIT_CHANCE' }, kits: { p0: 'EPIC' } }, it0)).toEqual([
      { type: 'ATTACK_PERCENT', value: 1.8 }, { type: 'PVP_ATTACK', value: 3 }, { type: 'CRIT_CHANCE', value: 0.5 }, { type: 'CRIT_CHANCE', value: 0.6 },
    ]);
  });
});

describe('the totals', () => {
  const total = (equip, cls = 'WARRIOR') => calculateTotalStats({ attack: 0, hp: 0, attackSpeed: 1, critChance: 0, critDamage: 1.5 }, wornItems(equip), null, null, null, null, null, undefined, null, null, null, { playerClass: cls });
  it('count every stat, the PVP ratings too, and nothing from an empty slot', () => {
    const equip = {
      items: { WEAPON: item(['CRIT_CHANCE']), HEAD: null },
      forge: { WEAPON: { gem: gem('EPIC', 'PVP_ATTACK', 'ATTACK_PERCENT'), seal: { rarity: 'EPIC', stat: 'PVP_DEFENSE' }, kits: { p0: 'EPIC' } }, HEAD: { gem: gem('EPIC', 'LIFESTEAL', 'CRIT_CHANCE') } },
    };
    const t = total(equip);
    expect(t).toMatchObject({ totalPvpAttack: 6, totalPvpDefense: 5, totalAttackPercent: 0.9, totalCritChance: 1.6, totalLifesteal: 0 });
    expect(calculateForgeBonuses(wornItems(equip))).toHaveLength(4);
  });
  it('a set without pieces is handed on as it is', () => {
    const items = { WEAPON: item([]), HEAD: null };
    expect(wornItems({ items })).toBe(items);
    expect(wornItems({ items: { WEAPON: item([], { kits: { p0: 'EPIC' } }) } }).WEAPON).not.toHaveProperty('forge');
  });
});

describe('a gear swap', () => {
  const warrior = (edit) => {
    const r = JSON.parse(JSON.stringify(fixtureCharacter('WARRIOR')));
    edit(r);
    return normaliseCharacter(r);
  };
  const c = warrior((r) => {
    const s = r.equipment.set1;
    s.items.HEAD.secondaryStats = [{ type: 'LIFESTEAL', value: 1 }];
    s.items.HEAD.forge = { gem: gem('RARE', 'PVP_ATTACK'), seal: { rarity: 'EPIC', stat: 'DAMAGE_REDUCTION' } };
    s.forge = { HEAD: { seal: { rarity: 'RARE', stat: 'ATTACK_PERCENT' }, kits: { p0: 'EPIC' } } };
  });
  const drop = { ...c.equipment.set1.items.HEAD, secondaryStats: [{ type: 'BLOCK_CHANCE', value: 1 }] };
  delete drop.forge;

  it('loses the temporary pieces and keeps the permanent ones, which work on the new item', () => {
    const d = changesRawDelta(c.equipment.set1, [{ slot: 'HEAD', item: drop }]);
    expect(d).toMatchObject({ totalPvpAttack: -5, totalAttackPercent: 1.4 });
    expect(d.totalDamageReduction).toBeCloseTo(-0.6);
    expect(d.totalLifesteal).toBeCloseTo(-1.8); // the roll and its kit
    expect(d.totalBlockChance).toBeCloseTo(1.5);
  });
  it('reads the same on a typed sheet as on the computed stats', () => {
    const at = (ch) => prepareSwap(ch, { slot: 'HEAD', item: drop, presetIds: ['p1'] })[0];
    const computed = { ...c, presets: c.presets.map((p) => ({ ...p, sheet: null })) };
    const values = Object.fromEntries(Object.entries(computePresetStats(computed, 'p1').computed).filter(([k, v]) => /^(total|raw)/.test(k) && typeof v === 'number'));
    const typed = { ...computed, presets: computed.presets.map((p) => (p.id === 'p1' ? { ...p, sheet: { values, enteredAt: null, inputsKey: sheetInputsKey(computed, 'p1') } } : p)) };
    const a = at(computed);
    const b = at(typed);
    expect([a.method, b.method]).toEqual(['recomputed', 'anchored']);
    for (const k of ['totalAttack', 'totalPvpAttack', 'totalDamageReduction', 'totalBlockChance', 'totalAttackPercent']) expect(b.statsAfter[k]).toBeCloseTo(a.statsAfter[k], 5);
  });
  it('a changed piece marks the typed sheet out of date', () => {
    const other = warrior((r) => { r.equipment.set1.forge = { HEAD: { seal: { rarity: 'EPIC', stat: 'ATTACK_PERCENT' } } }; });
    expect(sheetInputsKey(other, 'p1')).not.toBe(sheetInputsKey(warrior(() => {}), 'p1'));
  });
});
