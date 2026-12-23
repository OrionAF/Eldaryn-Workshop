// search/sampler.js (A3): the common-random-number sample store and the comparisons over it.
// Contract: docs/Reference/simulation.md §Objectives (sample sets, stages, the store) and §Statistics
// (sequential comparator). The objective (search/objectives.js) says what one fight's outcome is;
// this file only stores, extends and compares outcome vectors.
//
// A SAMPLE SET is `{main: number[][], side: Object<string, number[][]>, n}`: one lane per stratum (PVE
// has one, PVP one per matchup), every lane n fights long, fight i of every lane drawn from the
// stage seed and i alone. `side` holds per-fight extras the statistic does not rank on (PVP duel ms).
import { lookSchedule, perLookAlpha, deltaAbs, decide, nNeeded } from '../engine/stats/index.js';

/** Thrown by a sampler or objective when its signal aborts; the fights done so far stay stored. */
export class AbortError extends Error {
  constructor(message = 'aborted') {
    super(message);
    this.name = 'AbortError';
  }
}
export const isAbort = (e) => e?.name === 'AbortError';

/** A sample set over the given lanes (and optional side lanes); all lanes must be equally long. */
export function setOf(main, side = {}) {
  const n = main[0]?.length ?? 0;
  if (main.some((l) => l.length !== n)) throw new RangeError('setOf: lanes differ in length');
  return { main, side, n };
}

/** The first n fights of a set (a copy). */
export function sliceSet(s, n) {
  if (n > s.n) throw new RangeError(`sliceSet: asked for ${n} fights, the set holds ${s.n}`);
  const cut = (lanes) => lanes.map((l) => l.slice(0, n));
  return { main: cut(s.main), side: Object.fromEntries(Object.entries(s.side).map(([k, v]) => [k, cut(v)])), n };
}

// `dst.push(...src)` overflows the call stack on a long chunk, so append in a loop.
const pushAll = (dst, src) => {
  for (let i = 0; i < src.length; i++) dst.push(src[i]);
};

function append(entry, chunk) {
  chunk.main.forEach((l, j) => {
    if (!entry.main[j]) entry.main[j] = [];
    pushAll(entry.main[j], l);
  });
  for (const [k, lanes] of Object.entries(chunk.side ?? {})) {
    if (!entry.side[k]) entry.side[k] = [];
    lanes.forEach((l, j) => {
      if (!entry.side[k][j]) entry.side[k][j] = [];
      pushAll(entry.side[k][j], l);
    });
  }
  entry.n = entry.main[0]?.length ?? 0;
}

/**
 * The sample store of one objective (one target): entries are keyed by `(engineKey, stage)`, so two
 * builds with the same engine inputs share one vector and N is never part of the key. A request for
 * more fights than held simulates only the missing ones (prefix extension).
 * @param {{sample: Function}} objective  from makeObjective
 */
export function createSampler(objective, { log = null } = {}) {
  const store = new Map();
  let fights = 0;
  let hits = 0;
  const keyOf = (engineKey, stage) => `${stage.id}|${stage.seed}|${engineKey}`;

  async function extend(entry, fighter, n, signal) {
    if (entry.n >= n) return;
    const before = entry.n;
    let chunk;
    if (log) {
      // the debug log (search/debugLog.js) asks the objective to time its fights; the outcomes are the same
      const t = performance.now();
      chunk = await objective.sample(fighter, { seed: entry.seed, from: entry.n, to: n, signal, trace: true });
      log.drew(entry.logId, chunk, before, performance.now() - t);
    } else chunk = await objective.sample(fighter, { seed: entry.seed, from: entry.n, to: n, signal });
    append(entry, chunk);
    fights += (entry.n - before) * Math.max(1, entry.main.length);
    if (chunk.aborted) throw new AbortError();
  }

  return {
    /**
     * The first n fights of the build `engineKey` on `stage` ({id, seed}); `fighter` is only read
     * when fights are missing. Rejects with AbortError when `signal` aborts first.
     * @returns {Promise<{main: number[][], side: Object, n: number}>}
     */
    async get(engineKey, stage, fighter, n, { signal } = {}) {
      const k = keyOf(engineKey, stage);
      let entry = store.get(k);
      if (!entry) {
        entry = { seed: stage.seed, main: [], side: {}, n: 0, busy: Promise.resolve() };
        if (log) entry.logId = log.entry(stage.id, engineKey);
        store.set(k, entry);
      }
      if (entry.n >= n) hits++;
      // one extension at a time per entry: concurrent callers wait, then reuse what the first one drew
      const run = entry.busy.then(() => extend(entry, fighter, n, signal));
      entry.busy = run.catch(() => {});
      await run;
      return sliceSet(entry, n);
    },
    /** The debug log's entry id of a build on a stage (null without a log or before its first fight). */
    logId: (engineKey, stage) => store.get(keyOf(engineKey, stage))?.logId ?? null,
    /** Fights held for a build on a stage (0 when none). */
    held: (engineKey, stage) => store.get(keyOf(engineKey, stage))?.n ?? 0,
    /** Fights simulated (lanes counted) and requests served without simulating. */
    stats: () => ({ fights, hits, entries: store.size }),
  };
}

/**
 * The per-fight timing a sampler returns when asked (`trace: true`, the debug log): compute ms and game
 * ms of every fight, lane by lane like `main`. `t0` is performance.now() taken before the fight.
 */
export function fightTrace(lanes = 1) {
  const cpu = Array.from({ length: lanes }, () => []);
  const ms = Array.from({ length: lanes }, () => []);
  return {
    out: { cpu, ms },
    add(j, t0, gameMs) {
      cpu[j].push(performance.now() - t0);
      ms[j].push(gameMs);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// contrasts over sample sets (the objective supplies the per-look contrast)

/** Default indifference zone, in win-rate points, when a TTK contrast falls back to win rate. */
export const WIN_RATE_DELTA = 0.02;

/**
 * The progress tolerance (simulation.md §Win rate, δ_progress): the indifference zone of a margin
 * contrast between two builds that won no fight, from the rate's δ. Never finer than δ.
 */
export const progressDelta = (delta) => (delta > 0 ? Math.max(delta, Math.sqrt(delta / 2)) : 0);

// X cannot beat Y by z: the interval's bound on X's winning side does not reach z
const cannotBeat = (c, z, hib) => (hib ? c.hi < z : c.lo > -z);

function verdictOf(objective, x, y, o, alpha, final) {
  const main = objective.contrast(x, y, { alpha, seed: o.seed, B: o.B });
  const zoneOf = (c) => (c.basis === 'winRate'
    ? o.deltaWinRate ?? WIN_RATE_DELTA
    : c.deltaKind === 'progress'
      ? progressDelta(o.delta ?? 0)
      : deltaAbs(o.delta ?? 0, o.deltaKind ?? objective.deltaKind, c.ref));
  let c = main;
  let hib = c.higherIsBetter ?? objective.higherIsBetter;
  let zone = zoneOf(c);
  let verdict = decide(c, zone, hib);
  // futile: X cannot beat Y by δ (simulation.md §Search, racing). A lexicographic objective (win rate,
  // then its margin) is futile only when neither criterion can win: with the margin attached it must
  // be futile on the margin too, and while the margin may still attach (`thenPending`) it is not
  let futile = cannotBeat(main, zone, hib);
  if (main.then) futile &&= cannotBeat(main.then, zoneOf(main.then), main.then.higherIsBetter ?? true);
  else if (main.thenPending) futile = false;
  // a lexicographic objective (win rate, then its margin): the second criterion decides only once the
  // first is equivalent; while it is open the comparison continues, and at maxN the tie stands
  if (verdict === 'equivalent' && main.then) {
    const t = main.then;
    const tz = zoneOf(t);
    const tv = decide(t, tz, t.higherIsBetter ?? true);
    if (tv === 'better' || tv === 'worse') {
      c = { ...t, winRate: main.winRate };
      hib = t.higherIsBetter ?? true;
      zone = tz;
      verdict = tv;
    } else if (tv == null) {
      // still open: not a tie before the last look (a race keeps the arm, compareSets looks again)
      verdict = o.futility && futile ? 'futile' : (final ? verdict : null);
    }
  }
  verdict ??= (o.futility && futile ? 'futile' : null) ?? (final || o.open ? 'unresolved' : null);
  if (!verdict) return null;
  return {
    delta: c.delta, lo: c.lo, hi: c.hi,
    pct: Number.isFinite(c.ref) && c.ref !== 0 && Number.isFinite(c.delta) ? c.delta / Math.abs(c.ref) : null,
    n: x.n, seed: o.seed ?? 1, alphaAdj: alpha, method: c.method, basis: c.basis, higherIsBetter: hib,
    verdict, significant: verdict === 'better' || verdict === 'worse',
    nNeeded: verdict === 'unresolved' ? nNeeded({ sd: c.sd, delta: c.delta, deltaMin: zone, alpha }) : null,
    p: c.p ?? null, sd: c.sd ?? null, zone,
    // only where it can still matter: the comparison is open (a race reads it) or stopped on it
    ...(verdict === 'unresolved' || verdict === 'futile' ? { futile } : {}),
    ...(c.winRate ? { winRate: c.winRate } : {}),
    // a margin between builds that won no fight (pure progress): readers that size an effect need to know
    ...(c.deltaKind === 'progress' ? { deltaKind: 'progress', ref: c.ref } : {}),
  };
}

/**
 * One paired contrast of X against Y at a fixed n (confirm, attribution, a re-measure): a Contrast
 * whose verdict is `unresolved` unless the interval resolves. `final: false` marks a look before the
 * last one (a race): a rate that is `equivalent` while its margin is still open is then `unresolved`,
 * not a tie (simulation.md §Win rate).
 * @param {{delta?: number, deltaKind?: string, deltaWinRate?: number, alpha?: number, seed?: number, B?: number, final?: boolean}} [o]
 */
export function contrastSets(objective, x, y, o = {}) {
  const n = Math.min(x.n, y.n);
  return { ...verdictOf(objective, sliceSet(x, n), sliceSet(y, n), { ...o, open: true }, o.alpha ?? 0.05, o.final ?? true), looks: 1 };
}

/** From this many fights on, a fine schedule adds a look halfway (in ratio) between two doubling looks. */
export const FINE_LOOKS_FROM = 512;

/**
 * The doubling looks, plus with `fine` one look at about sqrt(2) x n (a multiple of 16) after every doubling look
 * of FINE_LOOKS_FROM fights or more: a deep comparison can then stop between two doublings (simulation.md
 * §Sequential comparator). Fixed before any fight, like the doubling schedule.
 */
export function searchLooks(n0, maxN, fine = false) {
  const base = lookSchedule(n0, maxN);
  if (fine !== true) return base;
  const out = [];
  base.forEach((n, i) => {
    out.push(n);
    const next = base[i + 1];
    const mid = Math.round((n * Math.SQRT2) / 16) * 16;
    if (next != null && n >= FINE_LOOKS_FROM && mid > n && mid < next) out.push(mid);
  });
  return out;
}

/** A tie look is skipped when a doubling look already sits within this share above n*. */
export const TIE_LOOK_SLACK = 0.1;

/**
 * The extra look at the win rate's tie point (simulation.md §Sequential comparator, the tie look), or
 * null when the schedule gets none. `alpha` is the family's level before the split over looks. Fixed
 * before any fight is drawn: it reads only the objective, n0, maxN, alpha and δ. n* is taken at
 * alpha / (looks + 1), the level the look will run at once added.
 * `tieLook: false` (effort, benchmarks only) gives none.
 * @param {{n0: number, maxN: number, alpha: number, delta?: number, deltaKind?: string, tieLook?: boolean}} o
 */
export function tieLook(objective, { n0, maxN, alpha, delta, deltaKind, tieLook: on = true, fineLooks = false }) {
  if (on === false || typeof objective.rateTieN !== 'function') return null;
  if ((deltaKind ?? objective.deltaKind) !== 'absolute' || !(delta > 0)) return null;
  const base = searchLooks(n0, maxN, fineLooks);
  const n = objective.rateTieN({ alpha: alpha / (base.length + 1), delta });
  if (!(n > n0 && n < maxN)) return null;
  if (base.some((m) => m >= n && m <= n * (1 + TIE_LOOK_SLACK))) return null;
  return n;
}

/** The look schedule of a comparison or race: `searchLooks` (fine with `o.fineLooks`) plus the tie look when there is one. */
export function looksFor(objective, o) {
  const base = searchLooks(o.n0, o.maxN, o.fineLooks);
  const t = tieLook(objective, o);
  return t == null ? base : [...base, t].sort((a, b) => a - b);
}

/**
 * Sequential comparison of X against Y (simulation.md §Statistics): looks at n0, 2n0, ... maxN (plus
 * the win rate's tie look, `looksFor`), each at alpha / looks, stopping at the first resolved verdict. `getX(n)` / `getY(n)` return (or
 * promise) sample sets of at least n fights, typically `sampler.get` calls. With `futility`, it also
 * stops with verdict `futile` once X cannot beat Y by δ (a challenger against an incumbent).
 * @param {{delta?: number, deltaKind?: string, deltaWinRate?: number, alpha?: number, n0: number, maxN: number, seed?: number, B?: number, futility?: boolean}} o
 */
export async function compareSets(objective, getX, getY, o) {
  const looks = looksFor(objective, { ...o, alpha: o.alpha ?? 0.05 });
  const a = perLookAlpha(o.alpha ?? 0.05, looks);
  for (let k = 0; k < looks.length; k++) {
    const n = looks[k];
    const [x, y] = await Promise.all([getX(n), getY(n)]);
    if (x.n < n || y.n < n) throw new RangeError(`compareSets: sampler returned fewer than ${n} fights`);
    // o.stop (a time budget): an open look ends the comparison `unresolved`, which only gives up power
    const stop = k < looks.length - 1 && o.stop?.() === true;
    const r = verdictOf(objective, sliceSet(x, n), sliceSet(y, n), stop ? { ...o, open: true } : o, a, k === looks.length - 1);
    if (r) return { ...r, looks: k + 1, ...(stop && r.verdict === 'unresolved' ? { stopped: true } : {}) };
  }
  throw new Error('unreachable');
}
