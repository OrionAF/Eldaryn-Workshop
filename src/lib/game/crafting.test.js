import { describe, expect, it } from 'vitest';
import { CRAFT_ITEMS, CRAFT_PATHS, MATERIALS, RECIPES, craftItem, forgeSkillCost, forgeSkillEffect, partRecipe, recipeDef, recipeName, recipesOf } from './crafting.js';

describe('crafting catalogue', () => {
  it('has the client\'s 70 recipes, every input and output a known item', () => {
    expect(RECIPES).toHaveLength(70);
    expect(new Set(RECIPES.map((r) => r.id)).size).toBe(70);
    for (const r of RECIPES) for (const id of [...r.inputs.map((i) => i.key), r.output.defId]) expect(craftItem(id), `${r.id} ${id}`).not.toBeNull();
    expect(MATERIALS).toHaveLength(13);
  });

  it('carries the values 3.0.4 and 3.0.9 changed', () => {
    expect(recipeDef('art_etching_powder')).toMatchObject({ inputs: [{ key: 'ancient_fragment', qty: 1 }], output: { qty: 2 } });
    expect(recipeDef('art_runic_ink')).toMatchObject({ inputs: [{ key: 'arcane_dust', qty: 6 }], output: { qty: 2 } });
    expect(recipeDef('art_awakened_glyph_blank')).toMatchObject({ inputs: [{ key: 'glyph_blank', qty: 1 }, { key: 'spirit_wisp', qty: 3 }], baseXp: 50 });
    expect(recipeDef('art_godstone_sealed_c')).toMatchObject({ baseXp: 120, minutes: 80 });
    expect(recipeDef('art_glyph_harmony_c')).toMatchObject({ baseXp: 90, minutes: 40 });
    expect(recipeDef('bs_cobalt_ingot').baseXp).toBe(30);
    // an XP the client does not pass stays at the basic 60
    expect(['bs_fading_runic_chisel_c', 'jc_gem_ruby_precision', 'bs_rift_chisel'].map((id) => recipeDef(id).baseXp)).toEqual([60, 60, 60]);
  });

  it('makes every part by exactly one recipe', () => {
    for (const i of CRAFT_ITEMS.filter((x) => x.kind === 'part')) {
      expect(RECIPES.filter((r) => r.output.defId === i.id), i.id).toHaveLength(1);
      expect(partRecipe(i.id).output.defId).toBe(i.id);
    }
  });

  it('gives only the Weaponsmith the Rift Chisel', () => {
    expect(CRAFT_PATHS.map((p) => p.name)).toEqual(['Weaponsmith', 'Armorsmith', 'Accessory Smith', 'Jewelcrafting', 'Artificing']);
    const has = (p) => recipesOf(p.profession, p.specialization).some((r) => r.id === 'bs_rift_chisel');
    expect(CRAFT_PATHS.filter(has).map((p) => p.name)).toEqual(['Weaponsmith']);
  });

  it('names recipes apart, and prices Forge skills by the step', () => {
    expect(new Set(RECIPES.map(recipeName)).size).toBe(70);
    expect(recipeName(recipeDef('jc_gem_ruby_precision'))).toBe('Precision Ruby');
    expect([forgeSkillEffect('hearth', 2), forgeSkillEffect('bellows', 99), forgeSkillCost('hearth', 1, 3), forgeSkillCost('bellows', 6, 6)]).toEqual([2, 30, 7000, 0]);
  });
});
