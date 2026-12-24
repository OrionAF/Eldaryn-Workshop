import { describe, it, expect } from 'vitest';
import {
  stoneCheckFights, stoneCheckRequest, stoneCheckInputs, stoneFighters, runStoneCheck, stoneMarks, levelOrder, stepGain, expectedDust, isBuilt, builtStone, checkedStones,
} from './stoneCheck.js';
import { cloneAsOpponent } from './duel.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { buildFighter } from '../build/fighter.js';
import { normaliseCharacter } from '../model/index.js';
import { BASE_SLOTS } from '../game/gear.js';
import { mulberry32 } from '../engine/rng.js';

const stone = (id, type, o = {}) => ({ id, type: 'MYTHIC', activated: true, quality: 100, amplifyLevel: 7, stats: [{ type, value: 99 }], ...o });
/** The Warrior fixture with `stones` as its pool, the first nine socketed in Set 1. */
function withStones(stones, o = {}) {
  const raw = JSON.parse(JSON.stringify(fixtureCharacter('WARRIOR')));
  raw.presets = raw.presets.map((p) => ({ ...p, sheet: null }));
  raw.enchantStones = stones;
  raw.equipment.set1.enchantSlots = Object.fromEntries(BASE_SLOTS.map((s, i) => [s, stones[i]?.id ?? null]));
  raw.equipment.set2.enchantSlots = {};
  return normaliseCharacter({ ...raw, ...o });
}
/**
 * Fights that need no engine: a boss fight's damage is `worth(stats, target)`, with the same draw for every build.
 * A duel is won when that beats the draw.
 */
const paper = (worth, seen = []) => (goals) => ({
  async sample(k, f, from, to) {
    seen.push(to - from);
    const w = worth(f.stats, goals[k].target);
    const draws = Array.from({ length: to - from }, (_, i) => mulberry32(from + i + 1)());
    return goals[k].target.kind === 'pvp'
      ? { main: [draws.map((d) => (d < w ? 1 : 0))], side: { margin: [draws.map((d) => w - d)] }, aborted: false }
      : { main: [draws.map((d) => w * (1 + 0.02 * d))], side: {}, aborted: false };
  },
  close() {},
});

describe('the fights of a check', () => {
  const c = fixtureCharacter('WARRIOR');
  const foe = (id, cls, spec) => ({ ...cloneAsOpponent(fixtureCharacter(cls), 'p1', spec, id), id });

  it('sorts the saved opponents by class, a Mystic by spec, and adds the bosses; no Celestial Trial, no dungeon', () => {
    const blank = foe('blank', 'SENTINEL', 'SENTINEL_DISRUPTION');
    blank.sheet.values = {};
    const saved = normaliseCharacter({ ...c, opponents: [foe('m', 'MYSTIC', 'MYSTIC_MAGE'), foe('d', 'MYSTIC', 'MYSTIC_DRUID'), foe('w1', 'WARRIOR', 'WARRIOR_TANK'), foe('w2', 'WARRIOR', 'WARRIOR_DPS'), blank] });
    const fights = stoneCheckFights(saved);
    expect(fights.map((f) => [f.id, f.opponents ?? null])).toEqual([['mages', ['m']], ['druids', ['d']], ['warriors', ['w1', 'w2']], ['damage', null], ['wrath', null]]);
    expect(fights.flatMap((f) => f.targets ?? []).map((t) => t.kind)).toEqual(['dummy', 'fortressBoss', 'worldBoss', 'worldBoss']);
    expect(stoneCheckRequest(saved, 'p1', { fights: ['wrath'] }).fights.map((f) => f.id)).toEqual(['wrath']);
  });
});

describe('levelling', () => {
  it('counts the Dust a level takes with its failed tries', () => {
    expect(expectedDust(7)).toBe(0);
    expect(expectedDust(0)).toBeCloseTo(1 + 1 / 0.9 + 1 / 0.8 + 1 / 0.7 + 2 / 0.6 + 2 / 0.5 + 3 / 0.4);
    expect(expectedDust(4)).toBeCloseTo(2 / 0.6 + 2 / 0.5 + 3 / 0.4);
  });
  it('a built stone is Q100 and at least +7', () => {
    expect(isBuilt(stone('a', 'CRIT_CHANCE'))).toBe(true);
    expect(isBuilt(stone('a', 'CRIT_CHANCE', { quality: 99 }))).toBe(false);
    expect(builtStone(stone('a', 'CRIT_CHANCE', { quality: 3, amplifyLevel: 9 }))).toMatchObject({ quality: 100, amplifyLevel: 9 });
  });
});

describe('the build a stone is tried in', () => {
  it('is the preset itself when it holds the same stones, whatever sockets they are in', () => {
    const c = withStones(['ATTACK_PERCENT', 'CRIT_CHANCE', 'HEALTH_PERCENT'].map((t, i) => stone(`s${i}`, t)));
    const fighterOf = stoneFighters(c, 'p1');
    expect(fighterOf(c.enchantStones).stats).toEqual(buildFighter(c, 'p1').stats);
    expect(fighterOf([...c.enchantStones].reverse()).stats).toEqual(buildFighter(c, 'p1').stats);
    expect(fighterOf([]).stats.totalAttack).toBeLessThan(buildFighter(c, 'p1').stats.totalAttack);
  });
});

/** Nine good stones, two of them low; a twin of a good one; two that never help. */
const pool = () => [
  ...Array.from({ length: 7 }, (_, i) => stone(`good${i}`, 'ATTACK_PERCENT')),
  stone('raw', 'ATTACK_PERCENT', { quality: 20, amplifyLevel: 0, stats: [{ type: 'ATTACK_PERCENT', value: 1 }] }),
  stone('plain', 'ATTACK_PERCENT', { amplifyLevel: 0 }),
  stone('bad0', 'HP_REGEN'), stone('bad1', 'HP_REGEN'), stone('bad2', 'HP_REGEN'),
  stone('asleep', 'ATTACK_PERCENT', { activated: false, stats: [] }),
];
const check = (c, o = {}, worth = (s) => s.totalAttack) => runStoneCheck({ ...stoneCheckRequest(c, 'p1', { fights: ['wrath'], precision: 'quick' }), ...o }, { open: paper(worth) });

describe('a check', () => {
  it('finds the best nine from any start, and says keep, level or grind', async () => {
    const stones = pool();
    // the useless ones are socketed, so the search has to leave its start
    const c = withStones([...stones.slice(9, 12), ...stones.slice(0, 6), ...stones.slice(6, 9), ...stones.slice(12)]);
    const r = await check(c);
    const nine = ['good0', 'good1', 'good2', 'good3', 'good4', 'good5', 'good6', 'plain', 'raw'];
    expect(r.aborted).toBe(false);
    expect(r.fights).toHaveLength(1);
    expect([...r.fights[0].now.ids].sort()).toEqual(nine);
    expect([...r.fights[0].built.ids].sort()).toEqual(nine);
    expect(r.fights[0].start.value).toBeCloseTo(100);
    expect(r.fights[0].now.value).toBeGreaterThan(100);
    expect(r.fights[0].built.value).toBeGreaterThan(r.fights[0].now.value);
    expect(r.stones.asleep).toBeUndefined();

    const free = { ...c, equipment: { ...c.equipment, set1: { ...c.equipment.set1, enchantSlots: {} } } };
    const marks = stoneMarks(r, free);
    const of = (mark) => [...marks].filter(([, m]) => m.mark === mark).map(([id]) => id).sort();
    expect(of('grind')).toEqual(['bad0', 'bad1', 'bad2']);
    expect(of('level')).toEqual(['plain', 'raw']);
    expect(of('keep')).toEqual(nine.slice(0, 7));
    expect(marks.get('bad0').dust).toBe(3); // a Mythic stone's yield
    // Q100 needs Dust alone; the raw one can take Dust as it is, or Essence first
    expect(marks.get('plain').steps.map((s) => [s.as, !!s.essence])).toEqual([['full', false]]);
    expect(marks.get('raw').steps.map((s) => [s.as, !!s.essence])).toEqual([['dust', false], ['full', true]]);
    const order = levelOrder(marks);
    expect(order.dust.map((x) => x.id)).toEqual(['plain', 'raw']);
    expect(order.essence.map((x) => x.id)).toEqual(['raw']);
    expect(stepGain(order.essence[0].step)).toBeGreaterThan(stepGain(order.dust[1].step));
  });

  it('never marks a socketed stone or one in a named set as grind, and leaves a stone it has not seen unmarked', async () => {
    const stones = pool();
    const c = withStones(stones, { stoneSets: { sets: [{ id: 'x', name: 'Tank', stoneIds: ['bad1'] }], defence: null } });
    const r = await check(c);
    const later = normaliseCharacter({ ...c, enchantStones: [...c.enchantStones, stone('new', 'CRIT_CHANCE')] });
    later.equipment.set2.enchantSlots.WEAPON = 'bad0';
    const marks = stoneMarks(r, later);
    expect(marks.get('bad0')).toMatchObject({ mark: 'keep', held: ['socketed'] });
    expect(marks.get('bad1')).toMatchObject({ mark: 'keep', held: ['Tank'] });
    expect(marks.get('bad2').mark).toBe('grind');
    expect(marks.has('new')).toBe(false);
    expect(stoneMarks({ ...r, aborted: true }, c).size).toBe(0);
  });

  it('a stone that is no worse than one of the nine is a spare to keep, not to grind', async () => {
    const stones = [...Array.from({ length: 10 }, (_, i) => stone(`s${i}`, 'ATTACK_PERCENT', { stats: [{ type: 'ATTACK_PERCENT', value: 99 }, ...(i === 9 ? [] : [{ type: 'HP_REGEN', value: 99 }])] })), stone('bad', 'HP_REGEN')];
    const r = await check(withStones(stones));
    // the player's own nine stay: the tenth is as good, not better
    expect([...r.fights[0].now.ids].sort()).toEqual(stones.slice(0, 9).map((s) => s.id));
    const marks = stoneMarks(r, withStones(stones));
    expect(marks.get('s9')).toMatchObject({ mark: 'keep', spare: ['wrath'] });
    expect(marks.get('bad').mark).toBe('grind');
  });

  it('counts each boss of a fight type equally, whatever its damage', async () => {
    const c = withStones(pool());
    const worth = (s, t) => (t.kind === 'dummy' ? 1e6 * s.totalAttack : t.kind === 'fortressBoss' ? s.totalAttack : 5);
    const r = await check(c, { fights: stoneCheckFights(c).filter((f) => f.id === 'damage') }, worth);
    const gain = (n) => n - 100;
    const dummy = await check(c, { fights: [{ ...stoneCheckFights(c)[0], targets: [{ kind: 'dummy' }] }] }, worth);
    expect(gain(r.fights[0].built.value)).toBeCloseTo((2 / 3) * gain(dummy.fights[0].built.value), 1);
  });

  it('says what is missing', async () => {
    const c = withStones(pool());
    await expect(check(c, { fights: [] })).rejects.toThrow(/at least one kind of fight/);
    await expect(check(withStones([]))).rejects.toThrow(/no stone with stats/);
    expect(checkedStones(c).map((s) => s.id)).not.toContain('asleep');
  });

  it('works with fewer than nine stones and with none socketed', async () => {
    const c = withStones([stone('a', 'ATTACK_PERCENT'), stone('b', 'HP_REGEN')]);
    c.equipment.set1.enchantSlots = {};
    const r = await check(c);
    expect(r.fights[0].start).toBeNull();
    expect([...r.fights[0].now.ids].sort()).toEqual(['a', 'b']);
    expect(stoneMarks(r, c).get('b').mark).toBe('keep'); // a socket is free for it
  });
});

describe('the order to level in', () => {
  const step = (o, ...deltas) => ({ as: 'full', dust: 20, ...o, gains: Object.fromEntries(deltas.map((d, i) => [`f${i}`, d])) });
  it('ignores gains that are not clear or too small to show, and puts the better of two twins first', () => {
    expect(stepGain(step({}, { delta: 2, clear: 1 }, { delta: 0.04, clear: 1 }, { delta: 3, clear: 0 }, { delta: -1, clear: -1 }))).toBe(2);
    const marks = new Map([['low', 23], ['high', 64], ['best', 5]].map(([id, quality]) => [id, { quality, steps: [step({ essence: true }, { delta: id === 'best' ? 9 : 4, clear: 1 })] }]));
    expect(levelOrder(marks).essence.map((r) => r.id)).toEqual(['best', 'high', 'low']);
  });
});

describe('PVP', () => {
  const clone = (id, k) => {
    const o = { ...cloneAsOpponent(fixtureCharacter('WARRIOR'), 'p1', 'WARRIOR_TANK', id), id };
    for (const key of ['totalHp', 'totalAttack']) o.sheet.values[key] = Math.round(o.sheet.values[key] * k);
    return o;
  };
  const request = (opponents) => ({ ...stoneCheckRequest(withStones(pool().slice(0, 10), { opponents }), 'p1', { fights: ['warriors'] }), effort: { search: { duels: 8, each: 4, boss: 4 }, final: { duels: 24, each: 12, boss: 12 } } });

  it('leaves out the opponents you already beat, and skips a class you beat altogether', async () => {
    const r = await runStoneCheck(request([clone('weak', 0.1), clone('wall', 3)]));
    expect(r.fights[0]).toMatchObject({ against: 1, beaten: [{ id: 'weak', winRate: 1 }] });
    expect(r.fights[0].now.ids).toHaveLength(9);
    const all = await runStoneCheck(request([clone('weak', 0.1)]));
    expect(all.fights[0]).toMatchObject({ against: 0, now: null, built: null });
    // nothing was tried there, so no stone may be called useless: the set that wins is kept, the rest is unmarked
    const c = withStones(pool().slice(0, 10));
    const marks = stoneMarks(all, { ...c, equipment: { ...c.equipment, set1: { ...c.equipment.set1, enchantSlots: {} } } });
    expect(marks.size).toBe(9);
    expect([...marks.values()].every((m) => m.mark === 'keep' && m.fights.join() === 'warriors')).toBe(true);
  }, 60_000);
});

describe('staleness', () => {
  const base = withStones(pool());
  const inputs = (c) => stoneCheckInputs(stoneCheckRequest(c, 'p1'));
  it('swapping stones, stone sets and names leave a check valid', () => {
    const c = JSON.parse(JSON.stringify(base));
    c.equipment.set1.enchantSlots = { WEAPON: 'bad0' };
    c.stoneSets.sets = [{ id: 'x', name: 'New', stoneIds: ['bad0'] }];
    c.name = 'Other';
    expect(inputs(c)).toBe(inputs(base));
  });
  it('a stone, the build or an opponent that changed does not', () => {
    const edit = (f) => { const c = JSON.parse(JSON.stringify(base)); f(c); return inputs(c); };
    expect(edit((c) => { c.enchantStones[8].amplifyLevel = 1; })).not.toBe(inputs(base));
    expect(edit((c) => { c.enchantStones.push(stone('new', 'CRIT_CHANCE')); })).not.toBe(inputs(base));
    expect(edit((c) => { c.baseResidual.attack += 500; })).not.toBe(inputs(base));
    expect(edit((c) => { c.opponents.push({ ...cloneAsOpponent(fixtureCharacter('WARRIOR'), 'p1', 'WARRIOR_TANK', 'o'), id: 'o' }); })).not.toBe(inputs(base));
  });
});
