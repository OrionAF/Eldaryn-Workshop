// features/fortressDuel.js: the Duel page's Fortress boss opponent. Pure; no store, no rng.
// The boss is picked with the Optimiser's Fortress boss target spec (search/objectives.js resolveTarget), so one
// set of fields and one validation serves both pages. The fight itself depends only on the fighter and the
// fortress group; stars, the shield and defender kills scale what the clan is credited
// (engine/pve/fortressBoss.js, Game/clan-fortress.md §3.1) and are applied here, after the run.
import { resolveTarget } from '../search/objectives.js';
import { FORTRESS_BOSSES, FORTRESS_CONSTANTS } from '../game/fortress.js';
import { fortressPlayerDuelArgs, fortressBossDuelArgs } from '../engine/pve/fortressBoss.js';
import { completeDuelStats } from '../engine/pvp/resolver.js';
import { SHEET_KEYS, sheetKeyMeta } from '../engine/pipeline/sheet.js';
import { duelFighter, statLabel } from './duel.js';

/** A new boss pick: the Top fortress at one star, on the character's server. */
export const defaultBossSpec = (character) => ({
  kind: 'fortressBoss', group: 'TOP', stars: 1, aliveDefenders: 0, server: character?.server ?? null, kills: 0,
});

/**
 * The boss a spec names: its canonical spec, the boss's name and the credit multipliers.
 * @returns {{spec: Object, group: string, name: string, fortress: Object, assumptions: Array, error: ''}
 *   | {spec: null, error: string}}  `error` names the field that is out of range
 */
export function resolveBoss(spec, character = null) {
  try {
    const t = resolveTarget({ ...spec, kind: 'fortressBoss' }, { character });
    return { spec: t.spec, group: t.spec.group, name: FORTRESS_BOSSES[t.spec.group].name, fortress: t.fortress, assumptions: t.assumptions ?? [], error: '' };
  } catch (e) {
    return { spec: null, error: e?.message ?? String(e) };
  }
}

const scale = (x, k) => (x == null ? null : Math.round(x * k));

/**
 * A fortressDuel summary as the two figures the game reports for a boss fight: the raw damage and the damage
 * credited to the clan (raw x shield x contribution x star vulnerability). Every figure is per fight, except
 * `creditedAll`: the credit of a day's attacks when every siege token goes to the boss (`attacks` of them,
 * clan-fortress.md §1.4), each fought under the same shield, kills and stars.
 * @param {{mean: number, lo: number, hi: number, p10: number, p90: number}|null} summary  tasks/fortressDuel.js
 * @param {{total: number}} fortress  fortressBossMultipliers' output
 * @returns {{raw: Object, credited: Object, multiplier: number, attacks: number, creditedAll: {mean: number, lo: number, hi: number}}|null}
 *   `raw` and `credited` each {mean, lo, hi, p10, p90}; every figure rounded
 */
export function bossDamage(summary, fortress) {
  if (!summary || summary.mean == null || !fortress) return null;
  const of = (k) => ({ mean: scale(summary.mean, k), lo: scale(summary.lo, k), hi: scale(summary.hi, k), p10: scale(summary.p10, k), p90: scale(summary.p90, k) });
  const attacks = FORTRESS_CONSTANTS.siegeTokensPerDay;
  const credited = of(fortress.total);
  // a whole multiple of the rounded per-fight credit, so the figures on screen add up
  const creditedAll = { mean: credited.mean * attacks, lo: credited.lo * attacks, hi: credited.hi * attacks };
  return { raw: of(1), credited, multiplier: fortress.total, attacks, creditedAll };
}

/** The boss's own numbers: the only stats it has (clan-fortress.md §1.1; spell resist: §1.4). */
const BOSS_STATS = new Set(['totalHp', 'totalAttack', 'totalAttackSpeed', 'totalSpellResist']);

/**
 * Both sides as the Fortress fight reads them (FightersTable rows): my stats under the Fortress rules (the
 * sheet HP, no PVP Attack or Defense, no Blind) and the boss's table numbers.
 */
export function fortressColumns(mine, group) {
  const a = fortressPlayerDuelArgs(duelFighter(mine)).stats;
  const defaulted = new Set(mine.defaulted ?? completeDuelStats(mine.stats, mine.class, mine.form ?? mine.formKind ?? null).defaulted);
  const b = fortressBossDuelArgs(group).stats;
  return SHEET_KEYS.filter((k) => !sheetKeyMeta(k).isRaw && typeof a[k] === 'number').map((k) => ({
    key: k,
    label: statLabel(k),
    mine: a[k],
    theirs: BOSS_STATS.has(k) ? b[k] : null,
    mineDefaulted: defaulted.has(k),
    theirsDefaulted: false,
  }));
}

/** How one traced boss fight ended, for the sample panel. */
export function bossOutcomeText(traceResult) {
  if (!traceResult) return '';
  if (traceResult.playerDied) return 'you die';
  return traceResult.bossHpLeft <= 0 ? 'the boss dies' : 'time runs out';
}
