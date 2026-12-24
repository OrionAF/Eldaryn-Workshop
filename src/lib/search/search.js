// search/search.js (A4): the optimiser driver. Phases screen -> search -> minimise -> confirm ->
// attribute (redesign plan A.7-A.10). The procedure, effort levels, seeds, checkpoint and result
// contract are docs/Reference/simulation.md §Search and §Result; this file implements them.
//
// Every decision is a paired, family-wise-corrected comparison on common random numbers
// (search/sampler.js): nothing is ranked by a proxy, N is never lowered and no block is skipped
// for time. The cost of a run is therefore variable; Effort only sets the precision.
import { hashSeed, mulberry32 } from '../engine/rng.js';
import { lookSchedule } from '../engine/stats/index.js';
import { metricKey } from '../engine/metrics.js';
import { EngineInputError } from '../engine/validate.js';
import { NEUTRAL_VALUE_TEXT } from '../engine/pvp/resolver.js';
import { computePresetStats } from '../build/stats.js';
import { resolvePreset } from '../build/presetInputs.js';
import { describeBuild, describeBoard } from '../build/describe.js';
import { talentSpec } from '../game/talents.js';
import { pointsSpent, sanitiseAllocation } from '../model/talents.js';
import { talentPointsForLevel } from '../model/legality.js';
import { DROP_PRECISION } from '../features/swap.js';
import { formatFlat } from '../format.js';
import { BLOCKS, DOMINANCE_BLOCKS, createBuildSpace, normalisePowerFloor } from './space.js';
import { dominanceContextOf } from './dominance.js';
import { candidateEngineKey, changesOf, canonicalise, mergeByEngine, writesOf, changeSize } from './effect.js';
import { proposeGlyphs, proposeBoards, BOARD_TIERS } from './boardProposals.js';
import { savedBoard } from './boardAllocation.js';
import { legalityOf } from './legality.js';
import { resolveTarget, makeObjective, residualFor, meetsTarget, isWinRateKind } from './objectives.js';
import { pickCelestialHold } from './celestialObjective.js';
import { buildFighter } from '../build/fighter.js';
import { createSampler, compareSets, contrastSets, tieLook, setOf, isAbort, AbortError } from './sampler.js';
import { race } from './race.js';
import { createDebugLog } from './debugLog.js';
import { minimise, attribute, holmSequential, holmFixed } from './minimise.js';
import { EFFORT_LEVELS, familyOf, choiceBlocks, priorReserve, searchCutoffMs } from './costModel.js';
import {
  RESULT_SCHEMA, CHECKPOINT_SCHEMA, PHASES, MULTIPLICITY, estimateOut, contrastOut, targetOut, objectiveOut,
  headlineOf, rankRows, failedResult, rowViolations, nearestOfEqual, collapseBoardRows, groupTies, paidChanges,
  flipContrast, fewestReaching,
} from './result.js';

/** The joint space is raced exhaustively at or below this many builds (a strategy switch, not a cap). */
export const EXHAUSTIVE_MAX = 50_000;
/**
 * Finalists Minimise takes on a win-rate style objective (deltaKind 'absolute'): every optimum, then the best
 * contenders up to this many in all. Other objectives take every finalist (simulation.md §Search, Finalists).
 */
export const FINALIST_MAX = 8;
/** Seeded random legal starts of the local strategy. */
export const RANDOM_STARTS = 3;
/** First look per Effort level (fights per arm, per lane). */
export const EFFORT_N0 = Object.freeze({ rough: 8, quick: 8, standard: 16, thorough: 32 });
/**
 * δ and maxN per Effort level: Drop Check's, plus Rough, the Optimiser's own level one step below Quick
 * (δ doubled, maxN a quarter). It resolves only the large gains (simulation.md §Effort).
 */
export const EFFORT_PRECISION = Object.freeze({ rough: { rel: 0.02, prob: 0.04, maxN: 2048 }, ...DROP_PRECISION });
export { EFFORT_LEVELS };
/** Family-wise level of every family (racing, confirm, attribution). */
export const ALPHA = 0.05;

// Blocks a compound value is re-optimised over before it is raced (plan A.3).
export const SPEC_INNER = ['sigils', 'utility', 'ancient', 'conditions', 'majorGlyphs', 'talents'];
export const MOUNT_INNER = ['minorGlyphs', 'majorGlyphs'];
/** What the other realm brings of its own: its stones and Forge pieces (Game/pve-content.md §9). */
export const REALM_INNER = ['stones', 'forge'];
const PROGRESS_MS = 250;
const YIELD_MS = 25;

/**
 * Effort: Q4's precision (the delta and maxN Drop Check uses, features/swap.js DROP_PRECISION) plus the
 * first look. A string picks a level; an object may override n0, maxN, delta and randomStarts (tests), and
 * `budgetMs` sets a time budget for the whole run (null: none; simulation.md §Time budget) and `reserve`
 * ({fixed, ratio}, the estimate's `reserve`) the later phases' fights it keeps time for (null: the prior's).
 * @returns {{level: string, delta: number, deltaKind: 'relative'|'absolute', alpha: number, n0: number, maxN: number, randomStarts: number, budgetMs: number|null, reserve: {fixed: number, ratio: number}|null}}
 */
export function resolveEffort(raw, objective) {
  const o = typeof raw === 'string' ? { level: raw } : raw && typeof raw === 'object' ? raw : {};
  const level = EFFORT_LEVELS.includes(o.level) ? o.level : 'standard';
  const p = EFFORT_PRECISION[level];
  const deltaKind = objective.deltaKind;
  const posInt = (v) => Number.isInteger(v) && v >= 1;
  const n0 = posInt(o.n0) ? o.n0 : EFFORT_N0[level];
  const maxN = posInt(o.maxN) && o.maxN >= n0 ? o.maxN : Math.max(n0, p.maxN);
  const delta = typeof o.delta === 'number' && o.delta >= 0 ? o.delta : deltaKind === 'relative' ? p.rel : p.prob * (objective.deltaScale ?? 1);
  const randomStarts = Number.isInteger(o.randomStarts) && o.randomStarts >= 0 ? o.randomStarts : RANDOM_STARTS;
  const budgetMs = Number.isFinite(o.budgetMs) && o.budgetMs >= 1 ? Math.round(o.budgetMs) : null;
  const nonNeg = (v) => Number.isFinite(v) && v >= 0;
  // a scheduling hint only: it moves when a time-limited search stops, never a decision, so it is not in the request key
  const reserve = budgetMs && nonNeg(o.reserve?.fixed) && nonNeg(o.reserve?.ratio) ? { fixed: o.reserve.fixed, ratio: o.reserve.ratio } : null;
  // futility: false restores the pre-A5 race and accept rule; tieLook: false the look schedule without the
  // win rate's tie look (both benchmarks only; not Effort controls)
  // batchDrop: false restores the one-at-a-time Minimise (benchmarks only; simulation.md §Minimise and confirm)
  // rerace: false restores one visit per block and pass (benchmarks only; simulation.md §Search, local strategy)
  // fineLooks: looks between the doublings, on for a PVP win rate, where races run deep (simulation.md §Sequential
  // comparator, Finer looks); an override is for benchmarks only
  const fineSet = typeof o.fineLooks === 'boolean';
  const fineLooks = fineSet ? o.fineLooks : objective.kind === 'pvp-winrate'; // pvpObjective.js PVP_OBJECTIVE_KIND
  // maxFinalists: how many finalists Minimise takes; an override is for benchmarks only (simulation.md §Search, Finalists)
  const finalistsSet = o.maxFinalists === Infinity || (Number.isInteger(o.maxFinalists) && o.maxFinalists >= 1);
  const maxFinalists = finalistsSet ? o.maxFinalists : deltaKind === 'absolute' ? FINALIST_MAX : Infinity;
  return { level, delta, deltaKind, alpha: ALPHA, n0, maxN, randomStarts, futility: o.futility !== false, tieLook: o.tieLook !== false, batchDrop: o.batchDrop !== false, rerace: o.rerace !== false, fineLooks, fineSet, maxFinalists, finalistsSet, budgetMs, reserve };
}

/** Phase seeds (I4: the data that decides is never the data reported). */
export function seedsFor(seed, targetKey) {
  return {
    search: hashSeed('search', seed, targetKey),
    minimise: hashSeed('minimise', seed, targetKey),
    confirm: hashSeed('confirm', seed, targetKey),
  };
}

/** The seed of the k-th Run more round. */
export const moreSeed = (seed, targetKey, k) => hashSeed('more', seed, targetKey, k);

// Toggle names before A2 (saved runs can be re-run with their settings).
function togglesOf(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = { ...raw };
  // A saved permission map predating board writes must not silently gain that permission.
  if (!Object.hasOwn(t, 'boardAllocation')) t.boardAllocation = false;
  if (!Object.hasOwn(t, 'boardGlyphs')) t.boardGlyphs = false;
  if ('talentSet' in t && !('spec' in t)) t.spec = !!t.talentSet;
  if ('glyphs' in t) {
    if (!('minorGlyphs' in t)) t.minorGlyphs = !!t.glyphs;
    if (!('majorGlyphs' in t)) t.majorGlyphs = !!t.glyphs;
  }
  return Object.fromEntries(BLOCKS.filter((b) => b in t).map((b) => [b, !!t[b]]));
}

const REALM_GEAR = { base: 'base', oblivion: 'Oblivion' };

/**
 * The sheet residual the other realm's gear is measured with (simulation.md §Gear realm), and the warnings that go
 * with it: no gear to try there, or a gap to the in-game stats known for one realm only.
 */
function otherRealmResidual(character, preset, realm, presetStats, warnings) {
  const other = realm === 'oblivion' ? 'base' : 'oblivion';
  const sets = other === 'oblivion' ? ['oblivion'] : ['set1', 'set2'];
  if (character.oblivion?.unlocked !== true) {
    warnings.push({ code: 'realm-locked', severity: 'info', message: 'The Oblivion realm is not unlocked, so only base gear was tried.' });
    return {};
  }
  if (!sets.some((k) => Object.values(character.equipment?.[k]?.items ?? {}).some(Boolean))) {
    warnings.push({ code: 'realm-empty', severity: 'warn', message: `No ${REALM_GEAR[other]} gear is saved here, so only your ${REALM_GEAR[realm]} gear was tried.` });
    return {};
  }
  const stats = computePresetStats(character, preset.id, { realm: other });
  const found = residualFor(stats).residual;
  const here = Object.keys(residualFor(presetStats).residual).length > 0, there = Object.keys(found).length > 0;
  if ((here && stats.sheetStatus !== 'fresh') || (there && presetStats.sheetStatus !== 'fresh')) {
    warnings.push({ code: 'realm-residual', severity: 'warn', message: `The gap between your in-game stats and the app's numbers is known for your ${REALM_GEAR[here ? realm : other]} gear only. The other realm's gear is measured on the app's numbers alone, so a small difference between the two may not hold in the game.` });
  }
  return found;
}

/** Validate a request and build everything a run needs. Throws on a request that cannot run. */
export function prepare(request) {
  const { character } = request ?? {};
  if (!character || typeof character !== 'object') throw new Error('optimize: request.character is required');
  const preset = resolvePreset(character, request.presetId);
  if (!preset) throw new Error('optimize: the character has no preset to optimise');
  // `partner`: a Celestial roster partner, resolved where the request was built (celestialObjective.js)
  const partner = request.partner ?? null;
  // a Celestial run on Hold picks its hold count here, once, with the preset as it is (celestialObjective.js
  // pickCelestialHold); a target that already carries a number (a saved run measured again) keeps it
  const picked = pickCelestialHold(request.target, { character, partner, objective: request.objective, fighter: request.target?.kind === 'celestial' ? buildFighter(character, preset.id) : null });
  const target = resolveTarget(picked.target ?? { kind: 'dummy' }, { character, partner });
  const realm = target.realm ?? (request.realm === 'oblivion' ? 'oblivion' : 'base');
  // the engine the target runs on: the Fortress boss is the duel engine under its own rules (effect.js engineKey)
  const mode = target.mode === 'pvp' ? 'pvp' : target.kind === 'fortressBoss' ? 'fortress' : 'pve';
  const objective = makeObjective(request.objective ?? { kind: 'dps' }, target);
  const effort = resolveEffort(request.effort, objective);
  const seed = Number.isFinite(request.seed) ? request.seed : 1;
  const seeds = seedsFor(seed, target.key);
  // `residual` override: Drop Check's deep check runs the drop on a copy whose sheet no longer matches its gear,
  // so it carries the original preset's residual to both sides (simulation.md §Drop Check, deep check)
  const override = request.residual && typeof request.residual === 'object' && !Array.isArray(request.residual);
  const presetStats = override ? null : computePresetStats(character, preset.id, { realm });
  const { residual, warnings } = override ? { residual: { ...request.residual }, warnings: [] } : residualFor(presetStats);
  if (target.opponents) {
    for (const o of target.opponents) {
      if (o.fighter.defaulted?.length) {
        warnings.push({ code: 'opponent-defaulted', severity: 'warn', message: NEUTRAL_VALUE_TEXT.warning(o.name || 'Opponent', o.fighter.defaulted) });
      }
    }
  }
  const powerFloor = normalisePowerFloor(request.powerFloor);
  const toggles = togglesOf(request.space);
  let otherResidual = {};
  if (toggles?.realm) {
    if (target.realm || override) {
      // the game ties this fight to one realm (or the caller's residual fits only this one): nothing to compare
      toggles.realm = false;
      if (target.realm) warnings.push({ code: 'realm-fixed', severity: 'info', message: `This fight always uses your ${REALM_GEAR[realm]} gear, so the other realm's gear was not tried.` });
    } else otherResidual = otherRealmResidual(character, preset, realm, presetStats, warnings);
  }
  const space = createBuildSpace(character, preset, {
    realm, mode, residual, otherResidual, toggles, powerFloor, relicBudget: request.relicBudget, boardIchorBudget: request.boardIchorBudget, forgeLimit: request.forgeLimit, dominance: dominanceContextOf(target, mode),
    // effort.dominance: false turns the stat-dominance filter off (benchmarks only, like batchDrop)
    pruneDominated: request.effort?.dominance !== false,
  });
  // Push's warm start (simulation.md §Push): the previous step's optimum, an extra local start; at most
  // two, legalised, the random starts they replace dropped from the end
  const warmStarts = (Array.isArray(request.warmStarts) ? request.warmStarts : [])
    .filter((c) => c && typeof c === 'object').slice(0, 2).map((c) => space.legalise(c));
  const characterKey = metricKey('character', character);
  const requestEcho = {
    presetId: preset.id, realm, mode, target: target.spec, objective: objective.spec, space: space.toggles,
    ...(powerFloor != null ? { powerFloor } : {}),
    relicBudget: space.relicBudget,
    boardIchorBudget: space.boardIchorBudget,
    ...(space.toggles.forge ? { forgeLimit: space.forgeLimit } : {}),
    // the partner's build is an input of every fight: a changed partner is a different run
    ...(target.partner ? { partnerKey: target.partner.key } : {}),
    ...(override ? { residualKey: metricKey('residual', residual) } : {}),
    seed, seeds, effort: { level: effort.level, delta: effort.delta, deltaKind: effort.deltaKind, alpha: effort.alpha, n0: effort.n0, maxN: effort.maxN, ...(effort.budgetMs ? { budgetMs: effort.budgetMs } : {}) }, characterKey,
  };
  const requestKey = metricKey('optimise-request', { ...requestEcho, characterKey: undefined, randomStarts: effort.randomStarts, ...(warmStarts.length ? { warmStarts: warmStarts.map(space.key) } : {}), ...(effort.futility ? {} : { futility: false }), ...(effort.tieLook ? {} : { tieLook: false }), ...(effort.batchDrop ? {} : { batchDrop: false }), ...(effort.rerace ? {} : { rerace: false }), ...(effort.fineSet ? { fineLooks: effort.fineLooks } : {}), ...(effort.finalistsSet ? { maxFinalists: String(effort.maxFinalists) } : {}) });
  return { character, partner, preset, target, realm, mode, objective, effort, seed, seeds, warnings, space, characterKey, requestEcho, requestKey, warmStarts };
}

const symdiff = (a, b) => a.filter((x) => !b.includes(x)).length + b.filter((x) => !a.includes(x)).length;

/**
 * How far a candidate is from the baseline: one per change, except that relic and sigil changes count
 * each piece swapped and a talent change the points moved. Of builds equal in effect the nearest is kept.
 */
export function distanceOf(space, B, X) {
  const saved = (set) => space.character.talentSets?.[set]?.allocation ?? {};
  const allocOf = (c, set) => (c.talentSet === set && c.talentAllocation ? c.talentAllocation : saved(set));
  let d = 0;
  for (const c of changesOf(space, B, X, { bundles: false })) {
    if (c.id === 'relics') d += symdiff(B.relicIds, X.relicIds);
    else if (c.id === 'sigils') d += symdiff(B.sigilSpecies, X.sigilSpecies);
    else if (c.id.startsWith('talents:')) {
      const set = Number(c.id.slice(8));
      const a = allocOf(B, set);
      const b = allocOf(X, set);
      let moved = 0;
      for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) moved += Math.abs((a[id] ?? 0) - (b[id] ?? 0));
      d += Math.max(1, Math.ceil(moved / 2));
    } else d += changeSize(space, B, X, c); // a board change: every node added or taken off
  }
  return d;
}

/**
 * The board tier of a candidate: the smallest BOARD_TIERS limit its board stays within, counted in saved nodes
 * taken off. Null when it leaves the board as saved.
 */
export function boardTierOf(space, cand) {
  const alloc = space.canonical(cand).boardAllocation;
  if (!alloc) return null;
  const saved = savedBoard(space.character, alloc.boardId)?.allocatedNodeIds ?? [];
  const off = saved.filter((id) => !alloc.allocatedNodeIds.includes(id)).length;
  return BOARD_TIERS.find((limit) => off <= limit);
}

/** What a pool worker needs to rebuild this run's target and objective (KERNELS.objective). */
function poolSetup(prep) {
  return {
    target: prep.target.spec, objective: prep.objective.spec,
    character: { opponents: prep.character.opponents ?? [], level: prep.character.level }, partner: prep.partner,
  };
}

// ---------------------------------------------------------------------------------------------
// the run state: arms, sampling ledger, logged steps (checkpoint / resume), progress

function createRun(prep, hooks) {
  const { space, objective, effort } = prep;
  // With a worker pool (hooks.pool, simulation.md §Worker pool) the fights of a sample request are
  // sharded over its workers; each worker builds this target and objective once from their specs.
  const pool = hooks.pool ? hooks.pool('objective', poolSetup(prep)) : null;
  // the debug log (simulation.md §Debug log) only observes: it reads the fights the run draws anyway
  const log = hooks.debugLog ?? null;
  const sampler = createSampler(pool
    ? { ...objective, sample: (fighter, o) => pool.run({ fighter, seed: o.seed, ...(o.trace ? { trace: true } : {}) }, o.from, o.to, { signal: o.signal }) }
    : objective, { log });
  const lanes = Math.max(1, objective.lanes ?? 1);
  const signal = hooks.signal;
  const t0 = Date.now();
  const st = {
    phase: 'screen',
    phaseState: Object.fromEntries(PHASES.map((p) => [p.id, 'not-run'])),
    phaseMs: Object.fromEntries(PHASES.map((p) => [p.id, 0])),
    phaseStart: t0,
    fights: Object.fromEntries(PHASES.map((p) => [p.id, 0])),
    ledger: new Map(),
    log: [],
    replay: hooks.replay ?? null,
    stepGets: null,
    evaluated: new Set(),
    merged: { inert: 0, engineIdentical: 0, sampleIdentical: 0 },
    block: null,
    steps: null, // the search's per-block rows (simulation.md §Progress), set by searchPhase
    stepDepth: 0,
    eliminated: 0,
    lastProgress: 0,
    lastYield: Date.now(),
    provisional: null,
    best: null, // the live best-so-far readout (progress `best`; simulation.md §Progress)
    replayedFights: 0,
    notSimulable: 0,
    belowFloor: new Set(),
  };
  const arms = new Map();
  const base = space.canonical(space.start);

  function armOf(cand) {
    const c = space.canonical(cand);
    const key = space.key(c);
    let a = arms.get(key);
    if (!a) {
      a = { cand: c, key, dist: distanceOf(space, base, c), ek: undefined };
      arms.set(key, a);
    }
    return a;
  }
  /** The arm's engine key, or null when its fighter cannot fight (EngineInputError). */
  function ekOf(a) {
    if (a.ek === undefined) {
      try {
        a.ek = candidateEngineKey(space, a.cand);
      } catch (e) {
        if (!(e instanceof EngineInputError)) throw e;
        a.ek = null;
        st.notSimulable++;
      }
    }
    return a.ek;
  }

  function raise(k, n) {
    const prev = st.ledger.get(k) ?? 0;
    if (n > prev) {
      st.ledger.set(k, n);
      st.fights[st.phase] += (n - prev) * lanes;
    }
    if (st.stepGets) st.stepGets.set(k, Math.max(st.stepGets.get(k) ?? 0, n));
  }

  async function tick() {
    if (signal?.aborted) throw new AbortError();
    if (Date.now() - st.lastYield >= YIELD_MS) {
      await new Promise((r) => setTimeout(r, 0));
      st.lastYield = Date.now();
      if (signal?.aborted) throw new AbortError();
    }
  }

  /** The first n fights of an arm on a stage. */
  async function getSet(a, stage, n) {
    const ek = ekOf(a);
    raise(`${stage.id}|${ek}`, n);
    await tick();
    const fighter = sampler.held(ek, stage) >= n ? null : space.fighterOf(a.cand);
    const set = await sampler.get(ek, stage, fighter, n, { signal });
    // a read outside any decision (the screen look, the result's own sets) is logged as a measure
    if (log && !st.stepGets && log.pending(sampler.logId(ek, stage)) > 0) logArm(a, stage, { step: 'measure', looks: 0, n, decision: 'measured' });
    progress();
    return set;
  }

  // ---- debug log rows (simulation.md §Debug log) --------------------------------------------------
  // the exhaustive strategy races every block at once ('all'), in one pass
  const blockPass = () => (st.block === 'all' ? 1 : st.block ? st.steps?.find((r) => r.id === st.block)?.pass ?? null : null);
  const logCtx = () => ({
    phase: st.phase, block: st.phase === 'search' ? st.block : null, pass: st.phase === 'search' ? blockPass() : null, rung: hooks.debugRung ?? null,
  });
  const baseKey = space.key(base);
  /** One build row: the arm's short change list and the fights its entry has pending on this stage. */
  function logArm(a, stage, f) {
    a.logChanges ??= a.key === baseKey ? [] : changesOf(space, base, a.cand, { bundles: false }).map((c) => `${c.label}: ${c.to}`);
    log.build({ step: f.step, stage: stage.id, key: a.key, entry: a.ek ? sampler.logId(a.ek, stage) : null, changes: a.logChanges, looks: f.looks, n: f.n, decision: f.decision, basis: f.basis, delta: f.delta });
  }
  const VERDICT_DECISION = { better: 'better', worse: 'worse', equivalent: 'tied', unresolved: 'unresolved', futile: 'dropped' };
  /** A pairwise decision: X gets the verdict, Y (the reference) a row of its own so its fights count. */
  function logPair(step, X, Y, stage, c) {
    const f = { step, looks: c.looks ?? 1, n: c.n, basis: c.basis ?? c.verdict ?? null, delta: c.delta };
    logArm(X, stage, { ...f, decision: VERDICT_DECISION[c.verdict] ?? 'unresolved' });
    logArm(Y, stage, { ...f, decision: 'reference', basis: `against ${X.key}`, delta: null });
  }
  function logRace(list, r, stage) {
    const out = new Map([[r.winner, { decision: 'kept', basis: list.length === 1 ? 'only build' : r.winner === r.leader ? 'leader' : 'nearest of the ties' }]]);
    for (const i of r.ties) out.set(i, { decision: 'tied', basis: i === r.leader ? 'leader' : 'equivalent to the leader' });
    for (const e of r.eliminated) out.set(e.i, { decision: 'dropped', basis: 'worse than the leader', delta: e.contrast.delta });
    for (const e of r.futile) out.set(e.i, { decision: 'dropped', basis: 'futile: cannot beat the leader by delta', delta: e.contrast.delta });
    for (const u of r.unresolved) out.set(u.i, { decision: 'unresolved', basis: 'open at maxN', delta: u.contrast.delta });
    list.forEach((a, i) => logArm(a, stage, { step: 'race', looks: r.looks, n: r.n, ...(out.get(i) ?? { decision: 'unresolved' }) }));
  }

  /**
   * Draw the first n fights of several arms at once, so a pool can sample them in parallel before a
   * sequence of logged steps reads them one by one. Only fights those steps will request anyway are
   * drawn (n is their first look or fixed n), the ledger is untouched (fight counts stay logical) and
   * errors are left for the step itself to raise. Skipped while a checkpoint is being replayed.
   */
  async function prefetch(list, stage, n) {
    if (!pool || st.replay || signal?.aborted) return;
    const todo = [];
    for (const a of list) {
      const ek = a && ekOf(a);
      if (ek && sampler.held(ek, stage) < n && !todo.some((t) => t.ek === ek)) todo.push({ a, ek });
    }
    await Promise.all(todo.map(async ({ a, ek }) => {
      try {
        await sampler.get(ek, stage, space.fighterOf(a.cand), n, { signal });
      } catch { /* the step raises it */ }
    }));
  }

  /** What a cancelled run can still show: the fights held, without simulating. */
  async function heldSet(a, stage) {
    const ek = ekOf(a);
    const n = ek ? sampler.held(ek, stage) : 0;
    return n > 0 ? sampler.get(ek, stage, null, n) : null;
  }

  /**
   * How many fights the run has asked of an arm on a stage. Unlike the store's count (heldSet) it is the same in a
   * resumed run, whose replayed steps draw nothing, so a choice that reads "the fights it already has" uses this.
   */
  const askedN = (a, stage) => st.ledger.get(`${stage.id}|${ekOf(a)}`) ?? 0;

  /**
   * One logged decision. On resume the checkpoint's log is replayed step by step (same kind and
   * inputs), so the run reaches the cancel point without sampling and continues bit for bit.
   */
  async function step(kind, parts, live) {
    const sig = hashSeed(kind, ...parts);
    if (st.replay) {
      const e = st.replay[st.log.length];
      if (e && e.kind === kind && e.sig === sig) {
        const f0 = st.fights[st.phase];
        for (const [k, n] of e.gets) raise(k, n);
        st.replayedFights += st.fights[st.phase] - f0;
        st.log.push(e);
        return e.out;
      }
      st.replay = null;
    }
    const outer = st.stepGets;
    st.stepGets = new Map();
    let out;
    try {
      out = await live();
    } finally {
      const gets = st.stepGets;
      st.stepGets = outer;
      if (out !== undefined) st.log.push({ kind, sig, phase: st.phase, out, gets: [...gets] });
    }
    return out;
  }

  const effortFor = (alpha) => ({ delta: effort.delta, deltaKind: effort.deltaKind, n0: effort.n0, maxN: effort.maxN, alpha, tieLook: effort.tieLook, fineLooks: effort.fineLooks });

  const identical = (x, y, n) => x.main.every((lane, j) => {
    const other = y.main[j];
    for (let i = 0; i < n; i++) if (lane[i] !== other[i]) return false;
    return true;
  });

  /**
   * Sequential paired comparison of X against Y on a stage (logged). `futile` (a challenger against
   * the incumbent) also stops once X cannot beat Y by δ (simulation.md §Search, racing).
   */
  function compare(X, Y, stage, alpha, { futile = false, stop } = {}) {
    const futility = futile && effort.futility;
    // the tie look is part of the step's inputs: a checkpoint from before it stops replaying here
    const tie = tieLook(objective, effortFor(alpha));
    return step('compare', [stage.id, X.key, Y.key, alpha, ...(futility ? ['futile'] : []), ...(tie != null ? ['tie', tie] : [])], async () => {
      const c = await compareSets(objective, (n) => getSet(X, stage, n), (n) => getSet(Y, stage, n), { ...effortFor(alpha), futility, seed: stage.seed, stop });
      const [x, y] = [await getSet(X, stage, c.n), await getSet(Y, stage, c.n)];
      if (log) logPair('compare', X, Y, stage, c);
      return { ...c, identical: identical(x, y, c.n) };
    });
  }

  /** One paired contrast at a fixed n on a stage (logged). */
  function contrastAt(X, Y, stage, n, alpha) {
    return step('contrast', [stage.id, X.key, Y.key, n, alpha], async () => {
      const [x, y] = await Promise.all([getSet(X, stage, n), getSet(Y, stage, n)]);
      const c = contrastSets(objective, x, y, { ...effortFor(alpha), seed: stage.seed });
      if (log) logPair('contrast', X, Y, stage, c);
      return c;
    });
  }

  /** A race on a stage (logged; eliminated and futile arms are kept as counts so checkpoints stay small). */
  function raceArms(list, stage, { stop } = {}) {
    for (const a of list) st.evaluated.add(a.key);
    const tie = list.length > 1 ? tieLook(objective, effortFor(effort.alpha / list.length)) : null;
    return step('race', [stage.id, ...list.map((a) => a.key), ...(effort.futility ? [] : ['no-futility']), ...(tie != null ? ['tie', tie] : [])], async () => {
      const r = await race(list, {
        objective, effort: { ...effortFor(effort.alpha), futility: effort.futility }, seed: stage.seed,
        getSet: (a, n) => getSet(a, stage, n),
        onLook: () => progress(),
        stop,
      });
      if (log) logRace(list, r, stage);
      return { ...r, eliminated: r.eliminated.length + r.futile.length, futile: r.futile.length };
    });
  }

  function setPhase(id) {
    const now = Date.now();
    if (st.phaseState[st.phase] === 'current') {
      st.phaseState[st.phase] = 'done';
      st.phaseMs[st.phase] += now - st.phaseStart;
    }
    st.phase = id;
    st.phaseState[id] = 'current';
    st.phaseStart = now;
    log?.enterPhase(id);
    progress(true);
  }

  function progress(force = false) {
    if (!hooks.onProgress) return;
    const now = Date.now();
    if (!force && now - st.lastProgress < PROGRESS_MS) return;
    st.lastProgress = now;
    hooks.onProgress({
      type: 'progress',
      jobId: hooks.jobId,
      phase: st.phase,
      phases: PHASES.map((p) => ({
        id: p.id, label: p.label,
        state: st.phaseState[p.id] === 'current' ? 'current' : st.phaseState[p.id] === 'done' ? 'done' : 'queued',
        done: null, total: null,
      })),
      block: st.block,
      ...(st.steps ? { searchSteps: st.steps.map((r) => ({ ...r })) } : {}),
      counts: { evaluated: st.evaluated.size, fights: Object.values(st.fights).reduce((a, b) => a + b, 0), eliminated: st.eliminated, merged: st.merged.inert + st.merged.engineIdentical + st.merged.sampleIdentical },
      elapsedMs: now - t0,
      provisional: st.provisional,
      best: st.best,
    });
  }

  // ---- live best so far (progress `best`, simulation.md §Progress) ---------------------------------
  // Read from fights already held on the search seed, so it draws nothing and changes no decision. The
  // same fights picked the build, so the number leans high; the result's confirm replaces it.
  let bestArm = null;
  const S_SEARCH = { id: 'search', seed: prep.seeds.search };
  async function searchValue(a) {
    const set = await heldSet(a, S_SEARCH);
    const v = set ? objective.estimate(set, { alpha: ALPHA }).value : null;
    return v && Number.isFinite(v.est) ? v : null;
  }
  /** Offer an accepted build to the readout: it shows whichever offered build estimates best now. */
  async function noteBest(a) {
    if (!hooks.onProgress || !a) return;
    const hib = objective.higherIsBetter !== false;
    let arm = a;
    let v = await searchValue(a);
    if (bestArm && bestArm.key !== a.key) {
      const cur = await searchValue(bestArm);
      if (cur && (!v || (hib ? cur.est >= v.est : cur.est <= v.est))) [arm, v] = [bestArm, cur];
    }
    if (!v) return;
    bestArm = arm;
    const B = armOf(base);
    const bv = arm.key === B.key ? v : await searchValue(B);
    st.best = {
      isBaseline: arm.key === B.key, est: v.est, n: v.n, baseEst: bv?.est ?? null,
      unit: objective.unit ?? null, label: objective.label ?? null, higherIsBetter: hib,
    };
    progress(true);
  }

  function checkpoint(extra = {}) {
    return {
      schema: CHECKPOINT_SCHEMA,
      requestKey: prep.requestKey,
      characterKey: prep.characterKey,
      phase: st.phase,
      seeds: prep.seeds,
      log: st.log.slice(),
      frontier: { armsN: Object.fromEntries(st.ledger) },
      finalists: [],
      minimised: {},
      confirmed: [],
      ...extra,
    };
  }

  /**
   * Win rate: does the arm meet the target (simulation.md §Win rate)? Looks n0, 2n0, ... maxN on the
   * stage, Wilson at alpha / looks, stopping once `meetsTarget` resolves (logged). The highest-chance goal
   * checks against 1: a build that clears every try (within δ) cannot be beaten by δ.
   * @returns {Promise<{meets: boolean|null, n: number, value: Object}>}
   */
  function goalCheck(X, stage) {
    return step('goal', [stage.id, X.key], async () => {
      const looks = lookSchedule(effort.n0, effort.maxN);
      const alpha = effort.alpha / looks.length;
      for (let k = 0; k < looks.length; k++) {
        const value = objective.estimate(await getSet(X, stage, looks[k]), { alpha }).value;
        const meets = meetsTarget(value, objective.target ?? 1, effort.delta);
        if (meets != null || k === looks.length - 1) {
          if (log) {
            const decision = meets === true ? 'kept' : meets === false ? 'dropped' : 'unresolved';
            logArm(X, stage, { step: 'goal', looks: k + 1, n: looks[k], decision, basis: meets === true ? 'meets the target' : meets === false ? 'below the target' : 'open at maxN' });
          }
          return { meets, n: looks[k], value };
        }
      }
      throw new Error('unreachable');
    });
  }

  /**
   * Ceiling stop (simulation.md §Ceiling stop): has the arm won every fight of enough fights to put its rate
   * within δ of the objective's ceiling? Looks n0, 2n0, ... maxN on the stage, Wilson at alpha / looks: false
   * at the first look with a loss, true at the first look whose lower bound reaches ceiling − δ (logged).
   * @returns {Promise<{meets: boolean, n: number}>}  n: the fights read (all lanes)
   */
  function ceilingCheck(X, stage) {
    return step('ceiling', [stage.id, X.key], async () => {
      const looks = lookSchedule(effort.n0, effort.maxN);
      const alpha = effort.alpha / looks.length;
      let n = 0;
      for (let k = 0; k < looks.length; k++) {
        const value = objective.estimate(await getSet(X, stage, looks[k]), { alpha }).value;
        n = value.n;
        if (!(value.est >= objective.ceiling)) break;
        if (meetsTarget(value, objective.ceiling, effort.delta) === true) {
          if (log) logArm(X, stage, { step: 'ceiling', looks: k + 1, n: looks[k], decision: 'kept', basis: 'won every fight: at the ceiling' });
          return { meets: true, n };
        }
      }
      return { meets: false, n };
    });
  }

  return { st, sampler, log, logCtx, base, armOf, ekOf, getSet, heldSet, askedN, prefetch, compare, contrastAt, raceArms, goalCheck, ceilingCheck, setPhase, progress, checkpoint, noteBest, t0, signal, finishSignal: hooks.finishSignal ?? null, workers: pool?.size ?? 1 };
}

// ---------------------------------------------------------------------------------------------
// search (A.7)

/** Whether the realm choice needs the local strategy: the other realm's stones or Forge pieces are searched one move at a time. */
export const realmIsLocal = (enabled, sizes) => enabled.has('realm') && (sizes.realm ?? 1) > 1 && REALM_INNER.some((id) => enabled.has(id));

/**
 * Every build of the joint space of the enabled blocks around `base` (the baseline first), deduplicated
 * by canonical key; null once it holds more than EXHAUSTIVE_MAX (the local strategy runs instead).
 * The exhaustive race's arms before the race's own filters; search/estimate.js counts the same list.
 */
export function enumerateJoint(space, base, enabled) {
  if (enabled.has('realm') && realmIsLocal(enabled, space.domainSizes(base))) return null;
  if (enabled.has('stones') && (space.domainSizes(base).stones ?? 1) > 1) return null;
  if (enabled.has('relicUpgrades') || enabled.has('relicPurchases')) return null;
  if (enabled.has('boardAllocation') || (enabled.has('boardGlyphs') && space.searchesGlyphs)) return null;
  if (enabled.has('forge') && (space.domainSizes(base).forge ?? 1) > 1) return null;
  const ids = BLOCKS.filter((id) => enabled.has(id));
  const blockById = new Map(space.blocks.map((b) => [b.id, b]));
  const out = new Map([[space.key(base), base]]);
  let over = false;
  const rec = (i, c) => {
    if (over) return;
    if (i === ids.length) {
      const k = space.key(c);
      if (!out.has(k)) out.set(k, c);
      if (out.size > EXHAUSTIVE_MAX) over = true;
      return;
    }
    rec(i + 1, c);
    for (const v of blockById.get(ids[i]).domain(c)) rec(i + 1, v);
  };
  rec(0, base);
  return over ? null : [...out.values()];
}

/** Talent moves of two points that the talents block does not list (+1 +1, -1 -1), legalised. */
export function twoPointMoves(space, cand) {
  const specKey = space.specOf(cand);
  const spec = talentSpec(specKey);
  const cap = talentPointsForLevel(Number.isFinite(space.character.level) ? space.character.level : 100);
  if (!spec || cap === 0) return [];
  const alloc = cand.talentAllocation ?? space.character.talentSets?.[cand.talentSet]?.allocation ?? {};
  const spent = pointsSpent(alloc);
  const talents = spec.tiers.flatMap((t) => t.talents);
  const out = [];
  for (let a = 0; a < talents.length; a++) {
    for (let b = a; b < talents.length; b++) {
      for (const s of [1, -1]) {
        const next = { ...alloc };
        next[talents[a].id] = (next[talents[a].id] ?? 0) + s;
        next[talents[b].id] = (next[talents[b].id] ?? 0) + s;
        if (Object.values(next).some((r) => r < 0)) continue;
        const clean = sanitiseAllocation(next, specKey, cap);
        if (pointsSpent(clean) !== spent + 2 * s) continue;
        out.push(space.legalise({ ...cand, talentAllocation: clean }));
      }
    }
  }
  return out;
}

async function searchPhase(prep, run) {
  const { space, objective, effort, seeds } = prep;
  const S1 = { id: 'search', seed: seeds.search };
  const { st, armOf, ekOf } = run;
  const B = armOf(space.start);
  const enabled = new Set(space.blocks.filter((b) => b.enabled).map((b) => b.id));
  const blockById = new Map(space.blocks.map((b) => [b.id, b]));
  const sizes = space.domainSizes(B.cand);
  const status = new Map(); // block id -> 'converged' | 'unresolved'
  const unresolvedOut = [];
  const fightsNow = () => Object.values(st.fights).reduce((a, b) => a + b, 0);
  // A time budget stops the exploration once only the time the later phases need is left (costModel.js
  // searchCutoffMs, re-read at every check from this run's own speed); the first race always runs. What was
  // raced keeps its meaning, and the rows are still confirmed on their own seed. simulation.md §Time budget.
  const reserve = effort.reserve ?? priorReserve(familyOf(objective.kind, prep.target.kind), effort.level, Math.max(1, objective.lanes ?? 1), choiceBlocks(Object.fromEntries([...enabled].map((id) => [id, sizes[id] ?? 1]))));
  // Stop early (hooks.finishSignal, the user's "Stop early"): the same cut as the time limit, from now
  const finishSignal = run.finishSignal;
  const finishing = () => finishSignal?.aborted === true;
  let stoppedBy = null; // 'time' | 'user'
  const pastCutoff = (aheadMs = 0) => {
    if (finishing()) return (stoppedBy = 'user'), true;
    if (!effort.budgetMs) return false;
    const elapsedMs = Date.now() - run.t0;
    // fights replayed from a checkpoint cost no time, so they do not count toward the speed
    const fights = fightsNow() - st.replayedFights;
    const past = elapsedMs + aheadMs >= searchCutoffMs({ budgetMs: effort.budgetMs, elapsedMs, fights, searchFights: st.fights.search, reserve });
    if (past) stoppedBy = 'time';
    return past;
  };
  let raced = false;
  let timedOut = false;
  const timeUp = () => timedOut || (timedOut = raced && pastCutoff());
  // Ceiling stop (simulation.md §Ceiling stop): on an objective with a ceiling (a chance, at most 1) a build
  // that wins every fight cannot be beaten, so the search ends there. Like the time limit it only moves
  // when the search stops: the build is still minimised and confirmed on its own seeds.
  let capped = null; // the arm that reached the ceiling
  let cappedN = 0; // the fights it won, all of them
  const ceilingMemo = new Map();
  async function atCeiling(a) {
    if (objective.ceiling == null || timedOut) return false;
    if (capped) return capped.key === a.key;
    if (!ceilingMemo.has(a.key)) ceilingMemo.set(a.key, simulable(a) ? await run.ceilingCheck(a, S1) : { meets: false, n: 0 });
    const c = ceilingMemo.get(a.key);
    if (c.meets) [capped, cappedN] = [a, c.n];
    return capped != null;
  }
  /** Block boundaries: no further block is visited once the ceiling is reached or the time is up. */
  const over = () => capped != null || timeUp();
  // Inside a race or an accepting compare: stop at the next look (at least one look always runs). Looks
  // double n, so the next look costs about twice the work since the last check: stop now when ending after
  // it would land further past the cutoff than stopping lands short of it (elapsed + next / 2 >= cutoff).
  let lastCut = null;
  const cutNow = () => {
    if (timedOut) return true;
    const now = Date.now();
    const nextMs = lastCut == null ? 0 : 2 * (now - lastCut);
    lastCut = now;
    return (timedOut = pastCutoff(nextMs / 2));
  };
  const cutOpts = effort.budgetMs || finishSignal ? { stop: cutNow } : {};
  // the Combat Power guard is a legality rule: an arm below the floor is never raced (simulation.md §Build space)
  const simulable = (a) => {
    if (!space.admissible(a.cand)) {
      st.belowFloor.add(a.key);
      return false;
    }
    return ekOf(a) != null;
  };

  let jointSize = 1;
  for (const id of enabled) jointSize *= sizes[id] ?? 1;

  // --- steps: one row per block (simulation.md §Progress, searchSteps) ------------------------------
  st.steps = BLOCKS.map((id) => ({
    id,
    state: !enabled.has(id) || (sizes[id] ?? 1) <= 1 ? 'skipped' : 'queued',
    reason: !enabled.has(id) ? 'off' : (sizes[id] ?? 1) <= 1 ? 'nothing-to-try' : null,
    pass: 0, tried: 0, fights: 0, improved: false,
  }));
  run.progress(true); // the rows, all queued, before the first block starts
  const stepOf = (id) => st.steps.find((r) => r.id === id);
  /**
   * Run one visit of a block as a step row. Work nested inside it (the inner ascents that Spec and Mount
   * run per value) belongs to the outer row, so only the outermost visit is recorded.
   * @param {(row: Object) => Promise<any>} fn  sets `row.tried` increments and `row.improved`
   */
  async function inStep(id, fn) {
    const row = stepOf(id);
    if (st.stepDepth > 0 || !row || row.reason === 'off') return fn(row ?? {});
    const f0 = fightsNow();
    st.stepDepth++;
    row.state = 'running';
    row.reason = null;
    row.pass++;
    run.log?.enterBlock(id);
    run.progress(true);
    try {
      return await fn(row);
    } finally {
      run.log?.enterBlock(null);
      st.stepDepth--;
      row.fights += fightsNow() - f0;
      // a visit that raced nothing (the domain is empty or one value) has nothing to try
      if (row.state === 'running') Object.assign(row, row.tried > 0 ? { state: 'done' } : { state: 'skipped', reason: 'nothing-to-try' });
      run.progress(true);
    }
  }
  const talentsLocal = enabled.has('talents') && (sizes.talents ?? 1) > 1;
  const stonesLocal = enabled.has('stones') && (sizes.stones ?? 1) > 1;
  const relicsLocal = enabled.has('relicUpgrades') || enabled.has('relicPurchases') || enabled.has('boardAllocation') || space.searchesGlyphs;
  const forgeLocal = enabled.has('forge') && (sizes.forge ?? 1) > 1;

  const realmLocal = realmIsLocal(enabled, sizes);
  // builds the realm comparison picks from (simulation.md §Gear realm)
  const realmPool = [B];

  /** Canonical (inert changes reverted, A.5) arm of a candidate. */
  const canonArm = (a) => {
    const r = canonicalise(space, B.cand, a.cand);
    st.merged.inert += r.inert.length;
    return armOf(r.candidate);
  };

  /** Simulable, distinct, engine-merged arms; the incumbent stays first. */
  function prepareArms(list) {
    const seen = new Set();
    const ok = [];
    for (const a of list) {
      if (seen.has(a.key) || !simulable(a)) continue;
      seen.add(a.key);
      ok.push(a);
    }
    const m = mergeByEngine(space, ok.map((a) => a.cand), { base: B.cand });
    st.merged.engineIdentical += m.merged;
    return m.arms.map(armOf);
  }

  const labelOf = (from, to) => changesOf(space, from.cand, to.cand, { bundles: false }).map((c) => `${c.label}: ${c.from} -> ${c.to}`).join('; ');

  // --- exhaustive ------------------------------------------------------------------------------
  const enumerate = () => enumerateJoint(space, B.cand, enabled);

  async function exhaustive(cands) {
    const arms = prepareArms(cands.map(armOf));
    st.block = 'all';
    const f0 = fightsNow();
    for (const row of st.steps) if (row.state === 'queued') { row.state = 'running'; row.pass = 1; }
    run.progress(true);
    run.log?.enterBlock('all');
    const r = await run.raceArms(arms, S1, cutOpts);
    if (r.cut) timedOut = true;
    run.log?.enterBlock(null);
    st.eliminated += r.eliminated;
    await run.noteBest(arms[r.winner]);
    // one joint race covers every open block: each row shows its tries and fights
    const moved = new Set(changesOf(space, B.cand, arms[r.winner].cand, { bundles: false }).map((c) => c.dimension));
    for (const row of st.steps) {
      if (row.state !== 'running') continue;
      row.state = 'done';
      row.tried = arms.length;
      row.fights = fightsNow() - f0;
      row.improved = moved.has(row.id);
    }
    for (const id of enabled) status.set(id, 'converged');
    // a race the time budget cut left its open arms unexplored, not too close to call: they are not finalists
    const open = r.cut ? [] : r.unresolved;
    for (const u of open) {
      for (const c of changesOf(space, arms[r.winner].cand, arms[u.i].cand, { bundles: false })) status.set(c.dimension, 'unresolved');
      unresolvedOut.push({ fromKey: arms[r.winner].key, toKey: arms[u.i].key, change: labelOf(arms[r.winner], arms[u.i]), contrast: contrastOut(u.contrast) });
    }
    if (enabled.has('realm')) {
      // of each realm only the builds the race kept longest: a build it dropped early can look good by luck
      const held = [];
      for (const a of arms) held.push({ a, realm: space.realmOf(a.cand), n: run.askedN(a, S1) });
      const most = (realm) => Math.max(...held.filter((h) => h.realm === realm).map((h) => h.n));
      realmPool.push(arms[r.winner], ...held.filter((h) => h.realm !== space.realmOf(arms[r.winner].cand) && h.n === most(h.realm)).map((h) => h.a));
    }
    const contenders = [...r.ties, ...open.map((u) => u.i)].map((i) => arms[i]);
    return { strategy: 'exhaustive', starts: 1, optima: [arms[r.winner]], contenders };
  }

  // --- local -----------------------------------------------------------------------------------
  const innerMemo = new Map();

  async function innerBest(cand, inner) {
    const ids = inner.filter((id) => enabled.has(id));
    const start = armOf(cand);
    if (!ids.length || !simulable(start)) return start;
    const k = `${ids.join(',')}|${start.key}`;
    if (!innerMemo.has(k)) {
      // The inner optimum is the arm raced; its neighbours still open are listed like the outer ones.
      // Its ties are not finalists: the outer ascent's last pass re-races every block around the final x.
      const r = await ascent(start, ids);
      unresolvedOut.push(...r.unresolved);
      innerMemo.set(k, r.x);
    }
    return innerMemo.get(k);
  }

  /**
   * The other realm's gear around `cand`, each with its own stones and Forge pieces at their best first: gear is
   * compared as it would be played, not with whatever sits in the sockets now. With Forge pieces allowed a second
   * version starts with every socket filled, since one piece alone is often too small a gain to be accepted.
   */
  async function realmArms(cand) {
    const out = [];
    for (const v of blockById.get('realm').domain(cand)) {
      out.push(await innerBest(v, REALM_INNER));
      if (!enabled.has('forge')) continue;
      const filled = forgeFill(v, bestScreened);
      if (space.key(filled) !== space.key(v)) out.push(await innerBest(filled, REALM_INNER));
    }
    realmPool.push(...out);
    return out;
  }

  async function blockArms(id, x) {
    let vals = blockById.get(id).domain(x.cand).map(armOf);
    if (id === 'spec') {
      const out = [];
      for (const v of vals) out.push(await innerBest(v.cand, SPEC_INNER));
      vals = out;
    } else if (id === 'mount') {
      const out = [];
      for (const v of vals) out.push(v.cand.mountId ? await innerBest(v.cand, MOUNT_INNER) : v);
      vals = out;
    } else if (id === 'realm') {
      vals = await realmArms(x.cand);
    } else if (id === 'boardAllocation') {
      // whole boards from the solver instead of the one-node neighbours (simulation.md §Board reallocation)
      const p = await boardProposals(x);
      vals = p.candidates.map(armOf);
      boardTiers = p.tiers.map((group) => group.map(armOf));
    } else if (id === 'boardGlyphs') {
      vals = (await proposeGlyphs({ space, objective, cand: x.cand, measure: boardMeasure(x) })).map(armOf);
    }
    return prepareArms([x, ...vals]);
  }

  // --- board proposals (boardProposals.js) ------------------------------------------------------------
  // fights per probe: enough for a stat's weight to stand clear of the noise, never more than a comparison may use
  const boardProbeN = Math.min(effort.maxN, Math.max(256, 8 * effort.n0));
  const boardMemo = new Map();
  let boardTiers = [];
  /** Fights of a probe build. One that cannot fight says nothing about its stat: it reads as the incumbent. */
  const boardMeasure = (x) => (c) => run.getSet(ekOf(armOf(c)) == null ? x : armOf(c), S1, boardProbeN);
  /** The solver's boards for incumbent `x`, once per build (a revisit costs nothing). */
  async function boardProposals(x) {
    if (!boardMemo.has(x.key)) {
      boardMemo.set(x.key, await proposeBoards({ space, objective, cand: x.cand, measure: boardMeasure(x) }));
    }
    return boardMemo.get(x.key);
  }

  const twoPointArms = (x) => twoPointMoves(space, x.cand).map(armOf);

  /** A race's open arms as `search.unresolved` pairs: each from the incumbent, which when open itself is paired with the leader. */
  const openPairs = (arms, r, open) => open.map((u) => {
    const to = arms[u.i === 0 ? r.leader : u.i];
    const c = contrastOut(u.contrast);
    return { fromKey: arms[0].key, toKey: to.key, change: labelOf(arms[0], to), contrast: u.i === 0 ? flipContrast(c) : c };
  });
  /**
   * The arms of a race that accepted nothing which go on as contenders: its ties, its open arms and, unless the
   * incumbent ties the leader, the leader and the winner. race() lists neither: the incumbent is then still open
   * against the leader, or left the race behind it while the accept compare did not agree. At most two more per race.
   */
  const contendersOf = (arms, r, open, W) => [
    ...(!W && !r.cut && r.winner !== 0 && !r.ties.includes(0) ? [r.winner, r.leader] : []), ...r.ties, ...open.map((u) => u.i),
  ].map((i) => arms[i]);

  /** The arm to accept from a race, if one is significantly better than the incumbent (arms[0]). */
  async function acceptable(arms, r, visited) {
    const picks = [r.winner, r.leader].filter((v, i, a) => a.indexOf(v) === i && v !== 0);
    for (const w of picks) {
      const c = await run.compare(arms[w], arms[0], S1, effort.alpha / arms.length, { futile: true, ...cutOpts });
      if (c.stopped) timedOut = true; // also when the step is replayed from a checkpoint
      if (c.verdict !== 'better') continue;
      const W = canonArm(arms[w]);
      if (visited.has(W.key)) continue;
      await run.noteBest(W);
      return W;
    }
    return null;
  }

  /**
   * Coordinate ascent (A.7): race each block's full domain against the incumbent, accept a
   * significantly better winner, until a full pass (and the two-point talent check) accepts nothing.
   * @returns {Promise<{x: Object, contenders: Object[], unresolved: Object[]}>}
   */
  async function ascent(x0, ids) {
    let x = x0;
    const visited = new Set([x.key]);
    // a start that is already at the ceiling needs no pass around it
    if (!capped && (await atCeiling(x))) return { x, contenders: [], unresolved: [], tiers: [] };
    for (;;) {
      let accepted = false;
      const contenders = [];
      let tiers = []; // the smaller board changes around this pass's incumbent (local() keeps the best build's)
      const unresolved = [];
      const racedHere = [];
      for (const id of ids) {
        if (!enabled.has(id)) continue;
        if (over()) break;
        // a block that accepts is raced again at once, until it accepts nothing: its next move is then found
        // before the other blocks are raced around a build about to change (simulation.md §Search)
        let again;
        do {
          again = false;
          st.block = id;
          await inStep(id, async (row) => {
            const arms = await blockArms(id, x);
            if (!status.has(id)) status.set(id, 'converged');
            if (arms.length < 2) return;
            row.tried += arms.length - 1;
            const r = await run.raceArms(arms, S1, cutOpts);
            raced = true;
            if (r.cut) timedOut = true;
            st.eliminated += r.eliminated;
            const open = r.cut ? [] : r.unresolved; // a cut race's open arms are unexplored (see exhaustive)
            racedHere.push({ id, unresolved: open.length > 0 });
            unresolved.push(...openPairs(arms, r, open));
            const W = await acceptable(arms, r, visited);
            // boards that tie the leader are near-copies of it (one or two nodes apart), not other ideas: they
            // would only fill the result, so the board step keeps its tiers instead (below)
            if (id !== 'boardAllocation' && id !== 'boardGlyphs') contenders.push(...contendersOf(arms, r, open, W));
            // the smaller board changes stay candidates for rows of their own, next to the full one: per tier the
            // board that scored best on the fights the race already drew
            if (id === 'boardAllocation') {
              const picks = [];
              for (const group of boardTiers) {
                let best = null;
                for (const a of group) {
                  if (!simulable(a)) continue;
                  const s = objective.score(await run.getSet(a, S1, effort.n0));
                  if (!best || s > best.s) best = { a, s };
                }
                if (best && best.a.key !== W?.key) picks.push(best.a);
              }
              tiers = picks;
            }
            if (W) {
              x = W;
              visited.add(x.key);
              accepted = true;
              again = effort.rerace;
              row.improved = true;
              await atCeiling(x);
            }
          });
        } while (again && !over() && !timedOut);
      }
      if (!accepted && !over() && ids.includes('talents') && enabled.has('talents')) {
        st.block = 'talents';
        await inStep('talents', async (row) => {
          const arms = prepareArms([x, ...twoPointArms(x)]);
          if (arms.length > 1) {
            row.tried += arms.length - 1;
            const r = await run.raceArms(arms, S1, cutOpts);
            if (r.cut) timedOut = true;
            st.eliminated += r.eliminated;
            const open = r.cut ? [] : r.unresolved;
            unresolved.push(...openPairs(arms, r, open));
            if (open.length) racedHere.push({ id: 'talents', unresolved: true });
            const W = await acceptable(arms, r, visited);
            contenders.push(...contendersOf(arms, r, open, W));
            if (W) {
              x = W;
              visited.add(x.key);
              accepted = true;
              row.improved = true;
              await atCeiling(x);
            }
          }
        });
      }
      // at the ceiling the pass's ties and open arms no longer matter: only the incumbent goes on
      if (capped) return { x, contenders: [], unresolved: [], tiers: [] };
      if (!accepted || timedOut) {
        for (const r of racedHere) if (r.unresolved) status.set(r.id, 'unresolved');
        return { x, contenders, unresolved, tiers };
      }
    }
  }

  /** Talent points spent one at a time on the best ordering heuristic (a start only, I7). */
  function talentFill(cand, pick) {
    const talents = blockById.get('talents');
    let c = space.legalise({ ...cand, talentAllocation: {} });
    for (;;) {
      const spent = pointsSpent(c.talentAllocation ?? {});
      const plus = talents.domain(c).filter((v) => pointsSpent(v.talentAllocation ?? space.character.talentSets?.[v.talentSet]?.allocation ?? {}) === spent + 1);
      if (!plus.length) return c;
      c = pick(plus);
    }
  }

  const screenOf = (c) => {
    try {
      return objective.screen(space.fighterOf(c).stats);
    } catch {
      return -Infinity;
    }
  };

  /** Every gem and seal socket filled, one stat at a time, by `pick` (a start only: the ascent races the rest). */
  function forgeFill(cand, pick) {
    let c = cand;
    for (let left = space.emptyForgeSockets(c); left > 0;) {
      const plus = blockById.get('forge').domain(c).filter((v) => space.emptyForgeSockets(v) < left);
      if (!plus.length) return c;
      c = pick(plus);
      left = space.emptyForgeSockets(c);
    }
    return c;
  }

  const bestScreened = (list) => {
    const scores = list.map(screenOf);
    return list[scores.indexOf(Math.max(...scores))];
  };

  function greedyStart() {
    const from = forgeLocal ? forgeFill(B.cand, bestScreened) : B.cand;
    return talentsLocal ? greedyTalents(from) : from;
  }

  function greedyTalents(from) {
    return talentFill(from, (plus) => {
      let best = plus[0];
      let bestV = -Infinity;
      for (const v of plus) {
        const s = screenOf(v);
        if (s > bestV) {
          bestV = s;
          best = v;
        }
      }
      return best;
    });
  }

  function randomStart(k) {
    const rng = mulberry32(hashSeed('start', seeds.search, k));
    let c = B.cand;
    for (const id of BLOCKS) {
      if (!enabled.has(id)) continue;
      if (id === 'talents') {
        c = talentFill(c, (plus) => plus[Math.floor(rng() * plus.length)]);
        continue;
      }
      // the board is solved, not walked: a random one-node change would only be a worse place to solve from
      if (id === 'boardAllocation' || id === 'boardGlyphs') continue;
      if (id === 'forge') {
        c = forgeFill(c, (plus) => plus[Math.floor(rng() * plus.length)]);
        continue;
      }
      const d = blockById.get(id).domain(c);
      const i = Math.floor(rng() * (d.length + 1));
      if (i < d.length) c = d[i];
    }
    return c;
  }

  /**
   * Of starts a cut left waiting, the best of each realm and talent set that scores above the current build, all on
   * search fights already asked for: no new fight, and at most one Minimise per realm and talent set pair.
   */
  async function improvedStarts(list) {
    const scoreOf = async (a) => {
      const n = run.askedN(a, S1);
      return n > 0 ? objective.score(await run.getSet(a, S1, n)) : -Infinity;
    };
    const floor = await scoreOf(B);
    const best = new Map();
    for (const a of list) {
      const s = await scoreOf(a);
      const k = `${space.realmOf(a.cand)}|${a.cand.talentSet}`;
      if (s > floor && !(best.get(k)?.s >= s)) best.set(k, { a, s });
    }
    return [...best.values()].map((b) => b.a);
  }

  async function local() {
    st.block = null;
    const starts = [B];
    if (enabled.has('spec')) for (const v of blockById.get('spec').domain(B.cand)) starts.push(await innerBest(v, SPEC_INNER));
    if (enabled.has('realm')) starts.push(...await realmArms(B.cand));
    const innerEnd = starts.length; // the starts so far, past the current build, come from an inner ascent
    if (enabled.has('equipmentSet')) for (const v of blockById.get('equipmentSet').domain(B.cand)) starts.push(armOf(v));
    if (talentsLocal || forgeLocal) starts.push(armOf(greedyStart()));
    for (const c of prep.warmStarts ?? []) starts.push(armOf(c));
    for (let k = 0; k < effort.randomStarts - (prep.warmStarts?.length ?? 0); k++) starts.push(armOf(randomStart(k)));
    const distinct = [];
    const improved = new Set();
    starts.forEach((s, i) => {
      const a = simulable(s) ? canonArm(s) : null;
      if (!a || !simulable(a)) return;
      if (i > 0 && i < innerEnd) improved.add(a.key);
      if (!distinct.some((d) => d.key === a.key)) distinct.push(a);
    });
    const optima = [];
    const contenders = [];
    // the smaller board changes become rows only around the start that ended best on the search fights:
    // kept for every start they would fill the result with near-copies of one idea
    let top = null;
    const waiting = new Set(distinct);
    for (const s of distinct) {
      if (optima.length && over()) break;
      waiting.delete(s);
      const r = await ascent(s, BLOCKS);
      optima.push(r.x);
      realmPool.push(r.x);
      const score = simulable(r.x) ? objective.score(await run.getSet(r.x, S1, effort.n0)) : -Infinity;
      if (!top || score > top.score) top = { score, tiers: r.tiers };
      await run.noteBest(r.x);
      contenders.push(...r.contenders);
      unresolvedOut.push(...r.unresolved);
      st.provisional = optima.map((a) => ({ key: a.key, candidate: a.cand, provisional: true }));
      run.progress();
    }
    if (top && !capped) contenders.push(...top.tiers);
    // an inner ascent (a spec or mount value) can reach the ceiling without the outer one accepting it
    if (capped && !optima.some((a) => a.key === capped.key)) {
      optima.push(capped);
      await run.noteBest(capped);
    }
    // a cut before a start's own ascent must not lose what its inner ascent found (simulation.md §Time budget)
    if (timedOut && !capped) {
      for (const a of await improvedStarts([...waiting].filter((s) => improved.has(s.key)))) {
        optima.push(a);
        await run.noteBest(a);
      }
    }
    return { strategy: 'local', starts: distinct.length, optima, contenders };
  }

  let out = null;
  if (!talentsLocal && !stonesLocal && !relicsLocal && !forgeLocal && !realmLocal && jointSize <= EXHAUSTIVE_MAX) {
    const cands = enumerate();
    if (cands) out = await exhaustive(cands);
  }
  if (!out) out = await local();
  // why the search ended before it converged, if it did; the same word is the cut blocks' status and step reason
  const cutBy = capped ? 'ceiling' : timedOut ? (stoppedBy === 'user' ? 'user' : 'time') : null;
  const cutReason = { ceiling: 'ceiling', user: 'stopped', time: 'time-limit' }[cutBy];
  // a block never reached has nothing to show but its reason
  for (const row of st.steps) if (row.state === 'queued') Object.assign(row, { state: 'skipped', reason: cutReason ?? 'nothing-to-try' });
  run.progress(true);
  const blocks = BLOCKS.map((id) => ({
    id,
    enabled: enabled.has(id),
    domain: enabled.has(id) ? sizes[id] ?? 1 : 1,
    ...(enabled.has(id) && (id === 'mount' || DOMINANCE_BLOCKS.includes(id)) ? { pruned: space.pruned(id, B.cand) } : {}),
    // a block the search was cut in is not known to have converged
    status: !enabled.has(id) ? 'disabled' : cutBy && status.get(id) === 'converged' ? cutReason : status.get(id) ?? 'not-reached',
  }));
  // fights the realm's builds are picked on: more than a first look, so luck does not choose
  const realmN = Math.min(effort.maxN, 8 * effort.n0);
  /** The build that did best on the same search fights in each realm, when both were tried. */
  async function bestPerRealm() {
    if (!enabled.has('realm')) return null;
    const best = {};
    const pool = [...new Map(realmPool.map((a) => [a.key, a])).values()].filter(simulable);
    if (new Set(pool.map((a) => space.realmOf(a.cand))).size < 2) return null;
    for (const a of pool) {
      const score = objective.score(await run.getSet(a, S1, realmN));
      const realm = space.realmOf(a.cand);
      if (!best[realm] || score > best[realm].score) best[realm] = { a, score };
    }
    return { base: best.base.a, oblivion: best.oblivion.a };
  }
  const realms = await bestPerRealm();
  const optimaKeys = new Set(out.optima.map((a) => a.key));
  return {
    ...out,
    stopped: cutBy ?? 'converged',
    capped: capped ? { key: capped.key, n: cappedN } : null,
    jointSize: out.strategy === 'exhaustive' || jointSize <= Number.MAX_SAFE_INTEGER ? jointSize : null,
    blocks,
    realms,
    optimaCount: optimaKeys.size,
    unresolved: [...new Map(unresolvedOut.map((u) => [`${u.fromKey}|${u.toKey}`, u])).values()],
    canonArm,
  };
}

// ---------------------------------------------------------------------------------------------
// rows

function auxOf(prep, est, set, baseSet) {
  const aux = { ...est.aux };
  if (aux.winRate) aux.winRate = estimateOut(aux.winRate);
  if (isWinRateKind(prep.objective.kind)) {
    aux.winRate = estimateOut(est.value);
    if (prep.objective.target != null) aux.meetsTarget = meetsTarget(est.value, prep.objective.target, prep.effort.delta);
    aux.margin = estimateOut(aux.margin);
  }
  if (aux.matchups) {
    aux.matchups = aux.matchups.map((m, j) => {
      let vs = null;
      if (set && baseSet) {
        const lane = (s) => setOf([s.main[j]], {});
          const obj = prep.objective.matchupContrast ? { ...prep.objective, contrast: (x, y, o) => prep.objective.matchupContrast(j, x, y, o) } : prep.objective;
          vs = contrastOut(contrastSets(obj, lane(set), lane(baseSet), { alpha: ALPHA, delta: prep.effort.delta, deltaKind: prep.effort.deltaKind }));
      }
      return { ...m, value: estimateOut(m.value), vsBaseline: vs };
    });
  }
  if (prep.target.opponents) {
    const d = prep.target.opponents.filter((o) => o.fighter.defaulted?.length).map((o) => ({ opponentId: o.id, keys: [...o.fighter.defaulted] }));
    if (d.length) aux.defaulted = d;
  }
  for (const k of ['meanMs', 'timeoutShare']) if (k in aux) aux[k] = Number.isFinite(aux[k]) ? aux[k] : null;
  return aux;
}

function descriptionOf(space, cand) {
  const args = space.describeArgs(cand);
  return {
    lines: describeBuild(...args).map((l) => ({ label: l.label, value: l.value, ...(l.inactive ? { inactive: l.inactive } : {}) })),
    board: describeBoard(...args),
  };
}

function nextLook(n, need) {
  let t = Math.max(2 * n, 1);
  while (need && t < need) t *= 2;
  return t;
}

/**
 * The gear realm verdict (simulation.md §Gear realm): the best build found with Oblivion gear against the best with
 * base gear, on fresh fights. Its own comparison at the run's alpha, outside the rows' family.
 */
async function compareRealms(prep, run, { base, oblivion }, stage) {
  const c = await run.compare(oblivion, base, stage, prep.effort.alpha);
  const side = async (a) => ({ key: a.key, value: estimateOut({ ...prep.objective.estimate(await run.getSet(a, stage, c.n), { alpha: ALPHA }).value, seed: stage.seed }) });
  return { current: prep.realm, base: await side(base), oblivion: await side(oblivion), contrast: contrastOut(c) };
}

/** A provisional row: what a cancelled run (or live progress) can show without more fights. */
async function provisionalRow(prep, run, arm, B, stages) {
  const { space, objective } = prep;
  let set = null;
  for (const s of stages) {
    set = await run.heldSet(arm, s);
    if (set) break;
  }
  const value = set ? estimateOut({ ...objective.estimate(set, { alpha: ALPHA }).value, seed: null }) : { est: null, lo: null, hi: null, n: 0, seed: null, level: 0.95, alphaAdj: ALPHA, method: null };
  const changes = arm.key === B.key ? [] : changesOf(space, B.cand, arm.cand).map((c) => ({ ...c, own: null, needed: null, keptBecause: null }));
  return {
    rank: 0, tieGroup: null, isBaseline: arm.key === B.key, provisional: true, key: arm.key, engineKey: run.ekOf(arm),
    candidate: arm.cand, value, aux: {}, vsBaseline: null, changes, power: space.powerOf(arm.cand), remainder: null,
    writes: arm.key === B.key ? [] : writesOf(space, B.cand, arm.cand, changes), runMore: null, ...descriptionOf(space, arm.cand),
  };
}

/** Rows that hold I1-I3 (result.js rowViolations); strict throws on the first violation, else it is withheld with a warning. */
function withholdViolations(space, B, rows, { strict, warnings, decided }) {
  const kept = [];
  for (const r of rows) {
    const v = rowViolations(space, B.cand, r, { decided: decided(r) });
    if (v.length && strict) throw new Error(`Optimiser invariant violated on row ${r.key}: ${v.join('; ')}`);
    if (v.length) warnings.push({ code: 'invariant', severity: 'warn', message: `A build was left out: ${v.join('; ')}` });
    else kept.push(r);
  }
  return kept;
}

/**
 * Whether two adjacent `better` rows are resolved apart (groupTies): one fixed-n contrast on the stage
 * and n `pick(a, b)` returns ({stage, n}).
 */
function apartOn(prep, run, pick) {
  const { objective, effort } = prep;
  return async (a, b, alpha) => {
    const { stage, n } = pick(a, b);
    const x = await run.getSet(run.armOf(a.candidate), stage, n);
    const y = await run.getSet(run.armOf(b.candidate), stage, n);
    return contrastSets(objective, x, y, { alpha, delta: effort.delta, deltaKind: effort.deltaKind, seed: stage.seed }).significant;
  };
}

const strictDefault = () => {
  try {
    return import.meta.env?.MODE === 'test' || import.meta.env?.DEV === true;
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------------------------------------
// the task

/**
 * Optimise one preset (A.7-A.10). Request: {character, presetId?, realm?, target?, objective?, space?,
 * effort?, seed?, resumeFrom?, jobId?}. Returns an OptimiserResult (simulation.md §Result); a request
 * that cannot run throws, a baseline that breaks a game rule returns status 'failed'.
 * @param {Object} request
 * @param {{signal?: AbortSignal, onProgress?: Function, onCheckpoint?: Function, strict?: boolean}} [hooks]
 */
export async function optimize(request, hooks = {}) {
  if (request?.objective?.kind === 'push') throw new Error("optimize: a Push request runs through search/push.js 'push'");
  const prep = prepare(request);
  const { space, objective, effort, seeds, target, warnings } = prep;
  const strict = hooks.strict ?? strictDefault();
  const echo = { request: prep.requestEcho, target: targetOut(target), objective: objectiveOut(objective) };
  const t0 = Date.now();

  const legal = legalityOf(space.character, space.presetId, space.start);
  if (!legal.ok) return failedResult({ ...echo, warnings, baselineViolations: legal.violations });
  if (!space.admissible(space.start)) {
    const detail = powerFloorText(space.powerOf(space.start), space.powerFloor);
    return failedResult({ ...echo, warnings, error: detail, baselineViolations: [{ gate: 'powerFloor', field: 'powerFloor', detail }] });
  }

  const cp = request.resumeFrom;
  const resumable = cp?.schema === CHECKPOINT_SCHEMA && cp.requestKey === prep.requestKey && cp.characterKey === prep.characterKey && Array.isArray(cp.log);
  if (cp && !resumable) warnings.push({ code: 'checkpoint-ignored', severity: 'info', message: 'The saved progress belongs to a different run or character, so the run started over.' });
  const jobId = request.jobId ?? `opt-${prep.requestKey.split(':')[1] ?? 'job'}`;
  // A Push rung's run shares the Push's log (hooks.debugLog) and leaves the result to the Push.
  const log = hooks.debugLog ?? createDebugLog(request.debug);
  const run = createRun(prep, { ...hooks, debugLog: log, jobId, replay: resumable ? cp.log : null });
  const { st, armOf } = run;
  const B = armOf(space.start);
  if (run.ekOf(B) == null) {
    return failedResult({ ...echo, warnings, error: 'The current preset cannot be simulated: an engine input is missing or not a number.' });
  }
  const restoreLogCtx = log?.useContext(run.logCtx);
  const withLog = (res) => {
    restoreLogCtx?.();
    if (!log) return res;
    log.flush(res.aborted ? 'cancelled' : 'unclaimed');
    return hooks.debugLog ? res : { ...res, debug: log.finish(debugHeader(prep, echo, jobId)) };
  };
  const S1 = { id: 'search', seed: seeds.search };
  const S2 = { id: 'minimise', seed: seeds.minimise };
  const S3 = { id: 'confirm', seed: seeds.confirm };
  const onCheckpoint = hooks.onCheckpoint ?? (() => {});

  let searchOut = null;
  let finals = [];
  let rowsDraft = [];
  try {
    // screen: the baseline's first look (the space and its legality are checked above)
    run.setPhase('screen');
    await run.getSet(B, S1, effort.n0);
    await run.noteBest(B);
    // win rate: a baseline that already meets the target needs no change (the check is on S3, whose
    // baseline fights confirm reuses; the baseline is fixed, so no selection rides on it)
    const goal = isWinRateKind(objective.kind) ? await run.goalCheck(B, S3) : null;
    if (goal?.meets) return withLog(alreadyResult(prep, run, B, goal, await run.getSet(B, S3, goal.n), echo, S3, t0));

    run.setPhase('search');
    searchOut = await searchPhase(prep, run);
    if (searchOut.stopped === 'time') warnings.push({ code: 'time-limit', severity: 'info', message: `The search stopped at the time limit after ${formatFlat(st.evaluated.size)} builds, before it finished. A longer limit may find a better build. Every result shown is still checked on its own fights.` });
    else if (searchOut.stopped === 'user') warnings.push({ code: 'stopped-early', severity: 'info', message: `You stopped the search early after ${formatFlat(st.evaluated.size)} builds. Letting it finish may find a better build. Every result shown is still checked on its own fights.` });
    else if (searchOut.stopped === 'ceiling') {
      const won = `${objective.kind === 'survival' ? 'survived' : 'won'} all ${formatFlat(searchOut.capped.n)} of its search fights`;
      warnings.push({
        code: 'ceiling-reached', severity: 'info',
        message: searchOut.capped.key === B.key
          ? `The current build ${won}, so the search stopped: no build can do better.`
          : `The search stopped early after ${formatFlat(st.evaluated.size)} builds: it found a build that ${won}, and no build can do better. Every result shown is still checked on its own fights.`,
      });
    }
    // every optimum, then the contenders that did best on their search fights, up to effort.maxFinalists in all
    // (simulation.md §Search, Finalists): the tail of a long tie list is near-copies that each cost a full Minimise
    const fmap = new Map();
    const take = (a) => {
      if (!a || a.key === B.key) return null;
      const F = searchOut.canonArm(a);
      if (F.key === B.key || fmap.has(F.key)) return null;
      fmap.set(F.key, F);
      return F;
    };
    for (const a of searchOut.optima) take(a);
    const close = new Map();
    for (const a of searchOut.contenders) {
      if (!a || a.key === B.key) continue;
      const F = searchOut.canonArm(a);
      if (F.key === B.key || fmap.has(F.key) || close.has(F.key)) continue;
      const n = run.askedN(a, S1);
      const set = n > 0 ? await run.getSet(a, S1, n) : null;
      const est = set ? objective.estimate(set, { alpha: ALPHA }).value.est : null;
      close.set(F.key, { a, score: !Number.isFinite(est) ? -Infinity : objective.higherIsBetter === false ? -est : est });
    }
    for (const { a } of [...close.values()].sort((p, q) => (q.score > p.score) - (q.score < p.score))) {
      if (fmap.size >= effort.maxFinalists) break;
      take(a);
    }
    finals = [...fmap.values()];
    st.provisional = null;
    onCheckpoint(run.checkpoint({ finalists: finals.map((a) => a.key) }));

    // minimise (S2)
    run.setPhase('minimise');
    const ctx2 = { space, B, armOf, objective, fill: true, compare: (X, Y, a) => run.compare(X, Y, S2, a), prefetch: (arms) => run.prefetch(arms, S2, effort.n0) };
    const minimised = new Map();
    for (const F of finals) {
      const m = await minimise(ctx2, F, { alpha: effort.alpha, alphaFinal: effort.alpha / finals.length, batch: effort.batchDrop });
      for (const d of m.dropped) {
        if (d.contrast.identical) st.merged.sampleIdentical++;
        if (d.contrast.verdict === 'unresolved') {
          warnings.push({ code: 'change-dropped-unresolved', severity: 'info', message: `${d.change.label} (${d.change.from} to ${d.change.to}) was removed: too close to call after ${d.contrast.n} fights.` });
        }
      }
      if (m.arm.key !== B.key && !minimised.has(m.arm.key)) minimised.set(m.arm.key, { arm: m.arm, decided: m.decided, free: new Set(m.free) });
    }
    rowsDraft = [...minimised.values()];
    onCheckpoint(run.checkpoint({ finalists: finals.map((a) => a.key), minimised: Object.fromEntries(rowsDraft.map((r) => [r.arm.key, Object.keys(r.decided)])) }));

    // confirm (S3): every row against the baseline, Holm across rows
    run.setPhase('confirm');
    await run.prefetch([B, ...rowsDraft.map((r) => r.arm)], S3, effort.n0);
    const vs = await holmSequential(rowsDraft, effort.alpha, (r, a) => run.compare(r.arm, B, S3, a));
    rowsDraft.forEach((r, i) => { r.vs = vs[i]; });
    const realms = searchOut.realms ? await compareRealms(prep, run, searchOut.realms, S3) : null;

    // attribute (S3, at each row's own n)
    run.setPhase('attribute');
    const ctx3 = {
      space, B, armOf, objective,
      contrastAt: (X, Y, n, a) => run.contrastAt(X, Y, S3, n, a),
      getSet: (a, n) => run.getSet(a, S3, n),
      prefetch: (arms, n) => run.prefetch(arms, S3, n),
    };
    for (const r of rowsDraft) {
      if (r.vs.verdict === 'worse') continue;
      r.attr = await attribute(ctx3, r.arm, r.vs.n, { alpha: effort.alpha, seed: S3.seed, free: r.free });
    }

    // assemble
    const nBase = Math.max(effort.n0, ...rowsDraft.map((r) => r.vs.n));
    const baseSet = await run.getSet(B, S3, nBase);
    const shown = rowsDraft.filter((r) => r.vs.verdict !== 'worse');
    const rows = [];
    for (const r of shown) {
      const set = await run.getSet(r.arm, S3, r.vs.n);
      const est = objective.estimate(set, { alpha: ALPHA });
      const changes = r.attr.changes.map((c) => ({ ...freeMark(c, r.free), own: contrastOut(c.own), needed: contrastOut(c.needed) }));
      rows.push({
        rank: 0, tieGroup: null, isBaseline: false, provisional: false, key: r.arm.key, engineKey: run.ekOf(r.arm), candidate: r.arm.cand,
        value: estimateOut({ ...est.value, seed: S3.seed }), aux: auxOf(prep, est, set, await run.getSet(B, S3, r.vs.n)),
        vsBaseline: contrastOut(r.vs), changes, power: space.powerOf(r.arm.cand),
        remainder: r.attr.remainder, writes: writesOf(space, B.cand, r.arm.cand, changes),
        runMore: r.vs.verdict === 'unresolved' ? { targetN: nextLook(r.vs.n, r.vs.nNeeded), reason: 'unresolved' } : null,
        ...descriptionOf(space, r.arm.cand),
        _score: objective.score(set),
        _primary: objective.primary ? objective.primary(set) : 0,
        _decided: r.decided,
        _sig: `${r.vs.n}|${hashSeed(...set.main.map((l) => l.join(',')))}`,
        _dist: r.arm.dist - changes.filter((c) => c.free).length,
      });
    }
    // builds equal in effect on this target (bit-identical outcomes, A.5 b): the nearest one stays
    const equal = nearestOfEqual(rows);
    st.merged.sampleIdentical += equal.merged;
    // one row per board tier and kind of change (simulation.md §Board reallocation, Rows)
    const ideas = collapseBoardRows(equal.rows, (r) => boardTierOf(space, r.candidate));
    if (ideas.merged) warnings.push({ code: 'board-rows-collapsed', severity: 'info', message: `${formatFlat(ideas.merged)} more ${ideas.merged === 1 ? 'build was' : 'builds were'} left out: the same changes with a board a few nodes different. The best of each is shown.` });
    const kept = withholdViolations(space, B, ideas.rows, { strict, warnings, decided: (r) => r._decided });
    const ranked = await groupTies(rankRows(kept, (r) => r._score, { primaryOf: objective.primary ? (r) => r._primary : null }), apartOn(prep, run, (a, b) => ({ stage: S3, n: Math.min(a.vsBaseline.n, b.vsBaseline.n) })));

    const baseEst = objective.estimate(baseSet, { alpha: ALPHA });
    const baseline = {
      rank: 0, tieGroup: null, isBaseline: true, provisional: false, key: B.key, engineKey: run.ekOf(B), candidate: B.cand,
      value: estimateOut({ ...baseEst.value, seed: S3.seed }), aux: auxOf(prep, baseEst, null, null), vsBaseline: null, changes: [], power: space.powerOf(B.cand),
      remainder: null, writes: [], runMore: null, ...descriptionOf(space, B.cand),
    };
    const rowsOut = ranked.map(({ _score, _primary, _decided, _sig, _dist, ...r }) => r);
    st.phaseState.attribute = 'done';
    st.phaseMs.attribute += Date.now() - st.phaseStart;
    const headline = headlineOf(rowsOut, shown.length === rowsDraft.length ? 0 : rowsDraft.length - shown.length);
    const goalOut = goal ? goalOf(objective, baseline, rowsOut, goal) : null;
    if (goalOut) headline.text = goalOut.text;
    const result = {
      schema: RESULT_SCHEMA,
      status: 'done',
      aborted: false,
      error: null,
      ...echo,
      headline,
      ...(goalOut ? { goal: goalOut } : {}),
      ...(realms ? { realms } : {}),
      baseline,
      rows: rowsOut,
      search: searchSummary(searchOut, st),
      phases: phasesOut(st),
      multiplicity: { ...MULTIPLICITY },
      warnings: dedupeWarnings(warnings, st),
      baselineViolations: [],
      checkpoint: null,
      stats: { ms: Date.now() - t0, workers: run.workers },
    };
    return withLog(result);
  } catch (e) {
    if (!isAbort(e)) {
      restoreLogCtx?.();
      throw e;
    }
    const phase = st.phase;
    st.phaseState[phase] = 'cancelled';
    st.phaseMs[phase] += Date.now() - st.phaseStart;
    onCheckpoint(run.checkpoint());
    const stagesNewest = [S3, S2, S1];
    const pool = rowsDraft.length ? rowsDraft.map((r) => r.arm) : finals.length ? finals : (searchOut?.optima ?? []);
    const prov = [];
    for (const a of pool) if (a.key !== B.key && !prov.some((p) => p.key === a.key)) prov.push(await provisionalRow(prep, run, a, B, stagesNewest));
    const baseline = await provisionalRow(prep, run, B, B, stagesNewest);
    return withLog({
      schema: RESULT_SCHEMA,
      status: 'cancelled',
      aborted: true,
      error: null,
      ...echo,
      headline: headlineOf(prov, 0),
      baseline,
      rows: prov.map((r, i) => ({ ...r, rank: i + 1 })),
      search: searchOut ? searchSummary(searchOut, st) : null,
      phases: phasesOut(st),
      multiplicity: { ...MULTIPLICITY },
      warnings: dedupeWarnings(warnings, st),
      baselineViolations: [],
      checkpoint: { jobId, phase, resumable: true },
      stats: { ms: Date.now() - t0, workers: run.workers },
    });
  }
}

/** A change that is a free fill (in `free`, its ids) carries `free: true` and keptBecause 'free'. */
const freeMark = (c, free) => (free?.has(c.id) ? { ...c, free: true, keptBecause: 'free' } : c);

/** The debug log's header line (simulation.md §Debug log): what was run, at which effort and seed. */
export function debugHeader(prep, echo, jobId) {
  return {
    run: prep.objective.kind === 'push' ? 'push' : 'optimise', jobId, character: prep.character.name ?? null, preset: prep.preset.name ?? null,
    target: echo.target.label ?? null, targetSpec: prep.target.spec, objective: prep.objective.spec, effort: prep.requestEcho.effort, seed: prep.seed,
  };
}

/** Why a baseline below the Combat Power guard cannot be optimised (also the setup's blocker text). */
export function powerFloorText(power, floor) {
  const n = (v) => formatFlat(v);
  return `The current build's Combat Power (${n(power)}) is below the floor of ${n(floor)}; lower the floor or improve the build first.`;
}

const pctText = (p) => `${Math.round(p * 1000) / 10}%`;
const countText = (n) => formatFlat(n);
const ciText = (e) => (e.lo == null || e.hi == null ? '' : ` (likely ${pctText(e.lo)}-${pctText(e.hi)})`);

/**
 * The win-rate verdict (simulation.md §Win rate): 'already' (the baseline meets the target), 'reached'
 * (a row meets it; result.js fewestReaching names the one with the fewest changes) or 'not-reached' (the best row, or the
 * baseline, and how close it comes).
 */
export function goalOf(objective, baseline, rows, check) {
  if (objective.goal === 'max') return chanceGoalOf(baseline, rows, check);
  const target = objective.target;
  const base = { winRate: baseline.aux.winRate, meetsTarget: baseline.aux.meetsTarget, check: { meets: check.meets, n: check.n, value: estimateOut(check.value) } };
  const reaching = rows.filter((r) => r.aux.meetsTarget === true);
  if (reaching.length) {
    const r = fewestReaching(reaching);
    const k = paidChanges(r).length;
    return {
      target, status: 'reached', baseline: base, bestKey: r.key,
      text: `${reaching.length} build${reaching.length === 1 ? '' : 's'} reach${reaching.length === 1 ? 'es' : ''} ${pctText(target)}. Fewest changes: ${k} change${k === 1 ? '' : 's'}, win rate ${pctText(r.aux.winRate.est)}${ciText(r.aux.winRate)}.`,
    };
  }
  const best = rows[0] ?? baseline;
  const w = best.aux.winRate;
  return {
    target, status: 'not-reached', baseline: base, bestKey: best.key,
    text: `No build was shown to reach ${pctText(target)}. ${best.isBaseline ? 'The current build' : 'The best build'} wins ${pctText(w.est)}${ciText(w)}.`,
  };
}

/**
 * The highest-chance verdict (simulation.md §Win rate): 'best' names the build with the best clear chance
 * (the first row shown better than the current build on the win rate, else the current build; a row
 * better only on progress never heads it); 'no-wins' when no build
 * won a single fight, with how far the build that gets furthest goes (its mean progress score, the share
 * of the step's HP removed). 'already' is alreadyResult's.
 */
function chanceGoalOf(baseline, rows, check) {
  const base = { winRate: baseline.aux.winRate, check: { meets: check.meets, n: check.n, value: estimateOut(check.value) } };
  const better = rows.filter((r) => r.vsBaseline?.verdict === 'better');
  const noWins = [baseline, ...rows].every((r) => r.aux.winRate.est === 0);
  const best = (noWins ? better[0] : better.find((r) => r.vsBaseline.basis === 'win-rate')) ?? baseline;
  const k = paidChanges(best).length;
  const who = best.isBaseline ? 'the current build' : `${k} change${k === 1 ? '' : 's'}`;
  const w = best.aux.winRate;
  if (noWins) {
    const n = Math.max(baseline.aux.winRate.n, ...rows.map((r) => r.aux.winRate.n));
    return {
      mode: 'max', target: null, status: 'no-wins', baseline: base, bestKey: best.key, progress: best.aux.margin,
      text: `No build won any of ${countText(n)} fights; the build that gets furthest (${who}) removes ${pctText(best.aux.margin.est)} of the step's HP.`,
    };
  }
  return {
    mode: 'max', target: null, status: 'best', baseline: base, bestKey: best.key,
    text: best.isBaseline
      ? `No change was shown to raise the chance to win. The current build wins ${pctText(w.est)}${ciText(w)}.`
      : `Best chance to win: ${pctText(w.est)}${ciText(w)} with ${who}; the current build wins ${pctText(baseline.aux.winRate.est)}.`,
  };
}

/** The result of a run whose baseline already meets the win-rate target (or clears every try): no search, no rows. */
function alreadyResult(prep, run, B, goal, set, echo, S3, t0) {
  const { space, objective, warnings } = prep;
  // the decision's own interval (alpha / looks) on the same fights: the value shown is the value tested
  const est = objective.estimate(set, { alpha: goal.value.alphaAdj });
  const value = estimateOut({ ...est.value, seed: S3.seed });
  const baseline = {
    rank: 0, tieGroup: null, isBaseline: true, provisional: false, key: B.key, engineKey: run.ekOf(B), candidate: B.cand,
    value, aux: auxOf(prep, est, null, null), vsBaseline: null, changes: [], remainder: null, writes: [], runMore: null,
    ...descriptionOf(space, B.cand),
  };
  const text = `Already clears at ${pctText(value.est)}${ciText(value)}. No change needed.`;
  const st = run.st;
  st.phaseState[st.phase] = 'done';
  st.phaseMs[st.phase] += Date.now() - st.phaseStart;
  return {
    schema: RESULT_SCHEMA,
    status: 'done',
    aborted: false,
    error: null,
    ...echo,
    headline: { better: 0, equivalent: 0, unresolved: 0, worseHidden: 0, text },
    goal: {
      ...(objective.goal === 'max' ? { mode: 'max' } : {}), target: objective.target, status: 'already',
      baseline: { winRate: value, ...(objective.goal === 'max' ? {} : { meetsTarget: true }), check: { meets: true, n: goal.n, value } }, bestKey: B.key, text,
    },
    baseline,
    rows: [],
    search: null,
    phases: phasesOut(st),
    multiplicity: { ...MULTIPLICITY },
    warnings: dedupeWarnings(warnings, st),
    baselineViolations: [],
    checkpoint: null,
    stats: { ms: Date.now() - t0, workers: run.workers },
  };
}

function dedupeWarnings(warnings, st) {
  const out = [...warnings];
  if (st.notSimulable) out.push({ code: 'arms-not-simulable', severity: 'info', message: `${st.notSimulable} build${st.notSimulable === 1 ? '' : 's'} could not be simulated (some needed data is missing) and were skipped.` });
  const seen = new Set();
  return out.filter((w) => {
    const k = `${w.code}|${w.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function phasesOut(st) {
  return PHASES.map((p) => ({
    ...p,
    state: st.phaseState[p.id] === 'current' ? 'done' : st.phaseState[p.id],
    fights: st.fights[p.id],
    ms: st.phaseMs[p.id],
  }));
}

function searchSummary(s, st) {
  const f = st.fights;
  const search = f.screen + f.search;
  const confirm = f.confirm + f.attribute;
  return {
    strategy: s.strategy,
    stopped: s.stopped,
    jointSize: s.jointSize,
    blocks: s.blocks,
    steps: st.steps ? st.steps.map((r) => ({ ...r })) : [],
    starts: s.starts,
    optima: s.optimaCount,
    evaluated: st.evaluated.size,
    merged: { ...st.merged },
    belowFloor: st.belowFloor.size,
    fights: { search, minimise: f.minimise, confirm, total: search + f.minimise + confirm },
    unresolved: s.unresolved,
  };
}

// ---------------------------------------------------------------------------------------------
// Run more (A.9 requests)

/**
 * Re-measure rows of a finished result, their changes and the baseline at a fixed `targetN` on a
 * fresh seed (S4k). Request: {character, result, rowKeys?, targetN, seed?, round?}. Returns the
 * result with those rows (and the baseline) updated, the rows re-checked (I1, I2), re-ranked and
 * re-grouped, rows now `worse` hidden, and `more: {round, targetN, seed, rowKeys}`.
 */
export async function optimizeMore(request, hooks = {}) {
  const { character, result } = request ?? {};
  if (!result || result.schema !== RESULT_SCHEMA || result.status !== 'done') throw new Error('optimizeMore: needs a finished optimiser result');
  const r = result.request;
  const prep = prepare({ character, partner: request.partner, presetId: r.presetId, realm: r.realm, target: r.target, objective: r.objective, space: r.space, powerFloor: r.powerFloor, relicBudget: r.relicBudget, boardIchorBudget: r.boardIchorBudget, forgeLimit: r.forgeLimit, effort: r.effort, seed: r.seed });
  if (prep.characterKey !== r.characterKey) throw new Error('optimizeMore: the character has changed since this run; run the optimiser again');
  if ((prep.target.partner?.key ?? null) !== (r.partnerKey ?? null)) throw new Error('optimizeMore: the Celestial partner has changed since this run; run the optimiser again');
  const targetN = Number.isInteger(request.targetN) && request.targetN >= 2 ? request.targetN : null;
  if (!targetN) throw new Error('optimizeMore: targetN must be an integer >= 2');
  const round = Number.isInteger(request.round) && request.round >= 1 ? request.round : (result.more?.round ?? 0) + 1;
  const S3 = { id: 'confirm', seed: prep.seeds.confirm };
  const S4 = { id: `more${round}`, seed: moreSeed(prep.seed, prep.target.key, round) };
  const { space, objective, effort } = prep;
  const strict = hooks.strict ?? strictDefault();
  const run = createRun(prep, { ...hooks, jobId: request.jobId ?? null, replay: null });
  const { armOf } = run;
  const B = armOf(space.start);
  const wanted = new Set(Array.isArray(request.rowKeys) ? request.rowKeys : result.rows.map((x) => x.key));
  const picked = result.rows.filter((x) => wanted.has(x.key));
  try {
    run.setPhase('confirm');
    const arms = picked.map((x) => armOf(x.candidate));
    await run.prefetch([B, ...arms], S4, targetN);
    const vs = await holmFixed(arms.map((a) => [a, B]), effort.alpha, (X, Y, n, a) => run.contrastAt(X, Y, S4, n, a), targetN);
    run.setPhase('attribute');
    const ctx = {
      space, B, armOf, objective,
      contrastAt: (X, Y, n, a) => run.contrastAt(X, Y, S4, n, a),
      getSet: (a, n) => run.getSet(a, S4, n),
      prefetch: (list, n) => run.prefetch(list, S4, n),
    };
    const baseSet = await run.getSet(B, S4, targetN);
    const updated = new Map();
    const freeOf = new Map(picked.map((x) => [x.key, new Set(x.changes.filter((c) => c.free).map((c) => c.id))]));
    for (let i = 0; i < arms.length; i++) {
      const set = await run.getSet(arms[i], S4, targetN);
      const est = objective.estimate(set, { alpha: ALPHA });
      const attr = await attribute(ctx, arms[i], targetN, { alpha: effort.alpha, seed: S4.seed, free: freeOf.get(picked[i].key) });
      const changes = attr.changes.map((c) => ({ ...freeMark(c, freeOf.get(picked[i].key)), own: contrastOut(c.own), needed: contrastOut(c.needed) }));
      updated.set(arms[i].key, {
        value: estimateOut({ ...est.value, seed: S4.seed }), aux: auxOf(prep, est, set, baseSet), vsBaseline: contrastOut(vs[i]),
        changes, remainder: attr.remainder,
        runMore: vs[i].verdict === 'unresolved' ? { targetN: nextLook(targetN, vs[i].nNeeded), reason: 'unresolved' } : null,
      });
    }
    const baseEst = objective.estimate(baseSet, { alpha: ALPHA });
    // Re-rank on each row's latest data, the fights its shown value comes from: the seed is in the value, n in the
    // contrast. Adjacent rows are resolved apart on the stage they share, else on S3 at the smaller of their
    // confirm n, which a re-measured row keeps as `confirmN`.
    const confirmNOf = (x) => x.confirmN ?? x.vsBaseline.n;
    const stageOf = (x) => [S3, S4].find((s) => s.seed === x.value.seed) ?? { id: `more@${x.value.seed}`, seed: x.value.seed };
    const merged = result.rows.map((x) => (updated.has(x.key) ? { ...x, ...updated.get(x.key), confirmN: confirmNOf(x) } : x));
    const shown = merged.filter((x) => x.vsBaseline.verdict !== 'worse');
    const warnings = [...(result.warnings ?? [])];
    const kept = withholdViolations(space, B, shown, { strict, warnings, decided: () => null });
    const scores = new Map();
    const primary = new Map();
    for (const x of kept) {
      const set = await run.getSet(armOf(x.candidate), stageOf(x), x.vsBaseline.n);
      scores.set(x.key, objective.score(set));
      if (objective.primary) primary.set(x.key, objective.primary(set));
    }
    const pick = (a, b) => (a.value.seed === b.value.seed
      ? { stage: stageOf(a), n: Math.min(a.vsBaseline.n, b.vsBaseline.n) }
      : { stage: S3, n: Math.min(confirmNOf(a), confirmNOf(b)) });
    const rows = await groupTies(rankRows(kept, (x) => scores.get(x.key), { primaryOf: objective.primary ? (x) => primary.get(x.key) : null }), apartOn(prep, run, pick));
    const baseline = { ...result.baseline, value: estimateOut({ ...baseEst.value, seed: S4.seed }), aux: auxOf(prep, baseEst, null, null) };
    const headline = headlineOf(rows, result.headline.worseHidden + merged.length - shown.length);
    const goal = result.goal ? goalOf(objective, baseline, rows, result.goal.baseline.check) : null;
    if (goal) headline.text = goal.text;
    return {
      ...result,
      baseline,
      rows,
      warnings,
      headline,
      ...(goal ? { goal } : {}),
      more: { round, targetN, seed: S4.seed, rowKeys: [...updated.keys()] },
    };
  } catch (e) {
    if (!isAbort(e)) throw e;
    return { ...result, aborted: true };
  }
}
