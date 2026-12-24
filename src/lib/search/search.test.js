import { describe, it, expect } from 'vitest';
import { optimize, optimizeMore, prepare, resolveEffort, EXHAUSTIVE_MAX, FINALIST_MAX } from './search.js';
import { BLOCKS, createBuildSpace } from './space.js';
import { changesOf, writesOf } from './effect.js';
import { rowViolations } from './result.js';
import { legalityOf } from './legality.js';
import { makeObjective, resolveTarget } from './objectives.js';
import { fixtureCharacter, equipAncient } from '../build/fixtures.js';
import { normaliseCharacter } from '../model/index.js';
import { genericSigils } from '../model/sigils.js';
import { sanitiseAllocation } from '../model/talents.js';
import { talentSpec } from '../game/talents.js';
import { dpsVsDummy } from '../engine/metrics.js';
import { cloneAsOpponent } from '../features/duel.js';

const only = (...on) => Object.fromEntries(BLOCKS.map((b) => [b, on.includes(b)]));
const TINY = { level: 'quick', n0: 8, maxN: 32, randomStarts: 0 };
const SHORT = { kind: 'dummy', seconds: 10 };
const edit = (fn, cls = 'WARRIOR') => {
  const raw = JSON.parse(JSON.stringify(fixtureCharacter(cls)));
  fn(raw);
  return normaliseCharacter(raw);
};
/**
 * Two weak extra minors, so two non-dominated full rows (3 sockets) stay close to the baseline. Glyph dominance
 * prunes twins and strictly worse swaps, so a near-equal row has to be a trade between different stats.
 */
const addNearEqualGlyphs = (raw) => {
  raw.glyphs.push({ id: 'gl-9', glyphType: 'g-swift', rarity: 'Common', secondary: { stat: 'doubleHit', quality: 0 } });
  raw.glyphs.push({ id: 'gl-8', glyphType: 'g-keen', rarity: 'Common', secondary: { stat: 'critDamage', quality: 0 } });
};
const relicless = () => edit((raw) => { raw.presets[0].relicIds = []; });
/** A result without its wall-clock fields (everything else is a function of the request). */
const timeless = (r) => ({ ...r, stats: { ...r.stats, ms: 0 }, phases: r.phases.map((p) => ({ ...p, ms: 0 })) });

describe('optimize: time budget (simulation.md §Time budget)', { timeout: 120000 }, () => {
  const req = { character: fixtureCharacter('WARRIOR'), presetId: 'p1', target: SHORT, space: only('talents', 'relics', 'pet'), effort: TINY, seed: 4 };

  it('Rough sits one step below Quick: twice the zone, a quarter of the fights', () => {
    const rough = resolveEffort('rough', { deltaKind: 'absolute' });
    const quick = resolveEffort('quick', { deltaKind: 'absolute' });
    expect(rough).toMatchObject({ level: 'rough', delta: 0.04, maxN: 2048, n0: 8 });
    expect(rough.delta).toBe(quick.delta * 2);
    expect(rough.maxN).toBe(quick.maxN / 4);
    expect(resolveEffort('rough', { deltaKind: 'relative' }).delta).toBe(0.02);
    expect(resolveEffort('nonsense', { deltaKind: 'absolute' }).level).toBe('standard');
  });

  it('resolveEffort keeps a positive budget and drops anything else', () => {
    expect(resolveEffort({ level: 'quick', budgetMs: 30000 }, { deltaKind: 'relative' }).budgetMs).toBe(30000);
    for (const v of [undefined, null, 0, -5, NaN, Infinity, '30000']) expect(resolveEffort({ level: 'quick', budgetMs: v }, { deltaKind: 'relative' }).budgetMs).toBeNull();
  });

  it('resolveEffort keeps a valid reserve only with a budget', () => {
    const r = { fixed: 100, ratio: 0.2 };
    expect(resolveEffort({ level: 'quick', budgetMs: 30000, reserve: r }, { deltaKind: 'relative' }).reserve).toEqual(r);
    expect(resolveEffort({ level: 'quick', reserve: r }, { deltaKind: 'relative' }).reserve).toBeNull();
    for (const bad of [null, { fixed: -1, ratio: 0 }, { fixed: 0, ratio: NaN }, { fixed: 1 }]) {
      expect(resolveEffort({ level: 'quick', budgetMs: 30000, reserve: bad }, { deltaKind: 'relative' }).reserve).toBeNull();
    }
  });

  it('the reserve is a scheduling hint: it is not echoed and does not change an uncut run', async () => {
    const long = await optimize({ ...req, effort: { ...TINY, budgetMs: 3_600_000 } });
    const hinted = await optimize({ ...req, effort: { ...TINY, budgetMs: 3_600_000, reserve: { fixed: 1e9, ratio: 5 } } });
    expect(hinted.request.effort).not.toHaveProperty('reserve');
    expect(timeless(hinted)).toEqual(timeless(long));
  });

  it('a spent budget stops the search after its first race; the rows are still confirmed and the stop is said', async () => {
    const free = await optimize(req);
    const cut = await optimize({ ...req, effort: { ...TINY, budgetMs: 1 } });
    expect(free.search.strategy).toBe('local');
    expect(free.search.stopped).toBe('converged');
    expect(free.warnings.some((w) => w.code === 'time-limit')).toBe(false);
    expect(cut.search.stopped).toBe('time');
    expect(cut.request.effort.budgetMs).toBe(1);
    expect(cut.warnings.find((w) => w.code === 'time-limit')).toMatchObject({ severity: 'info' });
    expect(cut.search.evaluated).toBeLessThan(free.search.evaluated);
    // one block visit ran; the blocks after it were never reached and say why
    expect(cut.search.steps.filter((r) => r.state === 'done')).toHaveLength(1);
    expect(cut.search.steps.some((r) => r.reason === 'time-limit')).toBe(true);
    expect(cut.phases.map((p) => [p.id, p.state])).toEqual(free.phases.map((p) => [p.id, p.state]));
    for (const row of cut.rows) expect(['better', 'unresolved', 'equivalent']).toContain(row.vsBaseline.verdict);
  });

  it('Stop early (finishSignal) cuts the search like a spent budget, still confirms, and says it was stopped', async () => {
    const free = await optimize(req);
    const finisher = new AbortController();
    finisher.abort(); // pressed before the search: the first race still runs, cut at its first look
    const cut = await optimize(req, { finishSignal: finisher.signal });
    expect(cut.search.stopped).toBe('user');
    expect(cut.aborted).toBeFalsy();
    expect(cut.warnings.find((w) => w.code === 'stopped-early')).toMatchObject({ severity: 'info' });
    expect(cut.warnings.some((w) => w.code === 'time-limit')).toBe(false);
    expect(cut.search.evaluated).toBeLessThan(free.search.evaluated);
    expect(cut.search.steps.some((r) => r.reason === 'stopped')).toBe(true);
    expect(cut.phases.map((p) => [p.id, p.state])).toEqual(free.phases.map((p) => [p.id, p.state]));
    // an unpressed finishSignal changes nothing
    expect(timeless(await optimize(req, { finishSignal: new AbortController().signal }))).toEqual(timeless(free));
  });

  it('a budget the search never reaches changes nothing but the echo', async () => {
    const free = await optimize(req);
    const long = await optimize({ ...req, effort: { ...TINY, budgetMs: 3_600_000 } });
    const { budgetMs, ...effort } = long.request.effort;
    expect(budgetMs).toBe(3_600_000);
    expect(timeless({ ...long, request: { ...long.request, effort } })).toEqual(timeless(free));
  });
});

describe('optimize: contract', { timeout: 120000 }, () => {
  it('a small space is raced exhaustively; every row is legal, better than the baseline and plain JSON', async () => {
    const character = relicless();
    const r = await optimize({ character, presetId: 'p1', target: SHORT, space: only('relics'), effort: TINY, seed: 2 });
    expect(r).toMatchObject({ schema: 'optimiser-result/2', status: 'done', error: null, checkpoint: null, baselineViolations: [] });
    expect(r.search.strategy).toBe('exhaustive');
    expect(r.search.jointSize).toBeLessThanOrEqual(EXHAUSTIVE_MAX);
    expect(r.rows.length).toBeGreaterThan(0);
    for (const row of r.rows) {
      expect(legalityOf(character, 'p1', row.candidate).ok).toBe(true);
      expect(row.changes.map((c) => c.id)).toEqual(['relics']);
      expect(row.vsBaseline.verdict).toBe('better');
      expect(row.changes[0].needed.verdict).toBe('better');
      expect(row.writes).toEqual([{ scope: 'preset', title: 'Preset Main', owner: { presetId: 'p1' }, changeIds: ['relics'], sideEffects: [] }]);
    }
    expect(r.baseline).toMatchObject({ rank: 0, isBaseline: true, provisional: false, changes: [], vsBaseline: null });
    expect(r.phases.map((p) => [p.id, p.state])).toEqual([['screen', 'done'], ['search', 'done'], ['minimise', 'done'], ['confirm', 'done'], ['attribute', 'done']]);
    expect(r.search.fights.total).toBe(r.phases.reduce((s, p) => s + p.fights, 0));
    expect(r.request.seeds.search).not.toBe(r.request.seeds.confirm);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  it('is deterministic: the same request and seed give the same result', async () => {
    const req = { character: relicless(), presetId: 'p1', target: SHORT, space: only('relics', 'pet'), effort: TINY, seed: 5 };
    expect(timeless(await optimize(req))).toEqual(timeless(await optimize(req)));
  });

  it('effort sets precision only: retired wall-clock and eval caps are not part of a request (#68)', async () => {
    const req = { character: relicless(), presetId: 'p1', target: SHORT, space: only('relics'), effort: TINY, seed: 3 };
    const a = await optimize(req);
    const b = await optimize({ ...req, budget: { maxMs: 1e-6, finalMs: 1, maxEvals: 1, maxPasses: 1 } });
    expect(timeless(b)).toEqual(timeless(a));
    expect(Object.keys(a.request.effort).sort()).toEqual(['alpha', 'delta', 'deltaKind', 'level', 'maxN', 'n0']);
    expect(resolveEffort('standard', { deltaKind: 'relative' })).toMatchObject({ delta: 0.005, maxN: 32768 });
    expect(resolveEffort('quick', { deltaKind: 'absolute' })).toMatchObject({ delta: 0.02, maxN: 8192 });
  });

  it('batchDrop is on by default, off only with false, and part of the request key (simulation.md §Minimise and confirm)', async () => {
    expect(resolveEffort('quick', { deltaKind: 'relative' }).batchDrop).toBe(true);
    expect(resolveEffort({ level: 'quick', batchDrop: 'no' }, { deltaKind: 'relative' }).batchDrop).toBe(true);
    expect(resolveEffort({ level: 'quick', batchDrop: false }, { deltaKind: 'relative' }).batchDrop).toBe(false);
    const req = { character: relicless(), presetId: 'p1', target: SHORT, space: only('relics', 'pet'), effort: TINY, seed: 5 };
    const keys = [];
    const plain = await optimize(req, { onCheckpoint: (c) => keys.push(c.requestKey) });
    expect(timeless(await optimize({ ...req, effort: { ...TINY, batchDrop: true } }))).toEqual(timeless(plain));
    const single = await optimize({ ...req, effort: { ...TINY, batchDrop: false } }, { onCheckpoint: (c) => keys.push(c.requestKey) });
    expect(single.status).toBe('done');
    expect(new Set(keys).size).toBe(2);
    for (const row of plain.rows) expect(row.changes.every((c) => c.needed)).toBe(true);
  });

  it('a baseline that breaks a game rule is a setup blocker, never silently legalised', async () => {
    const raw = JSON.parse(JSON.stringify(fixtureCharacter('WARRIOR')));
    raw.presets[0].relicIds = Object.keys(raw.relics); // five relics, two slots
    const r = await optimize({ character: raw, presetId: 'p1', space: only('pet'), effort: TINY });
    expect(r.status).toBe('failed');
    expect(r.baselineViolations.map((v) => v.gate)).toContain('relicSlots');
    expect(r.rows).toEqual([]);
  });

  it('rejects a request that cannot run', async () => {
    const character = fixtureCharacter('WARRIOR');
    await expect(optimize({})).rejects.toThrow(/character is required/);
    await expect(optimize({ character, objective: { kind: 'ttk-median' } })).rejects.toThrow(/unknown objective/);
    await expect(optimize({ character: { ...character, presets: [] } })).rejects.toThrow(/no preset/);
  });
});

describe('optimize: changes are the effect oracle\'s, never describe-line diffs (#65, #72)', { timeout: 120000 }, () => {
  it('a minor-glyph-only swap is listed as a glyph socket change', async () => {
    const character = edit((raw) => {
      addNearEqualGlyphs(raw);
    });
    const r = await optimize({ character, presetId: 'p1', target: SHORT, space: only('minorGlyphs'), effort: TINY, seed: 1 });
    expect(r.rows.length).toBeGreaterThan(0);
    for (const row of r.rows) {
      expect(row.changes.length).toBeGreaterThan(0);
      expect(row.changes.every((c) => c.id.startsWith('glyph:mount-a:minor:') && c.scope === 'mount')).toBe(true);
      expect(row.writes.map((w) => w.scope)).toEqual(['mount']);
    }
  });

  it('toggling the Ancient sigil is listed as an ancient change', async () => {
    const character = edit((raw) => { raw.presets[0].sigilSpecies = raw.presets[0].sigilSpecies.slice(0, 2); }); // a free slot, so only the Ancient changes
    const r = await optimize({ character, presetId: 'p1', target: SHORT, space: only('ancient'), effort: TINY, seed: 1 });
    expect(r.rows[0].changes.map((c) => [c.id, c.from])).toEqual([['ancient', 'None']]);
  });

  it('removing the Ancient sigil is an ancient change too (the oracle, both directions)', () => {
    const character = equipAncient(fixtureCharacter('WARRIOR'), 'FLAMEBORN');
    const space = createBuildSpace(character, 'p1', {});
    const B = space.start;
    expect(B.ancientSigilSpecies).toBe('FLAMEBORN');
    const X = space.canonical({ ...B, ancientSigilSpecies: null });
    const changes = changesOf(space, B, X);
    expect(changes.map((c) => [c.id, c.dimension, c.to, c.scope])).toEqual([['ancient', 'ancient', 'None', 'preset']]);
    expect(writesOf(space, B, X, changes).map((w) => w.changeIds)).toEqual([['ancient']]);
    // reverting the removal alters the engine inputs (I2), so a row carrying it would stand
    expect(rowViolations(space, B, { rank: 1, isBaseline: false, candidate: X, changes })).toEqual([]);
  });
});

describe('optimize: too close to call (A.8, A.9)', { timeout: 120000 }, () => {
  const character = edit((raw) => {
    addNearEqualGlyphs(raw);
  });
  // δ = 0: no arm is futile or equivalent (A5), so near-equal glyphs stay open to maxN
  const req = { character, presetId: 'p1', target: SHORT, space: only('minorGlyphs'), effort: { ...TINY, delta: 0 } };

  it('a row still open at maxN is unresolved, offers Run more and sits in tie group 0', async () => {
    const r = await optimize({ ...req, seed: 3 });
    const open = r.rows.filter((row) => row.vsBaseline.verdict === 'unresolved');
    expect(open.length).toBeGreaterThan(0);
    for (const row of open) {
      expect(row.vsBaseline.n).toBe(TINY.maxN);
      expect(row.runMore).toMatchObject({ reason: 'unresolved' });
      expect(row.runMore.targetN).toBeGreaterThan(TINY.maxN);
      expect(row.tieGroup).toBe(0);
    }
    expect(r.headline.unresolved).toBe(open.length);
    // the search summary states no convergence flag it cannot compute: open neighbours are listed instead
    expect(r.search).not.toHaveProperty('converged');
    for (const row of r.rows.filter((x) => x.vsBaseline.verdict === 'better')) expect(row.runMore).toBeNull();
  });

  it('a change dropped while unresolved at maxN is listed as a warning', async () => {
    const r = await optimize({ ...req, seed: 3 });
    const w = r.warnings.filter((x) => x.code === 'change-dropped-unresolved');
    expect(w.length).toBeGreaterThan(0);
    expect(w[0].message).toMatch(new RegExp(`too close to call after ${TINY.maxN} fights`));
  });
});

describe('optimize: no inert or target-inert riders (#53, #71)', { timeout: 120000 }, () => {
  it('against the dummy no row carries a heal-sigil condition, and builds equal in effect appear once', async () => {
    const character = edit((raw) => {
      raw.sigils.owned.REJUVENATION = { level: 10 };
      raw.presets[0].sigilSpecies = ['BERSERK_STANCE', 'REJUVENATION', 'CATACLYSM'];
      raw.presets[0].relicIds = [];
    });
    const r = await optimize({ character, presetId: 'p1', target: SHORT, space: only('relics', 'conditions', 'minorGlyphs'), effort: TINY, seed: 1 });
    expect(r.rows.length).toBeGreaterThan(0);
    for (const row of r.rows) expect(row.changes.some((c) => c.id.startsWith('condition:'))).toBe(false);
    const values = r.rows.map((row) => `${row.value.n}|${row.value.est}`);
    expect(new Set(values).size).toBe(values.length);
    // the heal sigil's condition variants are twins on the attacking side (damage-only dominance, backlog §16)
    expect(r.search.blocks.find((b) => b.id === 'conditions').pruned.length).toBeGreaterThan(0);
  });
});

describe('optimize: coverage (#52, #57, #70)', { timeout: 120000 }, () => {
  it('a deliberately poor 29-point allocation climbs to the converged optimum (old default: 3 points, +9 %)', async () => {
    const character = edit((raw) => {
      equipAncient(raw, 'FLAMEBORN');
      const spec = raw.talentSets[0].spec;
      const defensive = (t) => (['hpPercent', 'hpRegenFlat', 'lifestealFlat', 'damageReductionFlat', 'blockChanceFlat'].includes(t.bonusPerRank.stat) ? 0 : 1);
      const alloc = {};
      let left = 29;
      for (const tier of talentSpec(spec).tiers) {
        for (const t of [...tier.talents].sort((a, b) => defensive(a) - defensive(b))) {
          const r = Math.min(t.maxRank, left, tier.tier < 6 ? 5 : 99);
          if (r > 0) {
            alloc[t.id] = (alloc[t.id] ?? 0) + r;
            left -= r;
          }
        }
      }
      raw.talentSets[0].allocation = sanitiseAllocation(alloc, spec);
    });
    const r = await optimize({ character, presetId: 'p1', target: { kind: 'dummy', seconds: 15 }, space: only('talents'), effort: TINY, seed: 1 });
    expect(r.search.strategy).toBe('local');
    // every block was reached; neighbours still open at maxN are listed and mark their block
    const talents = r.search.blocks.find((b) => b.id === 'talents');
    expect(['converged', 'unresolved']).toContain(talents.status);
    expect(talents.status === 'unresolved').toBe(r.search.unresolved.length > 0);
    expect(new Set(r.search.unresolved.map((u) => `${u.fromKey}|${u.toKey}`)).size).toBe(r.search.unresolved.length);
    // tie groups: adjacent better rows not resolved apart share the first one's rank, contiguously
    const groups = new Map();
    for (const row of r.rows) if (row.tieGroup) groups.set(row.tieGroup, [...(groups.get(row.tieGroup) ?? []), row.rank]);
    expect(groups.size).toBeGreaterThan(0);
    for (const [g, ranks] of groups) {
      expect(ranks.length).toBeGreaterThan(1);
      expect(ranks).toEqual(Array.from({ length: ranks.length }, (_, i) => g + i));
    }
    for (const row of r.rows) if (row.vsBaseline.verdict !== 'better') expect(row.tieGroup).toBe(0);
    const space = createBuildSpace(character, 'p1', {});
    const truth = (cand) => dpsVsDummy(space.fighterOf(cand), { seconds: 60, n: 400, seed: 4242, cache: false }).mean;
    // the old beam with maxPasses = 30 reached 1.2246x the poor allocation; its default (3 passes) 1.089x
    expect(truth(r.rows[0].candidate) / truth(space.start)).toBeGreaterThan(1.21);
  }, 120000);

  it('a Warrior owning all 12 generic sigils still reaches every enabled block', async () => {
    const character = edit((raw) => {
      for (const s of genericSigils('WARRIOR', 'WARRIOR_DPS')) raw.sigils.owned[s.species] ??= { level: 10 };
    });
    const r = await optimize({ character, presetId: 'p1', target: SHORT, effort: { level: 'quick', n0: 4, maxN: 4, randomStarts: 0 }, seed: 1 });
    // 299 sets in all: the ones tried plus the ones dominance pruned (heal sigils are interchangeable on the dummy)
    const sigils = r.search.blocks.find((b) => b.id === 'sigils');
    expect(sigils.domain + sigils.pruned.length).toBe(299);
    expect(r.search.blocks.filter((b) => !b.enabled).map((b) => b.id)).toEqual(['realm', 'forge', 'relicUpgrades', 'relicPurchases', 'awakening']);
    expect(r.search.blocks.map((b) => b.status).filter((s) => s === 'not-reached')).toEqual([]);
  }, 120000);

  it('PVP: a Warrior owning all 12 generic sigils still reaches every enabled block (#70)', async () => {
    const character = edit((raw) => {
      for (const s of genericSigils('WARRIOR', 'WARRIOR_DPS')) raw.sigils.owned[s.species] ??= { level: 10 };
      raw.opponents = [{ ...cloneAsOpponent(fixtureCharacter('WARRIOR'), 'p1', 'WARRIOR_TANK', 'Tanky'), id: 'opp-a' }];
    });
    const r = await optimize({
      character, presetId: 'p1', target: { kind: 'pvp', opponentIds: ['opp-a'], seats: 'attacker' }, objective: { kind: 'pvp-winrate' },
      space: only('relics', 'sigils', 'utility', 'ancient', 'conditions', 'pet'), effort: { level: 'quick', n0: 2, maxN: 2, randomStarts: 0 }, seed: 1,
    });
    expect(r.status).toBe('done');
    const enabled = r.search.blocks.filter((b) => b.enabled);
    expect(enabled.find((b) => b.id === 'sigils').domain).toBeGreaterThan(200);
    expect(enabled.map((b) => b.status).filter((s) => s === 'not-reached')).toEqual([]);
  }, 300000);
});

describe('cancel and resume', { timeout: 120000 }, () => {
  const req = { character: relicless(), presetId: 'p1', target: SHORT, space: only('relics', 'pet'), effort: TINY, seed: 4 };

  it('a cancelled run posts a checkpoint and returns provisional rows; resuming equals an uninterrupted run', async () => {
    const whole = await optimize(req);
    for (const stopAt of ['search', 'minimise', 'confirm', 'attribute']) {
      const ctl = new AbortController();
      const cps = [];
      const cut = await optimize(req, {
        signal: ctl.signal,
        onCheckpoint: (c) => cps.push(c),
        onProgress: (p) => { if (p.phase === stopAt) ctl.abort(); },
      });
      expect(cut).toMatchObject({ status: 'cancelled', aborted: true, checkpoint: { phase: stopAt, resumable: true } });
      expect(cut.rows.every((row) => row.provisional)).toBe(true);
      expect(cut.phases.find((p) => p.id === stopAt).state).toBe('cancelled');
      const cp = cps.at(-1);
      expect(cp).toMatchObject({ schema: 'optimiser-checkpoint/1', phase: stopAt });
      const resumed = await optimize({ ...req, resumeFrom: JSON.parse(JSON.stringify(cp)) });
      expect(timeless(resumed)).toEqual(timeless(whole));
    }
  });

  it('the local strategy: a run cancelled mid-ascent resumes to the uninterrupted result', async () => {
    const local = { character: fixtureCharacter('WARRIOR'), presetId: 'p1', target: SHORT, space: only('talents', 'pet'), effort: { level: 'quick', n0: 4, maxN: 8, randomStarts: 0 }, seed: 6 };
    const wholeCps = [];
    const whole = await optimize(local, { onCheckpoint: (c) => wholeCps.push(c) });
    expect(whole.search.strategy).toBe('local');
    const searchSteps = wholeCps[0].log.length; // the checkpoint posted after the search
    const ctl = new AbortController();
    const cps = [];
    const cut = await optimize(local, {
      signal: ctl.signal,
      onCheckpoint: (c) => cps.push(c),
      onProgress: (p) => { if (p.phase === 'search' && p.counts.evaluated >= 40) ctl.abort(); },
    });
    expect(cut).toMatchObject({ status: 'cancelled', checkpoint: { phase: 'search' } });
    const cp = cps.at(-1);
    expect(cp.log.some((e) => e.kind === 'race')).toBe(true);
    expect(cp.log.length).toBeLessThan(searchSteps); // cut inside the ascent
    const resumed = await optimize({ ...local, resumeFrom: JSON.parse(JSON.stringify(cp)) });
    expect(timeless(resumed)).toEqual(timeless(whole));
  });

  it('a warm start is one more local start, replacing a random one, and part of the request key', async () => {
    const character = fixtureCharacter('WARRIOR');
    const local = { character, presetId: 'p1', target: SHORT, space: only('talents', 'pet'), effort: { level: 'quick', n0: 4, maxN: 8, randomStarts: 0 }, seed: 6 };
    const cold = await optimize(local);
    // a start that changes something the fight reads: the cold run's best row (an inert change would merge into the current build)
    const other = cold.rows[0].candidate;
    const warm = await optimize({ ...local, warmStarts: [other] });
    const base = cold.search.starts; // the current build and the talents' greedy start
    expect(warm.search.starts).toBe(base + 1);
    const replaced = await optimize({ ...local, effort: { ...local.effort, randomStarts: 1 }, warmStarts: [other] });
    expect(replaced.search.starts).toBeLessThanOrEqual(base + 1);
    // a checkpoint of the cold run does not resume the warm one
    let cp = null;
    await optimize(local, { onCheckpoint: (c) => { cp = c; } });
    const resumed = await optimize({ ...local, warmStarts: [other], resumeFrom: cp });
    expect(resumed.warnings.map((w) => w.code)).toContain('checkpoint-ignored');
    expect(resumed.search.starts).toBe(base + 1);
  });

  it('a checkpoint from another request is ignored with a note', async () => {
    const ctl = new AbortController();
    let cp = null;
    await optimize(req, { signal: ctl.signal, onCheckpoint: (c) => { cp = c; }, onProgress: (p) => { if (p.phase === 'minimise') ctl.abort(); } });
    const other = await optimize({ ...req, seed: 99, resumeFrom: cp });
    expect(other.warnings.map((w) => w.code)).toContain('checkpoint-ignored');
    expect(other.status).toBe('done');
  });

  it('progress messages carry the phase segments and counts', async () => {
    const seen = [];
    await optimize(req, { onProgress: (p) => seen.push(p) });
    expect(seen[0]).toMatchObject({ type: 'progress', phase: 'screen' });
    expect(seen.map((p) => p.phase)).toEqual(expect.arrayContaining(['screen', 'search', 'minimise', 'confirm', 'attribute']));
    const last = seen.at(-1);
    expect(last.phases.map((p) => p.id)).toEqual(['screen', 'search', 'minimise', 'confirm', 'attribute']);
    expect(last.counts.fights).toBeGreaterThan(0);
  });

  it('progress carries a live best-so-far read from held search fights, never worse than the current build', async () => {
    const seen = [];
    const watched = await optimize(req, { onProgress: (p) => seen.push(p) });
    // the readout draws nothing: the result is the same without anyone watching
    expect(timeless(watched)).toEqual(timeless(await optimize(req)));
    const bests = seen.map((p) => p.best).filter(Boolean);
    expect(bests.length).toBeGreaterThan(0);
    // the first is the current build, measured in the screen
    expect(bests[0]).toMatchObject({ isBaseline: true, unit: 'dps', higherIsBetter: true });
    expect(bests[0].est).toBe(bests[0].baseEst);
    const final = bests.at(-1);
    expect(Number.isFinite(final.est)).toBe(true);
    expect(final.n).toBeGreaterThanOrEqual(TINY.n0);
    if (!final.isBaseline) expect(final.est).toBeGreaterThan(0);
  });
});

describe('optimizeMore', { timeout: 120000 }, () => {
  it('re-measures rows and the baseline at a fixed N on a fresh seed', async () => {
    const character = relicless();
    const r = await optimize({ character, presetId: 'p1', target: SHORT, space: only('relics'), effort: TINY, seed: 2 });
    const m = await optimizeMore({ character, result: r, rowKeys: [r.rows[0].key], targetN: 24 });
    expect(m.more).toMatchObject({ round: 1, targetN: 24, rowKeys: [r.rows[0].key] });
    expect(m.rows[0].value.n).toBe(24);
    expect(m.rows[0].value.seed).toBe(m.more.seed);
    expect(m.rows[0].vsBaseline.n).toBe(24);
    expect(m.baseline.value.n).toBe(24);
    await expect(optimizeMore({ character: fixtureCharacter('WARRIOR'), result: r, targetN: 24 })).rejects.toThrow(/changed/);
  });

  it('re-ranks and re-groups the rows on their latest data', async () => {
    const character = edit((raw) => {
      addNearEqualGlyphs(raw);
    });
    const r = await optimize({ character, presetId: 'p1', target: SHORT, space: only('minorGlyphs'), effort: { ...TINY, delta: 0 }, seed: 3 });
    expect(r.rows.map((x) => x.vsBaseline.verdict)).toEqual(['better', 'unresolved']);
    // a result whose order and groups are stale: the rows reversed, a bogus shared group
    const stale = { ...r, rows: [...r.rows].reverse().map((x, i) => ({ ...x, rank: i + 1, tieGroup: 7 })) };
    const warnings = JSON.stringify(stale.warnings);
    const m = await optimizeMore({ character, result: stale, rowKeys: [r.rows[1].key], targetN: 64 });
    expect(JSON.stringify(stale.warnings)).toBe(warnings);
    const better = m.rows.filter((x) => x.vsBaseline.verdict === 'better');
    expect(m.rows.slice(0, better.length)).toEqual(better);
    expect(m.rows.map((x) => x.rank)).toEqual(m.rows.map((_, i) => i + 1));
    expect(m.rows.some((x) => x.tieGroup === 7)).toBe(false);
    for (const x of m.rows) if (x.vsBaseline.verdict !== 'better') expect(x.tieGroup).toBe(0);
    expect(m.rows.find((x) => x.key === r.rows[1].key).vsBaseline.n).toBe(64);
    expect(m.headline.better + m.headline.equivalent + m.headline.unresolved).toBe(m.rows.length);
    // Run more is offered exactly while a re-measured row is still open, and asks for more than it has
    for (const x of m.rows) {
      expect(x.runMore != null).toBe(x.vsBaseline.verdict === 'unresolved' && x.key === r.rows[1].key);
      if (x.runMore) expect(x.runMore.targetN).toBeGreaterThan(x.vsBaseline.n);
    }
  });
});

describe('optimizeMore: more than one round', { timeout: 120000 }, () => {
  it('a row keeps the rank its shown value earns when another row is re-measured in a later round', async () => {
    const character = fixtureCharacter('WARRIOR');
    const r = await optimize({ character, presetId: 'p1', target: SHORT, space: only('talents', 'relics', 'pet'), effort: TINY, seed: 1 });
    const [first, second] = r.rows.map((x) => x.key);
    const a = await optimizeMore({ character, result: r, rowKeys: [first], targetN: 32 });
    const b = await optimizeMore({ character, result: a, rowKeys: [second], targetN: 32 });
    expect(b.more.round).toBe(2);
    const row = (key) => b.rows.find((x) => x.key === key);
    expect(row(first).value).toEqual(a.rows.find((x) => x.key === first).value); // round 1's number still stands
    expect(row(first).value.seed).not.toBe(row(second).value.seed);
    // a higher-is-better goal: the better rows read from the highest value down
    const better = b.rows.filter((x) => x.vsBaseline.verdict === 'better').map((x) => x.value.est);
    expect(better.length).toBeGreaterThan(2);
    expect(better).toEqual([...better].sort((x, y) => y - x));
    // the fights the confirm drew are remembered: two rows of different rounds are told apart on them
    expect(row(first).confirmN).toBe(r.rows[0].vsBaseline.n);
    expect(b.rows.find((x) => x.key !== first && x.key !== second)).not.toHaveProperty('confirmN');
  });
});

describe('optimize: a race whose incumbent is still open (simulation.md §Search, Finalists)', { timeout: 120000 }, () => {
  const req = { character: fixtureCharacter('WARRIOR'), presetId: 'p1', target: SHORT, space: only('talents', 'relics', 'pet'), effort: TINY, seed: 1 };

  it('sends the leader it could not accept to Minimise, and lists the pair from the incumbent to it', async () => {
    let cp = null;
    const r = await optimize(req, { onCheckpoint: (c) => { cp ??= c; } });
    expect(r.search.unresolved.some((u) => u.fromKey === u.toKey)).toBe(false);
    expect(r.search.unresolved.every((u) => u.change)).toBe(true);
    // every other pair's contrast is against the leader, so never above 0: these are incumbent to leader
    const led = r.search.unresolved.filter((u) => u.contrast.delta > 0);
    expect(led.length).toBeGreaterThan(0);
    for (const u of led) {
      expect(u.contrast.lo).toBeLessThanOrEqual(u.contrast.delta);
      expect(u.contrast.hi).toBeGreaterThanOrEqual(u.contrast.delta);
      expect(cp.finalists).toContain(u.toKey);
    }
  });

  it('a limited finalist list is the same after a resume, whose replay draws no search fights', async () => {
    const limited = { ...req, effort: { level: 'quick', n0: 4, maxN: 8, randomStarts: 0, maxFinalists: 3 } };
    const whole = await optimize(limited);
    const ctl = new AbortController();
    let cp = null;
    await optimize(limited, { signal: ctl.signal, onCheckpoint: (c) => { cp = c; }, onProgress: (p) => { if (p.phase === 'confirm') ctl.abort(); } });
    expect(cp.phase).toBe('confirm');
    expect(timeless(await optimize({ ...limited, resumeFrom: JSON.parse(JSON.stringify(cp)) }))).toEqual(timeless(whole));
  });
});

describe('objectives through the driver', { timeout: 120000 }, () => {
  it('the space follows the target mode', () => {
    const o = makeObjective({ kind: 'dps' }, resolveTarget(SHORT));
    expect(resolveEffort({ level: 'thorough' }, o)).toMatchObject({ level: 'thorough', n0: 32, maxN: 131072, delta: 0.0025 });
  });
});

describe('prepare: residual override (Drop Check deep check)', () => {
  it('a given residual replaces the preset\'s own and is echoed in the request key', () => {
    const c = normaliseCharacter(JSON.parse(JSON.stringify(fixtureCharacter('WARRIOR'))));
    const r0 = { presetId: c.presets[0].id, character: c, target: SHORT, objective: { kind: 'dps' }, effort: TINY };
    const own = prepare(r0);
    const given = prepare({ ...r0, residual: { attack: 123 } });
    expect(own.requestEcho.residualKey).toBeUndefined();
    expect(given.requestEcho.residualKey).toBeTruthy();
    expect(given.requestKey).not.toBe(own.requestKey);
  });
});

describe('optimize: a block that accepts is raced again at once (simulation.md §Search, local strategy)', { timeout: 120000 }, () => {
  const req = { character: relicless(), presetId: 'p1', target: SHORT, space: only('talents', 'relics', 'pet'), effort: TINY, seed: 4 };
  const visitsOf = (r, id) => r.search.steps.find((s) => s.id === id).pass;

  it('resolveEffort re-races by default; rerace: false is the benchmark switch and changes the run key', () => {
    expect(resolveEffort({ level: 'quick' }, { deltaKind: 'relative' }).rerace).toBe(true);
    expect(resolveEffort({ level: 'quick', rerace: false }, { deltaKind: 'relative' }).rerace).toBe(false);
    expect(prepare({ ...req, effort: { ...TINY, rerace: false } }).requestKey).not.toBe(prepare(req).requestKey);
  });

  it('the block that accepts (relics) gets more visits than one that never does (pet); with rerace: false they match', async () => {
    const on = await optimize(req);
    const off = await optimize({ ...req, effort: { ...TINY, rerace: false } });
    for (const r of [on, off]) {
      expect(r.search.strategy).toBe('local');
      expect(r.search.stopped).toBe('converged');
      expect(r.search.steps.find((s) => s.id === 'relics').improved).toBe(true);
      expect(r.search.steps.find((s) => s.id === 'pet').improved).toBe(false);
    }
    // pet is visited once per pass; every accept of relics adds a visit of relics before pet is reached
    expect(visitsOf(on, 'relics')).toBeGreaterThan(visitsOf(on, 'pet'));
    expect(visitsOf(off, 'relics')).toBe(visitsOf(off, 'pet'));
  });
});

describe('optimize: Minimise takes a limited number of finalists (simulation.md §Search, Finalists)', { timeout: 120000 }, () => {
  const character = edit((raw) => {
    addNearEqualGlyphs(raw);
  });
  // δ = 0 keeps a near-equal glyph row open, so the search ends with its optimum and one contender
  const req = { character, presetId: 'p1', target: SHORT, space: only('minorGlyphs'), effort: { ...TINY, delta: 0 }, seed: 3 };

  it('a win-rate style objective defaults to FINALIST_MAX and any other to no limit; an override is a benchmark switch and changes the run key', () => {
    expect(resolveEffort({ level: 'quick' }, { deltaKind: 'absolute' }).maxFinalists).toBe(FINALIST_MAX);
    expect(resolveEffort({ level: 'quick' }, { deltaKind: 'relative' }).maxFinalists).toBe(Infinity);
    expect(resolveEffort({ level: 'quick', maxFinalists: Infinity }, { deltaKind: 'absolute' }).maxFinalists).toBe(Infinity);
    for (const bad of [0, -1, 2.5, '3', null]) expect(resolveEffort({ level: 'quick', maxFinalists: bad }, { deltaKind: 'absolute' }).maxFinalists).toBe(FINALIST_MAX);
    expect(prepare({ ...req, effort: { ...req.effort, maxFinalists: 3 } }).requestKey).not.toBe(prepare(req).requestKey);
  });

  it('finer looks are on for a PVP win rate only; an override is a benchmark switch and changes the run key', () => {
    expect(resolveEffort('standard', { kind: 'pvp-winrate', deltaKind: 'absolute' }).fineLooks).toBe(true);
    expect(resolveEffort('standard', { kind: 'win-chance', deltaKind: 'absolute' }).fineLooks).toBe(false);
    expect(resolveEffort('standard', { kind: 'dps', deltaKind: 'relative' }).fineLooks).toBe(false);
    expect(resolveEffort({ level: 'standard', fineLooks: false }, { kind: 'pvp-winrate', deltaKind: 'absolute' }).fineLooks).toBe(false);
    expect(resolveEffort({ level: 'standard', fineLooks: true }, { kind: 'dps', deltaKind: 'relative' }).fineLooks).toBe(true);
    expect(resolveEffort({ level: 'standard', fineLooks: 'yes' }, { kind: 'dps', deltaKind: 'relative' }).fineLooks).toBe(false);
    expect(prepare({ ...req, effort: { ...req.effort, fineLooks: true } }).requestKey).not.toBe(prepare(req).requestKey);
    expect(prepare({ ...req, effort: { ...req.effort, fineLooks: true } }).effort.fineLooks).toBe(true);
  });

  it('the optimum always goes through; contenders past the limit are left out', async () => {
    const all = await optimize(req);
    const one = await optimize({ ...req, effort: { ...req.effort, maxFinalists: 1 } });
    expect(all.rows.map((x) => x.vsBaseline.verdict)).toEqual(['better', 'unresolved']);
    expect(one.rows.map((x) => x.key)).toEqual([all.rows[0].key]);
    expect(one.phases.find((p) => p.id === 'minimise').fights).toBeLessThanOrEqual(all.phases.find((p) => p.id === 'minimise').fights);
  });
});
