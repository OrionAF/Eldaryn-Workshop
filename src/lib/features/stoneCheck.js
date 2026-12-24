// features/stoneCheck.js - which owned enchant stones to keep, which to level and which are safe to grind,
// simulated over the kinds of fight the player swaps stones for. Contract: docs/Reference/simulation.md §Stone check.
//
//   stoneCheckFights()   the fights a character can be checked on: its saved opponents by class, and the bosses.
//                        Celestial Trial and dungeons are left out (the user's call, 2026-12-24).
//   stoneCheckRequest()  main thread: plain data for the worker task 'stoneCheck'.
//   runStoneCheck()      async: per fight, the best nine stones as they are and with every stone built, then what
//                        each other stone would lose and what building one stone gains.
//   stoneMarks()         reads a finished result against the character as it is now: keep, level or grind.
//
// A stone gives the same in every socket (Game/stones.md §4), so a build here is a set of nine stones. "Built" is
// Q100 and at least +7: past that an Amplify level costs far more Dust than it adds (Game/stones.md §8). Every
// fight type, build and stone is compared on the same random draws.
import { BASE_SLOTS } from '../game/gear.js';
import { amplifyStep } from '../game/stones.js';
import { WORLD_BOSS_AFFINITIES } from '../game/worldBoss.js';
import { MAX_STONE_QUALITY, stoneAtFull } from '../model/stones.js';
import { gearKeyOf, usableStones, STONE_SET_SIZE } from '../model/stoneSets.js';
import { socketedStoneIds } from '../model/equipment.js';
import { buildFighter } from '../build/fighter.js';
import { computePresetStats } from '../build/stats.js';
import { applyResidual } from '../build/residual.js';
import { metricKey } from '../engine/metrics.js';
import { makeObjective, resolveTarget } from '../search/objectives.js';
import { opponentFighter, missingStats } from './duel.js';
import { stoneDustYield } from './stoneVerdict.js';

/** The Amplify level a stone counts as built at (a stone already past it keeps its own). */
export const BUILT_LEVEL = 7;
/** An opponent the best of the player's own sets beats this often is left out: a stone has nothing to win there. */
export const BEATEN_AT = 0.9;
/** What a full health bar of margin counts beside a win, so a fight that cannot be won yet still says which stone helps. */
export const MARGIN_WEIGHT = 0.25;
/** A change is clear when it is this many standard errors from 0. */
export const CLEAR_SE = 2;

/**
 * Fights per build: `duels` spread over the opponents of a fight type, at least `each` against one; `boss` per boss.
 * `search` ranks builds, `final` measures the ones that matter, on draws the search never saw.
 */
export const STONE_CHECK_PRECISION = Object.freeze({
  quick: { search: { duels: 192, each: 12, boss: 24 }, final: { duels: 1200, each: 64, boss: 200 } },
  standard: { search: { duels: 384, each: 12, boss: 64 }, final: { duels: 3200, each: 96, boss: 400 } },
  thorough: { search: { duels: 768, each: 24, boss: 128 }, final: { duels: 9600, each: 256, boss: 1000 } },
});
/** Where the final draws start: past any the search can reach. */
const FINAL_FROM = 1_000_000;
const MAX_ROUNDS = 12;

// ---------------------------------------------------------------------------------------------
// the fights

/** Opponents by what the player swaps stones for: the class, and for a Mystic the spec. */
const OPPONENT_GROUPS = [
  { id: 'mages', label: 'Mages', has: (o) => o.class === 'MYSTIC' && o.spec !== 'MYSTIC_DRUID' },
  { id: 'druids', label: 'Druids', has: (o) => o.spec === 'MYSTIC_DRUID' },
  { id: 'sentinels', label: 'Sentinels', has: (o) => o.class === 'SENTINEL' },
  { id: 'warriors', label: 'Warriors', has: (o) => o.class === 'WARRIOR' },
  { id: 'necromancers', label: 'Necromancers', has: (o) => o.class === 'NECROMANCER' },
];
const BOSS_FIGHTS = [
  {
    id: 'damage', label: 'Boss damage',
    note: `Training dummy for 60 s, Fortress Boss and World Boss (${WORLD_BOSS_AFFINITIES.FORTIFIED.name}), counted equally`,
    targets: [{ kind: 'dummy', seconds: 60 }, { kind: 'fortressBoss', group: 'TOP' }, { kind: 'worldBoss', affinity: 'FORTIFIED' }],
  },
  {
    id: 'wrath', label: WORLD_BOSS_AFFINITIES.ENRAGED.name, note: `World Boss (${WORLD_BOSS_AFFINITIES.ENRAGED.name})`,
    targets: [{ kind: 'worldBoss', affinity: 'ENRAGED' }],
  },
];

const canDuel = (o) => missingStats(opponentFighter(o)).length === 0;

/**
 * The fights a character can be checked on, the opponents first.
 * @returns {Array<{id: string, label: string, note: string, kind: 'pvp'|'boss', opponents?: string[], targets?: Object[]}>}
 */
export function stoneCheckFights(character) {
  const saved = (character?.opponents ?? []).filter(canDuel);
  const pvp = OPPONENT_GROUPS.map((g) => ({ g, os: saved.filter(g.has) })).filter(({ os }) => os.length).map(({ g, os }) => ({
    id: g.id, label: g.label, kind: 'pvp', opponents: os.map((o) => o.id), note: `${os.length} saved opponent${os.length === 1 ? '' : 's'}`,
  }));
  return [...pvp, ...BOSS_FIGHTS.map((b) => ({ ...b, kind: 'boss' }))];
}

/** The stones a check judges: awake, with their stats known. */
export const checkedStones = (character) => (character?.enchantStones ?? []).filter((s) => s.activated && s.stats.length > 0);

/**
 * The worker request.
 * @param {Object} character  a normalised v2 Character
 * @param {string} presetId  the preset whose gear, talents and sigils the stones are tried in
 * @param {{fights?: string[]|null, precision?: string, seed?: number}} [o]  `fights` are ids of stoneCheckFights (default all)
 */
export function stoneCheckRequest(character, presetId, { fights = null, precision = 'standard', seed = 1 } = {}) {
  return {
    mode: 'stoneCheck', character: { ...character, runs: [] }, presetId, precision, seed,
    fights: stoneCheckFights(character).filter((f) => !fights || fights.includes(f.id)),
  };
}

/** The gear set a preset fights with, with its sockets emptied, and the sheets cleared: stones are tried in it. */
function bareCharacter(character, presetId) {
  const preset = character.presets.find((p) => p.id === presetId);
  if (!preset) throw new Error('stoneCheck: that preset no longer exists');
  const setKey = gearKeyOf(preset);
  return {
    setKey,
    bare: {
      ...character,
      presets: character.presets.map((p) => (p.id === presetId ? { ...p, sheet: null } : p)),
      oblivion: { ...character.oblivion, sheet: null },
      equipment: { ...character.equipment, [setKey]: { ...character.equipment[setKey], enchantSlots: Object.fromEntries(BASE_SLOTS.map((s) => [s, null])) } },
    },
  };
}

/** `stones -> Fighter`: the preset with these stones in its gear set, and the sheet's gap to the app's numbers kept. */
export function stoneFighters(character, presetId) {
  const { residual } = computePresetStats(character, presetId, { realm: 'base' });
  const { bare, setKey } = bareCharacter(character, presetId);
  return (stones) => {
    const enchantSlots = Object.fromEntries(BASE_SLOTS.map((s, i) => [s, stones[i]?.id ?? null]));
    const c = { ...bare, enchantStones: stones, equipment: { ...bare.equipment, [setKey]: { ...bare.equipment[setKey], enchantSlots } } };
    const f = buildFighter(c, presetId, { realm: 'base' });
    return { ...f, stats: applyResidual(f.stats, residual), source: 'computed' };
  };
}

/**
 * Staleness fingerprint: the build without its stones, every stone, the opponents and the settings. Which stones are
 * socketed is no part of it, so swapping a set in does not make a check out of date.
 */
export function stoneCheckInputs(request) {
  const { character, presetId, fights, precision, seed } = request;
  const wanted = new Set(fights.flatMap((f) => f.opponents ?? []));
  return metricKey(
    'stone-check/1', stoneFighters(character, presetId)([]),
    checkedStones(character).map(({ id, type, quality, amplifyLevel, stats }) => [id, type, quality, amplifyLevel, stats]).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    character.opponents.filter((o) => wanted.has(o.id)).map((o) => [o.id, opponentFighter(o)]),
    fights.map((f) => f.id), character.server ?? null, precision, seed,
  );
}

// ---------------------------------------------------------------------------------------------
// levelling

/** A stone built: Q100 and at least +7. */
export const builtStone = (s) => ({ ...stoneAtFull(s), amplifyLevel: Math.max(BUILT_LEVEL, s.amplifyLevel) });
export const isBuilt = (s) => s.quality >= MAX_STONE_QUALITY && s.amplifyLevel >= BUILT_LEVEL;

/** Stone Dust it takes on average to bring a stone from Amplify level `from` to `to`: a failed try costs the same and loses nothing (Game/stones.md §8). */
export function expectedDust(from, to = BUILT_LEVEL) {
  let dust = 0;
  for (let level = from + 1; level <= to; level++) {
    const step = amplifyStep(level);
    dust += step.dustCost / step.successRate;
  }
  return dust;
}

// ---------------------------------------------------------------------------------------------
// the run (worker side)

const ABORTED = Symbol('aborted');
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** The targets a fight type's builds are measured on; `skip` leaves opponents out. */
function targetsOf(fight, character, skip = []) {
  if (fight.kind === 'boss') return fight.targets.map((target) => ({ target, objective: { kind: 'dps' } }));
  const out = new Set(skip);
  const left = character.opponents.filter((o) => !fight.opponents.includes(o.id) || out.has(o.id)).map((o) => o.id);
  return [{ target: { kind: 'pvp', all: true, seats: 'attacker', skip: left }, objective: { kind: 'pvp-winrate' } }];
}

/** The default `open`: the objectives' own samplers, in this thread. */
export function openInline(goals, { character, seed }) {
  const os = goals.map((g) => makeObjective(g.objective, resolveTarget(g.target, { character })));
  return { sample: (k, fighter, from, to, { signal } = {}) => os[k].sample(fighter, { seed, from, to, signal }), close() {} };
}

/** Mean difference of two builds over the same fights, each lane counting equally, with its standard error. */
function compare(x, y, field) {
  let delta = 0;
  let v = 0;
  const L = x.lanes.length;
  x.lanes.forEach((lane, j) => {
    const a = lane[field];
    const b = y.lanes[j][field];
    const n = Math.min(a.length, b.length);
    let s = 0;
    let q = 0;
    for (let i = 0; i < n; i++) {
      const d = a[i] - b[i];
      s += d;
      q += d * d;
    }
    delta += s / n;
    v += n > 1 ? (q - (s * s) / n) / (n - 1) / n : 0;
  });
  return { delta: delta / L, se: Math.sqrt(v) / L };
}
const scoreOf = (e, field = 'score') => mean(e.lanes.map((l) => mean(l[field])));

/** A stone as a build uses it: as it is ('now'), at +7 ('dust') or built ('full'). */
function piece(stone, as) {
  if (as === 'full' && !isBuilt(stone)) return { id: stone.id, key: `${stone.id}*`, stone: builtStone(stone) };
  if (as === 'dust' && stone.amplifyLevel < BUILT_LEVEL) return { id: stone.id, key: `${stone.id}+`, stone: { ...stone, amplifyLevel: BUILT_LEVEL } };
  return { id: stone.id, key: stone.id, stone };
}
const swapIn = (set, i, p) => set.map((s, k) => (k === i ? p : s));
const without = (set, i) => set.filter((_, k) => k !== i);
const typesOf = (stone) => new Set(stone.stats.map((s) => s.type));

/**
 * One fight type's fights: `need` brings builds to n fights each, `of` reads them back. A build is a list of
 * pieces; its order is no part of its key. PVP scores a duel as a win plus a share of the health margin, in points;
 * a boss scores the damage as a percentage of `base`'s.
 */
function fightLog({ fight, session, goals, fighterOf, signal, tally }) {
  const store = new Map();
  let base = null;
  const keyOf = (set, final) => `${final ? 'F' : 'S'}${set.map((p) => p.key).sort().join()}`;
  const entryOf = (set, final) => {
    const k = keyOf(set, final);
    if (!store.has(k)) {
      const twin = store.get(keyOf(set, !final));
      const ordered = [...set].sort((a, b) => (a.key < b.key ? -1 : 1));
      store.set(k, { n: 0, lanes: [], fighter: twin?.fighter ?? fighterOf(ordered.map((p) => p.stone)) });
    }
    return store.get(k);
  };
  async function need(sets, n, { final = false } = {}) {
    const todo = [...new Set(sets.map((s) => entryOf(s, final)))].filter((e) => e.n < n);
    const from = final ? FINAL_FROM : 0;
    const chunks = todo.map(() => []);
    // one target at a time, so a fight type with three bosses keeps one pool busy, not three
    for (let k = 0; k < goals.length; k++) {
      await Promise.all(todo.map(async (e, i) => {
        chunks[i][k] = await session.sample(k, e.fighter, from + e.n, from + n, { signal });
      }));
      if (signal?.aborted || chunks.some((c) => c[k].aborted)) throw ABORTED;
    }
    todo.forEach((e, i) => {
      const lanes = chunks[i].flatMap((c) => c.main.map((main, j) => (fight.kind === 'pvp'
        ? { value: main.map((w) => 100 * w), score: main.map((w, f) => 100 * (w + MARGIN_WEIGHT * c.side.margin[j][f])) }
        : { raw: main })));
      if (fight.kind === 'boss') {
        base ??= lanes.map((l) => mean(l.raw));
        lanes.forEach((l, j) => {
          l.value = l.raw.map((x) => (100 * x) / base[j]);
          l.score = l.value;
        });
      }
      lanes.forEach((l, j) => {
        e.lanes[j] ??= { value: [], score: [] };
        for (const f of ['value', 'score']) for (const x of l[f]) e.lanes[j][f].push(x);
      });
      tally((n - e.n) * lanes.length);
      e.n = n;
    });
  }
  const of = (set, final = false) => entryOf(set, final);
  return { need, of, setBase: (b) => { base = b; }, getBase: () => base };
}

/**
 * The best nine of `pieces`, climbing from `start`. A round tries single swaps and, for sets several swaps away whose
 * steps are each too small to see, the k weakest stones out for the k best at once.
 */
async function climb(log, pieces, start, { search, size, onRound }) {
  let set = start.slice(0, size);
  const outside = () => pieces.filter((p) => !set.some((s) => s.id === p.id));
  const best = (sets) => sets.reduce((a, b) => (scoreOf(log.of(b)) > scoreOf(log.of(a)) ? b : a));
  while (set.length < size) {
    const wider = outside().map((p) => [...set, p]);
    await log.need(wider, search);
    set = best(wider);
  }
  for (let round = 0; round < MAX_ROUNDS; round++) {
    onRound?.(round);
    const out = outside();
    if (!out.length) break;
    // what each socketed stone is worth, then what each other stone adds in the weakest one's place
    const drops = set.map((_, i) => without(set, i));
    await log.need([set, ...drops], search);
    const kept = drops.map((d) => scoreOf(log.of(d)));
    const core = drops[kept.indexOf(Math.max(...kept))];
    await log.need(out.map((p) => [...core, p]), search);
    const adds = out.map((p) => ({ p, v: scoreOf(log.of([...core, p])) })).sort((a, b) => b.v - a.v);
    // the most promising swaps, then the best few of those again over more fights
    const single = adds.slice(0, 8).flatMap(({ p, v }) => kept.map((k, i) => ({ build: swapIn(set, i, p), hint: v + k }))).sort((a, b) => b.hint - a.hint).slice(0, 14);
    const weak = kept.map((k, i) => ({ k, i })).sort((a, b) => b.k - a.k).map((x) => x.i);
    const several = [];
    for (let k = 2, build = null; k <= Math.min(set.length, adds.length); k++) {
      build = swapIn(build ?? swapIn(set, weak[0], adds[0].p), weak[k - 1], adds[k - 1].p);
      several.push({ build });
    }
    const swaps = [...single, ...several];
    await log.need(swaps.map((s) => s.build), search);
    const top = swaps.map((s) => ({ ...s, v: scoreOf(log.of(s.build)) })).sort((a, b) => b.v - a.v).slice(0, 4);
    await log.need([set, ...top.map((t) => t.build)], search * 4);
    const next = top.map((t) => ({ ...t, ...compare(log.of(t.build), log.of(set), 'score') })).sort((a, b) => b.delta - a.delta)[0];
    if (!(next.delta > 0)) break;
    set = next.build;
  }
  return set;
}

/**
 * Run the check.
 * @param {ReturnType<typeof stoneCheckRequest>} request
 * @param {{signal?: AbortSignal, onProgress?: Function, open?: Function}} [ctx]  `open(goals, {character, seed})` gives
 *   the fights of a list of goals: {sample(k, fighter, from, to, {signal}) -> chunk, close()} (default: this thread).
 *   Progress: {done, total, fights, phases}, `done` of `total` a rough share of the work, `fights` those fought.
 * @returns {Promise<{aborted: boolean, precision: string, presetId: string, fights: Array, stones: Object}>}
 *   `fights`: {id, label, kind, note, beaten: [{id, name, winRate}], against, start: {ids, value}|null, now: {ids, value},
 *   built: {ids, value}} with values in win-rate percent or damage against `start` = 100; `now` is null when every
 *   opponent is already beaten. `stones`: per judged stone {now: fightId[], built: fightId[], loses: {fightId: Change},
 *   steps: [{as: 'dust'|'full', dust, gains: {fightId: Change}}]}, a Change being {delta, clear: -1|0|1}.
 */
export async function runStoneCheck(request, { signal, onProgress, open = openInline } = {}) {
  const { character, presetId, fights = [], precision = 'standard', seed = 1 } = request ?? {};
  if (!character) throw new Error('stoneCheck: a character is required');
  const effort = request.effort ?? STONE_CHECK_PRECISION[precision] ?? STONE_CHECK_PRECISION.standard;
  const stones = checkedStones(character);
  if (!fights.length) throw new Error('stoneCheck: pick at least one kind of fight');
  if (!stones.length) throw new Error('stoneCheck: no stone with stats to check');
  const buildFrom = stoneFighters(character, presetId);
  const byId = new Map(stones.map((s) => [s.id, s]));
  const size = Math.min(STONE_SET_SIZE, stones.length);
  const NOW = stones.map((s) => piece(s, 'now'));
  const FULL = stones.map((s) => piece(s, 'full'));
  const fullOf = new Map(FULL.map((p) => [p.id, p]));
  const nowOf = new Map(NOW.map((p) => [p.id, p]));

  // every set the player already has: what is socketed, and the named stone sets
  const own = [...new Map([
    ...['set1', 'set2'].map((k) => [...socketedStoneIds(character.equipment[k])]),
    ...(character.stoneSets?.sets ?? []).map((s) => usableStones(character, s).map((x) => x.id)),
  ].map((ids) => ids.filter((id) => byId.has(id)).sort()).filter((ids) => ids.length).map((ids) => [ids.join(), ids])).values()];

  const out = {
    aborted: false, precision, presetId,
    fights: [], stones: Object.fromEntries(stones.map((s) => [s.id, { now: [], built: [], loses: {}, steps: [] }])),
  };
  const phases = [...fights.map((f) => ({ id: f.id, label: f.label, total: 100 })), { id: 'stones', label: 'Each stone', total: 100 }].map((p) => ({ ...p, done: 0, state: 'pending' }));
  let fought = 0;
  const report = (i, done, state = done >= 100 ? 'done' : 'current') => {
    if (i != null) Object.assign(phases[i], { done: Math.max(phases[i].done, Math.round(done)), state });
    onProgress?.({ done: phases.reduce((s, p) => s + p.done, 0), total: 100 * phases.length, fights: fought, phases: phases.map((p) => ({ ...p })) });
  };
  const nOf = (fight, lanes, which) => (fight.kind === 'pvp' ? Math.max(effort[which].each, Math.ceil(effort[which].duels / lanes)) : effort[which].boss);
  const openLog = (fight, goals) => {
    const session = open(goals, { character, seed });
    return { session, log: fightLog({ fight, session, goals, fighterOf: buildFrom, signal, tally: (n) => { fought += n; } }) };
  };
  const states = [];

  /** The best nine for one fight type, now and built. */
  async function bestNine(fight, at) {
    report(at, 0);
    let goals = targetsOf(fight, character);
    let { session, log } = openLog(fight, goals);
    try {
      const names = fight.kind === 'pvp' ? character.opponents.filter((o) => fight.opponents.includes(o.id)) : [];
      const mine = own.map((ids) => ids.map((id) => nowOf.get(id)));
      let start = null;
      let beaten = [];
      if (mine.length) {
        const n = nOf(fight, Math.max(1, names.length), 'search') * (fight.kind === 'pvp' ? 3 : 1);
        await log.need(mine, n);
        start = mine.reduce((a, b) => (scoreOf(log.of(b)) > scoreOf(log.of(a)) ? b : a));
        beaten = names.map((o, j) => ({ id: o.id, name: o.name || 'Opponent', winRate: mean(log.of(start).lanes[j].value) / 100 })).filter((o) => o.winRate >= BEATEN_AT);
      }
      const row = {
        id: fight.id, label: fight.label, kind: fight.kind, note: fight.note, beaten, against: names.length - beaten.length,
        start: null, now: null, built: null,
      };
      out.fights.push(row);
      if (names.length && beaten.length === names.length) {
        // nothing left to win: the set that beats them is what this fight type needs, and no other stone is judged by it
        row.start = { ids: start.map((p) => p.id), value: scoreOf(log.of(start), 'value') };
        for (const p of start) out.stones[p.id].now.push(fight.id);
        report(at, 100);
        return;
      }
      if (beaten.length) {
        session.close();
        goals = targetsOf(fight, character, beaten.map((o) => o.id));
        ({ session, log } = openLog(fight, goals));
      }
      const lanes = fight.kind === 'pvp' ? row.against : goals.length;
      const search = nOf(fight, lanes, 'search');
      const final = nOf(fight, lanes, 'final');
      const rounds = (from, to) => (r) => report(at, from + (to - from) * (1 - 0.7 ** (r + 1)));
      let now = await climb(log, NOW, start ?? [], { search, size, onRound: rounds(5, 45) });
      if (start) {
        // a set the player already has stays unless another clearly beats it
        await log.need([start, now], final, { final: true });
        const d = compare(log.of(now, true), log.of(start, true), 'score');
        if (start.length === size && !(d.delta > CLEAR_SE * d.se)) now = start;
      }
      report(at, 50);
      const built = await climb(log, FULL, now.map((p) => fullOf.get(p.id)), { search, size, onRound: rounds(50, 92) });
      await log.need([now, built, ...(start ? [start] : [])], final, { final: true });
      const ids = (set) => set.map((p) => p.id);
      const value = (set) => scoreOf(log.of(set, true), 'value');
      // the player's own best set is the yardstick of a damage fight
      const k = fight.kind === 'boss' ? 100 / value(start ?? now) : 1;
      Object.assign(row, {
        start: start ? { ids: ids(start), value: value(start) * k } : null,
        now: { ids: ids(now), value: value(now) * k }, built: { ids: ids(built), value: value(built) * k },
      });
      for (const p of now) out.stones[p.id].now.push(fight.id);
      for (const p of built) out.stones[p.id].built.push(fight.id);
      states.push({ fight, goals, now, built, search, final, base: log.getBase(), k });
      report(at, 100);
    } finally {
      session.close();
    }
  }

  /** For one fight type: what the stones in no best nine would lose, and what building each wanted stone gains. */
  async function eachStone({ fight, goals, now, built, search, final, base, k }, onShare) {
    const { session, log } = openLog(fight, goals);
    log.setBase(base);
    const change = (a, b) => {
      const d = compare(log.of(a, true), log.of(b, true), 'score');
      return { delta: compare(log.of(a, true), log.of(b, true), 'value').delta * k, clear: d.delta > CLEAR_SE * d.se ? 1 : d.delta < -CLEAR_SE * d.se ? -1 : 0 };
    };
    /** The set's stones, weakest first. */
    const weakest = async (set) => {
      const drops = set.map((_, i) => without(set, i));
      await log.need(drops, search);
      return drops.map((d, i) => ({ i, v: scoreOf(log.of(d)) })).sort((a, b) => b.v - a.v).map((x) => x.i);
    };
    /** Each of `pieces` put into `set` where it does best among `slotsFor(piece)`, measured on the final draws. */
    const forced = async (set, wanted) => {
      const tries = wanted.map((w) => ({ ...w, builds: w.slots.map((i) => swapIn(set, i, w.p)) }));
      const several = tries.filter((t) => t.builds.length > 1);
      await log.need(several.flatMap((t) => t.builds), search);
      const picked = tries.map((t) => ({ ...t, build: t.builds.length > 1 ? t.builds.reduce((a, b) => (scoreOf(log.of(b)) > scoreOf(log.of(a)) ? b : a)) : t.builds[0] }));
      await log.need([set, ...picked.map((t) => t.build)], final, { final: true });
      return picked.map((t) => ({ ...t, change: change(t.build, set) }));
    };
    try {
      const idle = stones.filter((s) => !out.stones[s.id].now.length && !out.stones[s.id].built.length);
      if (idle.length) {
        const order = await weakest(built);
        const wanted = idle.map((s) => {
          // a stone already in with the same stats and more is no place to try it: that swap can only lose
          const covers = (q) => [...typesOf(s)].every((t) => typesOf(q).has(t));
          const slots = order.filter((i) => !covers(built[i].stone));
          return { p: fullOf.get(s.id), slots: (slots.length ? slots : order).slice(0, 4) };
        });
        for (const r of await forced(built, wanted)) out.stones[r.p.id].loses[fight.id] = r.change;
      }
      onShare(0.5);
      const rising = stones.filter((s) => out.stones[s.id].steps.length);
      if (rising.length) {
        const order = await weakest(now);
        const wanted = rising.flatMap((s) => {
          const at = now.findIndex((p) => p.id === s.id);
          const slots = at >= 0 ? [at] : order.slice(0, 3);
          return out.stones[s.id].steps.map((step) => ({ step, p: piece(s, step.as), slots }));
        });
        for (const r of await forced(now, wanted)) r.step.gains[fight.id] = r.change;
      }
      onShare(1);
    } finally {
      session.close();
    }
  }

  try {
    report();
    for (let i = 0; i < fights.length; i++) await bestNine(fights[i], i);
    for (const s of stones) {
      const { now, built, steps } = out.stones[s.id];
      if (!(now.length || built.length) || isBuilt(s)) continue;
      const dust = expectedDust(s.amplifyLevel);
      if (dust > 0) steps.push({ as: s.quality >= MAX_STONE_QUALITY ? 'full' : 'dust', dust, gains: {} });
      if (!(s.quality >= MAX_STONE_QUALITY)) steps.push({ as: 'full', dust, essence: true, gains: {} });
    }
    const at = phases.length - 1;
    for (let i = 0; i < states.length; i++) await eachStone(states[i], (share) => report(at, (100 * (i + share)) / states.length, 'current'));
    report(at, 100);
  } catch (e) {
    if (e !== ABORTED) throw e;
    out.aborted = true;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// reading a result

/** The gain of a Change when it is clear and shows at one decimal, else 0. */
export const clearGain = (change) => (change?.clear > 0 && change.delta >= 0.05 ? change.delta : 0);
/** Total of a step's clear gains over the fights: win-rate points and damage percent added alike (an app convention). */
export const stepGain = (step) => Object.values(step.gains).reduce((s, g) => s + clearGain(g), 0);

/**
 * What to do with each stone, by a finished result and the character as it is now.
 *   level  it is in a best nine, and raising it alone clearly helps today's best nine
 *   keep   it is in a best nine, or not clearly worse than one (`spare`), or socketed or in a named stone set (`held`)
 *   grind  in no best nine, and even built it is clearly worse in every fight checked
 * A stone the result did not judge has no mark: a newer one, or any when you already beat everyone it was tried on.
 * @returns {Map<string, {mark: 'keep'|'level'|'grind', fights: string[], later: boolean, passed: boolean, spare: string[],
 *   held: string[], steps: Array, quality: number, dust: number}>}  `fights` are the ones whose best nine has it: `later` when only once
 *   the stones are built, `passed` when only until then; `dust` is what grinding it gives
 */
export function stoneMarks(result, character) {
  const out = new Map();
  if (!result || result.aborted) return out;
  const socketed = new Set(['set1', 'set2'].flatMap((k) => [...socketedStoneIds(character.equipment[k])]));
  for (const s of character.enchantStones ?? []) {
    const r = result.stones[s.id];
    if (!r) continue;
    const steps = r.steps.filter((x) => stepGain(x) > 0);
    const used = [...new Set([...r.now, ...r.built])];
    if (!used.length && !Object.keys(r.loses).length) continue;
    const spare = used.length ? [] : Object.entries(r.loses).filter(([, c]) => c.clear >= 0).map(([id]) => id);
    const held = [
      ...(socketed.has(s.id) ? ['socketed'] : []),
      ...(character.stoneSets?.sets ?? []).filter((x) => x.stoneIds.includes(s.id)).map((x) => x.name),
    ];
    const free = !used.length && !spare.length;
    out.set(s.id, {
      mark: steps.length ? 'level' : free && !held.length ? 'grind' : 'keep',
      fights: r.now.length ? r.now : r.built, later: !r.now.length && r.built.length > 0, passed: r.now.length > 0 && !r.built.length,
      spare, held: free ? held : [], steps, quality: s.quality, dust: stoneDustYield(s),
    });
  }
  return out;
}

/**
 * The stones to level, in order: those Stone Dust alone moves by gain per Dust, and those that need Attunement
 * Essence by what they gain once built; of two that gain the same, the higher quality needs less Essence.
 * @returns {{dust: Array<{id: string, step: Object, gain: number}>, essence: Array<{id: string, step: Object, gain: number}>}}
 */
export function levelOrder(marks) {
  const rows = [...marks].flatMap(([id, m]) => m.steps.map((step) => ({ id, step, gain: stepGain(step), quality: m.quality })));
  return {
    dust: rows.filter((r) => !r.step.essence).sort((a, b) => b.gain / b.step.dust - a.gain / a.step.dust),
    essence: rows.filter((r) => r.step.essence).sort((a, b) => b.gain - a.gain || b.quality - a.quality),
  };
}
