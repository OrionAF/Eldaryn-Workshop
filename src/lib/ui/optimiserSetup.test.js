import { describe, it, expect } from 'vitest';
import { defaultSetup, normaliseSetup, setupFromRun, requestOf, withTimeReserve, TIME_LIMITS, searchCharacter, signatureOf, runIsStale, runApplyBlock, fightRealm, realmMismatch, powerFloorPicks, currentCrusadeGate, retiredGoalBlock, RETIRED_GOAL_REASON } from './optimiserSetup.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { normaliseCharacter } from '../model/index.js';
import { resolveTarget } from '../search/objectives.js';
import { prepare } from '../search/search.js';
import { cloneAsOpponent } from '../features/duel.js';
import { SPACE_DEFAULTS } from '../search/space.js';
import { runFromResult } from '../model/runs.js';
import { metricKey } from '../engine/metrics.js';
import { richResult } from '../__fixtures__/optimiser/index.js';

const character = (fn) => {
  const raw = JSON.parse(JSON.stringify(fixtureCharacter('WARRIOR')));
  fn?.(raw);
  return normaliseCharacter(raw);
};
const withOpponent = () => character((raw) => {
  raw.opponents = [{ ...cloneAsOpponent(fixtureCharacter('WARRIOR'), 'p1', 'WARRIOR_TANK', 'Tanky'), id: 'opp-a' }];
});

describe('normaliseSetup', () => {
  it('defaults: dummy DPS, every block on, the preferred effort', () => {
    const s = normaliseSetup(null, character(), 'thorough');
    expect(s).toMatchObject({ presetId: 'p1', target: { kind: 'dummy', seconds: 60 }, objective: { kind: 'dps' }, effort: 'thorough', seed: 1 });
    expect(s.space).toEqual(SPACE_DEFAULTS);
  });
  it('an unknown preset falls back to the active one; a bad effort and seed to the defaults', () => {
    const s = normaliseSetup({ presetId: 'gone', effort: 'warp', seed: -3 }, character());
    expect(s.presetId).toBe('p1');
    expect(s.effort).toBe('standard');
    expect(s.seed).toBe(1);
  });
  it('a target that does not resolve falls back, and the objective follows the target', () => {
    expect(normaliseSetup({ target: { kind: 'chapter', chapter: 99, level: 1 } }, character()).target.kind).toBe('dummy');
    const s = normaliseSetup({ target: { kind: 'chapter', chapter: 3, level: 2 }, objective: { kind: 'dps' } }, character());
    expect(s.target).toEqual({ kind: 'chapter', chapter: 3, level: 2 });
    expect(s.objective.kind).toBe('win-chance');
  });
  it('accepts a hard dungeon target', () => {
    const s = normaliseSetup({ target: { kind: 'dungeon', id: 'dungeon_2_hard', step: 3 }, objective: { kind: 'win-rate', target: 0.8 } }, character());
    expect(s.target).toEqual({ kind: 'dungeon', id: 'dungeon_2_hard', step: 3 });
    expect(s.objective).toEqual({ kind: 'win-rate', target: 0.8 });
  });
  it('deleted opponents drop out of a PVP target', () => {
    const c = withOpponent();
    const s = normaliseSetup({ target: { kind: 'pvp', opponentIds: ['opp-a', 'ghost'], seats: 'both' }, objective: { kind: 'pvp-winrate' } }, c);
    expect(s.target).toEqual({ kind: 'pvp', opponentIds: ['opp-a'], seats: 'both' });
    expect(s.objective.kind).toBe('pvp-winrate');
  });
  it('a saved Arena Influence objective (retired) falls back to the PVP win rate and is marked retired', () => {
    const c = withOpponent();
    const s = normaliseSetup({ target: { kind: 'pvp', opponentIds: ['opp-a'], seats: 'attacker' }, objective: { kind: 'arena-reward', rank: 'INITIATE', position: 10 } }, c);
    expect(s.objective).toEqual({ kind: 'pvp-winrate' });
    expect(retiredGoalBlock({ target: { kind: 'pvp' }, objective: { kind: 'arena-reward' } })).toBe(RETIRED_GOAL_REASON);
  });
  it('keeps unticked blocks as explicit false and ignores unknown keys', () => {
    const s = normaliseSetup({ space: { relics: false, nonsense: true } }, character());
    expect(s.space.relics).toBe(false);
    expect(s.space.nonsense).toBeUndefined();
  });
});

describe('setupFromRun', () => {
  it('rebuilds the setup a schema 2 run was made with, without the echoed result keys', () => {
    const run = runFromResult(richResult(), { id: 'r1' });
    run.presetId = 'p1';
    const s = setupFromRun(run, character());
    expect(s.target).toEqual({ kind: 'dummy', seconds: 10 });
    expect(s.objective).toEqual({ kind: 'dps' });
    expect(s.effort).toBe('quick');
    expect(s.seed).toBe(2);
    expect(s.space.relics).toBe(true);
  });
});

describe('request and signature', () => {
  it('the request carries no saved runs, so recording a run does not change the characterKey', () => {
    const c = character();
    const withRun = { ...c, runs: [runFromResult(richResult(), { id: 'r1' })] };
    const s = defaultSetup();
    s.presetId = 'p1';
    expect(requestOf(s, withRun).character.runs).toEqual([]);
    expect(signatureOf(withRun, 'p1')).toBe(signatureOf(c, 'p1'));
  });
  it('is stale once the character is edited', () => {
    const c = character();
    const edited = character((raw) => { raw.presets[0].relicIds = []; });
    expect(signatureOf(edited, 'p1')).not.toBe(signatureOf(c, 'p1'));
  });
  it('sends every toggle, the effort level and the seed, and no retired budget key', () => {
    const s = { ...defaultSetup('quick'), presetId: 'p1', seed: 5 };
    const req = requestOf(s, character());
    expect(req).toMatchObject({ mode: 'optimize', presetId: 'p1', effort: 'quick', seed: 5 });
    expect(Object.keys(req.space).sort()).toEqual(Object.keys(SPACE_DEFAULTS).sort());
    for (const k of ['maxMs', 'finalMs', 'maxEvals', 'maxPasses', 'budget']) expect(req).not.toHaveProperty(k);
  });
  it('a blank Ichor capacity goes out as the Ichor the game profile says is earned; a typed one wins', () => {
    const s = { ...defaultSetup('quick'), presetId: 'p1' };
    expect(requestOf(s, character()).boardIchorBudget).toBeNull();
    const earned = character((raw) => { raw.transcendence = { ...raw.transcendence, ichorEarned: 150 }; });
    expect(requestOf(s, earned).boardIchorBudget).toBe(150);
    expect(requestOf({ ...s, boardIchorBudget: 90 }, earned).boardIchorBudget).toBe(90);
  });
  it('a time limit goes out as the effort object with budgetMs; no limit keeps the plain level', () => {
    const s = { ...defaultSetup('quick'), presetId: 'p1', timeLimit: 30 };
    expect(requestOf(s, character()).effort).toEqual({ level: 'quick', budgetMs: 30000 });
    expect(requestOf({ ...s, timeLimit: null }, character()).effort).toBe('quick');
    expect(requestOf({ ...s, timeLimit: 45 }, character()).effort).toBe('quick');
  });
  it('withTimeReserve adds the estimate reserve to a time-limited request only', () => {
    const s = { ...defaultSetup('quick'), presetId: 'p1', timeLimit: 30 };
    const timed = withTimeReserve(requestOf(s, character()), []);
    expect(timed.effort).toMatchObject({ level: 'quick', budgetMs: 30000 });
    expect(timed.effort.reserve.fixed).toBeGreaterThan(0);
    expect(timed.effort.reserve.ratio).toBeGreaterThanOrEqual(0);
    const plain = requestOf({ ...s, timeLimit: null }, character());
    expect(withTimeReserve(plain, [])).toBe(plain);
  });
  it('a saved time limit survives normalising and a run brings its limit back; anything else is no limit', () => {
    expect(defaultSetup().timeLimit).toBeNull();
    for (const t of TIME_LIMITS) expect(normaliseSetup({ timeLimit: t }, character()).timeLimit).toBe(t);
    for (const t of [0, 45, '30', -15, null]) expect(normaliseSetup({ timeLimit: t }, character()).timeLimit).toBeNull();
    const run = runFromResult(richResult(), { id: 'r1' });
    run.presetId = 'p1';
    expect(setupFromRun({ ...run, budget: { ...run.budget, budgetMs: 60000 } }, character()).timeLimit).toBe(60);
    expect(setupFromRun(run, character()).timeLimit).toBeNull();
  });
  it('searchCharacter detaches from the source', () => {
    const c = character();
    expect(searchCharacter(c)).not.toBe(c);
  });
});

describe('a saved run against the character as it is now', () => {
  const runFor = (c, fields = {}) => ({ ...runFromResult(richResult(), { presetName: 'Main' }), presetId: c.presets[0].id, characterKey: metricKey('character', searchCharacter(c)), ...fields });

  it('is current while the search inputs match, stale once they change', () => {
    const c = character();
    const run = runFor(c);
    expect(runIsStale(run, c)).toBe(false);
    expect(runIsStale(run, character((raw) => { raw.presets[0].relicIds = []; }))).toBe(true);
  });
  it('the saved history itself is not an input', () => {
    const c = character();
    const run = runFor(c);
    expect(runIsStale(run, { ...c, runs: [run] })).toBe(false);
  });
  it('what the search never reads does not stale it, and a run keyed the old way is still current', () => {
    const c = character();
    const edited = { ...c, name: 'Renamed', crafting: { villageCamp: true }, drop: { slot: 'HEAD' }, dropCheck: { profiles: [] }, stoneSets: { sets: [{ id: 'a', name: 'A', stoneIds: ['s1'] }], defence: null } };
    expect(runIsStale(runFor(c), edited)).toBe(false);
    expect(signatureOf(edited, c.presets[0].id)).toBe(signatureOf(c, c.presets[0].id));
    const old = { ...JSON.parse(JSON.stringify(c)), runs: [] };
    delete old.ownedSince;
    delete old.crafting.villageCamp; // the shape runs were keyed on before these fields existed
    delete old.stoneSets;
    if (old.oblivion?.activeRealm) old.oblivion.activeRealm = 'base';
    expect(runIsStale(runFor(c, { characterKey: metricKey('character', old) }), c)).toBe(false);
    expect(runIsStale(runFor(c, { characterKey: metricKey('character', old) }), { ...c, importedName: 'Aria' })).toBe(false);
    expect(runIsStale(runFor(c), { ...c, importedName: 'Aria' })).toBe(false);
  });
  it('a run with no key cannot be checked and counts as stale', () => {
    const c = character();
    expect(runIsStale(runFor(c, { characterKey: '' }), c)).toBe(true);
  });
  it('says why Apply is off: missing preset, old schema, changed character; empty when it can run', () => {
    const c = character();
    expect(runApplyBlock(runFor(c), c)).toBe('');
    expect(runApplyBlock(runFor(c, { presetId: 'gone' }), c)).toMatch(/no longer exists/);
    expect(runApplyBlock(runFor(c, { schema: 1 }), c)).toMatch(/saved before/);
    expect(runApplyBlock(runFor(c), character((raw) => { raw.presets[0].relicIds = []; }))).toMatch(/character changed/);
  });
});

describe('the realm a run optimises', () => {
  const inRealm = (activeRealm) => character((raw) => { raw.oblivion = { ...raw.oblivion, unlocked: true, activeRealm }; });
  const setupFor = (c, target) => normaliseSetup({ target }, c);
  const CELESTIAL = { kind: 'celestial', difficulty: 'NORMAL', partner: null };

  it('a fight with no realm of its own uses the gear of the realm the character is in', () => {
    for (const target of [{ kind: 'dummy', seconds: 60 }, { kind: 'worldBoss', affinity: 'NONE' }, { kind: 'crusade', difficulty: 'NORMAL' }]) {
      for (const realm of ['base', 'oblivion']) {
        const c = inRealm(realm);
        const p = prepare(requestOf(setupFor(c, target), c));
        expect([target.kind, p.realm]).toEqual([target.kind, realm]);
        expect(p.requestEcho.realm).toBe(realm);
      }
    }
  });
  it('Celestial stays on base gear and an Oblivion floor on Oblivion gear, whatever the realm', () => {
    for (const realm of ['base', 'oblivion']) {
      const c = inRealm(realm);
      expect(prepare(requestOf(setupFor(c, CELESTIAL), c)).realm).toBe('base');
      expect(prepare(requestOf(setupFor(c, { kind: 'oblivion', floor: 1 }), c)).realm).toBe('oblivion');
    }
  });
  it('fightRealm says the same before the run', () => {
    const c = inRealm('oblivion');
    expect(fightRealm(resolveTarget({ kind: 'dummy' }), c)).toBe('oblivion');
    expect(fightRealm(resolveTarget(CELESTIAL, { character: c }), c)).toBe('base');
    expect(fightRealm(null, inRealm('base'))).toBe('base');
  });
  it('switching realm does not make a run stale; realmMismatch says it used the other gear', () => {
    const base = inRealm('base');
    const rift = inRealm('oblivion');
    expect(signatureOf(rift, 'p1')).toBe(signatureOf(base, 'p1'));
    expect(realmMismatch({ target: { kind: 'dummy' }, realm: 'base' }, rift)).toBe(true);
    expect(realmMismatch({ target: { kind: 'dummy' }, realm: 'oblivion' }, rift)).toBe(false);
    expect(realmMismatch({ target: { kind: 'dummy' }, realm: 'oblivion' }, base)).toBe(true);
    expect(realmMismatch({ target: { kind: 'celestial' }, realm: 'base' }, rift)).toBe(false);
    expect(realmMismatch({ target: { kind: 'oblivion' }, realm: 'oblivion' }, base)).toBe(false);
  });
});

describe('Combat Power floor in the setup', () => {
  it('defaults to none; a positive number is kept (whole), anything else is dropped', () => {
    expect(defaultSetup().powerFloor).toBeNull();
    expect(normaliseSetup({ powerFloor: 13000.6 }, character()).powerFloor).toBe(13000);
    for (const bad of [0, -1, '13000', NaN, {}, null]) expect(normaliseSetup({ powerFloor: bad }, character()).powerFloor).toBeNull();
  });
  it('goes into the request only when set, and comes back from a saved run', () => {
    const s = normaliseSetup({ powerFloor: 15340 }, character());
    expect(requestOf(s, character()).powerFloor).toBe(15340);
    expect('powerFloor' in requestOf(normaliseSetup({}, character()), character())).toBe(false);
    const run = runFromResult({ ...richResult(), request: { ...richResult().request, powerFloor: 15340 } }, { id: 'r', at: '2026-10-01T00:00:00.000Z' });
    expect(run.powerFloor).toBe(15340);
    expect(setupFromRun(run, character()).powerFloor).toBe(15340);
  });
  it('the current Crusade gate: the highest of Hard, Mythic and Mythic+N the Power meets', () => {
    expect(currentCrusadeGate(10999)).toBeNull();
    expect(currentCrusadeGate(12000)).toEqual({ value: 11000, label: 'Crusade Hard (11.000)' });
    expect(currentCrusadeGate(14949)).toEqual({ value: 13000, label: 'Crusade Mythic (13.000)' });
    expect(currentCrusadeGate(14950)).toEqual({ value: 14950, label: 'Crusade Mythic+1 (14.950)' });
    // round(13000 * 1.15^21) = 244 680 <= 250 969 < 281 382 = round(13000 * 1.15^22)
    expect(currentCrusadeGate(250969).label).toMatch(/^Crusade Mythic\+21 /);
  });
  it('quick picks: the current Power, its gate above Mythic+10, Crusade Hard, Mythic and Mythic+1..10', () => {
    expect(powerFloorPicks(20000)).toHaveLength(13);
    const picks = powerFloorPicks(250969);
    expect(picks).toHaveLength(14);
    expect(picks[0]).toEqual({ value: 250969, label: 'Current Power (250.969)' });
    expect(picks[1].label).toMatch(/^Crusade Mythic\+21 /);
    expect(picks.slice(2, 5)).toEqual([
      { value: 11000, label: 'Crusade Hard (11.000)' },
      { value: 13000, label: 'Crusade Mythic (13.000)' },
      { value: 14950, label: 'Crusade Mythic+1 (14.950)' },
    ]);
    expect(picks.at(-1).label).toMatch(/^Crusade Mythic\+10 /);
    expect(powerFloorPicks(null)).toHaveLength(12);
  });
});
