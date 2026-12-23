// store/crafting.js: the character's profession, skill, stash and material sources (model/crafting.js).
import { patchCrafting } from '../model/crafting.js';

export function createCraftingStore(ctx) {
  function setCrafting(patch) {
    return ctx.edit((c) => {
      c.crafting = patchCrafting(c.crafting, patch);
      return true;
    }) === true;
  }
  return { setCrafting };
}
