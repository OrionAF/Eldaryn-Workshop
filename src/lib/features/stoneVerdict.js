// Stone verdict (Character > Gear > Enchant stones): which owned stones no build can ever use, so they are
// free to grind for Stone Dust (Game/stones.md §3). An app convention; it rests on:
//   - a set has nine sockets and no socket restricts the stone type (stones.md §4), and one stone may sit in
//     Set 1 and Set 2 at once, so a build needs at most nine stones and each stone at most once;
//   - a stone only adds stats (stones.md §5; simulation.md §Search, dominance), so a stone that carries every
//     stat of another at an equal or higher value is never worse in its socket.
// So a stone with nine or more owned stones ahead of it is never needed: any build that sockets it leaves one
// of those nine free, and the swap loses nothing. Values are compared as they stand, after Amplify and at the
// Oblivion grade owned (neither is refunded by a grind). Inactive stones and base stones with no stat entered
// get no verdict and do not count. A socketed stone counts but is never marked: the game cannot grind it.
import { socketSlots } from '../game/gear.js';
import { STONE_TYPES } from '../game/stones.js';
import { stonePoolOf } from '../model/stones.js';
import { stoneStatValue, oblivionPowerForQuality, oblivionPowerGradeMult, normalizeOblivionLevel } from '../engine/sources/stones.js';

// stones.md §4: 9 sockets per base set, 12 in the rift
const socketCount = (type) => socketSlots(stonePoolOf(type) === 'oblivion' ? 'oblivion' : 'set1').length;

/** Stone Dust from grinding one stone (stones.md §1 getStoneDustYield): by type, an Oblivion stone 4 + (grade - 1). */
export function stoneDustYield(stone) {
  if (stone?.type === 'OBLIVION') return 4 + (normalizeOblivionLevel(stone.oblivionLevel) - 1);
  const y = STONE_TYPES.find((t) => t.enum === stone?.type)?.dustYield;
  return Number.isFinite(y) ? y : 1;
}

/** What a stone gives, as comparable numbers: each stat after Amplify; an Oblivion stone also its grade and Power. */
function worth(stone) {
  const out = new Map();
  for (const s of stone.stats ?? []) if (s.type !== 'OBLIVION_POWER') out.set(s.type, stoneStatValue(stone, s));
  if (stone.type === 'OBLIVION') {
    out.set('grade', normalizeOblivionLevel(stone.oblivionLevel)); // base Attack and HP rise with the grade (§7)
    out.set('OBLIVION_POWER', oblivionPowerForQuality(stone.quality) * oblivionPowerGradeMult(stone.oblivionLevel));
  }
  return out;
}

const covers = (b, a) => [...a].every(([k, v]) => (b.get(k) ?? -Infinity) >= v);

/**
 * @param {Array<Object>} stones  one pool of model stones (base or Oblivion)
 * @param {Array<Object>} [sets]  the equipment sets drawing on the pool ({enchantSlots}); their stones are never marked
 * @returns {Map<string, {kind: 'surplus', ahead: number, dust: number}>}  only the stones no build can use;
 *   `ahead` is how many owned stones give every one of its stats at an equal or higher value
 */
export function stoneVerdicts(stones, sets = []) {
  const socketed = new Set(sets.flatMap((s) => Object.values(s?.enchantSlots ?? {})).filter(Boolean));
  const judged = (stones ?? [])
    .filter((s) => s && s.activated !== false && (s.type === 'OBLIVION' || (s.stats ?? []).length > 0))
    .map((s) => ({ stone: s, worth: worth(s) }));
  // Among stones that cover each other (equal on everything), one fixed order: socketed first, then the lowest id.
  const first = (a, b) => socketed.has(b.id) - socketed.has(a.id) || String(a.id).localeCompare(String(b.id));
  const out = new Map();
  for (const a of judged) {
    if (socketed.has(a.stone.id)) continue;
    let ahead = 0;
    for (const b of judged) {
      if (b === a || stonePoolOf(b.stone.type) !== stonePoolOf(a.stone.type) || !covers(b.worth, a.worth)) continue;
      if (!covers(a.worth, b.worth) || first(b.stone, a.stone) < 0) ahead++;
    }
    if (ahead >= socketCount(a.stone.type)) out.set(a.stone.id, { kind: 'surplus', ahead, dust: stoneDustYield(a.stone) });
  }
  return out;
}

/**
 * How often saved Optimiser results socketed each stone (model/runs.js `stonesUsed`): evidence, not proof, and
 * only as wide as the targets the user has run. A result counts for the pool whose stones it searched.
 * @param {Array<Object>} runs  the character's saved runs
 * @returns {{results: {base: {all, pvp, pve}, oblivion: {all, pvp, pve}}, picked: Map<string, {all, pvp, pve}>}}
 */
export function stoneUsage(runs) {
  const zero = () => ({ all: 0, pvp: 0, pve: 0 });
  const results = { base: zero(), oblivion: zero() };
  const picked = new Map();
  for (const r of runs ?? []) {
    const used = r?.stonesUsed;
    if (!used || !results[used.pool] || !Array.isArray(used.ids)) continue;
    const side = r?.target?.kind === 'pvp' ? 'pvp' : 'pve';
    results[used.pool].all++;
    results[used.pool][side]++;
    for (const id of used.ids) {
      if (!picked.has(id)) picked.set(id, zero());
      picked.get(id).all++;
      picked.get(id)[side]++;
    }
  }
  return { results, picked };
}
