// Worker task 'stoneCheck': runs through the registry on real fights, gives the same result on a pool as inline,
// reports progress and cancels (simulation.md §Stone check, §Worker pool).
import { describe, it, expect } from 'vitest';
import { runTask } from './index.js';
import { runOptimizerTask } from '../optimizerClient.js';
import { stoneCheckRequest } from '../features/stoneCheck.js';
import { cloneAsOpponent } from '../features/duel.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { normaliseCharacter } from '../model/index.js';
import { BASE_SLOTS } from '../game/gear.js';
import { fakePoolFactory } from './fakePoolWorker.js';

const TYPES = ['ATTACK_PERCENT', 'CRIT_CHANCE', 'HEALTH_PERCENT', 'HP_REGEN'];
function request(o = {}) {
  const raw = JSON.parse(JSON.stringify(fixtureCharacter('WARRIOR')));
  raw.enchantStones = Array.from({ length: 11 }, (_, i) => ({ id: `s${i}`, type: 'MYTHIC', activated: true, quality: i % 2 ? 100 : 40, amplifyLevel: i % 3, stats: [{ type: TYPES[i % 4], value: 2 }] }));
  raw.equipment.set1.enchantSlots = Object.fromEntries(BASE_SLOTS.map((s, i) => [s, `s${i}`]));
  raw.opponents = [{ ...cloneAsOpponent(raw, 'p1', 'WARRIOR_TANK', 'Mirror'), id: 'even' }];
  const c = normaliseCharacter(raw);
  const effort = { search: { duels: 4, each: 4, boss: 4 }, final: { duels: 12, each: 12, boss: 8 } };
  return { ...stoneCheckRequest(c, 'p1', { fights: ['warriors', 'wrath'] }), effort, ...o };
}

describe('stoneCheck task', () => {
  it('gives the same result on a worker pool as inline, with progress that ends done', async () => {
    const seen = [];
    const inline = await runTask('stoneCheck', request(), { onProgress: (p) => seen.push(p) });
    expect(inline.aborted).toBe(false);
    expect(inline.fights.map((f) => [f.id, f.now.ids.length, f.built.ids.length])).toEqual([['warriors', 9, 9], ['wrath', 9, 9]]);
    expect(seen.at(-1)).toMatchObject({ done: 300, total: 300 });
    expect(seen.at(-1).phases.map((p) => p.state)).toEqual(['done', 'done', 'done']);
    expect(seen.every((p, i) => !i || (p.done >= seen[i - 1].done && p.fights >= seen[i - 1].fights))).toBe(true);
    const pooled = await runTask('stoneCheck', request(), { pool: fakePoolFactory(3) });
    expect(pooled).toEqual(inline);
  }, 60_000);

  it('cancel resolves with aborted: true', async () => {
    const big = { duels: 1e6, each: 1e6, boss: 1e6 };
    const { promise, cancel } = runOptimizerTask(request({ effort: { search: big, final: big } }));
    setTimeout(cancel, 80);
    expect((await promise).aborted).toBe(true);
  });

  it('refuses a request without a character', async () => {
    await expect(runTask('stoneCheck', { fights: [] })).rejects.toThrow(/character/);
  });
});
