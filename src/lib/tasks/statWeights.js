// Worker task 'statWeights' (backlog §9): what full stone rolls of each stat are worth to one preset on a goal.
// request: features/statWeights.js statWeightsRequest() ({base, probes, goal, partner, character, n, seed});
//          result: runStatWeights()'s {label, unit, scale, base, stats, aborted}.
// Contract: docs/Reference/simulation.md §Stat weights. Progress is {done, total, phases} in fights.
// Cancelling resolves with the stats finished so far and aborted: true. No checkpoint: every fight is
// indexed by (seed, i), so a resumed job re-runs from the start and equals an uninterrupted one.
// The fights run on the job's pool (ctx.pool, tasks/pool.js; inline without one): KERNELS.objective,
// prepared once per worker with the goal's target and objective, as the Optimiser's and Drop Check's are.
import { runStatWeights, resolveGoal } from '../features/statWeights.js';
import { poolScope } from './pool.js';

export async function statWeights(request, { signal, onProgress, pool } = {}) {
  if (!request?.base) throw new Error('statWeights: base Fighter is required');
  if (!Array.isArray(request.probes)) throw new Error('statWeights: probes are required');
  if (!request.goal?.target || !request.goal?.objective) throw new Error('statWeights: a goal is required');
  const { character = null, partner = null, seed = 1 } = request;
  const scope = poolScope(pool);
  // one prepared kernel per target: the goal's own, and a PVP goal narrowed to the opponents still worth fighting
  const fights = new Map();
  let own = null;
  const sample = (fighter, from, to, { signal: s, target } = {}) => {
    const key = target ? JSON.stringify(target) : '';
    if (!fights.has(key)) {
      own ??= resolveGoal(request).goal;
      fights.set(key, scope.open('objective', { target: target ?? own.target, objective: own.objective, character, partner }));
    }
    return fights.get(key).run({ fighter, seed }, from, to, { signal: s });
  };
  try {
    return await runStatWeights(request, { signal, onProgress, sample });
  } finally {
    scope.close();
  }
}
