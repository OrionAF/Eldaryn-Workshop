// store/stoneSets.js: named stone sets (model/stoneSets.js), and putting one into a base gear set.
import { STONE_SET_MAX, STONE_SET_SIZE, cleanStoneIds, stoneSetName, stoneSetFit } from '../model/stoneSets.js';
import { newId } from '../model/character.js';

export function createStoneSetsStore(ctx) {
  const find = (c, id) => c.stoneSets.sets.find((s) => s.id === id);

  /** @returns {string|null} the new set's id, or null when there is no room for another. */
  function addStoneSet(name, stoneIds = []) {
    return ctx.edit((c) => {
      const { sets } = c.stoneSets;
      if (sets.length >= STONE_SET_MAX) return null;
      const set = { id: newId('ss'), name: stoneSetName(name, `Stone set ${sets.length + 1}`), stoneIds: cleanStoneIds(stoneIds) };
      sets.push(set);
      return set.id;
    });
  }

  function renameStoneSet(id, name) {
    return ctx.edit((c) => {
      const set = find(c, id);
      if (!set) return false;
      set.name = stoneSetName(name, set.name);
      return true;
    });
  }

  /** Put a stone in a set, or take it out. A full set takes no more; stones no longer owned make way first. */
  function toggleStoneInSet(id, stoneId) {
    return ctx.edit((c) => {
      const set = find(c, id);
      if (!set) return false;
      if (set.stoneIds.includes(stoneId)) {
        set.stoneIds = set.stoneIds.filter((x) => x !== stoneId);
        return true;
      }
      const owned = new Set(c.enchantStones.map((s) => s.id));
      const kept = set.stoneIds.filter((x) => owned.has(x));
      if (!owned.has(stoneId) || kept.length >= STONE_SET_SIZE) return false;
      set.stoneIds = [...(set.stoneIds.length < STONE_SET_SIZE ? set.stoneIds : kept), stoneId];
      return true;
    });
  }

  function removeStoneSet(id) {
    return ctx.edit((c) => {
      const i = c.stoneSets.sets.findIndex((s) => s.id === id);
      if (i === -1) return false;
      c.stoneSets.sets.splice(i, 1);
      ctx.reconcile(c);
      return true;
    });
  }

  /** The stones the Arena defence preset should defend with; null clears the choice. */
  function setStoneDefence(defence) {
    return ctx.edit((c) => {
      c.stoneSets.defence = defence ? { presetId: defence.presetId, setId: defence.setId } : null;
      ctx.reconcile(c);
      return !defence || !!c.stoneSets.defence;
    });
  }

  /** Socket a stone set in 'set1' or 'set2' of the app's character. @returns {number|false} how many sockets changed */
  function wearStoneSet(id, setKey) {
    if (setKey !== 'set1' && setKey !== 'set2') return false;
    return ctx.edit((c) => {
      const set = find(c, id);
      if (!set) return false;
      const { slots, changed } = stoneSetFit(c, set, setKey);
      for (const slot of changed) c.equipment[setKey].enchantSlots[slot] = slots[slot];
      return changed.length;
    });
  }

  return { addStoneSet, renameStoneSet, toggleStoneInSet, removeStoneSet, setStoneDefence, wearStoneSet };
}
