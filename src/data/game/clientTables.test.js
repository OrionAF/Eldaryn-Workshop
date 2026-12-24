// Spot checks of synced tables against the client (3.0.9), for values no fight test covers.
import { describe, expect, it } from 'vitest';
import celestial from './celestial.json';
import sigils from './sigils.json';
import gear from './gear.json';

describe('game tables', () => {
  it('Celestial season rewards use one set of rank brackets on every difficulty (3.0.9 L2424327-2424621)', () => {
    for (const d of ['NORMAL', 'HARD', 'MYTHIC']) {
      expect(celestial.seasonRewards[d].map((t) => [t.minRank, t.maxRank]), d).toEqual([[1, 2], [3, 5], [6, 10], [11, 25], [26, 50]]);
    }
  });

  it('every summon has six Dominion tiers in every context (3.0.9 L1196912, L1196955-1197290)', () => {
    const list = Array.isArray(sigils) ? sigils : Object.values(sigils).find((v) => Array.isArray(v) && v.some((s) => s?.dominionTiers));
    const sixth = Object.fromEntries(list.filter((s) => s.dominionTiers).map((s) => {
      for (const mode of ['PVE', 'PVP', 'CELESTIAL']) expect(s.dominionTiers[mode], `${s.species} ${mode}`).toHaveLength(6);
      return [s.species, s.dominionTiers];
    }));
    const tank = (n, thornsPercent) => ({ blockChance: n, damageReduction: n, thornsPercent });
    expect(sixth.BONE_SERVANT.PVE[5]).toEqual(tank(24, 10));
    expect(sixth.DREADGUARDS_PACT.PVE[5]).toEqual({ ...tank(32, 15), maxHpPercent: 40 });
    expect(sixth.DREADGUARDS_PACT.PVP[5]).toEqual(tank(32, 15));
    expect(sixth.OVERLORDS_PACT.PVE[5]).toEqual({ ...tank(40, 20), maxHpPercent: 70 });
    expect(sixth.OVERLORDS_PACT.CELESTIAL[5]).toEqual(tank(40, 20));
    expect(sixth.REAPERS_CALL.PVP[5]).toEqual({ attackSpeedPercent: 35, attackPercent: 45, critChance: 10, reap: { chancePercent: 6, paralyzeMs: 1000, cooldownMs: 5000 } });
  });

  it('slots carry the names the gear screens show (3.0.9 EQUIPMENT_SLOT_INFO L976796-976842)', () => {
    expect(gear.slotDisplayNames).toMatchObject({ HEAD: 'Head', SHOULDERS: 'Shoulders', CHEST: 'Chest', LEGGINGS: 'Leggings', RIFT_CORE: 'Rift Core' });
  });
});
