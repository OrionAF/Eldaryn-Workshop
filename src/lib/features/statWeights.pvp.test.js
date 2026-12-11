import { describe, it, expect } from 'vitest';
import { statWeightsRequest, runStatWeights, bucketOf, PVP_BUCKET, stoneScore } from './statWeights.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { cloneAsOpponent } from './duel.js';
import { normaliseCharacter } from '../model/index.js';
import { resolvePvpTarget, makePvpObjective, duelMargin } from '../search/pvpObjective.js';
import { makeObjective, resolveTarget } from '../search/objectives.js';

/** The Warrior fixture against a pushover, its own clone and a wall (attack and health scaled). */
function withOpponents() {
  const base = fixtureCharacter('WARRIOR');
  const raw = JSON.parse(JSON.stringify(base));
  const scaled = (name, id, k) => {
    const o = { ...cloneAsOpponent(base, 'p1', 'WARRIOR_TANK', name), id };
    for (const key of ['totalHp', 'totalAttack']) o.sheet.values[key] = Math.round(o.sheet.values[key] * k);
    return o;
  };
  raw.opponents = [scaled('Pushover', 'weak', 0.2), scaled('Mirror', 'even', 1), scaled('Wall', 'strong', 5)];
  return normaliseCharacter(raw);
}
const ALL = { target: { kind: 'pvp', all: true, seats: 'both' }, objective: { kind: 'pvp-winrate' } };

describe('the all-opponents target', () => {
  it('takes every saved opponent that can duel, past the hand-picked cap, less the skipped', () => {
    const c = withOpponents();
    const more = normaliseCharacter({ ...c, opponents: [...c.opponents, ...['x1', 'x2', 'x3'].map((id) => ({ ...c.opponents[1], id }))] });
    const t = resolvePvpTarget(ALL.target, more);
    expect(t.spec.opponentIds).toEqual(['weak', 'even', 'strong', 'x1', 'x2', 'x3']);
    expect(t.label).toBe('PVP vs all saved opponents (6), both seats');
    expect(t.matchups).toHaveLength(12);
    expect(resolvePvpTarget({ ...ALL.target, skip: ['weak', 'gone'] }, more).spec).toMatchObject({ opponentIds: ['even', 'strong', 'x1', 'x2', 'x3'], all: true, skip: ['weak'] });
    // an opponent whose sheet cannot duel is left out, not an error
    const blank = JSON.parse(JSON.stringify(c));
    blank.opponents[0].sheet.values = {};
    expect(resolvePvpTarget(ALL.target, normaliseCharacter(blank)).spec.opponentIds).toEqual(['even', 'strong']);
    expect(() => resolvePvpTarget({ ...ALL.target, skip: ['weak', 'even', 'strong'] }, c)).toThrow(/no saved opponent/);
  });

  it('a narrowed target replays the same duels lane for lane', async () => {
    const c = withOpponents();
    const { base } = statWeightsRequest(c, 'p1', { goal: ALL, precision: 'quick' });
    const obj = (spec) => makeObjective(ALL.objective, resolveTarget(spec, { character: c }));
    const full = await obj(ALL.target).sample(base, { seed: 3, to: 8 });
    const part = await obj({ ...ALL.target, skip: ['weak'] }).sample(base, { seed: 3, to: 8 });
    expect(part.main).toEqual(full.main.slice(2));
    expect(part.side.margin).toEqual(full.side.margin.slice(2));
  });
});

describe('duel margin', () => {
  it('is my share of health left minus theirs, from my seat', () => {
    const r = { attackerHpLeft: 0, attackerMaxHp: 100, defenderHpLeft: 30, defenderMaxHp: 120 };
    expect(duelMargin(r, 'attacker')).toBeCloseTo(-0.25);
    expect(duelMargin(r, 'defender')).toBeCloseTo(0.25);
    expect(duelMargin({ attackerHpLeft: 500, attackerMaxHp: 100, defenderHpLeft: 0, defenderMaxHp: 0 }, 'attacker')).toBe(1);
  });

  it('contrastMargin is zero for a set against itself and positive for more health left', () => {
    const c = withOpponents();
    const obj = makePvpObjective({ kind: 'pvp-winrate' }, resolvePvpTarget({ kind: 'pvp', opponentIds: ['even'], seats: 'both' }, c), { closedFormDps: () => 1, ehpProxy: () => 1 });
    const y = { main: [[0, 0, 0, 0], [0, 0, 0, 0]], side: { margin: [[-0.5, -0.4, -0.6, -0.5], [-0.3, -0.2, -0.3, -0.4]] }, n: 4 };
    const x = { ...y, side: { margin: y.side.margin.map((l) => l.map((v, i) => v + 0.1 + i * 0.01)) } };
    expect(obj.contrastMargin(y, y).delta).toBe(0);
    const d = obj.contrastMargin(x, y);
    expect(d.delta).toBeCloseTo(0.115);
    expect(d.lo).toBeGreaterThan(0);
    expect(d.ref).toBeCloseTo(-0.4);
  });
});

describe('stat weights on a PVP goal', () => {
  it('buckets by win rate', () => {
    expect([1, PVP_BUCKET.beaten, 0.5, PVP_BUCKET.reach, 0].map(bucketOf)).toEqual(['beaten', 'beaten', 'contested', 'reach', 'reach']);
  });

  it('sorts the opponents, skips the beaten ones in the probes, and gives a table per bucket and opponent', async () => {
    const c = withOpponents();
    const request = statWeightsRequest(c, 'p1', { goal: ALL, precision: 'quick' });
    request.n = 24;
    request.probes = request.probes.filter((p) => ['totalAttackPercent', 'totalCritChance'].includes(p.key));
    const targets = [];
    let last = null;
    const r = await runStatWeights(request, {
      onProgress: (p) => { last = p; },
      sample: (fighter, from, to, o) => {
        targets.push(o.target ?? null);
        return makeObjective(ALL.objective, resolveTarget(o.target ?? ALL.target, { character: c })).sample(fighter, { seed: request.seed, from, to });
      },
    });
    expect(r.aborted).toBe(false);
    expect(Object.fromEntries(r.opponents.map((o) => [o.id, o.bucket]))).toEqual({ weak: 'beaten', even: 'contested', strong: 'reach' });
    expect(r.opponents.find((o) => o.id === 'strong').margin).toBeLessThan(0);
    // the base fights everyone; every probe fights the narrowed target
    expect(targets[0]).toBeNull();
    expect(targets.slice(1).every((t) => t.all === true && t.skip.join() === 'weak')).toBe(true);
    expect(last).toMatchObject({ done: 24 * (6 + 4 * request.probes.length), total: 24 * (6 + 4 * request.probes.length) });
    expect(r.views.map((v) => [v.id, v.kind, v.measure])).toEqual([
      ['contested', 'bucket', 'win'], ['reach', 'bucket', 'margin'], ['opp:even', 'opponent', 'win'], ['opp:strong', 'opponent', 'margin'],
    ]);
    // the result's own table is the contested bucket's
    expect(r).toMatchObject({ view: 'contested', measure: 'win', scale: 'points' });
    expect(r.stats).toEqual(r.views[0].stats);
    for (const v of r.views) {
      expect(v.stats.map((s) => s.key).sort()).toEqual(['totalAttackPercent', 'totalCritChance']);
      expect(v.stats.every((s) => s.points.length === 3)).toBe(true);
    }
    // more Attack closes the gap on the wall: nine rolls leave it measurably less health
    const wall = r.views[1].stats.find((s) => s.key === 'totalAttackPercent');
    expect(wall.points[2].est).toBeGreaterThan(0);
    expect(wall.points[2].measurable).toBe(true);
    expect(stoneScore({ id: 's', type: 'PVE_ATTACK', activated: true, quality: 60, amplifyLevel: 0, stats: [{ type: r.stats[0].type, value: r.stats[0].roll }] }, r)).not.toBeNull();
  }, 60000);

  it('with every opponent beaten there is nothing to probe', async () => {
    const c = withOpponents();
    const request = statWeightsRequest(c, 'p1', { goal: { ...ALL, target: { kind: 'pvp', opponentIds: ['weak'], seats: 'both' } }, precision: 'quick' });
    request.n = 16;
    let calls = 0;
    const obj = makeObjective(ALL.objective, resolveTarget(request.goal.target, { character: c }));
    const r = await runStatWeights(request, { sample: (f, from, to) => { calls++; return obj.sample(f, { seed: 1, from, to }); } });
    expect(calls).toBe(1);
    expect(r).toMatchObject({ aborted: false, stats: [], views: [] });
    expect(r.opponents[0].bucket).toBe('beaten');
  });
});
