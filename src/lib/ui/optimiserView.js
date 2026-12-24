// ui/optimiserView.js - the optimiser page's pure view logic over an 'optimiser-result/2' result
// (docs/Reference/simulation.md §Result): signs contrasts for display, builds the one shared forest
// domain, maps phases to progress segments, prints the effort plan and turns a row's write groups into
// an Apply plan. No store, no DOM.
import { forestDomain } from './forestScale.js';
import { fmtCount, fmtScalar, fmtSigned, fmtEstimate, fmtContrast, fmtContrastCi, verdictText } from './statsFormat.js';
import { formatFlat, formatRate } from '../format.js';
import { resolveEffort } from '../search/search.js';
import { SCOPES } from '../search/patch.js';
import { fewestReaching } from '../search/result.js';

/**
 * Measured cost of the Quick level on the Warrior fixture (simulation.md §Cost: measured before the A5
 * futility stop, so upper figures); no run is time-capped.
 */
export const MEASURED_COST = Object.freeze({
  small: { space: 'only relics and pet', time: 'about 1 s' },
  full: { space: 'every part of your build', time: 'about 4 minutes' },
});

export const TARGET_KIND_LABEL = Object.freeze({
  dummy: 'Training dummy',
  chapter: 'Campaign chapter',
  dungeon: 'Dungeon',
  raid: 'Village raid',
  oblivion: 'Oblivion floor',
  worldBoss: 'World boss',
  fortressBoss: 'Fortress boss',
  custom: 'Custom mob',
  celestial: 'Celestial Trial',
  crusade: 'Crusade (solo)',
  pvp: 'PVP vs my saved opponents',
});

export const OBJECTIVE_LABEL = Object.freeze({
  dps: 'Damage per second',
  survival: 'Survival chance',
  'win-chance': 'Highest chance to win',
  'win-rate': 'Reach a win rate',
  push: 'Push (deepest step)',
  'fastest-clear': 'Fastest clear (rankings)',
  stones: 'Expected enchant stones per run',
  'hold-time': 'Hold the line (tank, no partner)',
  'pvp-winrate': 'PVP win rate',
  // retired 2026-11-26 (game 2.9.9: Arena rank no longer comes from Influence); the label stays for saved runs and goals
  'arena-reward': 'Arena Influence from wins',
});

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const neg = (v) => (finite(v) ? -v : null);

/**
 * A Contrast for display: score space (positive = better) in the objective's own unit. A time-to-kill
 * contrast is `θ(X) − θ(Y)` in ms, so a faster build has a negative raw delta; it is flipped here (kill time
 * is retired, but saved runs of it stay viewable). A TTK
 * contrast that fell back to win rate (`basis: 'winRate'`) is in a different unit from the table, so its
 * numbers move to `winRate` and the table cells stay empty.
 */
export function orientContrast(c) {
  if (!c) return null;
  if (c.basis === 'winRate') {
    return { ...c, delta: null, lo: null, hi: null, pct: null, winRate: { delta: c.delta, lo: c.lo, hi: c.hi } };
  }
  if ((c.basis === 'win-rate' || c.basis === 'margin') && c.winRate) {
    // PVE win-rate goal: the table axis is win-rate points, so show the uncapped paired difference. The verdict
    // is still the capped-rate (or margin) one, said under the row (simulation.md §Win rate).
    return { ...c, delta: c.winRate.delta, lo: c.winRate.lo, hi: c.winRate.hi, pct: null };
  }
  if (c.higherIsBetter === false) {
    return { ...c, delta: neg(c.delta), lo: neg(c.hi), hi: neg(c.lo), pct: neg(c.pct) };
  }
  return c;
}

function orientRemainder(r, higherIsBetter) {
  if (!r) return null;
  return higherIsBetter === false ? { ...r, delta: neg(r.delta), lo: neg(r.hi), hi: neg(r.lo) } : r;
}

/** A Row with every contrast oriented; provisional rows keep their null contrasts. */
export function orientRow(row, higherIsBetter = true) {
  return {
    ...row,
    vsBaseline: orientContrast(row.vsBaseline),
    changes: (row.changes ?? []).map((c) => ({ ...c, own: orientContrast(c.own), needed: orientContrast(c.needed) })),
    remainder: orientRemainder(row.remainder, higherIsBetter),
  };
}

/** A contrast that fell back to win rate, kept in win-rate points (the table's unit when every row fell back). */
const asWinRate = (c) => (c?.basis === 'winRate' ? { ...c, pct: null } : orientContrast(c));

/**
 * Why a row has no value of its own (backlog §6): a time objective has no median when the build rarely
 * wins, so say so with its win rate and the basis the verdicts used. Null when the row has a value.
 */
export function valueNoteOf(row, rows = []) {
  if (!row || finite(row.value?.est)) return null;
  const rate = row.aux?.winRate?.est;
  if (!finite(rate)) return null;
  const basis = rows.some((r) => r.vsBaseline?.basis === 'winRate') ? 'compared by win rate' : 'too few wins to time';
  return `Rarely clears: ${Math.round(rate * 100)}% win rate; ${basis}`;
}

// A DPS run reads as damage per fight: every DPS figure times the fight's seconds. The relative `pct` is unit-free and stays.
const times = (v, k) => (finite(v) ? v * k : v);
const scaleEst = (e, k) => (e ? { ...e, est: times(e.est, k), lo: times(e.lo, k), hi: times(e.hi, k) } : e);
const scaleCon = (c, k) => (c ? { ...c, delta: times(c.delta, k), lo: times(c.lo, k), hi: times(c.hi, k) } : c);
function damageRow(r, k) {
  return {
    ...r,
    value: scaleEst(r.value, k),
    vsBaseline: scaleCon(r.vsBaseline, k),
    changes: (r.changes ?? []).map((c) => ({ ...c, own: scaleCon(c.own, k), needed: scaleCon(c.needed, k) })),
    remainder: scaleCon(r.remainder, k),
  };
}

/**
 * What the results table renders: the baseline, the ranked rows, the table's single forest domain, and
 * how many non-baseline rows were withheld because they list no change (I3 would be broken, so such a
 * row is never shown as a result). A DPS run with a known fight length (`objective.window`) is shown as
 * damage per fight (unit 'damage'); `window` is then that length in seconds, else null.
 * @returns {{unit: string, higherIsBetter: boolean, baseline: Object|null, rows: Object[], withheld: number, domain: Object, window: number|null}}
 */
export function viewResult(result) {
  const hib = result?.objective?.higherIsBetter !== false;
  const all = (result?.rows ?? []).filter((r) => !r.isBaseline);
  const window = result?.objective?.unit === 'dps' && result.objective.window > 0 ? result.objective.window : null;
  const listed = all.filter((r) => (r.changes ?? []).length > 0).map((r) => (window ? damageRow(r, window) : r));
  // Every row fell back to win rate (a saved kill-time run where nothing wins often): draw the axis in
  // win-rate points, the basis the verdicts actually used, and show each build's win rate as its value.
  const winBasis = listed.length > 0 && listed.every((r) => r.vsBaseline?.basis === 'winRate');
  const unit = winBasis ? 'p' : window ? 'damage' : (result?.objective?.unit ?? 'dps');
  const winRow = (r) => ({
    ...r,
    value: r.aux?.winRate ?? r.value,
    vsBaseline: asWinRate(r.vsBaseline),
    changes: (r.changes ?? []).map((c) => ({ ...c, own: asWinRate(c.own), needed: asWinRate(c.needed) })),
    remainder: null,
  });
  const rows = listed.map((r) => (winBasis ? winRow(r) : orientRow(r, hib)));
  const rawBase = result?.baseline ? { changes: [], ...result.baseline } : null;
  const base = rawBase && window ? damageRow(rawBase, window) : rawBase;
  const valueNote = valueNoteOf(base, listed);
  const baseline = base ? { ...base, ...(winBasis && base.aux?.winRate ? { value: base.aux.winRate } : {}), ...(valueNote ? { valueNote } : {}) } : null;
  const items = [];
  for (const r of rows) {
    items.push(r.vsBaseline);
    for (const c of r.changes) items.push(c.own);
    items.push(r.remainder);
  }
  return {
    unit,
    kind: result?.objective?.kind ?? null,
    fortress: result?.target?.fortress ?? null,
    goal: result?.goal ? { status: result.goal.status, target: result.goal.target, ...(result.goal.mode === 'max' ? { mode: 'max' } : {}) } : null,
    push: result?.push ?? null,
    higherIsBetter: hib,
    baseline,
    rows,
    withheld: all.length - rows.length,
    domain: forestDomain(items),
    window,
  };
}

/**
 * A Fortress boss row's damage in the 60 s fight: raw, and what the clan is credited (the run's constant
 * multipliers, display only). `dps` is the row's mean damage per second.
 */
export function fortressDamage(fortress, dps, seconds = 60) {
  if (!fortress || !finite(dps)) return null;
  const raw = Math.round(dps * seconds);
  return { raw, effective: Math.round(raw * fortress.total) };
}

/**
 * The win-rate goal's standing of one row against its target: a chip verdict ('meets' | 'below' | 'open' for
 * a target not yet resolved, null when the row has none) and how far short it is, in points.
 */
export function targetStanding(row, target) {
  const m = row?.aux?.meetsTarget;
  if (target == null || typeof m !== 'boolean' && m !== null) return { verdict: null, gap: '' };
  const est = row.aux.winRate?.est;
  const gap = m !== true && finite(est) && est < target ? `${((target - est) * 100).toFixed(1)} points below target` : '';
  return { verdict: m === true ? 'meets' : m === false ? 'below' : 'open', gap };
}

/**
 * The win rate a goal's headline talks about: the current build's when it already clears, else the leading
 * row's (search.js goalOf: the fewest-changes row that reaches the target, else the first row, or the current build
 * when there is none; for the highest chance to
 * win, the first row shown better than the current build); null without a goal or a rate.
 */
export function goalWinRate(view) {
  if (!view?.goal) return null;
  const lead = view.goal.mode === 'max' ? view.rows.find((r) => r.vsBaseline?.verdict === 'better') : (fewestReaching(view.rows) ?? view.rows[0]);
  const row = view.goal.status === 'already' ? view.baseline : (lead ?? view.baseline);
  const rate = row?.aux?.winRate?.est;
  return finite(rate) ? rate : null;
}

/** A saved schema 1 run's entries as rows: positive-is-better deltas, no per-change effects ("not measured"). */
export function legacyRows(detail, unit) {
  const est = (e) => ({ est: e.value, lo: e.lo, hi: e.hi, n: e.n ?? 0, seed: null, level: 0.95, alphaAdj: 0.05, method: '' });
  const row = (e) => {
    const vs = e.vsBaseline;
    return {
      rank: e.rank, tieGroup: null, isBaseline: !!e.isBaseline, provisional: false, key: e.key, candidate: e.candidate,
      value: est(e), aux: {}, lines: e.lines ?? [], remainder: null, writes: [], runMore: null,
      vsBaseline: vs
        ? {
            delta: vs.delta, lo: vs.lo, hi: vs.hi, pct: unit === 'dps' ? vs.pct : null, n: e.n ?? 0, higherIsBetter: true,
            verdict: vs.significant ? (vs.delta > 0 ? 'better' : 'worse') : 'unresolved', significant: !!vs.significant, nNeeded: null,
          }
        : null,
      changes: (e.changes ?? []).map((c, i) => ({
        id: c.id ?? `legacy:${i}`, dimension: c.dimension ?? c.label, label: c.label, from: c.from, to: c.to,
        scope: c.scope ?? 'preset', owner: {}, sideEffects: [], bundle: [], own: null, needed: null, keptBecause: null,
      })),
    };
  };
  return { baseline: detail?.baseline ? row(detail.baseline) : null, rows: (detail?.results ?? []).filter((e) => !e.isBaseline).map(row) };
}

const REALM_NAME = { base: 'Base gear', oblivion: 'Oblivion gear' };

/**
 * The gear realm verdict in words (search.js compareRealms, or a saved run's `headline.realms`): which realm's gear
 * did better, by how much, and both values. '' when the run did not try both. `window`: the view's fight length
 * (viewResult), so damage reads per fight as in the results below it.
 */
export function realmText(realms, unit, window = null) {
  const c = realms?.contrast;
  if (!c || !realms.base || !realms.oblivion) return '';
  const shown = (realm) => {
    const est = realms[realm].value?.est;
    if (unit !== 'dps') return fmtScalar(unit, est);
    return window > 0 && finite(est) ? fmtScalar('damage', est * window) : fmtScalar(unit, est);
  };
  const values = (first) => {
    const second = first === 'base' ? 'oblivion' : 'base';
    const what = unit !== 'dps' ? '' : window > 0 ? ` damage in ${window} s` : ' damage per second';
    return `${REALM_NAME[first]} ${shown(first)}${what}, ${REALM_NAME[second]} ${shown(second)}`;
  };
  if (c.verdict !== 'better' && c.verdict !== 'worse') {
    const word = c.verdict === 'equivalent' ? 'about the same' : `too close to call after ${fmtCount(c.n)} fights`;
    return `Base and Oblivion gear are ${word}: ${values(realms.current === 'oblivion' ? 'oblivion' : 'base')}.`;
  }
  const won = c.verdict === 'better' ? 'oblivion' : 'base';
  // no build of either realm wins often enough to tell them apart: the comparison went by how far the fights got
  if (c.basis === 'margin') return `${REALM_NAME[won]} gets further in the fight, but neither realm's win rate is shown to be higher: ${values(won)}.`;
  const base = realms[won === 'oblivion' ? 'base' : 'oblivion'].value?.est;
  const gap = finite(c.delta) ? Math.abs(c.delta) : null;
  if (gap == null) return `${REALM_NAME[won]} is better: ${values(won)}.`;
  const gain = unit === 'dps' && base > 0 ? `${((gap / base) * 100).toFixed(1)}%` : fmtSigned(c.basis === 'winRate' ? 'p' : unit, gap).replace(/^\+/, '');
  return `${REALM_NAME[won]} is better by ${gain}: ${values(won)}.`;
}

/** The same view over a saved run: schema 2 rows as recorded, schema 1 entries adapted. */
export function viewRun(run) {
  const unit = run.headline?.unit || run.objective?.unit || 'dps';
  const hib = run.headline?.higherIsBetter !== false;
  if (!run.detail) return null;
  if (run.schema === 2) {
    const push = run.headline?.push ? { ...run.headline.push, rungs: run.detail.push?.rungs ?? [] } : null;
    return viewResult({
      objective: { unit, higherIsBetter: hib, kind: run.objective?.kind, window: run.objective?.window }, target: run.target ?? null, goal: run.headline?.goal ?? null,
      baseline: run.detail.baseline, rows: run.detail.rows, push,
    });
  }
  const { baseline, rows } = legacyRows(run.detail, unit);
  return { ...viewResult({ objective: { unit, higherIsBetter: true }, baseline, rows }), legacy: true };
}

// ---- Push ------------------------------------------------------------------------------------

/**
 * The Push ladder strip (simulation.md §Push): one cell per rung shown, from the start rung. `now`: the
 * current build clears it (confirmed); `new`: only the suggested build does (confirmed); `stop`: the
 * first rung not reached; `open`: climbed past without a confirmed claim. `push` is a result's `push`
 * block or a saved run's (headline.push plus detail.push.rungs).
 */
export function ladderStrip(push) {
  if (!push) return [];
  const now = push.baseline?.index ?? push.baseline?.deepest ?? null;
  const reached = push.reached?.index ?? push.reached?.deepest ?? null;
  const stop = push.stop?.index ?? null;
  return (push.rungs ?? []).map((r) => {
    const state = now != null && r.index <= now ? 'now'
      : reached != null && r.index <= reached ? 'new'
        : r.index === stop ? 'stop' : 'open';
    return { index: r.index, label: r.label, state };
  });
}

/** The Push block's one-line reading of where the climb stopped. */
export function pushStopText(push) {
  const s = push?.stop;
  if (!s) return '';
  const pct = (p) => formatRate(p ?? 0);
  if (s.reason === 'top') return 'The climb reached the top of the ladder.';
  if (s.reason === 'screen') return `Stopped at ${s.label}: no build one change away came close to ${pct(push.target)}, and no single change raised the win rate (best seen ${pct(s.best?.est)}). Not reached at this effort; the Win rate goal on that ${push.ladder?.unit ?? 'step'} searches further.`;
  return `Stopped at ${s.label}: no build reached ${pct(push.target)} (best ${pct(s.best?.est)}).`;
}

// ---- change labels --------------------------------------------------------------------------

/** What each change dimension (effect.js `changesOf`) is called on screen. */
export const DIMENSION_LABEL = Object.freeze({
  stones: 'Stone assignment', forge: 'Gems, seals and kits',
  relicUpgrades: 'Relic upgrades', relicPurchases: 'Relic purchases',
  boardAllocation: 'Board allocation', boardGlyphs: 'Board glyphs', awakening: 'Awakening',
  realm: 'Gear realm', equipmentSet: 'Gear set', spec: 'Talent set', talents: 'Talents', pet: 'Pet', mount: 'Mount', relics: 'Relics', sigils: 'Sigils',
  utility: 'Utility sigil', ancient: 'Ancient sigil', transcendence: 'Transcendence', conditions: 'Sigil conditions',
  minorGlyphs: 'Minor glyphs', majorGlyphs: 'Major glyphs', mythicGlyphs: 'Mythic glyphs',
});
const GLYPH_DIMENSION = /^(minor|major|mythic)Glyphs$/;
const TIER_WORD = { minor: 'Minor', major: 'Major', mythic: 'Mythic' };

const NODES_IN_FULL = 6;
/**
 * A board change that moves more nodes than fit in a sentence, as lists: {off, on, net}; null for every other change.
 * `net` is what the board's stats gain and lose; a run saved before it was kept has ''.
 */
export function boardSwap(c) {
  if (c?.dimension !== 'boardAllocation') return null;
  const list = (s, none) => (s && s !== none ? s.split('; ') : []);
  const off = list(c.from, 'No removed nodes'), on = list(c.to, 'No added nodes');
  return off.length + on.length > NODES_IN_FULL ? { off, on, net: c.net ?? '' } : null;
}

/** A change as one line: a talent change lists only the points that moved (`moved`, backlog §6). */
export const changeText = (c) => `${c.label}: ${c.toLines?.join('; ') || c.moved || `${c.from} → ${c.to}`}`;

/** A dimension key as text; never the raw key. */
export const dimensionLabel = (dimension) => DIMENSION_LABEL[dimension] ?? (/^[A-Z]/.test(dimension) ? dimension : 'Other'); // a legacy run stored the label itself

/**
 * "8 changes · Talent set, Talents, Mount, Relics, Sigils, 3 glyph sockets": each dimension once, every
 * glyph socket counted together; free fills are not changes and are named last ("· fills 1 empty socket").
 */
export function changeSummary(all = []) {
  const changes = all.filter((c) => !c.free);
  const fills = all.length - changes.length;
  const parts = [];
  let sockets = 0;
  for (const c of changes) {
    if (GLYPH_DIMENSION.test(c.dimension)) {
      if (sockets++ === 0) parts.push(null); // the socket count goes where the first socket was
      continue;
    }
    const l = dimensionLabel(c.dimension);
    if (!parts.includes(l)) parts.push(l);
  }
  const text = parts.map((p) => p ?? `${sockets} glyph socket${sockets === 1 ? '' : 's'}`).join(', ');
  const free = fills ? ` · fills ${fills} empty socket${fills === 1 ? '' : 's'}` : '';
  return `${changes.length} change${changes.length === 1 ? '' : 's'}${text ? ` · ${text}` : ''}${free}`;
}

/** The label of one change id: from the row's own changes when it lists it, else read from the id's shape. */
export function changeIdLabel(id, changes = []) {
  const own = changes.find((c) => c.id === id);
  if (own) return own.label;
  const [kind, a, tier, i] = String(id).split(':');
  if (kind === 'talents') return `Talents (${a === '1' ? 'Set B' : 'Set A'})`;
  if (kind === 'glyph') return `${TIER_WORD[tier] ?? 'Mount'} glyph socket ${Number(i) + 1}`;
  if (kind === 'condition') return 'Sigil condition';
  return DIMENSION_LABEL[kind] ?? 'Another change';
}

/**
 * "Only with: X" for a change whose own effect is exactly zero because it works only together with another
 * change (a talent allocation for the other set, minor glyphs on a newly chosen mount): the label of the
 * change whose legality bundle forces it. Null for any other change. Its effect is `needed` (Without it).
 */
export function onlyWith(change, changes = []) {
  const o = change?.own;
  if (!o || !change.needed || o.delta !== 0 || o.lo !== 0 || o.hi !== 0) return null;
  const driver = changes.find((x) => x.id !== change.id && (x.bundle ?? []).includes(change.id));
  return driver ? driver.label : 'another change';
}

/** The badge of a change kept for its interaction: what it means, never a red Downgrade. */
export const INTERACTION_LABEL = 'Helps with the other changes';

/**
 * How a change row reads (simulation.md §Result, change display). A change kept for its interaction
 * (`keptBecause: 'interaction'`, or "Only with" another change) leads with `needed`, its value in this build
 * ("Without it"), under the badge INTERACTION_LABEL, coloured up only when `needed` is better and otherwise
 * neutral; its own effect alone on the current build is secondary text. Every other change leads with `own`.
 * @returns {{kind: 'interaction'|'own', lead: Object|null, chip: {verdict: string, label?: string}|null, dep: string|null}}
 */
export function changeEffect(change, changes = []) {
  const dep = onlyWith(change, changes);
  if (change?.needed && (dep || change.keptBecause === 'interaction')) {
    const verdict = change.needed.verdict === 'better' ? 'better' : 'equivalent';
    return { kind: 'interaction', lead: { ...change.needed, verdict }, chip: { verdict, label: INTERACTION_LABEL }, dep };
  }
  return { kind: 'own', lead: change?.own ?? null, chip: change?.own ? { verdict: change.own.verdict } : null, dep: null };
}

/** The "Comes with" text: the forced companions by name, every glyph socket counted together. */
export function bundleText(bundle = [], changes = []) {
  const labels = [];
  let sockets = 0;
  for (const id of bundle) {
    if (String(id).startsWith('glyph:')) {
      if (sockets++ === 0) labels.push(null);
      continue;
    }
    const l = changeIdLabel(id, changes);
    if (!labels.includes(l)) labels.push(l);
  }
  return labels.map((l) => l ?? `${sockets} glyph socket${sockets === 1 ? '' : 's'}`).join(', ');
}

// ---- progress -------------------------------------------------------------------------------

/** RunProgress segments from a live progress report (A.10 phases) or a finished result's phases. */
export function progressSegments({ progress = null, result = null, status = 'running' } = {}) {
  if (result?.phases?.length && status !== 'running' && status !== 'queued') {
    return result.phases.map((p) => ({
      id: p.id,
      label: p.label,
      state: p.state === 'done' ? 'done' : p.state === 'cancelled' ? 'cancelled' : 'queued',
      text: p.state === 'not-run' ? 'not run' : `${fmtCount(p.fights)} fights`,
    }));
  }
  // The search reports no count of its own, but it works through the build's parts one by one: those
  // steps are its progress, so the Search bar fills as they finish.
  const steps = (progress?.searchSteps ?? []).filter((r) => r && r.state !== 'skipped');
  const stepsDone = steps.filter((r) => r.state === 'done').length;
  return (progress?.phases ?? []).map((p) => {
    const state = status === 'cancelled' && p.state === 'current' ? 'cancelled' : p.state === 'current' ? 'active' : p.state;
    if (p.id === 'search' && state === 'active' && p.total == null && steps.length > 0) {
      return { id: p.id, label: p.label, state, done: stepsDone, total: steps.length, text: `step ${Math.min(stepsDone + 1, steps.length)} of ${steps.length}` };
    }
    return { id: p.id, label: p.label, state, done: p.done, total: p.total };
  });
}

/** One line under the segments: what the search is doing right now. */
export function progressLine(progress) {
  if (!progress?.phases) return 'Starting';
  const cur = progress.phases.find((p) => p.state === 'current');
  const c = progress.counts ?? {};
  const block = progress.block ? `, ${progress.block}` : '';
  return `${cur?.label ?? 'Working'}${block}: ${fmtCount(c.evaluated ?? 0)} builds tried, ${fmtCount(c.fights ?? 0)} fights`;
}

const pct1 = (x) => `${(x * 100).toFixed(1)}%`;

/** Whether a live run can be stopped early: an optimiser run still in its search phase (Push has none). */
export const canStopEarly = (progress) => progress?.phase === 'search';

/**
 * The live best-so-far line (progress `best`, simulation.md §Progress), or '' before there is one. A
 * proportion (unit 'p') prints as itself beside the current build's; anything else as the change from the
 * current build, oriented by `higherIsBetter`.
 */
export function bestLine(progress) {
  const b = progress?.best;
  if (!b || !finite(b.est)) return '';
  if (b.unit === 'p') {
    if (b.isBaseline) return `Best so far: the current build, ${pct1(b.est)}`;
    return `Best so far: ${pct1(b.est)}${finite(b.baseEst) ? ` (current build ${pct1(b.baseEst)})` : ''}`;
  }
  if (b.isBaseline) return 'Best so far: the current build';
  if (finite(b.baseEst) && b.baseEst !== 0) {
    const gain = ((b.est - b.baseEst) / Math.abs(b.baseEst)) * (b.higherIsBetter === false ? -1 : 1);
    return `Best so far: ${pct1(Math.abs(gain))} ${gain >= 0 ? 'better' : 'worse'} than the current build`;
  }
  return `Best so far: ${formatFlat(b.est)}${b.unit ? ` ${b.unit}` : ''}`;
}

// ---- effort ---------------------------------------------------------------------------------

/** The numbers an effort level means for an objective, as printed on the Effort control. */
export function effortPlan(level, objective, target) {
  // the objectives whose deltaKind is 'relative' (objectives.js makeObjective)
  const relative = objective?.kind === 'dps' || objective?.kind === 'fastest-clear' || objective?.kind === 'hold-time';
  const e = resolveEffort(level, { deltaKind: relative ? 'relative' : 'absolute' });
  const zone = relative ? `${+(e.delta * 100).toFixed(2)}%`
    // the stones objective's absolute zone is in stones per run, not in probability points
    : objective?.kind === 'stones' ? `${+e.delta.toFixed(4)} stones` : `${+(e.delta * 100).toFixed(1)} points`;
  return { ...e, zone, relative, sub: `spots ${zone} or more` };
}

// ---- allowed to change ----------------------------------------------------------------------

/** The space toggles in the order of the four step groups (ia.md §3.3; keys are search/space.js BLOCKS). */
export const SPACE_GROUPS = Object.freeze([
  { id: 'gear', label: 'Gear', items: [['realm', 'Base or Oblivion gear'], ['equipmentSet', 'Gear set'], ['stones', 'Re-slot owned stones'], ['forge', 'Get gems, seals and kits']] },
  { id: 'talents', label: 'Talents', items: [['spec', 'Talent set'], ['talents', 'Talent points']] },
  { id: 'companions', label: 'Companions', items: [['pet', 'Pet'], ['mount', 'Mount'], ['minorGlyphs', 'Minor glyphs'], ['majorGlyphs', 'Major and mythic glyphs']] },
  { id: 'relics', label: 'Relics', items: [['relics', 'Owned relic selection'], ['relicUpgrades', 'Upgrade relics'], ['relicPurchases', 'Buy relics']] },
  { id: 'sigils', label: 'Sigils', items: [['sigils', 'Sigils'], ['utility', 'Utility sigil'], ['ancient', 'Ancient sigil'], ['conditions', 'Sigil conditions']] },
  { id: 'transcendence', label: 'Transcendence', items: [['transcendence', 'Saved board'], ['boardAllocation', 'Reallocate board'], ['boardGlyphs', 'Move board glyphs']] },
  { id: 'awakening', label: 'Awakening', items: [['awakening', 'Path and actual level']] },
]);

/** Set every toggle of one group (or all groups when `groupId` is null) to `on`. */
export function setGroup(space, groupId, on) {
  const next = { ...space };
  for (const g of SPACE_GROUPS) if (groupId == null || g.id === groupId) for (const [k] of g.items) next[k] = on;
  return next;
}

export const enabledCount = (space) => SPACE_GROUPS.reduce((n, g) => n + g.items.filter(([k]) => space[k]).length, 0);
export const toggleTotal = SPACE_GROUPS.reduce((n, g) => n + g.items.length, 0);

// ---- Apply ----------------------------------------------------------------------------------

/**
 * What an Apply writes when some write groups are excluded. `include` is the set of scopes to write;
 * the character scope holds two groups (a talent set's allocation, the sigil conditions) which the
 * candidate can drop separately by returning to "equal to saved" (null / empty).
 * @param {Object} row  a Row with `writes` and `candidate`
 * @param {Set<number>|number[]} excluded  indexes into `row.writes` the user switched off
 */
export function applyPlan(row, excluded = []) {
  const off = new Set(excluded);
  const cand = { ...row.candidate };
  if (cand.relicLevels) cand.relicLevels = { ...cand.relicLevels };
  const kept = new Set();
  row.writes.forEach((g, i) => {
    if (off.has(i)) return;
    kept.add(g.scope);
  });
  row.writes.forEach((g, i) => {
    if (!off.has(i)) return;
    if (g.scope !== 'character') return;
    // this group is only there when the board is otherwise the saved one (effect.js writesOf)
    if (g.owner?.freesNodes) delete cand.boardAllocation;
    else if (g.changeIds.some((id) => id.startsWith('talents:'))) cand.talentAllocation = null;
    else if (g.changeIds.some((id) => id.startsWith('stones:'))) delete cand.stoneAssignment;
    else if (g.changeIds.some((id) => id.startsWith('forge:'))) delete cand.forgePieces;
    else if (g.changeIds.some((id) => id.startsWith('board:'))) delete cand.boardAllocation;
    else if (g.changeIds.some((id) => id.startsWith('boardGlyphs:'))) delete cand.boardGlyphs;
    else if (g.changeIds.includes('awakening')) delete cand.awakening;
    else if (g.changeIds.includes('realm')) delete cand.realm;
    else if (g.changeIds.some((id) => id.startsWith('relicLevel:'))) {
      for (const id of g.changeIds) if (id.startsWith('relicLevel:')) delete cand.relicLevels?.[id.slice(11)];
      if (cand.relicLevels && !Object.keys(cand.relicLevels).length) delete cand.relicLevels;
    }
    else cand.sigilConditions = {};
  });
  // A character-scope group stays on when any of its groups does; the dropped one was reset above.
  // Nothing excluded: every scope, so the store checks the whole candidate's legality before writing.
  const include = off.size === 0 ? [...SCOPES] : SCOPES.filter((s) => kept.has(s));
  const presetIndex = row.writes.findIndex((g) => g.scope === 'preset');
  const purchases = (row.changes ?? []).filter((c) => c.dimension === 'relicPurchases');
  const splitPurchase = purchases.some((c) => {
    const i = row.writes.findIndex((g) => g.changeIds.includes(c.id));
    return i >= 0 && presetIndex >= 0 && off.has(i) !== off.has(presetIndex);
  });
  const boardDependency = (row.changes ?? []).some((c) => c.id === 'transcendence' || (c.id === 'ancient' && c.bundle?.some((id) => id.startsWith('board:'))));
  const boardIndex = row.writes.findIndex((g) => g.changeIds.some((id) => id.startsWith('board:')));
  const splitBoard = boardDependency && boardIndex >= 0 && presetIndex >= 0 && off.has(boardIndex) !== off.has(presetIndex);
  return { cand, include, writesCount: row.writes.length - off.size,
    ...(splitPurchase ? { blockReason: 'Apply relic purchases and their equipment changes together, or switch both off.' }
      : splitBoard ? { blockReason: 'Apply this board allocation and its board/Ancient choices together, or switch both off.' } : {}) };
}

/** Every distinct other preset an Apply of these groups changes, with the reasons. */
export function sideEffectsOf(row, excluded = []) {
  const off = new Set(excluded);
  const out = [];
  row.writes.forEach((g, i) => {
    if (off.has(i)) return;
    for (const s of g.sideEffects ?? []) if (!out.some((o) => o.presetId === s.presetId && o.reason === s.reason)) out.push({ ...s, group: g.title });
  });
  return out;
}

/** The change objects a write group covers, in row order. */
export const changesOfGroup = (row, group) => row.changes.filter((c) => group.changeIds.includes(c.id));

/**
 * "Also frees idle Ancient node (13, -25): ..." for a write group that gives idle nodes back (effect.js writesOf),
 * '' for any other group, and for every group of a run saved before the entry existed.
 */
export function freesNodesText(group) {
  const nodes = Array.isArray(group?.owner?.freesNodes) ? group.owner.freesNodes : [];
  if (!nodes.length) return '';
  const one = nodes.length === 1;
  return `Also frees idle Ancient node${one ? '' : 's'} ${nodes.map((n) => n.at).join(', ')}: no preset on this board equips ${one ? 'its sigil' : 'their sigils'}.`;
}

// ---- tray and header text -------------------------------------------------------------------

/** "2m 14s", "38 s", "0.4 s". */
export function fmtDuration(ms) {
  if (!finite(ms) || ms < 0) return 'n/a';
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** The chips a finished optimiser job shows in the Jobs tray. */
export function optimiserJobChips(result) {
  if (!result) return [];
  if (result.status === 'failed') return [{ tone: 'warn', text: 'Could not run' }];
  const h = result.headline ?? {};
  const chips = [];
  if (result.push) {
    const p = result.push;
    return [p.status === 'pushed' ? { tone: 'up', text: `Reaches ${p.reached.label}` } : { text: p.baseline?.label ? `Stays at ${p.baseline.label}` : 'No step reached' }];
  }
  if (result.goal) {
    const g = result.goal.status;
    return [g === 'already' ? { tone: 'up', text: 'Already clears' } : g === 'reached' ? { tone: 'up', text: 'Target reached' } : { tone: 'warn', text: 'Target not reached' }];
  }
  if (h.better > 0) chips.push({ tone: 'up', text: `${h.better} better` });
  else chips.push({ text: 'Nothing beat the current build' });
  if (h.unresolved > 0) chips.push({ tone: 'warn', text: `${h.unresolved} too close to call` });
  return chips;
}

/** Why attribution kept a change (search/minimise.js attribute). */
export const KEPT_BECAUSE_TEXT = Object.freeze({
  'own-effect': 'Kept for its own effect',
  interaction: 'Kept because it works with other changes',
  'power-floor': 'Kept to stay at or above your minimum Combat Power',
  free: 'Fills an empty socket with a glyph you own. It made no clear difference in this fight and is not counted as a change',
});

const powerNum = (v) => formatFlat(Math.abs(v));

/**
 * A row's Combat Power line, flat game style: the baseline's Power ("Power 250.969"), a build's change
 * against it ("Power −1.240", "Power +310", "Power ±0"), or '' when either figure is missing (runs saved without Power).
 */
export function powerText(row, basePower) {
  const p = row?.power;
  if (typeof p !== 'number' || !Number.isFinite(p)) return '';
  if (row.isBaseline) return `Power ${powerNum(p)}`;
  if (typeof basePower !== 'number' || !Number.isFinite(basePower)) return '';
  const d = Math.round(p - basePower);
  return `Power ${d > 0 ? '+' : d < 0 ? '−' : '±'}${powerNum(d)}`;
}

/**
 * A result as plain text for pasting into notes or chat: the objective, the current value, then one block per
 * build (its value, change versus current with the likely range, verdict and every change). Uses the view's own
 * numbers, so it matches the table.
 */
export function resultText(view, presetName = 'this build') {
  const unit = view.unit;
  const lines = [`Optimiser result for ${presetName}`];
  const objective = OBJECTIVE_LABEL[view.kind];
  if (objective) lines.push(`Objective: ${objective}`);
  if (view.baseline && !view.baseline.valueNote) lines.push(`Current build: ${fmtEstimate(unit, view.baseline.value)}`);
  if (!view.rows.length) {
    lines.push('', 'No changes suggested.');
    return lines.join('\n');
  }
  for (const row of view.rows) {
    const rank = row.tieGroup != null ? `${row.rank}=` : String(row.rank);
    const vs = row.vsBaseline;
    const head = [
      row.valueNote ? '' : fmtEstimate(unit, row.value),
      [fmtContrast(unit, vs), fmtContrastCi(unit, vs) && `(${fmtContrastCi(unit, vs)})`].filter(Boolean).join(' '),
      row.provisional ? 'not confirmed yet' : verdictText(vs),
    ].filter(Boolean).join(' · ');
    lines.push('', `Rank ${rank}: ${head}`);
    for (const c of row.changes) lines.push(`- ${changeText(c)}`);
    for (const g of row.writes ?? []) if (freesNodesText(g)) lines.push(`- ${freesNodesText(g)}`);
  }
  return lines.join('\n');
}
