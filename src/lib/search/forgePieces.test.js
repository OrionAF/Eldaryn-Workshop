import { describe, it, expect } from 'vitest';
import { fixtureCharacter } from '../build/fixtures.js';
import { normaliseCharacter } from '../model/index.js';
import { forgeStatCounts } from '../model/forge.js';
import { runFromResult } from '../model/runs.js';
import { FORGE_STAT_STACK_LIMIT } from '../game/forge.js';
import { candidateOf, createBuildSpace, materialise, BLOCKS, SPACE_DEFAULTS } from './space.js';
import { legalityOf } from './legality.js';
import { changesOf, writesOf, revert, addChange } from './effect.js';
import { appliedChanges } from './applied.js';
import { optimize, optimizeMore, enumerateJoint } from './search.js';
import { estimateRun } from './estimate.js';
import { applyPlan } from '../ui/optimiserView.js';
import { defaultSetup, normaliseSetup, requestOf, setupFromRun } from '../ui/optimiserSetup.js';
import { forgePiecesViolations, normaliseForgeLimit } from './forgePieces.js';

const only = Object.fromEntries(BLOCKS.map((id) => [id, id === 'forge']));
const fixture = (edit = () => {}) => {
  const c = structuredClone(fixtureCharacter('WARRIOR'));
  c.presets[0].equipmentSet = 1;
  edit(c.equipment.set1, c);
  return normaliseCharacter(c);
};
const spaceOf = (c, forgeLimit = { rarity: 'RARE' }, o = {}) => createBuildSpace(c, 'p1', { toggles: only, forgeLimit, ...o });
const raw = (s, c = s.start) => createRaw(s).domain(c);
const createRaw = (s) => createBuildSpace(s.character, 'p1', { toggles: only, forgeLimit: s.forgeLimit, pruneDominated: false }).blocks.find((b) => b.id === 'forge');
const domain = (s, c = s.start) => s.blocks.find((b) => b.id === 'forge').domain(c);
const countsOf = (s, c) => forgeStatCounts(materialise(s.character, 'p1', c).equipment.set1);

describe('Forge piece moves', () => {
  it('is off unless asked for, and an unknown limit is Rare and temporary', () => {
    expect(SPACE_DEFAULTS.forge).toBe(false);
    expect(normaliseForgeLimit({ rarity: 'MYTHIC' })).toEqual({ rarity: 'RARE', permanent: false });
    expect(domain(createBuildSpace(fixture(), 'p1'))).toEqual([]);
  });

  it.each([['RARE', false], ['EPIC', false], ['EPIC', true], ['COMMON', true]])('offers only legal pieces: %s, permanent %s', (rarity, permanent) => {
    const s = spaceOf(fixture(), { rarity, permanent });
    let at = s.start;
    for (let step = 0; step < 4; step++) {
      const moves = raw(s, at);
      expect(moves.length).toBeGreaterThan(0);
      for (const m of moves) {
        expect(legalityOf(s.character, 'p1', m)).toMatchObject({ ok: true });
        expect(Math.max(...countsOf(s, m).values())).toBeLessThanOrEqual(FORGE_STAT_STACK_LIMIT);
        for (const row of Object.values(m.forgePieces.slots)) {
          expect(Object.keys(row)).toEqual([permanent ? 'slot' : 'item']);
          if (rarity === 'COMMON') expect(Object.keys(row.slot)).toEqual(['gem']);
        }
      }
      at = moves[(step * 37 + 11) % moves.length];
    }
  });

  it('leaves better seals and kits alone, and replaces a gem in the socket that is used', () => {
    const c = fixture((set) => {
      set.items.WEAPON.forge = { seal: { rarity: 'EPIC', stat: 'ATTACK_PERCENT' }, kits: { p0: 'EPIC' } };
      set.forge = { HEAD: { gem: { rarity: 'RARE', stats: ['ATTACK_PERCENT'] } } };
    });
    const s = spaceOf(c);
    for (const m of raw(s)) {
      const { WEAPON, HEAD } = m.forgePieces.slots;
      expect(WEAPON?.item?.seal).toBeUndefined();
      expect(WEAPON?.item?.kits?.p0).toBeUndefined();
      expect(HEAD?.item?.gem).toBeUndefined();
    }
    expect(raw(s).some((m) => m.forgePieces.slots.HEAD?.slot?.gem)).toBe(true);
  });

  it('drops every move that does nothing for the fight', () => {
    const s = spaceOf(fixture());
    const kept = domain(s);
    expect(kept.length).toBeGreaterThan(3);
    expect(kept.length).toBeLessThan(raw(s).length);
    const stats = kept.flatMap((m) => Object.values(m.forgePieces.slots).map((r) => r.item.gem?.stats[0])).filter(Boolean);
    expect(stats).not.toContain('PVP_ATTACK');
  });

  it('refuses pieces the game would', () => {
    const c = fixture((set) => { set.items.HEAD.forge = { seal: { rarity: 'RARE', stat: 'CRIT_CHANCE' } }; });
    const bad = (slots) => forgePiecesViolations(c, { setKey: 'set1', slots });
    expect(bad({ HEAD: { item: { seal: { rarity: 'RARE', stat: 'ATTACK_PERCENT' } } } })).toHaveLength(1);
    expect(bad({ HEAD: { item: { seal: { rarity: 'EPIC', stat: 'ATTACK_PERCENT' } } } })).toEqual([]);
    expect(bad({ HEAD: { item: { gem: { rarity: 'EPIC', stats: ['ATTACK_PERCENT'] } } } })).toHaveLength(1);
    const gem = { item: { gem: { rarity: 'RARE', stats: ['ATTACK_PERCENT'] } } };
    expect(bad({ HEAD: gem, WEAPON: gem, CHEST: gem })).toEqual([]);
    expect(bad({ HEAD: gem, WEAPON: gem, CHEST: gem, BOOTS: gem })[0]).toMatch(/More than 3/);
    expect(forgePiecesViolations(c, { setKey: 'nope', slots: {} })).toHaveLength(1);
  });

  it('repairs a revert that would stack a stat too often', () => {
    const attack = { rarity: 'COMMON', stat: 'ATTACK_PERCENT' };
    const c = fixture((set) => { for (const slot of ['HEAD', 'WEAPON', 'CHEST']) set.items[slot].forge = { seal: attack }; });
    const s = spaceOf(c);
    const seal = { rarity: 'RARE', stat: 'CRIT_CHANCE' }, gem = { rarity: 'RARE', stats: ['ATTACK_PERCENT'] };
    const X = s.canonical({ ...s.start, forgePieces: { setKey: 'set1', slots: Object.fromEntries(['HEAD', 'WEAPON', 'CHEST'].map((slot) => [slot, { item: { seal, gem } }])) } });
    expect(legalityOf(c, 'p1', X).ok).toBe(true);
    const back = revert(s, s.start, X, 'forge:set1:CRIT_CHANCE');
    expect(legalityOf(c, 'p1', back).ok).toBe(false);
    expect(legalityOf(c, 'p1', s.legalise(back)).ok).toBe(true);
  });
});

describe('Forge changes and Apply', () => {
  const c = fixture();
  const s = spaceOf(c, { rarity: 'EPIC' });
  // four fills reach past the nine gem sockets into the seals
  let X = s.start;
  for (let i = 0; i < 4; i++) X = raw(s, X).find((m) => s.emptyForgeSockets(m) < s.emptyForgeSockets(X));
  it('names the pieces of each stat apart, reverts each, and writes them as one group', () => {
    const changes = changesOf(s, s.start, X);
    expect(changes.length).toBeGreaterThan(3);
    expect(changes.every((x) => /^forge:set1:[A-Z_]+$/.test(x.id))).toBe(true);
    expect(changes[0].toLines[0]).toMatch(/^\S.*: Epic \w+ \(.+, .+\).* \(temporary\)$/);
    expect(changes[0].costNote).toMatch(/pieces? to craft or buy/);
    for (const x of changes) {
      expect(changesOf(s, s.start, s.legalise(revert(s, s.start, X, x))).map((y) => y.id)).not.toContain(x.id);
      expect(changesOf(s, s.start, addChange(s, s.start, X, x)).map((y) => y.id)).toEqual([x.id]);
    }
    const writes = writesOf(s, s.start, X);
    expect(writes).toHaveLength(1);
    expect(writes[0].title).toBe('Set 1 gems, seals and kits');
    const row = { candidate: X, writes, changes };
    expect(applyPlan(row, [0]).cand.forgePieces).toBeUndefined();
    expect(applyPlan(row).cand.forgePieces).toEqual(X.forgePieces);
    expect(Object.values(appliedChanges(c, 'p1', row)).some((x) => x.done)).toBe(false);
    const after = normaliseCharacter(materialise(c, 'p1', X));
    expect(Object.values(appliedChanges(after, 'p1', row)).every((x) => x.done)).toBe(true);
  });
  it('does not touch the saved character', () => {
    const before = JSON.stringify(c);
    materialise(c, 'p1', X);
    expect(JSON.stringify(c)).toBe(before);
    expect(candidateOf(c, 'p1')).not.toHaveProperty('forgePieces');
  });
});

describe('Forge search', () => {
  it('finds the pieces that deal the most damage, and keeps the limit in the saved run', async () => {
    const c = fixture();
    const setup = normaliseSetup({ ...defaultSetup('quick'), presetId: 'p1', space: only, forgeLimit: { rarity: 'EPIC', permanent: true }, target: { kind: 'dummy', seconds: 30 } }, c);
    const request = { ...requestOf(setup, c), effort: { level: 'quick', randomStarts: 0 } };
    expect(request.forgeLimit).toEqual({ rarity: 'EPIC', permanent: true });
    expect(estimateRun(request)).toMatchObject({ ok: true, strategy: 'local' });
    const result = await optimize(request);
    expect(result.status).toBe('done');
    expect(result.search.strategy).toBe('local');
    const best = result.rows[0];
    expect(legalityOf(request.character, 'p1', best.candidate).ok).toBe(true);
    expect(best.vsBaseline.verdict).toBe('better');
    const s = spaceOf(request.character, setup.forgeLimit);
    expect(enumerateJoint(s, s.start, new Set(['forge']))).toBeNull();
    const counts = countsOf(s, best.candidate);
    for (const stat of ['ATTACK_PERCENT', 'CRIT_DAMAGE']) expect(counts.get(stat)).toBe(3);
    const run = runFromResult(result);
    expect(run.forgeLimit).toEqual(setup.forgeLimit);
    expect(setupFromRun(run, c).forgeLimit).toEqual(setup.forgeLimit);
    const tier = (forgeLimit) => estimateRun({ ...request, forgeLimit }, { history: [run] }).source.tier;
    expect(tier(setup.forgeLimit)).toBe('same');
    expect(tier({ rarity: 'RARE' })).toBe('like');
    const more = await optimizeMore({ character: request.character, result, targetN: 64 });
    expect(more.rows[0].changes.length).toBeGreaterThan(0);
  }, 120000);
});
