// Worker task 'statWeights': runs through the registry on the goal's own fights, reports progress, cancels with
// partial stats, and gives the same numbers on a pool as inline (simulation.md §Stat weights, §Worker pool).
import { describe, it, expect } from 'vitest';
import { runTask } from './index.js';
import { runOptimizerTask } from '../optimizerClient.js';
import { probeStats } from '../features/statWeights.js';
import { fakePoolFactory } from './fakePoolWorker.js';

const stats = (o = {}) => ({
  totalHp: 10000, totalAttack: 1000, totalAttackSpeed: 1, totalDoubleHit: 0, totalCritChance: 10,
  totalCritDamage: 1.5, totalLifesteal: 0, totalHpRegen: 0, totalDamageReduction: 0, totalBlockChance: 30,
  totalMissChance: 0, totalBlindChance: 0, totalParalyzeChance: 0, totalPenetration: 0,
  totalPvpAttack: 0, totalPvpDefense: 0, ...o,
});
const base = { stats: stats(), class: 'WARRIOR', spec: null, sigils: [] };
const probe = (key, amount, rolls) => ({ key, stat: key, type: key, label: key, roll: amount / rolls, rolls, fighter: { ...base, stats: probeStats(base.stats, key, amount) } });
const request = (o = {}) => ({
  mode: 'statWeights', base, seed: 5, n: 16, goal: { target: { kind: 'dummy', seconds: 5 }, objective: { kind: 'dps' } },
  probes: [probe('totalAttack', 100, 1), probe('totalAttack', 300, 3), probe('totalCritChance', 2.5, 1), probe('totalCritChance', 7.5, 3)],
  ...o,
});

describe('statWeights task', () => {
  it('measures every stat on the goal and reports progress in fights, ending done', async () => {
    const seen = [];
    const r = await runTask('statWeights', request(), { onProgress: (p) => seen.push(p) });
    expect(r.aborted).toBe(false);
    expect(r.stats.map((s) => s.key).sort()).toEqual(['totalAttack', 'totalCritChance']);
    expect(r.label).toMatch(/Training dummy|dummy/i);
    expect(seen.at(-1).done).toBe(seen.at(-1).total);
    expect(seen.at(-1).total).toBe(16 * 5);
    expect(seen.at(-1).phases.every((p) => p.state === 'done')).toBe(true);
  });

  it('gives the same result on a worker pool as inline', async () => {
    const inline = await runTask('statWeights', request());
    const pooled = await runTask('statWeights', request(), { pool: fakePoolFactory(3) });
    expect(pooled).toEqual(inline);
  });

  it('cancel resolves with the stats finished so far and aborted: true', async () => {
    const { promise, cancel } = runOptimizerTask(request({ n: 200000 }));
    setTimeout(cancel, 80);
    const r = await promise;
    expect(r.aborted).toBe(true);
    expect(r.stats.length).toBeLessThan(2);
  });

  it('refuses a request without a base Fighter or a goal', async () => {
    await expect(runTask('statWeights', { probes: [] })).rejects.toThrow(/base Fighter/);
    await expect(runTask('statWeights', { base, probes: [] })).rejects.toThrow(/goal/);
  });
});
