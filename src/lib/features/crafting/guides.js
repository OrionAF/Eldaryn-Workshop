/**
 * guides.js - the written half of the Professions guides, one per way to take up a profession (CRAFT_PATHS). Only
 * what the client states (Game/professions.md, forge.md, transcendence.md, mounts-glyphs.md); the levelling route,
 * costs and times beside it are computed. Lists that follow from the catalogue are read from it, not written here.
 */
import { CRAFT_PATHS, RECIPES, isPart, itemName, professionDef, recipesOf, recipesUsing } from '../../game/crafting.js';

const SMITH = {
  makes: [
    { recipes: ['bs_fading_runic_chisel_c', 'bs_fading_runic_chisel_r', 'bs_runic_chisel'], text: 'Chisels open a jewel socket. The chisel\'s rarity is the highest jewel rarity the socket takes. A Fading Runic Chisel\'s socket is temporary: change the item and the jewel in it is destroyed. A Runic Chisel makes the socket permanent, so the jewel stays.' },
    { recipes: ['bs_enhancement_kit_temp_c', 'bs_enhancement_kit_temp_r', 'bs_enhancement_kit_perm'], text: 'Enhancement Kits add a fixed amount to one of an item\'s first three secondary stats.' },
    { recipes: ['bs_seal_war_temp_c', 'bs_seal_war_temp_r', 'bs_seal_war_perm'], text: 'Seals add one stat to a slot, one seal per slot. War, Guardian, Vital and Arcane Seals differ only in the stats they can roll.' },
  ],
  tips: [
    'Temporary pieces are lost when you change the item, and so is a jewel in a temporary socket. Permanent ones (skill 170 and up) stay on the slot when you change gear, so they are the ones worth saving for.',
    'All four seals cost the same and give the same XP. Make whichever one sells, or the one you wear.',
    'Iron Ingots are the bulk of the early work. Queue them overnight: 100 take under seven hours on one hearth.',
  ],
};

const TEXT = {
  'BLACKSMITHING:WEAPONSMITHING': {
    gist: 'Chisels, kits and seals for the Weapon and Offhand, and the only Rift Chisel.',
    makes: [...SMITH.makes, { recipes: ['bs_rift_chisel'], text: 'The Rift Chisel opens a second Enchant Stone place in the Rift Core, a slot only the Oblivion Rift set has. Only Weaponsmiths can make it.' }],
    pick: ['You want the one product no other path makes: the Rift Chisel at skill 200.', 'Everyone has a Weapon, but it is only two slots, so each buyer needs fewer pieces than an Armorsmith\'s.'],
    tips: SMITH.tips,
    after: ['bs_rift_chisel', 'bs_seal_war_perm', 'bs_enhancement_kit_perm', 'bs_runic_chisel'],
  },
  'BLACKSMITHING:ARMORSMITHING': {
    gist: 'Chisels, kits and seals for the five armor slots.',
    makes: SMITH.makes,
    pick: ['Five slots per gear set, the most of the three specializations: more of your own gear covered, and more pieces per buyer.', 'Every one of those slots exists in both the normal sets and the Oblivion Rift set.'],
    tips: SMITH.tips,
    after: ['bs_seal_guardian_perm', 'bs_enhancement_kit_perm', 'bs_runic_chisel', 'bs_runic_frame'],
  },
  'BLACKSMITHING:ACCESSORY': {
    gist: 'Chisels, kits and seals for the Ring and Trinket, and the Rift\'s Belt and Gloves.',
    makes: SMITH.makes,
    pick: ['Ring and Trinket in every gear set. Belt and Gloves only exist in the Oblivion Rift set.', 'Pick it when you play the Rift: four slots there against two outside it.'],
    tips: SMITH.tips,
    after: ['bs_seal_vital_perm', 'bs_enhancement_kit_perm', 'bs_runic_chisel', 'bs_runic_frame'],
  },
  JEWELCRAFTING: {
    gist: 'Jewels for every slot, and the lenses the other two professions need.',
    makes: [
      { recipes: ['jc_gem_ruby_c', 'jc_gem_sapphire_c', 'jc_gem_emerald_c', 'jc_gem_onyx_c', 'jc_gem_amethyst_c', 'jc_gem_opal_c'], text: 'Jewels fit the socket of any slot. Each of the six rolls from its own stats: Ruby attack, Sapphire crit and penetration, Emerald health and sustain, Onyx defence, Amethyst control, Opal speed.' },
      { recipes: ['jc_gem_ruby_precision'], text: 'Precision Jewels (skill 200) let you choose the main stat. An Epic one still gets its second stat at random.' },
      { recipes: ['jc_focusing_lens', 'jc_runic_lens', 'jc_prismatic_focus'], text: 'Lenses and the Prismatic Focus go into Blacksmithing and Artificing recipes.' },
    ],
    pick: ['Jewels are not tied to a slot group, so everything you make fits any socket.', 'Parts to sell from skill 90 (Focusing Lens), long before the top recipes.'],
    tips: [
      'A gear set takes at most three jewels or seals with the same stat, so spread the jewels you make over several stats.',
      'Moonstones and Sunstones drop from Progress only, from chapter 7 on. A higher raid gives none, so past skill 90 it is the chapter that sets your pace.',
      'Crystal Powder comes four at a time and one craft covers four Polished Crystals. Do not over-make it.',
      'The two jewels that open at the same skill cost the same, so make the one you can use or sell.',
    ],
    after: ['jc_gem_ruby_precision', 'jc_prismatic_focus', 'jc_runic_lens', 'jc_gem_amethyst_r'],
  },
  ARTIFICING: {
    gist: 'Transcendence glyphs, Sealed Godstones and the Mythic Mount Glyph.',
    makes: [
      { recipes: ['art_glyph_focus_c', 'art_glyph_harmony_c', 'art_glyph_nexus_c'], text: 'Transcendence glyphs strengthen nodes within two links by 10, 15, 20 or 25 % by rarity. Focus works on one stat, Harmony on two, Nexus on every stat it can.' },
      { recipes: ['art_godstone_sealed_c', 'art_godstone_sealed_r'], text: 'A Sealed Godstone opens into a Weapon or Offhand Godstone with a fight effect you do not choose.' },
      { recipes: ['art_mount_glyph_mythic'], text: 'The Mythic Mount Glyph (skill 200) gives a mount one of 14 properties.' },
      { recipes: ['art_runic_binding', 'art_rift_matrix'], text: 'Runic Binding goes into the best recipes of both other professions, and the Rift Matrix into the Rift Chisel.' },
    ],
    pick: ['The only profession that makes Godstones, Transcendence glyphs and Runic Binding.', 'Slow to level from drops: early recipes ask for a lot of Ancient Fragments and Arcane Dust, later ones for Spirit Wisps, which only Progress gives.'],
    tips: [
      'Spirit Wisps drop from Progress only, from chapter 7 on, and almost every recipe from skill 75 takes them. If you buy on the Market, look at them first.',
      'Every Transcendence glyph starts from a Glyph Blank. Make those ahead, in the gaps while Spirit Wisps drop.',
      'Runic Binding needs a Runic Catalyst each. Once you can make it, weigh using it yourself against selling it.',
    ],
    after: ['art_mount_glyph_mythic', 'art_rift_matrix', 'art_astral_core', 'art_glyph_nexus_r'],
  },
};

/** A guide: its path plus `{gist, makes, pick, tips, after}`. */
export const guideOf = (pathId) => ({ ...CRAFT_PATHS.find((p) => p.id === pathId), ...TEXT[pathId] });

/** Parts this profession uses but cannot make: `[{id, name, from, recipes}]`. */
export function partsToBuy(profession, specialization) {
  const out = new Map();
  for (const r of recipesOf(profession, specialization)) {
    for (const { key } of r.inputs) {
      if (!isPart(key)) continue;
      const maker = RECIPES.find((x) => x.output.defId === key);
      if (maker.profession === profession) continue;
      if (!out.has(key)) out.set(key, { id: key, name: itemName(key), from: professionDef(maker.profession).name, recipes: [] });
      out.get(key).recipes.push(r);
    }
  }
  return [...out.values()];
}

/** Parts this profession makes that another one needs: `[{id, name, skill, to: [profession name]}]`. */
export function partsToSell(profession, specialization) {
  return recipesOf(profession, specialization).filter((r) => isPart(r.output.defId)).flatMap((r) => {
    const to = [...new Set(recipesUsing(r.output.defId).filter((x) => x.profession !== profession).map((x) => professionDef(x.profession).name))];
    return to.length ? [{ id: r.output.defId, name: itemName(r.output.defId), skill: r.skill, to }] : [];
  });
}
