// Stone verdict (Character > Gear > Enchant stones): which owned stones no build can ever use, so they are
// free to grind for Stone Dust (Game/stones.md §3). An app convention; it rests on:
//   - a base set has nine sockets, the Oblivion set twelve and a thirteenth once a Rift Chisel opens it, and no socket restricts the stone type (stones.md §4), and one stone may sit in
//     Set 1 and Set 2 at once, so a build needs at most one stone per socket and each stone at most once;
//   - a stone only adds stats (stones.md §5; simulation.md §Search, dominance), so a stone that carries every
//     stat of another at an equal or higher value is never worse in its socket.
// So a stone with as many owned stones ahead of it as a set has sockets is never needed: any build that sockets it
// leaves one of those free, and the swap loses nothing. Values are compared as they stand, after Amplify and at the
// Oblivion grade owned (neither is refunded by a grind). Inactive stones and base stones with no stat entered
// get no verdict and do not count. A socketed stone counts but is never marked: the game cannot grind it.
import { socketSlots } from '../game/gear.js';
import { STONE_TYPES } from '../game/stones.js';
import { stonePoolOf } from '../model/stones.js';
import { socketedStoneIds } from '../model/equipment.js';
import { stoneStatValue, oblivionPowerForQuality, oblivionPowerGradeMult, normalizeOblivionLevel } from '../engine/sources/stones.js';
import { countUsage } from './resultUsage.js';

// stones.md §4: 9 sockets per base set, 12 in the rift. The Rift Core's second place counts whether or not it is open:
// a stone it could still take one day is not surplus.
const socketCount = (type) => (stonePoolOf(type) === 'oblivion' ? socketSlots('oblivion').length + 1 : socketSlots('set1').length);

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
 * @param {Array<Object>} [sets]  the equipment sets drawing on the pool ({enchantSlots, riftSocket?}); their stones are never marked
 * @returns {Map<string, {kind: 'surplus', ahead: number, dust: number}>}  only the stones no build can use;
 *   `ahead` is how many owned stones give every one of its stats at an equal or higher value
 */
export function stoneVerdicts(stones, sets = []) {
  const socketed = new Set(sets.flatMap((s) => [...socketedStoneIds(s)]));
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
 * How often saved Optimiser results socketed each stone (model/runs.js `stonesUsed`). A result counts for the pool
 * whose stones it searched, and for a stone when its search had the stone (resultUsage.js countUsage).
 * @param {Array<Object>} runs  the character's saved runs
 * @param {Object<string, number>} [ownedSince]  the character's `ownedSince` record
 * @returns {ReturnType<typeof countUsage>}  groups 'base' and 'oblivion'
 */
export function stoneUsage(runs, ownedSince) {
  const pools = ['base', 'oblivion'];
  const entries = (runs ?? [])
    .filter((run) => pools.includes(run?.stonesUsed?.pool) && Array.isArray(run.stonesUsed.ids))
    .map((run) => ({ group: run.stonesUsed.pool, run, ids: run.stonesUsed.ids }));
  return countUsage(entries, pools, ownedSince);
}
