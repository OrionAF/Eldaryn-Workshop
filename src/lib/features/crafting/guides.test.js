import { describe, expect, it } from 'vitest';
import { CRAFT_PATHS, professionDef, recipeDef, recipesOf } from '../../game/crafting.js';
import { guideOf, partsToBuy, partsToSell } from './guides.js';

describe('guides', () => {
  for (const path of CRAFT_PATHS) {
    it(`${path.name} has a full guide whose recipes it can make`, () => {
      const g = guideOf(path.id);
      const own = new Set(recipesOf(path.profession, path.specialization).map((r) => r.id));
      expect(g.gist).toBeTruthy();
      expect(g.pick.length).toBeGreaterThan(1);
      expect(g.tips.length).toBeGreaterThan(1);
      for (const id of [...g.makes.flatMap((m) => m.recipes), ...g.after]) expect(own.has(id), id).toBe(true);
      expect(Math.max(...g.after.map((id) => recipeDef(id).skill))).toBe(200);
    });

    it(`${path.name}: the parts to buy are the client's own list`, () => {
      // the Rift Matrix is listed for every Blacksmith but only the Weaponsmith's recipe uses it
      const listed = professionDef(path.profession).buys.filter((id) => id !== 'rift_matrix' || path.specialization === 'WEAPONSMITHING');
      expect(partsToBuy(path.profession, path.specialization).map((p) => p.id).sort()).toEqual([...listed].sort());
    });
  }

  it('every Blacksmith guide says a temporary socket costs the jewel, and what keeps it (3.0.9 L2710493)', () => {
    for (const p of CRAFT_PATHS.filter((x) => x.profession === 'BLACKSMITHING')) {
      const text = JSON.stringify(guideOf(p.id));
      expect(text).toContain('change the item and the jewel in it is destroyed');
      expect(text).toContain('A Runic Chisel makes the socket permanent');
    }
  });

  it('what one profession buys, another sells', () => {
    const sold = new Set(CRAFT_PATHS.flatMap((p) => partsToSell(p.profession, p.specialization).map((x) => x.id)));
    for (const p of CRAFT_PATHS) for (const x of partsToBuy(p.profession, p.specialization)) expect(sold.has(x.id), x.id).toBe(true);
  });
});
