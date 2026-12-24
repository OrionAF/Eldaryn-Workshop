// Worker task 'stoneCheck': which owned stones to keep, level or grind.
// request: features/stoneCheck.js stoneCheckRequest(); result: runStoneCheck()'s. Contract: simulation.md §Stone check.
// Cancelling resolves with the fight types finished so far and aborted: true. No checkpoint: every fight is indexed
// by (seed, i), so a resumed job re-runs from the start and equals an uninterrupted one.
// The fights run on the job's pool (KERNELS.objective, one pool per target). A fight type opens its pools and closes
// them again, so no more than its own are up at once.
import { runStoneCheck } from '../features/stoneCheck.js';
import { poolScope } from './pool.js';

export async function stoneCheck(request, { signal, onProgress, pool } = {}) {
  if (!request?.character) throw new Error('stoneCheck: a character is required');
  const scopes = new Set();
  const open = (goals, { character, seed }) => {
    const scope = poolScope(pool);
    scopes.add(scope);
    const pools = goals.map((g) => scope.open('objective', { ...g, character, partner: null }));
    return {
      sample: (k, fighter, from, to, { signal: s } = {}) => pools[k].run({ fighter, seed }, from, to, { signal: s }),
      close: () => { scope.close(); scopes.delete(scope); },
    };
  };
  try {
    return await runStoneCheck(request, { signal, onProgress, open });
  } finally {
    for (const s of scopes) s.close();
  }
}
