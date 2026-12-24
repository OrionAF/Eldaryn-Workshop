// model/stoneSets.js - named stone sets. Persisted character field: stoneSets (data-model.md §1 "Stone sets").
//
//   stoneSets = { sets: [{ id, name, stoneIds: id[] (<= 9) }], defence: { presetId, setId } | null }
//
// In the game stones belong to a gear set and no preset holds them (Game/stones.md §4), so every preset on Set 1
// shares nine stones. A stone set is a list of base-pool stones to swap in for a kind of fight. It names no sockets:
// a stone gives the same in any of them. `defence` is the Arena defence preset and the stones it should defend with
// (defenceGap says when they are not in). Pure; imports L1 and model files only.
import { BASE_SLOTS } from '../game/gear.js';
import { newId } from './character.js';

export const STONE_SET_MAX = 12;
export const STONE_SET_SIZE = BASE_SLOTS.length;
const NAME_MAX = 40;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isId = (v) => typeof v === 'string' && v.length > 0;

/** Any value -> a stone set's name (trimmed, at most 40 characters), or `fallback` when blank. */
export const stoneSetName = (v, fallback = 'Stone set') => (isId(v) && v.trim() ? v.trim().slice(0, NAME_MAX) : fallback);

/** Any value -> up to nine distinct stone ids. */
export const cleanStoneIds = (v) => [...new Set((Array.isArray(v) ? v : []).filter(isId))].slice(0, STONE_SET_SIZE);

export const defaultStoneSets = () => ({ stoneSets: { sets: [], defence: null } });

export function normaliseStoneSets(rawCharacter) {
  const raw = isObj(rawCharacter?.stoneSets) ? rawCharacter.stoneSets : {};
  const used = new Set();
  const sets = (Array.isArray(raw.sets) ? raw.sets : []).filter(isObj).slice(0, STONE_SET_MAX).map((s) => {
    let id = isId(s.id) ? s.id : newId('ss');
    while (used.has(id)) id = newId('ss');
    used.add(id);
    return { id, name: stoneSetName(s.name), stoneIds: cleanStoneIds(s.stoneIds) };
  });
  const d = raw.defence;
  return { stoneSets: { sets, defence: isObj(d) && isId(d.presetId) && isId(d.setId) ? { presetId: d.presetId, setId: d.setId } : null } };
}

export const migrateStoneSetsFromV1 = () => ({ value: defaultStoneSets(), idMap: {} });

/**
 * The defence choice goes with its preset or its set. A stone that is no longer owned stays listed on purpose: an older
 * profile may be loaded for a moment, and the page says how many are missing instead of a set quietly shrinking.
 */
export function reconcileStoneSets(character) {
  const { sets, defence } = character.stoneSets;
  if (defence && !(sets.some((s) => s.id === defence.setId) && character.presets?.some((p) => p.id === defence.presetId))) character.stoneSets.defence = null;
}

/** The stones of a set that can be socketed: owned and activated. */
export function usableStones(character, set) {
  const pool = new Map((character?.enchantStones ?? []).map((s) => [s.id, s]));
  return set.stoneIds.map((id) => pool.get(id)).filter((s) => s?.activated);
}

/**
 * Where a set's stones go in the sockets `slots`, moving as little as possible: a stone already in stays where it is,
 * the others fill empty sockets first, then take the place of stones the set does not have. A socket the set has no
 * stone for keeps its own.
 * @returns {{slots: Object<string, string|null>, changed: string[]}}
 */
export function stoneSetLayout(slots, stoneIds) {
  const out = Object.fromEntries(BASE_SLOTS.map((s) => [s, slots?.[s] ?? null]));
  const held = new Set(Object.values(out));
  const coming = stoneIds.filter((id) => !held.has(id));
  const free = [...BASE_SLOTS.filter((s) => !out[s]), ...BASE_SLOTS.filter((s) => out[s] && !stoneIds.includes(out[s]))];
  const changed = [];
  for (const id of coming.slice(0, free.length)) {
    const slot = free[changed.length];
    out[slot] = id;
    changed.push(slot);
  }
  return { slots: out, changed };
}

/** How a stone set stands against gear set `setKey`: its layout there, the stones it can use, and how many it lacks. */
export function stoneSetFit(character, set, setKey) {
  const stones = usableStones(character, set);
  const layout = stoneSetLayout(character.equipment[setKey].enchantSlots, stones.map((s) => s.id));
  return { ...layout, stones, missing: set.stoneIds.length - stones.length, worn: stones.length > 0 && layout.changed.length === 0 };
}

/** The gear set a preset fights with, as an equipment key. */
export const gearKeyOf = (preset) => (preset?.equipmentSet === 2 ? 'set2' : 'set1');

/** The Arena defence stones that are not in the defence preset's gear set now, or null when all are in or none is chosen. */
export function defenceGap(character) {
  const d = character?.stoneSets?.defence;
  const set = d && character.stoneSets.sets.find((s) => s.id === d.setId);
  const preset = d && character.presets.find((p) => p.id === d.presetId);
  if (!set || !preset) return null;
  const setKey = gearKeyOf(preset);
  const { changed } = stoneSetFit(character, set, setKey);
  return changed.length ? { set, preset, setKey, count: changed.length } : null;
}
