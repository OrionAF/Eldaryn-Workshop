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
// stoneScore() and stoneWorth() read a finished result: what one owned stone is worth by it.
import { buildFighter } from '../build/fighter.js';
import { computePresetStats } from '../build/stats.js';
import { anchoredDeltaDetailed } from '../engine/pipeline/anchoredDelta.js';
import { sheetKeysForClass, sheetKeyMeta } from '../engine/pipeline/sheet.js';
import { stoneStatValue, calculateStoneBonuses } from '../engine/sources/stones.js';
import { metricKey } from '../engine/metrics.js';
import { STONE_STATS, SPECIAL_STONE_STATS } from '../game/stones.js';
import { stoneAtFull } from '../model/stones.js';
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
/**
 * A PVP goal's opponents are sorted by the preset's own win rate against each (both seats pooled): at or above
 * `beaten` a stone roll has nothing to win, at or below `reach` it cannot win yet (simulation.md §Stat weights).
 */
export const PVP_BUCKET = Object.freeze({ beaten: 0.9, reach: 0.1 });
export const PVP_BUCKET_LABEL = Object.freeze({ contested: 'Contested', reach: 'Out of reach', beaten: 'Already beaten' });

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
 * What an Oblivion stone's rarity gives beside its rolled stats (Game/stones.md §7), `stat` being the key in
 * calculateStoneBonuses: the grade's base Attack and Health, and Oblivion Power, which quality scales too.
 */
const RARITY_STATS = Object.freeze([
  { stat: 'flatAttack', type: 'FLAT_ATTACK', key: 'totalAttack', label: 'Base Attack' },
  { stat: 'flatHp', type: 'FLAT_HP', key: 'totalHp', label: 'Base Health' },
  { stat: 'oblivionPower', type: 'OBLIVION_POWER', key: 'totalOblivionPower', label: 'Oblivion Power' },
]);
const rarityBonuses = (stone) => calculateStoneBonuses([{ ...stone, activated: true, stats: [{ type: 'OBLIVION_POWER', value: 0 }] }]);

/** The rarity steps of the Oblivion realm: `roll` is what one stone gives at the top grade and Q100. */
export function raritySteps(realm) {
  if (realm !== 'oblivion') return [];
  const top = rarityBonuses(stoneAtFull({ type: 'OBLIVION' }));
  return RARITY_STATS.map((s) => ({ ...s, roll: top[s.stat], rarity: true }));
}

/**
 * Stats after `amount` more of one stat: added to the raw total and the soft cap applied once (anchoredDelta,
 * the pipeline's cap), so a stat at its hard cap does not move.
 */
export function probeStats(stats, key, amount, ctx = {}) {
  return anchoredDeltaDetailed(stats, { [key]: amount }, ctx).stats;
}

/**
 * The worker request for one preset and goal: its Fighter and a probe Fighter per stat and roll count. In the
 * Oblivion realm the rarity steps come first, so a cancelled run that has any stat has them all.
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
  // anchoredDelta reads flat Health as gear Health, which a form multiplies; a stone's is not (Game/stats.md §3.2)
  const perUnit = (s) => (s.stat === 'flatHp' ? 1 / (ctx.formConfig?.gearHpMult ?? 1) : 1);
  const probes = [...raritySteps(realm), ...stepsFor(character.class, realm)].flatMap((s) => STAT_WEIGHT_ROLLS.map((rolls) => ({
    key: s.key, stat: s.stat, type: s.type, label: s.label ?? sheetKeyMeta(s.key)?.label ?? s.stat, roll: s.roll, rolls,
    ...(s.rarity ? { rarity: true } : {}),
    fighter: { ...base, stats: probeStats(base.stats, s.key, s.roll * rolls * perUnit(s), ctx) },
  })));
  return {
    mode: 'statWeights', base, probes, goal: { target: goal.target, objective: goal.objective }, partner, character,
    n, precision, seed, realm, presetId: base.presetId,
  };
}

/**
 * What the goal's target takes from the character rather than from its own spec: a PVP goal's opponents, a
 * Fortress goal's server. Or a Celestial goal's partner, when that is a saved opponent. Null for other targets, and for a target that no longer resolves.
 */
function fromCharacter({ goal, character = null }) {
  const kind = goal?.target?.kind;
  const savedPartner = kind === 'celestial' && goal.target.partner?.source === 'opponent';
  if (kind !== 'pvp' && kind !== 'fortressBoss' && !savedPartner) return null;
  try {
    const target = resolveTarget(goal.target, { character });
    if (savedPartner) return [target.partner.fighter, target.partner.level];
    return kind === 'pvp' ? target.opponents.map((o) => [o.id, o.fighter]) : target.spec.server;
  } catch {
    return null;
  }
}

/** Staleness fingerprint of a request: the Fighters, the goal and the settings, not the run. */
export function statWeightsInputs(request) {
  const { base, probes, goal, partner, n, seed, realm } = request;
  const ally = partner ? [partner.characterId, partner.presetId, partner.fighter] : null;
  return metricKey('stat-weights/3', base, probes.map((p) => p.fighter.stats), goal, ally, fromCharacter(request), n, seed, realm);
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

/**
 * One probe's contrast on the display scale, positive = better for the goal. `fights` is the run's own count, for a
 * contrast that does not carry one (the win-rate goals').
 */
function pointOf(rolls, c, { scale, baseEst, higherIsBetter, fights = 0 }) {
  const n = c?.n ?? fights;
  if (!c || !finite(c.delta)) return { rolls, est: null, lo: null, hi: null, measurable: false, n };
  const k = (scale === 'percent' ? 100 / baseEst : scale === 'points' ? 100 : 1) * (higherIsBetter === false ? -1 : 1);
  const a = (finite(c.lo) ? c.lo : c.delta) * k;
  const b = (finite(c.hi) ? c.hi : c.delta) * k;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return { rolls, est: c.delta * k, lo, hi, measurable: n > 1 && (lo > 0 || hi < 0), n };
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

/** The lanes `idx` of a sample set. */
const lanesOf = (set, idx) => ({ main: idx.map((j) => set.main[j]), side: Object.fromEntries(Object.entries(set.side).map(([k, v]) => [k, idx.map((j) => v[j])])), n: set.n });
const mean = (lanes) => { let t = 0; let c = 0; for (const l of lanes) { for (const v of l) t += v; c += l.length; } return c ? t / c : 0; };

/** The bucket a win rate falls in. */
export const bucketOf = (p) => (p >= PVP_BUCKET.beaten ? 'beaten' : p <= PVP_BUCKET.reach ? 'reach' : 'contested');

/**
 * A PVP goal's opponents by the base build's duels: each with its pooled win rate, mean margin and bucket.
 * @param {{matchups: Array<{opponentId: string, seat: string}>, opponents: Array<{id: string, name: string}>}} target
 * @param {{main: number[][], side: Object, n: number}} baseSet
 */
export function bucketOpponents(target, baseSet) {
  return target.opponents.map((o) => {
    const lanes = target.matchups.map((m, j) => (m.opponentId === o.id ? j : -1)).filter((j) => j >= 0);
    const winRate = mean(lanes.map((j) => baseSet.main[j]));
    return { id: o.id, name: o.name || 'Opponent', winRate, margin: mean(lanes.map((j) => baseSet.side.margin?.[j] ?? [])), bucket: bucketOf(winRate), lanes };
  });
}

/**
 * Run the measurement.
 * @param {ReturnType<typeof statWeightsRequest>} request
 * @param {{signal?: AbortSignal, onProgress?: Function, sample?: Function}} [ctx]  `sample(fighter, from, to,
 *   {signal, target})` draws fights from..to-1 of the goal, or of `target` when given (a PVP goal narrowed to the
 *   opponents still worth fighting), and promises a chunk `{main, side, aborted}` (default: the objective's own
 *   sampler, in this thread). Progress: {done, total, phases} in fights.
 * @returns {Promise<{label: string, unit: string, scale: string, base: Object, stats: Array, n: number, lanes: number,
 *   rolls: number[], rarity: Array, aborted: boolean, measure?: string, opponents?: Array, views?: Array, view?: string}>}
 *   `stats` ranks the rolls; `rarity` holds the rarity steps' rows (empty in the base realm), which are no roll and
 *   get no rank. Cancelling returns the stats finished so far. A PVP goal adds `opponents` (bucketOpponents, without lanes),
 *   `views` (one table per bucket and per opponent: {id, kind, label, measure, scale, base, stats}) and `view`,
 *   the id of the view `stats`, `scale`, `measure` and `base` repeat.
 */
export async function runStatWeights(request, { signal, onProgress, sample } = {}) {
  const { base, probes = [], n = STAT_WEIGHT_PRECISION.standard, seed = 1, character = null, partner = null } = request ?? {};
  if (!base) throw new Error('statWeights: base Fighter is required');
  const { goal, target, objective } = resolveGoal(request);
  const own = new Map();
  const draw = sample ?? ((fighter, from, to, o) => {
    let obj = objective;
    if (o?.target) {
      const k = JSON.stringify(o.target);
      if (!own.has(k)) own.set(k, makeObjective(goal.objective, resolveTarget(o.target, { character, partner })));
      obj = own.get(k);
    }
    return obj.sample(fighter, { seed, from, to, signal: o?.signal });
  });
  const lanes = objective.lanes ?? 1;
  let probeLanes = lanes;
  let narrowed = null;
  let done = 0;
  let finished = false;
  const report = () => {
    const total = n * (lanes + probeLanes * probes.length);
    onProgress?.({ done, total, phases: [{ id: 'fights', label: 'Fights', done, total, state: finished ? 'done' : 'current' }] });
  };
  const take = async (fighter, o = {}) => {
    const c = await draw(fighter, 0, n, { signal, ...o });
    const set = setOf(c.main ?? [], c.side ?? {});
    done += set.n * set.main.length;
    report();
    if (c.aborted || signal?.aborted || set.n < n) throw ABORTED;
    return set;
  };

  const out = {
    label: `${target.label}: ${objective.label}`, unit: objective.unit, scale: 'raw', base: null, stats: [], rarity: [], n, lanes,
    rolls: [...new Set(probes.map((p) => p.rolls))].sort((a, b) => a - b), aborted: false,
  };
  const alpha = STAT_WEIGHT_ALPHA / Math.max(1, probes.length);
  const complete = (byStat) => {
    const all = [...byStat.values()].filter((s) => s.points.length === probes.filter((q) => q.key === s.key).length);
    return { stats: rankStats(all.filter((s) => !s.rarity)), rarity: all.filter((s) => s.rarity).map((s) => ({ ...s, perRoll: perRollOf(s) })) };
  };
  const row = (byStat, p) => {
    if (!byStat.has(p.key)) byStat.set(p.key, { key: p.key, stat: p.stat, type: p.type, label: p.label, roll: p.roll, ...(p.rarity ? { rarity: true } : {}), points: [] });
    return byStat.get(p.key).points;
  };
  try {
    report();
    const baseSet = await take(base);
    const value = objective.estimate(baseSet).value;
    out.base = { est: value.est, lo: value.lo, hi: value.hi, n: value.n };
    out.scale = scaleOf(objective, value.est);

    if (target.kind === 'pvp' && baseSet.side.margin) {
      // PVP: sort the opponents, drop the beaten ones from the probes, one table per bucket and opponent
      const opps = bucketOpponents(target, baseSet);
      out.opponents = opps.map(({ lanes: _l, ...o }) => o);
      const kept = opps.filter((o) => o.bucket !== 'beaten');
      const keptLanes = kept.flatMap((o) => o.lanes).sort((a, b) => a - b);
      const at = new Map(keptLanes.map((j, i) => [j, i])); // full lane -> lane of the narrowed sets
      probeLanes = keptLanes.length;
      if (kept.length < opps.length && kept.length) narrowed = { ...target.spec, opponentIds: kept.map((o) => o.id), ...(target.spec.all ? { skip: [...(target.spec.skip ?? []), ...opps.filter((o) => o.bucket === 'beaten').map((o) => o.id)] } : {}) };
      const baseKept = lanesOf(baseSet, keptLanes);
      const mk = (id, kind, label, os) => {
        const idx = os.flatMap((o) => o.lanes).map((j) => at.get(j)).sort((a, b) => a - b);
        const measure = os.every((o) => o.bucket === 'reach') ? 'margin' : 'win';
        const b = lanesOf(baseKept, idx);
        const est = measure === 'margin' ? mean(b.side.margin) : mean(b.main);
        return { id, kind, label, measure, scale: 'points', opponents: os.map((o) => o.id), base: { est, n: b.n * idx.length }, stats: [], idx, b, byStat: new Map() };
      };
      const views = [
        ...['contested', 'reach'].map((k) => [k, kept.filter((o) => o.bucket === k)]).filter(([, os]) => os.length).map(([k, os]) => mk(k, 'bucket', PVP_BUCKET_LABEL[k], os)),
        ...(kept.length > 1 ? kept.map((o) => mk(`opp:${o.id}`, 'opponent', o.name, [o])) : []),
      ];
      const publish = () => {
        out.views = views.map(({ idx: _i, b: _b, byStat, ...v }) => ({ ...v, ...complete(byStat) }));
        const main = out.views[0];
        if (main) Object.assign(out, { view: main.id, measure: main.measure, scale: main.scale, stats: main.stats, rarity: main.rarity });
      };
      publish();
      report();
      if (views.length) {
        for (const p of probes) {
          const set = await take(p.fighter, narrowed ? { target: narrowed } : {});
          for (const v of views) {
            const x = lanesOf(set, v.idx);
            const c = v.measure === 'margin' ? objective.contrastMargin(x, v.b, { alpha }) : objective.contrast(x, v.b, { alpha, seed });
            row(v.byStat, p).push(pointOf(p.rolls, c, { scale: 'points', baseEst: v.base.est, higherIsBetter: true }));
          }
          publish();
        }
      }
    } else {
      const view = { scale: out.scale, baseEst: value.est, higherIsBetter: objective.higherIsBetter, fights: n };
      const byStat = new Map();
      for (const p of probes) {
        row(byStat, p).push(pointOf(p.rolls, objective.contrast(await take(p.fighter), baseSet, { alpha, seed }), view));
        Object.assign(out, complete(byStat));
      }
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
 * alone, not of a ninth copy of a stat that flattens. An Oblivion stone adds what its rarity gives, each as a
 * share of the top grade's. A stat with no clear effect counts 0; a stat the run did not probe (one the class
 * lacks) is left out.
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
  if (stone.type === 'OBLIVION' && result.rarity?.length) {
    const gives = rarityBonuses(stone);
    for (const s of result.rarity) {
      const share = gives[s.stat] / s.roll;
      parts.push({ type: s.type, share, worth: s.perRoll == null ? null : share * s.perRoll });
    }
  }
  return parts.length ? { score: parts.reduce((sum, p) => sum + (p.worth ?? 0), 0), parts } : null;
}

/**
 * What a stone is worth by a finished result, on two bases: `score` with everything put into it (Q100, top
 * Amplify, top Oblivion grade; model/stones.js stoneAtFull), so a new stone and a built one compare on equal terms, and `now` as it
 * stands. Null when stoneScore has nothing to say.
 * @returns {{score: number, now: number}|null}
 */
export function stoneWorth(stone, result) {
  const now = stoneScore(stone, result);
  return now ? { score: stoneScore(stoneAtFull(stone), result).score, now: now.score } : null;
}
