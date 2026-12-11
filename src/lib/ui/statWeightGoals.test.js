import { describe, it, expect } from 'vitest';
import { statWeightGoals, statWeightProfiles, defaultStatWeightProfile, RUN_GOAL_MAX, OTHER_FIGHTS } from './statWeightGoals.js';

const other = (c, o = {}) => statWeightGoals(c, { ...o, profileId: OTHER_FIGHTS });
import { newCharacter, normaliseCharacter } from '../model/index.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { cloneAsOpponent } from '../features/duel.js';

const run = (id, target, objective) => ({ id, kind: 'optimise', schema: 2, target, objective });
const character = (over = {}) => ({ ...newCharacter('Goals', 'WARRIOR'), ...over });

describe('statWeightGoals', () => {
  it('with nothing saved, only the training dummy', () => {
    const g = other(character());
    expect(g.map((x) => [x.id, x.source])).toEqual([['dummy', 'default']]);
    expect(g[0].label).toMatch(/dummy/i);
    expect(other(character(), { realm: 'oblivion' })).toEqual([]);
    expect(statWeightGoals(character())).toEqual([]); // the active profile has no goal yet
    expect(defaultStatWeightProfile(character())).toBe(OTHER_FIGHTS);
  });

  it('offers the fights of saved Optimiser results, each once, without the result echo', () => {
    const c = character({ runs: [
      run('r1', { kind: 'worldBoss', label: 'World Boss', key: 'k' }, { kind: 'dps', label: 'Damage per second', unit: 'dps' }),
      run('r2', { kind: 'worldBoss', label: 'World Boss', key: 'k' }, { kind: 'dps' }),
      run('r3', { kind: 'chapter', chapter: 3, level: 5 }, { kind: 'win-rate', target: 0.95 }),
      run('r4', { kind: 'crusade', difficulty: 'HELL' }, { kind: 'stones' }),
    ] });
    const g = other(c);
    expect(g.map((x) => x.source)).toEqual(['run', 'run', 'default']);
    expect(g[0]).toMatchObject({ id: 'run:r1', goal: { target: { kind: 'worldBoss' }, objective: { kind: 'dps' } } });
    expect(g[0].goal.target).not.toHaveProperty('label');
    // a win-rate result is measured by the chance to win the same fight
    expect(g[1].goal).toEqual({ target: { kind: 'chapter', chapter: 3, level: 5 }, objective: { kind: 'win-chance' } });
  });

  it('a Drop Check profile offers its judges for the preset; the picker lists every profile, then Other fights', () => {
    const base = character();
    const judge = { id: 'g1', target: { kind: 'worldBoss' }, objective: { kind: 'dps' }, role: 'judge', presetIds: null };
    const guard = { id: 'g2', target: { kind: 'chapter', chapter: 1, level: 1 }, objective: { kind: 'win-chance' }, role: 'guard', guard: { target: 0.95 }, presetIds: null };
    const scoped = { id: 'g3', target: { kind: 'chapter', chapter: 2, level: 1 }, objective: { kind: 'win-chance' }, role: 'judge', presetIds: ['nope'] };
    const c = { ...base, dropCheck: { profiles: [{ id: 'a', name: 'Empty', goals: [] }, { id: 'b', name: 'PVE', goals: [judge, guard, scoped] }], activeProfileId: 'a' } };
    expect(statWeightProfiles(c)).toEqual([{ id: 'a', name: 'Empty' }, { id: 'b', name: 'PVE' }, { id: OTHER_FIGHTS, name: 'Other fights' }]);
    expect(statWeightGoals(c, { profileId: 'b', presetId: base.presets[0].id }).map((x) => [x.id, x.source])).toEqual([['g1', 'drop']]);
    expect(statWeightGoals(c)).toEqual([]);
    // the panel opens on the first profile with a goal that runs here
    expect(defaultStatWeightProfile(c, { presetId: base.presets[0].id })).toBe('b');
    expect(defaultStatWeightProfile({ ...c, dropCheck: { ...c.dropCheck, activeProfileId: 'b' } })).toBe('b');
  });

  it('a goal that no longer resolves is left out, and results are capped', () => {
    const c = character({ runs: [
      run('gone', { kind: 'pvp', opponentIds: ['deleted'], seats: 'both' }, { kind: 'pvp-winrate' }),
      ...Array.from({ length: 12 }, (_, i) => run(`c${i}`, { kind: 'chapter', chapter: 1, level: i % 10 + 1 }, { kind: 'win-chance' })),
    ] });
    const g = other(c);
    expect(g.some((x) => x.id === 'run:gone')).toBe(false);
    expect(g.filter((x) => x.source === 'run')).toHaveLength(RUN_GOAL_MAX);
  });

  it('Other fights starts with every saved opponent at once, when one can duel', () => {
    const base = fixtureCharacter('WARRIOR');
    const c = normaliseCharacter({ ...JSON.parse(JSON.stringify(base)), opponents: [{ ...cloneAsOpponent(base, 'p1', 'WARRIOR_TANK', 'Mirror'), id: 'a' }] });
    const g = other(c);
    expect(g.map((x) => [x.id, x.source])).toEqual([['pvp-all', 'pvp'], ['dummy', 'default']]);
    expect(g[0].label).toBe('PVP vs all saved opponents (1), both seats: PVP win rate');
    expect(g[0].goal.target).toMatchObject({ kind: 'pvp', all: true, seats: 'both' });
    // an opponent with an empty sheet cannot duel: no such goal
    const blank = JSON.parse(JSON.stringify(c));
    blank.opponents[0].sheet.values = {};
    expect(other(normaliseCharacter(blank)).map((x) => x.id)).toEqual(['dummy']);
  });
});
