// Stone grade (Character > Gear > Enchant stones): how well the stats a stone drew suit a spec. An app
// convention, not a game grade, like the gear and Pet Core scores, whose stat weights it shares
// (features/coreScore.js statWeights).
//
// Unlike those two it does not read the roll. Attuning can bring any stone to Q100, where every stat is at its
// maximum (Game/stones.md §6), Amplify raises any stone alike (§8), and essence brings any Oblivion stone to the
// top rarity (§7). Those are what was put into a stone; the stats it drew are what sets it apart for good. So a new stone and a built one compare on
// equal terms.
//
//   fit   sum of its drawn stats' weights / the best weights as many stats could have. "Best" is over every stat
//         a stone of any type can draw, so a defence stone does not grade S for a spec that wants attack.
//
// PVP Attack, PVP Defense and Oblivion Power are left out: gear never rolls them, so they have no weight, and the
// stone's type decides most of them. A stat the class uses but the leaderboard data does not cover is `unrated`
// and left out too; a stat the class cannot use counts 0.
import { STONE_STATS } from '../game/stones.js';
import { stoneRecipe } from '../model/stones.js';
import { stepsFor } from './statWeights.js';
import { gradeLetter } from '../format.js';

const DRAWN = new Set(STONE_STATS.map((s) => s.gameEnum));
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/**
 * @param {Object} stone  model Stone
 * @param {Map<string, number>|null} weights  coreScore.js statWeights
 * @param {string} cls  the character's class
 * @returns {{fit: number, grade: string, unrated: string[]}|null}  null without weights, without a drawn stat, or
 *   when no drawn stat is rated
 */
export function stoneGrade(stone, weights, cls) {
  const drawn = (stone?.stats ?? []).map((s) => s.type).filter((t) => DRAWN.has(t));
  if (!weights || !drawn.length) return null;
  const usable = new Set(stepsFor(cls).map((s) => s.type));
  const unrated = drawn.filter((t) => !weights.has(t) && usable.has(t));
  const rated = drawn.filter((t) => !unrated.includes(t));
  if (!rated.length) return null;
  // a stat not entered yet counts 0, as an empty slot does on gear
  const places = Math.max(rated.length, stoneRecipe(stone.type).freeCount - unrated.length);
  const best = sum([...weights].filter(([t]) => DRAWN.has(t)).map(([, w]) => w).sort((a, b) => b - a).slice(0, places));
  if (!(best > 0)) return null;
  const fit = Math.min(1, sum(rated.map((t) => (usable.has(t) ? (weights.get(t) ?? 0) : 0))) / best);
  return { fit, grade: gradeLetter(fit), unrated };
}
