// features/statWeights.js (backlog §9, redone 2026-12-10): what full enchant-stone rolls of each stat are
// worth to a preset against one goal, measured in the client port. Contract: docs/Reference/simulation.md
// §Stat weights.
//
// Two halves, like features/swap.js:
//   statWeightsRequest()  main thread, synchronous: the preset's Fighter and one probe Fighter per stat and
//                         roll count, each the raw total plus the rolls with the soft cap applied once
//                         (anchoredDelta).
//   runStatWeights()      async and pure over the samples (the worker task 'statWeights' runs it): the goal's
//                         own fights (an Optimiser target and objective), each probe a common-random-number
//                         paired contrast against the preset.
// stoneScore() reads a finished result: what one owned stone is worth by it.
import { buildFighter } from '../build/fighter.js';
import { computePresetStats } from '../build/stats.js';
import { anchoredDeltaDetailed } from '../engine/pipeline/anchoredDelta.js';
import { sheetKeysForClass, sheetKeyMeta } from '../engine/pipeline/sheet.js';
import { stoneStatValue } from '../engine/sources/stones.js';
import { metricKey } from '../engine/metrics.js';
import { STONE_STATS, SPECIAL_STONE_STATS } from '../game/stones.js';
import { makeObjective, resolveTarget } from '../search/objectives.js';
import { withPickedHolds } from '../search/celestialObjective.js';
import { setOf } from '../search/sampler.js';

/**
 * Roll counts probed per stat: one full roll is what one more stone gives, three and nine show where the
 * stat stops paying (nine is a whole set of sockets). simulation.md §Stat weights cites this; the only copy.
 */
export const STAT_WEIGHT_ROLLS = Object.freeze([1, 3, 9]);

/** Fights per probe (per matchup against PVP opponents). */
export const STAT_WEIGHT_PRECISION = Object.freeze({ quick: 128, standard: 512, thorough: 2048 });

/** Family-wise level of one run, Bonferroni-split over its probes. */
export const STAT_WEIGHT_ALPHA = 0.05;

/** A stat "flattens" at the first roll count whose worth per roll is below this share of its first clear one. */
export const FLATTEN_SHARE = 0.6;

/** The goal used when the character has none: the Drop Check default. */
export const DEFAULT_GOAL = Object.freeze({ target: { kind: 'dummy', seconds: 60 }, objective: { kind: 'dps' } });

const sheetKeyOf = (stat) => `total${stat[0].toUpperCase()}${stat.slice(1)}`;

/**
 * The stats a stone can roll that the class's sheet has (Game/stones.md §2), each with its full roll: the
 * range's top, in the units anchoredDelta takes (percent points; a multiplier for Attack Speed, Crit Damage
 * and Minion Attack Speed; plain rating for PVP Attack and Defense). Oblivion Power is not a roll (§7).
 * @returns {Array<{stat: string, type: string, key: string, roll: number, decimals: number}>}
 */
export function stepsFor(playerClass, realm = null) {
  const keys = new Set(sheetKeysForClass(playerClass, realm));
  return [...STONE_STATS, ...SPECIAL_STONE_STATS]
    .filter((s) => s.stat !== 'oblivionPower')
    .map((s) => ({ stat: s.stat, type: s.gameEnum, key: sheetKeyOf(s.stat), roll: s.max, decimals: s.decimals }))
    .filter((s) => keys.has(s.key));
}

/**
 * Stats after `amount` more of one stat: added to the raw total and the soft cap applied once (anchoredDelta,
 * the pipeline's cap), so a stat at its hard cap does not move.
 */
export function probeStats(stats, key, amount, ctx = {}) {
  return anchoredDeltaDetailed(stats, { [key]: amount }, ctx).stats;
}

/**
 * The worker request for one preset and goal: its Fighter and a probe Fighter per stat and roll count.
 * @param {Object} character  a normalised v2 Character
 * @param {string} [presetId]
 * @param {{goal?: {target: Object, objective: Object}, partner?: Object|null, precision?: 'quick'|'standard'|'thorough',
 *   seed?: number, realm?: 'base'|'oblivion'}} [o]  `goal` is an Optimiser target and objective (plain specs);
 *   `partner` a Celestial roster partner, resolved by the caller
 */
export function statWeightsRequest(character, presetId, { goal = DEFAULT_GOAL, partner = null, precision = 'standard', seed = 1, realm = 'base' } = {}) {
  const res = computePresetStats(character, presetId, { realm });
  const base = buildFighter(character, presetId, { realm });
  const ctx = { ...res.ctx, exact: res.exact };
  const n = STAT_WEIGHT_PRECISION[precision] ?? STAT_WEIGHT_PRECISION.standard;
  const probes = stepsFor(character.class, realm).flatMap((s) => STAT_WEIGHT_ROLLS.map((rolls) => ({
    key: s.key, stat: s.stat, type: s.type, label: sheetKeyMeta(s.key)?.label ?? s.stat, roll: s.roll, rolls,
    fighter: { ...base, stats: probeStats(base.stats, s.key, s.roll * rolls, ctx) },
  })));
  return {
    mode: 'statWeights', base, probes, goal: { target: goal.target, objective: goal.objective }, partner, character,
    n, precision, seed, realm, presetId: base.presetId,
  };
}

/** Staleness fingerprint of a request: the Fighters, the goal and the settings, not the run. */
export function statWeightsInputs(request) {
  const { base, probes, goal, partner, n, seed, realm } = request;
  return metricKey('stat-weights/2', base, probes.map((p) => p.fighter.stats), goal, partner?.id ?? null, n, seed, realm);
}

/**
 * The request's goal, resolved: the target and objective the fights run on. A Celestial goal on Hold gets its
 * hold count from the base build, so every probe fights on the same count (as Drop Check does).
 * @returns {{goal: {target: Object, objective: Object}, target: Object, objective: Object}}
 */
export function resolveGoal(request) {
  const { character = null, partner = null, base } = request;
  const [goal] = withPickedHolds([{ ...request.goal, partner }], { character, partner, fighter: base });
  const target = resolveTarget(goal.target, { character, partner });
  return { goal, target, objective: makeObjective(goal.objective, target) };
}

// ---------------------------------------------------------------------------------------------
// the run (worker side)

const ABORTED = Symbol('aborted');
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * How a goal's change is shown: 'percent' of the preset's own value (damage and other relative goals),
 * 'points' of a rate (win and survival chances), else 'raw' in the goal's unit.
 */
export function scaleOf(objective, baseEst) {
  if (objective.deltaKind === 'relative' && finite(baseEst) && baseEst > 0) return 'percent';
  return objective.unit === 'p' ? 'points' : 'raw';
}

/** One probe's contrast on the display scale, positive = better for the goal. */
function pointOf(rolls, c, { scale, baseEst, higherIsBetter }) {
  if (!c || !finite(c.delta)) return { rolls, est: null, lo: null, hi: null, measurable: false, n: c?.n ?? 0 };
  const k = (scale === 'percent' ? 100 / baseEst : scale === 'points' ? 100 : 1) * (higherIsBetter === false ? -1 : 1);
  const a = (finite(c.lo) ? c.lo : c.delta) * k;
  const b = (finite(c.hi) ? c.hi : c.delta) * k;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return { rolls, est: c.delta * k, lo, hi, measurable: c.n > 1 && (lo > 0 || hi < 0), n: c.n };
}

/** The clearest per-roll worth of a stat: its first measurable point's change per roll, else null. */
export function perRollOf(stat) {
  const p = (stat?.points ?? []).find((x) => x.measurable);
  return p ? p.est / p.rolls : null;
}

/** The first roll count whose worth per roll fell below FLATTEN_SHARE of the stat's first clear gain, else null. */
function flattensAt(points) {
  const clear = points.filter((p) => p.measurable && p.est > 0);
  if (clear.length < 2) return null;
  const first = clear[0].est / clear[0].rolls;
  return clear.slice(1).find((p) => p.est / p.rolls < FLATTEN_SHARE * first)?.rolls ?? null;
}

/**
 * Rank the stats: those with a measurable one-roll gain first, largest first, ranked 1..m; then the rest by
 * their clearest per-roll worth (a stat that only shows at three or nine rolls), unranked.
 */
export function rankStats(stats) {
  const out = stats.map((s) => ({ ...s, perRoll: perRollOf(s), flattens: flattensAt(s.points), rank: null }));
  const one = (s) => s.points[0];
  const ranked = out.filter((s) => one(s)?.measurable).sort((a, b) => one(b).est - one(a).est);
  ranked.forEach((s, i) => { s.rank = i + 1; });
  const rest = out.filter((s) => !one(s)?.measurable).sort((a, b) => (b.perRoll ?? -Infinity) - (a.perRoll ?? -Infinity) || (one(b)?.est ?? 0) - (one(a)?.est ?? 0));
  return [...ranked, ...rest];
}

/**
 * Run the measurement.
 * @param {ReturnType<typeof statWeightsRequest>} request
 * @param {{signal?: AbortSignal, onProgress?: Function, sample?: Function}} [ctx]  `sample(fighter, from, to,
 *   {signal})` draws fights from..to-1 of the goal and promises a chunk `{main, side, aborted}` (default: the
 *   objective's own sampler, in this thread). Progress: {done, total, phases} in fights.
 * @returns {Promise<{label: string, unit: string, scale: string, base: Object, stats: Array, n: number, lanes: number,
 *   rolls: number[], aborted: boolean}>}  cancelling returns the stats finished so far
 */
export async function runStatWeights(request, { signal, onProgress, sample } = {}) {
  const { base, probes = [], n = STAT_WEIGHT_PRECISION.standard, seed = 1 } = request ?? {};
  if (!base) throw new Error('statWeights: base Fighter is required');
  const { target, objective } = resolveGoal(request);
  const draw = sample ?? ((fighter, from, to, o) => objective.sample(fighter, { seed, from, to, signal: o?.signal }));
  const lanes = objective.lanes ?? 1;
  const total = n * lanes * (probes.length + 1);
  let done = 0;
  let finished = false;
  const report = () => onProgress?.({ done, total, phases: [{ id: 'fights', label: 'Fights', done, total, state: finished ? 'done' : 'current' }] });
  const take = async (fighter) => {
    const c = await draw(fighter, 0, n, { signal });
    const set = setOf(c.main ?? [], c.side ?? {});
    done += set.n * set.main.length;
    report();
    if (c.aborted || signal?.aborted || set.n < n) throw ABORTED;
    return set;
  };

  const out = {
    label: `${target.label}: ${objective.label}`, unit: objective.unit, scale: 'raw', base: null, stats: [], n, lanes,
    rolls: [...new Set(probes.map((p) => p.rolls))].sort((a, b) => a - b), aborted: false,
  };
  try {
    report();
    const baseSet = await take(base);
    const value = objective.estimate(baseSet).value;
    out.base = { est: value.est, lo: value.lo, hi: value.hi, n: value.n };
    out.scale = scaleOf(objective, value.est);
    const view = { scale: out.scale, baseEst: value.est, higherIsBetter: objective.higherIsBetter };
    const alpha = STAT_WEIGHT_ALPHA / Math.max(1, probes.length);
    const byStat = new Map();
    for (const p of probes) {
      if (!byStat.has(p.key)) byStat.set(p.key, { key: p.key, stat: p.stat, type: p.type, label: p.label, roll: p.roll, points: [] });
      byStat.get(p.key).points.push(pointOf(p.rolls, objective.contrast(await take(p.fighter), baseSet, { alpha, seed }), view));
      out.stats = rankStats([...byStat.values()].filter((s) => s.points.length === probes.filter((q) => q.key === s.key).length));
    }
    finished = true;
    report();
  } catch (e) {
    if (e !== ABORTED) throw e;
    out.aborted = true;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// reading a result

/**
 * What one owned stone is worth by a finished result: each of its stats, as a share of a full roll after
 * Amplify, times that stat's clearest per-roll worth. Linear in the roll, so it is the worth of the stone
 * alone, not of a ninth copy of a stat that flattens. A stat with no clear effect counts 0; a stat the run
 * did not probe (Oblivion Power, a stat the class lacks) is left out.
 * @returns {{score: number, parts: Array<{type: string, share: number, worth: number|null}>}|null}  null when the
 *   stone has no probed stat
 */
export function stoneScore(stone, result) {
  if (!stone || stone.activated === false || !result?.stats?.length) return null;
  const byType = new Map(result.stats.map((s) => [s.type, s]));
  const parts = [];
  for (const row of stone.stats ?? []) {
    const s = byType.get(row.type);
    if (!s || !(s.roll > 0)) continue;
    const share = stoneStatValue(stone, row) / s.roll;
    parts.push({ type: row.type, share, worth: s.perRoll == null ? null : share * s.perRoll });
  }
  return parts.length ? { score: parts.reduce((sum, p) => sum + (p.worth ?? 0), 0), parts } : null;
}
