// Worker task 'fortressDuel': my preset against a clan-war Fortress boss, n times (simulation.md §Fortress boss).
// request: { fighter: Fighter, group: 'TOP'|'BOTTOM'|'CORE', n?: 3000, seed?: 1, trace?: boolean, traceSeed?: any }
// result:  { n, mean, lo, hi, sd, p10, p90, diedShare, killedShare, meanMs, aborted } over the boss HP lost per
//          fight (the raw damage; `lo`/`hi` the 95 % interval on the mean), plus `trace` (the rows of one
//          fight seeded hashSeed(traceSeed ?? seed, 'trace')) and `traceResult` when requested.
//          Cancelling returns the summary of the fights finished with aborted: true.
// progress: { done, n, phases } with one phase, in the A.10 shape for the job tray.
// checkpoint: posted once on cancel as { phase, done }. Fights are indexed by (seed, i), so a resume re-runs
//          from fight 0 and equals an uninterrupted run; nothing else is kept.
// The clan's credit (shield, defender kills, stars) only scales the result, so it is not part of a run:
// features/fortressDuel.js applies it to the summary.
// The fights run on the job's pool (ctx.pool, tasks/pool.js; inline without one) through KERNELS.fortress.

import { meanCI, quantile } from '../engine/metrics.js';
import { simulateFortressBoss, FORTRESS_BOSS_GROUPS } from '../engine/pve/fortressBoss.js';
import { mulberry32, hashSeed } from '../engine/rng.js';
import { duelFighter } from '../features/duel.js';
import { poolScope } from './pool.js';

const PHASE = 'boss';

export async function fortressDuel(request, { signal, onProgress, onCheckpoint, pool } = {}) {
  const { seed = 1, n = 3000, trace = false, traceSeed, group } = request;
  if (!request.fighter) throw new Error('fortressDuel: a fighter is required');
  if (!FORTRESS_BOSS_GROUPS.includes(group)) throw new Error(`fortressDuel: unknown Fortress boss group '${group}'`);

  let done = 0;
  const phases = (state) => [{ id: PHASE, label: 'Boss fights', state, done, total: n }];
  const scope = poolScope(pool);
  let out;
  try {
    if (n > 0) {
      const c = await scope.open('fortress', { fighter: request.fighter }).run({ group, seed }, 0, n, {
        signal,
        onProgress: (d) => {
          done = d;
          onProgress?.({ done, n, phases: phases('current') });
        },
      });
      out = summary(c, c.aborted || signal?.aborted === true);
    } else {
      out = summary({ main: [[]], side: {} }, false);
    }
  } finally {
    scope.close();
  }
  if (out.aborted) {
    onCheckpoint?.({ phase: PHASE, done });
  } else {
    done = n;
    onProgress?.({ done: n, n, phases: phases('done') });
  }
  if (!trace) return out;
  const t = simulateFortressBoss({ fighter: duelFighter(request.fighter), group, rng: mulberry32(hashSeed(traceSeed ?? seed, 'trace')), log: true });
  const { combatLog, ...traceResult } = t;
  return { ...out, trace: combatLog, traceResult: { ...traceResult, totalDuration: t.timeMs } };
}

const share = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** The summary of a KERNELS.fortress chunk: the raw damage per fight, and how the fights ended. */
export function summary(c, aborted) {
  const damage = c.main[0] ?? [];
  const times = c.side.ms?.[0] ?? [];
  if (!damage.length) return { n: 0, mean: null, lo: null, hi: null, sd: null, p10: null, p90: null, diedShare: null, killedShare: null, meanMs: null, aborted };
  const m = meanCI(damage);
  return {
    n: m.n, mean: m.mean, lo: m.lo, hi: m.hi, sd: m.sd,
    p10: quantile(damage, 0.1), p90: quantile(damage, 0.9),
    diedShare: share(c.side.died?.[0] ?? []), killedShare: share(c.side.killed?.[0] ?? []),
    meanMs: times.length ? meanCI(times).mean : null,
    aborted,
  };
}
