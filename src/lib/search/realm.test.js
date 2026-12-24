// The gear realm block (simulation.md §Gear realm): base gear against Oblivion gear, each with its own stones.
import { describe, it, expect } from 'vitest';
import { fixtureCharacter } from '../build/fixtures.js';
import { buildFighter } from '../build/fighter.js';
import { normaliseCharacter } from '../model/index.js';
import { activeRealmOf } from '../model/oblivion.js';
import { stonesUsedOf, runFromResult } from '../model/runs.js';
import { applyPlan, realmText } from '../ui/optimiserView.js';
import { requestOf, normaliseSetup, defaultSetup } from '../ui/optimiserSetup.js';
import { BLOCKS, createBuildSpace } from './space.js';
import { applyCandidate } from './patch.js';
import { legalityOf } from './legality.js';
import { appliedChanges } from './applied.js';
import { changesOf, writesOf, revert, addChange } from './effect.js';
import { optimize, optimizeMore, prepare } from './search.js';
import { estimateRun } from './estimate.js';

const only = (...on) => Object.fromEntries(BLOCKS.map((b) => [b, on.includes(b)]));
const TINY = { level: 'quick', n0: 8, maxN: 64, randomStarts: 0 };
const DUMMY = { kind: 'dummy', seconds: 10 };

/** Two rift stones: a strong one that is not socketed, a weak one that is. `weak`: the rift gear is useless. */
function character({ realm = 'base', weak = false, fn = () => {} } = {}) {
  const raw = structuredClone(fixtureCharacter('WARRIOR'));
  const stone = (id, oblivionLevel, quality) => ({ id, type: 'OBLIVION', quality, amplifyLevel: 0, oblivionLevel, stats: [] });
  raw.oblivionEnchantStones = [stone('rift-weak', 1, 1), stone('rift-strong', 7, 100)];
  raw.equipment.oblivion.enchantSlots = { WEAPON: 'rift-weak' };
  if (weak) raw.oblivionEnchantStones.pop();
  if (weak) for (const item of Object.values(raw.equipment.oblivion.items)) if (item) Object.assign(item, { primaryStats: { attack: 1, hp: 1 }, secondaryStats: [], conduit: null });
  raw.oblivion.activeRealm = realm;
  fn(raw);
  return normaliseCharacter(raw);
}
const request = (c, o = {}) => ({ character: c, presetId: 'p1', realm: activeRealmOf(c), target: DUMMY, space: only('realm', 'stones'), effort: TINY, seed: 3, ...o });
const spaceOf = (c, on = ['realm', 'stones', 'equipmentSet']) => createBuildSpace(c, 'p1', { realm: activeRealmOf(c), toggles: only(...on) });
const domain = (space, id, c = space.start) => space.blocks.find((b) => b.id === id).domain(c);

describe('the realm block', () => {
  it('is off by default and for a setup saved before it existed', () => {
    expect(defaultSetup().space.realm).toBe(false);
    expect(normaliseSetup({ space: { stones: true } }, character()).space.realm).toBe(false);
    expect(normaliseSetup({ space: { realm: true } }, character()).space.realm).toBe(true);
  });

  it('offers the other realm with everything but gear and stones unchanged', () => {
    const c = character(), space = spaceOf(c);
    const [v, ...more] = domain(space, 'realm');
    expect(more).toEqual([]);
    expect(v).toEqual({ ...space.canonical(space.start), realm: 'oblivion' });
    expect(space.fighterOf(v).stats).toEqual(buildFighter(c, 'p1', { realm: 'oblivion' }).stats);
    expect(legalityOf(c, 'p1', v).ok).toBe(true);
    // and back: naming the realm the run started in is the start itself
    expect(space.key(domain(space, 'realm', v).find((x) => x.equipmentSet === 1))).toBe(space.key(space.start));
  });

  it('from the rift it offers each base set the search may wear, and only the preset\'s own when it may not', () => {
    const c = character({ realm: 'oblivion' });
    expect(domain(spaceOf(c), 'realm').map((v) => [v.realm, v.equipmentSet])).toEqual([['base', 1], ['base', 2]]);
    expect(domain(spaceOf(c, ['realm']), 'realm').map((v) => v.equipmentSet)).toEqual([1]);
  });

  it('offers nothing when the rift is locked or the other set is empty', () => {
    expect(domain(spaceOf(character({ fn: (r) => { r.oblivion.unlocked = false; } })), 'realm')).toEqual([]);
    expect(domain(spaceOf(character({ fn: (r) => { r.equipment.oblivion.items = {}; } })), 'realm')).toEqual([]);
  });

  it('searches the stones of the realm the candidate is in, and drops them when it leaves', () => {
    const c = character(), space = spaceOf(c);
    const rift = domain(space, 'realm')[0];
    const stones = domain(space, 'stones', rift);
    expect(stones.length).toBeGreaterThan(0);
    for (const v of stones) {
      expect(v.stoneAssignment.setKey).toBe('oblivion');
      expect(legalityOf(c, 'p1', v).ok).toBe(true);
    }
    expect(space.legalise({ ...stones[0], realm: 'base' })).not.toHaveProperty('stoneAssignment');
  });

  it('every change can be added and taken back alone', () => {
    for (const realm of ['base', 'oblivion']) {
      const c = character({ realm }), space = spaceOf(c), B = space.start;
      for (const v of domain(space, 'realm')) {
        for (const X of [v, ...domain(space, 'stones', v).slice(0, 4)]) {
          const changes = changesOf(space, B, X);
          expect(changes[changes.findIndex((x) => x.id === 'realm')]).toMatchObject({ dimension: 'realm', scope: 'character' });
          // taking the realm back takes everything worn there with it
          expect(space.key(space.legalise(revert(space, B, X, 'realm')))).toBe(space.key(B));
          for (const ch of changes) {
            const alone = space.legalise(addChange(space, B, X, ch));
            expect(space.realmOf(alone), ch.id).toBe(space.realmOf(X)); // gear, set and stones count only in their realm
            if (ch.id !== 'realm') expect(ch.bundle).toContain('realm');
          }
        }
      }
    }
  });

  it('Apply switches the realm, in a write group of its own that can be left out', () => {
    const c = character(), space = spaceOf(c), B = space.start;
    const X = domain(space, 'stones', domain(space, 'realm')[0])[0];
    const changes = changesOf(space, B, X);
    const row = { candidate: X, changes, writes: writesOf(space, B, X, changes) };
    expect(row.writes.map((w) => w.changeIds)).toEqual([['stones:oblivion'], ['realm']]);
    const after = normaliseCharacter(applyCandidate(c, 'p1', X));
    expect(activeRealmOf(after)).toBe('oblivion');
    expect(after.equipment.oblivion.enchantSlots).toEqual(X.stoneAssignment.slots);
    expect(appliedChanges(c, 'p1', row).realm.done).toBe(false);
    expect(appliedChanges(after, 'p1', row).realm.done).toBe(true);
    const plan = applyPlan(row, [1]);
    expect(activeRealmOf(applyCandidate(c, 'p1', plan.cand, { include: plan.include }))).toBe('base');
  });
});

describe('optimize with the realm block', { timeout: 120000 }, () => {
  it('finds the better rift gear with its stones re-slotted, and says what each realm does', async () => {
    const c = character();
    const r = await optimize(request(c));
    expect(r.status).toBe('done');
    expect(r.search.strategy).toBe('local');
    const top = r.rows[0];
    expect(top.vsBaseline.verdict).toBe('better');
    expect(top.candidate.realm).toBe('oblivion');
    expect(Object.values(top.candidate.stoneAssignment.slots)).toContain('rift-strong');
    expect(top.lines.find((l) => l.label === 'Gear set').value).toBe('Oblivion set');
    expect(r.realms).toMatchObject({ current: 'base', contrast: { verdict: 'better' } });
    expect(r.realms.oblivion.value.est).toBeGreaterThan(r.realms.base.value.est);
    expect(realmText(r.realms, 'dps')).toMatch(/^Oblivion gear is better by [\d.]+%: Oblivion gear .+, Base gear .+\.$/);
    // the saved run keeps the verdict and the pool the best build's stones came from
    const run = runFromResult(r, { stonesUsed: stonesUsedOf(c, r) });
    expect(realmText(run.headline.realms, 'dps')).toBe(realmText(r.realms, 'dps'));
    expect(run.stonesUsed.pool).toBe('oblivion');
    expect(estimateRun(request(c)).strategy).toBe('local');
    const more = await optimizeMore({ character: c, result: r, rowKeys: [top.key], targetN: 128 });
    expect(more.rows[0].candidate).toEqual(top.candidate);
  });

  it('Stop early while the starts are still being built keeps the rift build already found', async () => {
    const c = character();
    // pressed when the live readout first shows a build better than the current one: the rift gear, whose own ascent
    // has not started yet; and pressed before anything was accepted (one race always runs)
    for (const when of [(p) => p.best && !p.best.isBaseline, () => true]) {
      const finisher = new AbortController();
      const r = await optimize(request(c), { finishSignal: finisher.signal, onProgress: (p) => { if (p.phase === 'search' && when(p)) finisher.abort(); } });
      expect(r.search.stopped).toBe('user');
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0].candidate.realm).toBe('oblivion');
      expect(r.rows[0].vsBaseline.verdict).toBe('better');
      expect(r.headline.text).toMatch(/^1 build measured better/);
    }
  });

  it('a stop never adds the other realm when it scores below the current build', async () => {
    const finisher = new AbortController();
    const r = await optimize(request(character({ weak: true })), { finishSignal: finisher.signal, onProgress: (p) => { if (p.phase === 'search') finisher.abort(); } });
    expect(r.search.stopped).toBe('user');
    expect(r.search.optima).toBe(1); // the current build's own ascent only
    expect(r.rows).toEqual([]);
  });

  it('keeps the base gear when the rift gear is worse, and still says so', async () => {
    const r = await optimize(request(character({ weak: true })));
    expect(r.rows.every((x) => !x.candidate.realm)).toBe(true);
    expect(r.realms.contrast.verdict).toBe('worse');
    expect(realmText(r.realms, 'dps')).toMatch(/^Base gear is better by /);
  });

  it('works from the rift: the app sends the character with its realm in the request', async () => {
    const c = character({ realm: 'oblivion', weak: true });
    const setup = { ...normaliseSetup({ presetId: 'p1', target: DUMMY, space: only('realm', 'stones', 'equipmentSet') }, c), effort: 'quick' };
    const r = await optimize({ ...requestOf(setup, c), effort: TINY });
    expect(r.request.realm).toBe('oblivion');
    expect(r.rows[0].candidate.realm).toBe('base');
    expect(r.realms).toMatchObject({ current: 'oblivion', contrast: { verdict: 'worse' } });
  });

  it('without stones or Forge pieces a small space is raced in full', async () => {
    const r = await optimize(request(character(), { space: only('realm', 'equipmentSet') }));
    expect(r.search.strategy).toBe('exhaustive');
    expect(r.rows[0].candidate.realm).toBe('oblivion');
    expect(r.realms.contrast.verdict).toBe('better');
  });

  it('also fills the rift gear\'s own gem sockets when Forge pieces are allowed', async () => {
    const r = await optimize(request(character(), { space: only('realm', 'forge'), forgeLimit: { rarity: 'RARE', permanent: false } }));
    expect(r.rows[0].candidate.realm).toBe('oblivion');
    expect(r.rows[0].candidate.forgePieces?.setKey ?? 'oblivion').toBe('oblivion');
  });

  it('gives the same result for the same seed', async () => {
    const strip = (r) => ({ rows: r.rows, realms: r.realms, search: r.search });
    expect(strip(await optimize(request(character())))).toEqual(strip(await optimize(request(character()))));
  });

  it('says why nothing was compared: a fight tied to one realm, no gear there', () => {
    const codes = (c, o) => prepare(request(c, o)).warnings.map((w) => w.code);
    const floor = prepare(request(character(), { target: { kind: 'oblivion', floor: 1 }, objective: { kind: 'win-chance' } }));
    expect(floor.space.toggles.realm).toBe(false);
    expect(floor.warnings.map((w) => w.code)).toContain('realm-fixed');
    expect(codes(character({ fn: (r) => { r.equipment.oblivion.items = {}; } }))).toContain('realm-empty');
    expect(codes(character({ fn: (r) => { r.oblivion.unlocked = false; } }))).toContain('realm-locked');
    expect(codes(character())).toEqual([]);
  });
});
