// store/gear.js (B1): equipment item and stone-socket mutators. Every mutator ends with persist()
// (through ctx.edit / ctx.editPreset). Items are normalised on the way in, so a bad item never persists.
import { EQUIP_SET_KEYS, realmOfSet, normaliseItem, normaliseGodstones } from '../model/equipment.js';
import { slotsForRealm, BASE_SLOTS, socketSlots } from '../game/gear.js';
import { GODSTONE_SLOTS } from '../game/professions.js';
import { normaliseSlotForge } from '../model/forge.js';

export function createGearStore(ctx) {
  /**
   * Put an item in a slot of one set ('set1' | 'set2' | 'oblivion'); null clears it.
   * Returns false when the set or slot does not exist (e.g. BELT in set1).
   */
  function setEquipmentItem(setKey, slot, item) {
    if (!EQUIP_SET_KEYS.includes(setKey)) return false;
    const realm = realmOfSet(setKey);
    if (!slotsForRealm(realm).includes(slot)) return false;
    return ctx.edit((c) => {
      c.equipment[setKey].items[slot] = normaliseItem(item, { cls: c.class, realm });
      return true;
    });
  }

  function clearEquipmentItem(setKey, slot) {
    return setEquipmentItem(setKey, slot, null);
  }

  /** Put a Godstone {effect, rarity} in the Weapon or Offhand slot of a set; null takes it out. False when the set or slot has none. */
  function setGodstone(setKey, slot, godstone) {
    if (!EQUIP_SET_KEYS.includes(setKey) || !GODSTONE_SLOTS.includes(slot)) return false;
    return ctx.edit((c) => {
      const equip = c.equipment[setKey];
      const next = normaliseGodstones({ ...equip.godstones, [slot]: godstone });
      if (next) equip.godstones = next;
      else delete equip.godstones;
      return true;
    });
  }

  /**
   * The permanent Forge pieces {gem?, seal?, kits?} of a slot of a set; null takes them out. The temporary ones are the
   * item's own (`item.forge`, setEquipmentItem). False when the set or slot does not exist.
   */
  function setSlotForge(setKey, slot, forge) {
    if (!EQUIP_SET_KEYS.includes(setKey)) return false;
    const slots = slotsForRealm(realmOfSet(setKey));
    if (!slots.includes(slot)) return false;
    return ctx.edit((c) => {
      const equip = c.equipment[setKey];
      const next = normaliseSlotForge({ ...equip.forge, [slot]: forge }, slots, c.class);
      if (next) equip.forge = next;
      else delete equip.forge;
      return true;
    });
  }

  /**
   * Socket a stone into a slot of a set (the Oblivion set sockets its three rift slots too). A stone may sit in set1 and set2 at once (stones.md
   * §4) but fills one slot per set, so it leaves any other slot of this set first. The stone must
   * come from the set's own pool (Oblivion set <- oblivion pool); returns false otherwise.
   */
  function socketStone(setKey, slot, stoneId) {
    if (!EQUIP_SET_KEYS.includes(setKey) || !socketSlots(setKey).includes(slot)) return false;
    return ctx.edit((c) => {
      const pool = setKey === 'oblivion' ? c.oblivionEnchantStones : c.enchantStones;
      if (!pool.some((s) => s.id === stoneId)) return false;
      const sockets = c.equipment[setKey].enchantSlots;
      for (const other of socketSlots(setKey)) if (sockets[other] === stoneId) sockets[other] = null;
      const rift = c.equipment[setKey].riftSocket;
      if (rift?.stone === stoneId) rift.stone = null;
      sockets[slot] = stoneId;
      return true;
    });
  }

  function unsocketStone(setKey, slot) {
    if (!EQUIP_SET_KEYS.includes(setKey) || !socketSlots(setKey).includes(slot)) return false;
    return ctx.edit((c) => {
      c.equipment[setKey].enchantSlots[slot] = null;
      return true;
    });
  }

  /** Open or close the Rift Core's second stone place (Oblivion set). The game never closes it; closing here undoes a wrong tick and frees its stone. */
  function setRiftSocketOpen(open) {
    return ctx.edit((c) => {
      const equip = c.equipment.oblivion;
      if (!open) delete equip.riftSocket;
      else equip.riftSocket ??= { stone: null };
      return true;
    });
  }

  /** Put an Oblivion stone in the open second place, taking it out of any other socket of the set; null empties the place. False while it is closed. */
  function setRiftSocketStone(stoneId) {
    return ctx.edit((c) => {
      const equip = c.equipment.oblivion;
      if (!equip.riftSocket) return false;
      if (stoneId !== null && !c.oblivionEnchantStones.some((s) => s.id === stoneId)) return false;
      if (stoneId !== null) for (const slot of Object.keys(equip.enchantSlots)) if (equip.enchantSlots[slot] === stoneId) equip.enchantSlots[slot] = null;
      equip.riftSocket.stone = stoneId;
      return true;
    });
  }

  /**
   * Copy every item and stone socket of one base set onto the other (set1 <-> set2). Items are
   * re-normalised so the copy shares nothing with the source. Both sets draw from the same stone
   * pool, so the socketed ids stay valid. Godstones and permanent Forge pieces are fixed to their slot, so each set keeps its own. Returns false for Oblivion, unknown keys or the same key.
   */
  function copyEquipmentSet(fromKey, toKey) {
    const base = ['set1', 'set2'];
    if (fromKey === toKey || !base.includes(fromKey) || !base.includes(toKey)) return false;
    return ctx.edit((c) => {
      const from = c.equipment[fromKey];
      const to = c.equipment[toKey];
      for (const slot of BASE_SLOTS) {
        to.items[slot] = normaliseItem(JSON.parse(JSON.stringify(from.items[slot])), { cls: c.class, realm: 'base' });
        to.enchantSlots[slot] = from.enchantSlots[slot];
      }
      return true;
    });
  }

  return { setEquipmentItem, clearEquipmentItem, setGodstone, setSlotForge, socketStone, unsocketStone, setRiftSocketOpen, setRiftSocketStone, copyEquipmentSet };
}
