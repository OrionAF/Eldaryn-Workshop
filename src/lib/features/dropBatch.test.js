import { describe, it, expect, beforeEach } from 'vitest';
import { parseDropBatch, prepareBatch, entryResults, judgeEntry, rankEntries, screenKeep, screenScore, withQualityVariants, dropKeyOf, removedDrops } from './dropBatch.js';
import { secondaryStatMaxValue, itemAtFullQuality } from '../model/equipment.js';
import { runSwapMetrics } from './swap.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { clearMetricCache } from '../engine/metrics.js';
import real from '../__fixtures__/real/drop-batch.json';

beforeEach(() => clearMetricCache());

const warrior = () => fixtureCharacter('WARRIOR');
const DUMMY = [{ id: 'dps', target: { kind: 'dummy', seconds: 10 }, objective: { kind: 'dps' } }];
const goalOpts = { goals: DUMMY, goalIdsByRealm: { base: ['dps'], oblivion: [] } };
const bagItem = (o = {}) => ({
  name: 'Test Helm', itemType: 'CELESTIAL', slot: 'HEAD', rarity: 'MYTHIC', itemLevel: 100, qualityBonus: 0, class: 'WARRIOR',
  primaryStats: { attack: 3000, hp: 20000 }, secondaryStats: [{ type: 'ATTACK_PERCENT', value: 5 }], ...o,
});

describe('parseDropBatch', () => {
  it('reads the real loot bag: four Warrior items, base realm', () => {
    const r = parseDropBatch(real, warrior());
    expect(r.error).toBeNull();
    expect(r.source).toBe('batch');
    expect(r.skipped).toEqual([]);
    expect(r.entries.map((e) => [e.name, e.slot, e.realm])).toEqual([
      ['Celestial Helmet', 'HEAD', 'base'],
      ['Abyssal Leggings', 'LEGGINGS', 'base'],
      ['Cosmic Chestplate', 'CHEST', 'base'],
      ['Dragonforged Shoulderplates', 'SHOULDERS', 'base'],
    ]);
    const helm = r.entries[0].item;
    expect(helm).toMatchObject({ rarity: 'MYTHIC', itemLevel: 100, primaryStats: { attack: 3696, hp: 17268 } });
    expect(helm.secondaryStats).toEqual([{ type: 'HEALTH_PERCENT', value: 11.5 }, { type: 'ATTACK_PERCENT', value: 3.2 }]);
  });

  it('accepts JSON text and a full game profile (its pendingItems)', () => {
    const fromText = parseDropBatch(JSON.stringify(real), warrior());
    expect(fromText.entries).toHaveLength(4);
    const profile = {
      player: { name: 'P', class: 'WARRIOR', level: 80 }, equipment: {}, pendingItems: [bagItem()],
    };
    const r = parseDropBatch(profile, warrior());
    expect(r.source).toBe('profile');
    expect(r.entries).toHaveLength(1);
  });

  it('skips an item of another class with a note, and gates the secondaries for the current class', () => {
    const r = parseDropBatch({
      pendingItems: [bagItem({ name: 'Mage Hat', class: 'MYSTIC' }), bagItem({ name: 'Mine' })],
    }, warrior());
    expect(r.entries.map((e) => e.name)).toEqual(['Mine']);
    expect(r.skipped).toEqual([{ name: 'Mage Hat', reason: expect.stringContaining('another class (MYSTIC)') }]);
  });

  it('drops secondaries the class cannot roll and counts them', () => {
    const r = parseDropBatch({
      pendingItems: [bagItem({ secondaryStats: [{ type: 'ATTACK_PERCENT', value: 5 }, { type: 'NOT_A_STAT', value: 9 }] })],
    }, warrior());
    expect(r.entries[0].item.secondaryStats).toEqual([{ type: 'ATTACK_PERCENT', value: 5 }]);
    expect(r.entries[0].dropped).toBe(1);
  });

  it('Oblivion drops are judged in the Oblivion realm when unlocked, listed as skipped when not', () => {
    const bag = { pendingItems: [bagItem()], oblivionPendingItems: [bagItem({ name: 'Void Belt', slot: 'BELT' })] };
    const open = parseDropBatch(bag, warrior());
    expect(open.entries.map((e) => [e.name, e.realm])).toEqual([['Test Helm', 'base'], ['Void Belt', 'oblivion']]);

    const locked = warrior();
    locked.oblivion = { ...locked.oblivion, unlocked: false };
    const r = parseDropBatch(bag, locked);
    expect(r.entries.map((e) => e.name)).toEqual(['Test Helm']);
    expect(r.skipped).toEqual([{ name: 'Void Belt', reason: expect.stringContaining('not unlocked') }]);
  });

  it('a Rift hunt response lists the Rift bag under pendingItems: each item goes to its own realm', () => {
    const rift = (o) => bagItem({ realm: 'OBLIVION', ...o });
    const hunt = { realm: 'OBLIVION', pendingItems: [rift({ id: 'a', name: 'Rift Core', slot: 'RIFT_CORE' }), rift({ id: 'b', name: 'Void Belt', slot: 'BELT' })] };
    const r = parseDropBatch(hunt, warrior());
    expect(r.skipped).toEqual([]);
    expect(r.entries.map((e) => [e.key, e.name, e.realm])).toEqual([['oblivion:0', 'Rift Core', 'oblivion'], ['oblivion:1', 'Void Belt', 'oblivion']]);
    // the same item in both lists counts once
    const both = parseDropBatch({ ...hunt, oblivionPendingItems: hunt.pendingItems }, warrior());
    expect(both.entries.map((e) => e.key)).toEqual(['oblivion:0', 'oblivion:1']);
  });

  it('a base item in an Oblivion-only slot is skipped', () => {
    const r = parseDropBatch({ pendingItems: [bagItem({ name: 'Belt', slot: 'BELT' })] }, warrior());
    expect(r.entries).toEqual([]);
    expect(r.skipped[0].reason).toContain('Unknown slot BELT');
  });

  it('reports malformed input instead of throwing', () => {
    const c = warrior();
    expect(parseDropBatch('', c).error).toMatch(/Paste/);
    expect(parseDropBatch('{nope', c).error).toMatch(/not valid JSON/);
    expect(parseDropBatch('[1,2]', c).error).toMatch(/pendingItems/);
    expect(parseDropBatch({ hello: 1 }, c).error).toMatch(/pendingItems/);
    const r = parseDropBatch({ pendingItems: [null, 'x', bagItem({ primaryStats: {}, secondaryStats: [] }), bagItem({ slot: 'NOPE' })] }, c);
    expect(r.error).toBeNull();
    expect(r.entries).toEqual([]);
    expect(r.skipped.map((s) => s.reason)).toEqual(['Not an item', 'Not an item', 'No stats', 'Unknown slot NOPE']);
  });
});

describe('prepareBatch and ranking', () => {
  const c = warrior();
  const strong = bagItem({ name: 'Big', slot: 'WEAPON', primaryStats: { attack: 20000, hp: 0 }, secondaryStats: [{ type: 'ATTACK_PERCENT', value: 20 }] });
  const weak = bagItem({ name: 'Tiny', slot: 'WEAPON', primaryStats: { attack: 1, hp: 0 }, secondaryStats: [] });
  const entries = parseDropBatch({ pendingItems: [weak, strong] }, c).entries;

  it('makes one request item per entry and preset, sharing the unchanged "before" of a preset', () => {
    const { request, rows, offsets } = prepareBatch(c, entries, goalOpts);
    expect(rows.map((r) => r.length)).toEqual([c.presets.length, c.presets.length]);
    expect(offsets).toEqual([0, c.presets.length]);
    expect(request.items).toHaveLength(2 * c.presets.length);
    expect(request).toMatchObject({ mode: 'dropCheck', goals: DUMMY, precision: 'standard' });
    expect(request.character.runs).toEqual([]);
    expect(request.items[0].goalIds).toEqual(['dps']);
    expect(request.items[0].baseKey).toBe(request.items[c.presets.length].baseKey);
  });

  it('without a goal for the realm of the drops there is nothing to simulate', () => {
    expect(prepareBatch(c, entries).request).toBeNull();
    expect(prepareBatch(c, entries, { goals: DUMMY, goalIdsByRealm: { oblivion: ['dps'] } }).request).toBeNull();
  });

  it('goalIdsFor scopes each item to the goals of its preset', () => {
    const first = c.presets[0].id;
    const { request } = prepareBatch(c, entries, { goals: DUMMY, goalIdsFor: (realm, presetId) => (realm === 'base' && presetId === first ? ['dps'] : []) });
    expect(request.items.map((it) => it.goalIds.length > 0)).toEqual(request.items.map((it) => it.presetId === first));
  });

  it('the screen keeps the top drops per slot and lists the rest without goals', () => {
    const bag = parseDropBatch({ pendingItems: [weak, strong, bagItem({ name: 'Mid', slot: 'WEAPON', primaryStats: { attack: 5000, hp: 0 }, secondaryStats: [] })] }, c).entries;
    const { request, offsets, rows, screened } = prepareBatch(c, bag, { ...goalOpts, screen: { top: 2, tol: 0, seesDefence: false } });
    expect(screened).toEqual([bag[0].key]);
    expect(request.items.slice(offsets[0], offsets[0] + rows[0].length).every((it) => it.goalIds.length === 0)).toBe(true);
    expect(request.items.slice(offsets[1], offsets[1] + rows[1].length).every((it) => it.goalIds.length === 1)).toBe(true);
    expect(prepareBatch(c, bag, goalOpts).screened).toEqual([]);
  });

  it('screenKeep: top k per slot and realm, ties within tol kept, a small slot kept whole', () => {
    const e = (slot, realm = 'base') => ({ slot, realm });
    const entries5 = [e('WEAPON'), e('WEAPON'), e('WEAPON'), e('HEAD'), e('WEAPON', 'oblivion')];
    expect(screenKeep(entries5, [5, 1, 4.5, -9, -9], { top: 1, tol: 0 })).toEqual([true, false, false, true, true]);
    expect(screenKeep(entries5, [5, 1, 4.5, -9, -9], { top: 1, tol: 1 })).toEqual([true, false, true, true, true]);
    expect(screenKeep(entries5, [5, 1, 4.5, -9, -9], { top: 3, tol: 0 })).toEqual([true, true, true, true, true]);
  });

  it('screenScore counts effective HP only when a goal sees defence', () => {
    const row = { closed: { pct: 1 }, statsBefore: { totalHp: 1000 }, statsAfter: { totalHp: 1500 } };
    expect(screenScore([row], { seesDefence: true })).toBeCloseTo(50);
    expect(screenScore([row], { seesDefence: false })).toBe(1);
  });

  it('Set 1 only requests and judges only the presets wearing Set 1', () => {
    const { request, rows } = prepareBatch(c, entries, { sets: 'set1', ...goalOpts });
    expect(rows.every((r) => r.every((row) => row.setKey === 'set1'))).toBe(true);
    expect(request.items).toHaveLength(2 * c.presets.filter((p) => p.equipmentSet !== 2).length);
    expect(judgeEntry(rows[1]).sets.map((s) => s.setKey)).toEqual(['set1']);
  });

  it('without a simulation, ranks on the closed form: the stronger drop first', () => {
    const { rows, offsets } = prepareBatch(c, entries);
    const ranked = rankEntries(entries, rows, offsets, []);
    expect(ranked.map((r) => r.entry.name)).toEqual(['Big', 'Tiny']);
    expect(ranked[0].best).toMatchObject({ verdict: 'upgrade', basis: 'closed' });
    expect(ranked[1].best.verdict).toBe('downgrade');
  });

  it('with simulated results the best verdict carries the paired delta and its interval', async () => {
    const { request, rows, offsets } = prepareBatch(c, entries, goalOpts);
    const { results, aborted } = await runSwapMetrics(request.items, { ...request, n0: 8, maxN: 8 });
    expect(aborted).toBe(false);
    const ranked = rankEntries(entries, rows, offsets, results);
    expect(ranked[0].entry.name).toBe('Big');
    expect(ranked[0].best.basis).toBe('sim');
    expect(ranked[0].best.res.goals[0].delta).toMatchObject({ n: 8 });
    expect(ranked[0].best.res.goals[0].delta.lo).toBeGreaterThan(0);
    // the simulated numbers equal the single-drop view's: the same task on the same pair, no shared-before drift
    const solo = await runSwapMetrics([{ presetId: request.items[0].presetId, before: request.items[0].before, after: request.items[0].after }], { goals: DUMMY, n0: 8, maxN: 8 });
    expect(results[0].goals).toEqual(solo.results[0].goals);
  });

  it('an unfinished entry (cancelled run) falls back to the closed form', () => {
    const { rows, offsets } = prepareBatch(c, entries);
    const partial = [{ presetId: rows[0][0].presetId }];
    expect(entryResults(offsets, rows, 0, partial).every((x) => x === null)).toBe(true);
    expect(judgeEntry(rows[0], entryResults(offsets, rows, 0, partial)).basis).toBe('closed');
  });
});

describe('a drop only one set of which finished', () => {
  it('is judged by neither', () => {
    const c = warrior();
    const entries = parseDropBatch({ pendingItems: [bagItem({ slot: 'WEAPON' })] }, c).entries;
    const { rows } = prepareBatch(c, entries);
    const done = (r) => ({ presetId: r.presetId, goals: [{ goalId: 'dps', label: 'Dummy', delta: { delta: 5, verdict: 'better', zone: 1, pct: 0.05 } }] });
    const results = rows[0].map(done);
    expect(new Set(rows[0].map((r) => r.setKey)).size).toBe(2);
    expect(judgeEntry(rows[0], results).basis).toBe('sim');
    const cut = results.map((r, k) => (k === results.length - 1 ? { ...r, unfinished: true } : r));
    expect(judgeEntry(rows[0], cut).basis).toBe('closed');
    expect(entryResults([0], rows, 0, cut).at(-1)).toBeNull();
  });
});

describe('judging per equipment set (#97, #100)', () => {
  const sharedSet = () => {
    const c = warrior();
    c.presets[1].equipmentSet = 1; // both presets wear Set 1
    return c;
  };
  const drop = parseDropBatch({ pendingItems: [bagItem({ name: 'Ring', slot: 'WEAPON', primaryStats: { attack: 20000, hp: 0 } })] }, sharedSet()).entries;
  const res = (base, delta, verdict) => ({
    goals: [{
      goalId: 'dps', label: 'Training dummy', unit: 'dps', damageOnly: true,
      before: { mean: base }, after: { mean: base + delta },
      delta: { delta, lo: delta - 1, hi: delta + 1, n: 64, zone: 1, verdict, significant: true, pct: delta / base },
    }],
  });

  it('presets on one set that disagree make the item mixed, not an upgrade (A +6 %, B -9 %)', () => {
    const c = sharedSet();
    const { rows, offsets } = prepareBatch(c, drop);
    expect(rows[0].map((r) => r.setKey)).toEqual(['set1', 'set1']);
    const results = [res(1000, 60, 'better'), res(1000, -90, 'worse')];
    const best = judgeEntry(rows[0], results);
    expect(best.verdict).toBe('mixed');
    expect(best.setKey).toBe('set1');
    expect(best.presetCount).toBe(2);
    expect(best.upgrades).toBe(1);
    expect(rankEntries(drop, rows, offsets, results)[0].best.verdict).toBe('mixed');
  });

  it('the best set wins: a clean upgrade for set 2 beats a mixed set 1', () => {
    const c = warrior();
    c.presets.push({ ...structuredClone(c.presets[0]), id: 'p3', name: 'Third', equipmentSet: 1 });
    const { rows } = prepareBatch(c, drop);
    expect(rows[0].map((r) => [r.presetId, r.setKey])).toEqual([['p1', 'set1'], ['p2', 'set2'], ['p3', 'set1']]);
    const best = judgeEntry(rows[0], [res(1000, 60, 'better'), res(1000, 30, 'better'), res(1000, -90, 'worse')]);
    expect(best.verdict).toBe('upgrade');
    expect(best.setKey).toBe('set2');
    expect(best.sets.map((s) => [s.setKey, s.verdict])).toEqual([['set1', 'mixed'], ['set2', 'upgrade']]);
  });

  it('carries the coverage of the verdict and the stats it did not judge', () => {
    const c = sharedSet();
    const hp = parseDropBatch({ pendingItems: [bagItem({ slot: 'WEAPON', primaryStats: { attack: 0, hp: 0 }, secondaryStats: [{ type: 'HEALTH_PERCENT', value: 20 }] })] }, c).entries;
    const { rows } = prepareBatch(c, hp);
    const best = judgeEntry(rows[0], [res(1000, 0, 'equivalent'), res(1000, 0, 'equivalent')]);
    expect(best.verdict).toBe('sidegrade');
    expect(best.coverage).toEqual(['dps']);
    expect(best.coverageLabel).toBe('Training dummy. Damage only: defence not measured');
    expect(best.notJudged).toContain('totalHealthPercent');
  });

  it('C2: a caveated upgrade is an upgrade, ranks under a clean one and above mixed', () => {
    const c = sharedSet();
    const { rows, offsets } = prepareBatch(c, drop);
    const two = (a, b) => ({ goals: [res(1000, 60, a).goals[0], { ...res(1000, 1, b).goals[0], goalId: 'cel', label: 'Celestial' }] });
    const cav = [two('better', 'unresolved'), two('better', 'unresolved')];
    const best = judgeEntry(rows[0], cav);
    expect(best.verdict).toBe('upgrade');
    expect(best.caveat).toEqual(['Celestial']);
    const clean = [res(1000, 60, 'better'), res(1000, 60, 'better')];
    expect(judgeEntry(rows[0], clean).caveat).toEqual([]);
    const mixed = [res(1000, 60, 'better'), res(1000, -90, 'worse')];
    const entries = [{ ...drop[0], key: 'mix' }, { ...drop[0], key: 'cav' }, { ...drop[0], key: 'clean' }];
    const order = rankEntries(entries, [rows[0], rows[0], rows[0]], [0, 2, 4], [...mixed, ...cav, ...clean]).map((r) => r.entry.key);
    expect(order).toEqual(['clean', 'cav', 'mix']);
  });

  it('a metric unresolved at maxN ranks above a proven sidegrade and is labelled inconclusive', () => {
    const c = sharedSet();
    const { rows } = prepareBatch(c, drop);
    expect(judgeEntry(rows[0], [res(1000, 1, 'unresolved'), res(1000, 0, 'equivalent')]).verdict).toBe('inconclusive');
  });
});

describe('Quality 100 variants', () => {
  const entries = () => parseDropBatch(real, warrior()).entries;

  it('itemAtFullQuality raises every secondary to its ceiling for the item level and keeps the rest', () => {
    const helm = entries()[0].item;
    const full = itemAtFullQuality(helm, 'base');
    expect(helm.quality).toBeLessThan(100);
    expect(full.quality).toBe(100);
    expect(full.secondaryStats).toEqual(helm.secondaryStats.map((s) => ({ type: s.type, value: secondaryStatMaxValue(s.type, helm.itemLevel) })));
    expect({ ...full, secondaryStats: null, quality: null }).toEqual({ ...helm, secondaryStats: null, quality: null });
    // nothing to raise: already full, no secondaries, or no item level
    expect(itemAtFullQuality(full, 'base')).toBeNull();
    expect(itemAtFullQuality({ ...helm, secondaryStats: [] }, 'base')).toBeNull();
    expect(itemAtFullQuality({ ...helm, itemLevel: null }, 'base')).toBeNull();
    expect(itemAtFullQuality(null)).toBeNull();
  });

  it('withQualityVariants adds one variant per drop below Quality 100, after the drops, and is stable when run again', () => {
    const [helm, legs] = entries();
    const full = { ...legs, item: itemAtFullQuality(legs.item, 'base') };
    const plain = { ...helm, key: 'base:9', item: { ...helm.item, secondaryStats: [], quality: null } };
    const out = withQualityVariants([helm, full, plain]);
    expect(out.map((e) => e.key)).toEqual([helm.key, legs.key, 'base:9', `${helm.key}@q100`]);
    const v = out.at(-1);
    expect(v).toMatchObject({ variantOf: helm.key, variant: 'q100', name: helm.name, slot: helm.slot, realm: helm.realm });
    expect(v.item).toEqual(itemAtFullQuality(helm.item, 'base'));
    expect(out.map(dropKeyOf)).toEqual([helm.key, legs.key, 'base:9', helm.key]);
    expect(withQualityVariants(out)).toEqual(out);
  });

  it('the screen ranks the variants among themselves, so they never push a drop as dropped out', () => {
    const mk = (key, variant) => ({ key, slot: 'HEAD', realm: 'base', ...(variant ? { variant } : {}) });
    const list = [mk('a'), mk('b'), mk('a@q100', 'q100'), mk('b@q100', 'q100')];
    // one group of four would drop `b` (the lowest); two groups of two keep the best of each
    expect(screenKeep(list, [5, 1, 9, 8], { top: 1, tol: 0 })).toEqual([true, false, true, false]);
  });

  it('prepareBatch with combine names the two pools: the drops, and each drop as its variant where it has one', () => {
    const [helm, legs] = entries();
    const full = { ...legs, item: itemAtFullQuality(legs.item, 'base') };
    const list = withQualityVariants([helm, full]);
    const { request } = prepareBatch(warrior(), list, { ...goalOpts, combine: true });
    expect(request.pools).toEqual([
      { id: 'dropped', entries: [helm.key, legs.key] },
      { id: 'q100', entries: [`${helm.key}@q100`, legs.key] },
    ]);
    expect(request.entries.map((e) => e.key)).toEqual(list.map((e) => e.key));
    expect(prepareBatch(warrior(), [helm, full], { ...goalOpts, combine: true }).request.pools).toBeUndefined();
  });
});

describe('removedDrops', () => {
  const bagOf = (items) => parseDropBatch({ pendingItems: items }, warrior()).entries;
  const all = real.pendingItems;

  it('names the drops a later reading no longer holds, by content (keys shift)', () => {
    const cur = bagOf(all);
    expect(removedDrops(cur, bagOf(all))).toEqual([]);
    expect(removedDrops(cur, bagOf(all.filter((_, i) => i !== 1)))).toEqual([cur[1].key]);
    expect(removedDrops(cur, [])).toEqual(cur.map((e) => e.key));
  });

  it('is null when the later reading holds a drop the list does not', () => {
    const cur = bagOf(all);
    expect(removedDrops(cur, bagOf([...all.slice(1), { ...all[0], name: 'Another' }]))).toBeNull();
    expect(removedDrops(bagOf(all.slice(1)), cur)).toBeNull();
  });

  it('counts identical drops: one of two gone removes the later one', () => {
    const cur = bagOf([all[0], all[1], all[0]]);
    expect(removedDrops(cur, bagOf([all[0], all[1]]))).toEqual([cur[2].key]);
    expect(removedDrops(cur, bagOf([all[0], all[0], all[0]]))).toBeNull();
  });
});
