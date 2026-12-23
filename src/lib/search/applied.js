// search/applied.js: which of a result row's changes the character already has. The result lists what to
// change from the build the run started on; while the user makes those changes (by hand, or in the game
// with the live feed writing them), each one that now matches the row's candidate is done. Pure: it reads
// the same parts search/effect.js changesOf compares, keyed by the same change ids.
import { candidateOf, savedSockets, conditionOf, boardOf, sameAlloc } from './space.js';
import { stoneSlots } from './stoneAssignments.js';
import { canonicalForgePieces, forgeUnits, unitsToSlots } from './forgePieces.js';
import { allocationOf } from './boardAllocation.js';
import { glyphsOf, sameLayout } from './boardGlyphs.js';
import { awakeningOf } from './awakeningChoices.js';
import { relicLevel } from './relicProgression.js';
import { socketSlots, slotDisplayName } from '../game/gear.js';
import { activeRealmOf } from '../model/oblivion.js';

const sameSet = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));
const FIELD = { equipmentSet: 'equipmentSet', spec: 'talentSet', pet: 'petId', mount: 'mountId', utility: 'utilitySigilSpecies', ancient: 'ancientSigilSpecies' };
const LIST = { relics: 'relicIds', sigils: 'sigilSpecies' };

/** Whether the part change `id` names is the same in candidates `L` (the character as saved) and `X`. */
function samePart(character, L, X, id) {
  if (FIELD[id]) return (X[FIELD[id]] ?? null) === (L[FIELD[id]] ?? null);
  if (LIST[id]) return sameSet(X[LIST[id]], L[LIST[id]]);
  if (id === 'realm') return X.realm === activeRealmOf(character);
  if (id === 'awakening') {
    const a = awakeningOf(character, L), b = awakeningOf(character, X);
    return a.path === b.path && a.level === b.level;
  }
  if (id === 'transcendence') return (boardOf(character, X)?.id ?? null) === (boardOf(character, L)?.id ?? null);
  const [kind, ...rest] = id.split(':');
  if (kind === 'board') return sameSet(allocationOf(character, X, rest[0]), allocationOf(character, L, rest[0]));
  if (kind === 'boardGlyphs') return sameLayout(glyphsOf(character, X, rest[0]), glyphsOf(character, L, rest[0]));
  // a relic levelled past the suggestion has it too
  if (kind === 'relicLevel') return relicLevel(character, L, rest[0]) >= relicLevel(character, X, rest[0]);
  if (kind === 'forge') {
    const [setKey, stat] = rest;
    if (X.forgePieces?.setKey !== setKey) return false;
    const units = forgeUnits(character.equipment?.[setKey], X.forgePieces.slots).filter((u) => u.stat === stat);
    return units.length > 0 && !canonicalForgePieces(character, { setKey, slots: unitsToSlots(units) });
  }
  if (kind === 'talents') {
    const set = Number(rest[0]);
    if (X.talentSet !== set || !X.talentAllocation) return false;
    return sameAlloc(character.talentSets?.[set]?.allocation ?? {}, X.talentAllocation);
  }
  if (kind === 'condition') return conditionOf(character, X, rest[0]) === conditionOf(character, L, rest[0]);
  if (kind === 'glyph') {
    const [mountId, tier, i] = rest;
    if (X.mountId !== mountId || !X.mountGlyphs) return false;
    return (X.mountGlyphs[tier]?.[Number(i)] ?? null) === (savedSockets(character, mountId)[tier]?.[Number(i)] ?? null);
  }
  return false;
}

/**
 * The changes of `row` the character already has on preset `presetId`.
 * @param {Object|null} character  the character as it is now
 * @param {string|null} presetId  the preset the run was for
 * @param {{candidate?: Object, changes?: Object[]}} row  an A.9 Row (search/effect.js changesOf made its changes)
 * @returns {Record<string, {done: boolean, stones?: boolean[]}>}  by change id; `stones` (a stones change)
 *   follows the change's `toStones`, one flag per listed stone. Empty when the row cannot be compared.
 */
export function appliedChanges(character, presetId, row) {
  const X = row?.candidate;
  if (!character || !X || !row.changes?.length || !character.presets?.some((p) => p.id === presetId)) return {};
  const L = candidateOf(character, presetId);
  const out = {};
  for (const c of row.changes) {
    if (c.id.startsWith('stones:')) {
      const setKey = c.id.slice(7);
      if (X.stoneAssignment?.setKey !== setKey) continue;
      const now = stoneSlots(character, L, setKey), want = X.stoneAssignment.slots;
      const same = (slot) => slot != null && (now[slot] ?? null) === (want[slot] ?? null);
      // a listed stone names its slot the way the list shows it
      const stones = (c.toStones ?? []).map((s) => same(socketSlots(setKey).find((slot) => slotDisplayName(slot) === s.slot)));
      out[c.id] = { done: socketSlots(setKey).every(same), stones };
      continue;
    }
    let done = false;
    try {
      done = samePart(character, L, X, c.id);
    } catch {
      done = false; // a part the character no longer has (a deleted board, a sold mount): not done
    }
    out[c.id] = { done };
  }
  return out;
}
