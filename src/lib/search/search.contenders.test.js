import { describe, it, expect, vi } from 'vitest';
import { optimize } from './search.js';
import { BLOCKS, createBuildSpace } from './space.js';
import { canonicalise } from './effect.js';
import { fixtureCharacter } from '../build/fixtures.js';

const races = vi.hoisted(() => []);
vi.mock('./race.js', async (original) => {
  const mod = await original();
  return { ...mod, race: async (arms, o) => {
    const r = await mod.race(arms, o);
    races.push({ arms, r });
    return r;
  } };
});

describe('optimize: a race that beats the incumbent but accepts nothing (simulation.md §Search, Finalists)', { timeout: 120000 }, () => {
  it('its winner goes to Minimise, although the accept compare on its own fights did not agree', async () => {
    const character = fixtureCharacter('WARRIOR');
    const space = Object.fromEntries(BLOCKS.map((b) => [b, ['talents', 'relics', 'pet'].includes(b)]));
    let cp = null;
    await optimize({ character, presetId: 'p1', target: { kind: 'dummy', seconds: 10 }, space, effort: { level: 'quick', n0: 8, maxN: 64, randomStarts: 0 }, seed: 3 },
      { onCheckpoint: (c) => { cp ??= c; } });
    const s = createBuildSpace(character, 'p1', { toggles: space });
    const keyOf = (arm) => s.key(canonicalise(s, s.start, arm.cand).candidate);
    // races around a build the search ended on, whose incumbent left the race: not the winner, a tie or still open
    const beaten = races.filter(({ arms, r }) => cp.finalists.includes(arms[0].key)
      && r.winner !== 0 && !r.ties.includes(0) && !r.unresolved.some((u) => u.i === 0));
    expect(beaten.length).toBeGreaterThan(0);
    for (const { arms, r } of beaten) expect(cp.finalists).toContain(keyOf(arms[r.winner]));
  });
});
