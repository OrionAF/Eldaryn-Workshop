// The Duel page's Fortress boss run: the same fights the Optimiser's Fortress target draws, summarised as raw damage.
import { describe, it, expect } from 'vitest';
import { runTask } from './index.js';
import { summary } from './fortressDuel.js';
import { simulateFortressBoss } from '../engine/pve/fortressBoss.js';
import { fightRng } from '../engine/rng.js';
import { meanCI } from '../engine/metrics.js';

const fighter = (o = {}) => ({
  class: 'WARRIOR', spec: null, sigils: [],
  stats: { totalHp: 50000, totalAttack: 1000, totalAttackSpeed: 1.3, totalCritChance: 0.3, totalCritDamage: 1.5, totalDoubleHit: 0.1, ...o },
});

describe('fortressDuel task', () => {
  it('fight i is simulateFortressBoss with fightRng(seed, i): the mean is the Optimiser\'s damage for the build', async () => {
    const f = fighter();
    const r = await runTask('fortressDuel', { fighter: f, group: 'TOP', n: 24, seed: 7 });
    const direct = Array.from({ length: 24 }, (_, i) => simulateFortressBoss({ fighter: f, group: 'TOP', rng: fightRng(7, i) }).damageDealt);
    expect(r.n).toBe(24);
    expect(r.mean).toBe(meanCI(direct).mean);
    expect(r.lo).toBeLessThan(r.mean);
    expect(r.hi).toBeGreaterThan(r.mean);
    expect(r.p10).toBeLessThanOrEqual(r.p90);
    expect(r).toMatchObject({ diedShare: 0, killedShare: 0, meanMs: 60000, aborted: false });
  });

  it('a player the boss kills stops scoring: the fight is shorter and counts as a death', async () => {
    const r = await runTask('fortressDuel', { fighter: fighter({ totalHp: 3000 }), group: 'CORE', n: 8, seed: 1 });
    expect(r.diedShare).toBe(1);
    expect(r.meanMs).toBeLessThan(60000);
  });

  it('trace adds one logged fight; n: 0 runs only that fight', async () => {
    const r = await runTask('fortressDuel', { fighter: fighter(), group: 'BOTTOM', n: 0, seed: 3, trace: true, traceSeed: 9 });
    expect(r.n).toBe(0);
    expect(r.mean).toBeNull();
    expect(r.trace.at(-1).type).toBe('time_up');
    expect(r.traceResult).toMatchObject({ totalDuration: 60000, playerDied: false });
    expect(r.traceResult.damageDealt).toBeGreaterThan(0);
    expect(r.traceResult.combatLog).toBeUndefined();
  });

  it('progress carries one phase; an unknown fortress is refused', async () => {
    const seen = [];
    await runTask('fortressDuel', { fighter: fighter(), group: 'TOP', n: 5 }, { onProgress: (p) => seen.push(p) });
    expect(seen.at(-1)).toMatchObject({ done: 5, n: 5, phases: [{ id: 'boss', state: 'done', done: 5, total: 5 }] });
    await expect(runTask('fortressDuel', { fighter: fighter(), group: 'LEFT', n: 1 })).rejects.toThrow(/unknown Fortress boss group/);
    await expect(runTask('fortressDuel', { group: 'TOP' })).rejects.toThrow(/fighter is required/);
  });

  it('an aborted run summarises the fights finished and posts its checkpoint', async () => {
    const ac = new AbortController();
    const cps = [];
    const run = runTask('fortressDuel', { fighter: fighter(), group: 'TOP', n: 100000 }, { signal: ac.signal, onCheckpoint: (c) => cps.push(c), onProgress: () => ac.abort() });
    const r = await run;
    expect(r.aborted).toBe(true);
    expect(r.n).toBeLessThan(100000);
    expect(cps).toEqual([{ phase: 'boss', done: r.n }]);
  });

  it('summary of an empty chunk has no figures', () => {
    expect(summary({ main: [[]], side: {} }, false)).toMatchObject({ n: 0, mean: null, diedShare: null });
  });
});
