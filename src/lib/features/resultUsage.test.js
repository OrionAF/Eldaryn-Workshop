import { describe, it, expect } from 'vitest';
import { countUsage } from './resultUsage.js';

const T = (d) => Date.parse(`2026-12-0${d}T00:00:00.000Z`);
const entry = (day, ids, kind = 'pvp', group = 'minor') => ({ group, ids, run: { at: new Date(T(day)).toISOString(), target: { kind } } });

describe('countUsage', () => {
  const entries = [entry(1, ['a']), entry(2, ['a'], 'worldBoss'), entry(3, ['a', 'b']), entry(3, ['x'], 'pvp', 'major')];

  it('counts a thing only in the results whose search had it', () => {
    const u = countUsage(entries, ['minor', 'major'], { a: T(1), late: T(3) });
    expect(u.results).toEqual({ minor: { all: 3, pvp: 2, pve: 1 }, major: { all: 1, pvp: 1, pve: 0 } });
    expect(u.of('a', 'minor')).toEqual({ picked: { all: 3, pvp: 2, pve: 1 }, results: { all: 3, pvp: 2, pve: 1 } });
    expect(u.of('late', 'minor')).toEqual({ picked: { all: 0, pvp: 0, pve: 0 }, results: { all: 1, pvp: 1, pve: 0 } });
  });
  it('a thing no result is known to have had gets no counts', () => {
    expect(countUsage(entries, ['minor', 'major']).of('new', 'minor')).toBeNull();
    expect(countUsage(entries, ['minor', 'major'], { gone: T(5) }).of('gone', 'minor')).toBeNull(); // its results were deleted
    expect(countUsage([], ['minor']).of('a', 'minor')).toBeNull();
  });
  it('an earlier pick proves the thing was there before the record', () => {
    expect(countUsage(entries, ['minor', 'major']).of('b', 'minor').results.all).toBe(1);
    expect(countUsage(entries, ['minor', 'major'], { a: T(3) }).of('a', 'minor').results.all).toBe(3);
  });
});
