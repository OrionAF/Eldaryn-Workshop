import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import BuildsSheetPage from '../pages/BuildsSheetPage.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { __resetJobs, jobsStore, isStale } from '../../lib/jobs.svelte.js';
import { restoredJobSignature } from '../../lib/ui/jobSignatures.js';

const pt = (rolls, est, measurable = true) => ({ rolls, est, lo: measurable ? est * 0.8 : -0.1, hi: measurable ? est * 1.2 : 0.2, measurable, n: 512 });
const stat = (key, type, label, roll, ests, rank, o = {}) => ({
  key, stat: key, type, label, roll, points: ests.map(([k, e, m]) => pt(k, e, m)), perRoll: ests[0][2] === false ? null : ests[0][1], flattens: null, rank, ...o,
});
const RESULT = {
  aborted: false, label: 'Training dummy: Damage per second', unit: 'dps', scale: 'percent', n: 512, lanes: 1, rolls: [1, 3, 9],
  base: { est: 50000, lo: 49000, hi: 51000, n: 512 },
  stats: [
    stat('totalAttackPercent', 'ATTACK_PERCENT', 'Attack (bonus)', 7.5, [[1, 1.9], [3, 5.7], [9, 17]], 1),
    stat('totalCritChance', 'CRIT_CHANCE', 'Crit Chance', 2.5, [[1, 0.9], [3, 2.4], [9, 3.1]], 2, { flattens: 9 }),
    stat('totalSpellDamage', 'SPELL_DAMAGE', 'Spell Damage', 10, [[1, 0.01, false], [3, 0.02, false], [9, 0.3]], null),
  ],
};

let requests;
let reply;
let target;
let app;

beforeEach(() => {
  localStorage.clear();
  requests = [];
  reply = RESULT;
  __resetJobs({
    run: (req, { onProgress } = {}) => {
      requests.push(req);
      onProgress?.({ done: 10, total: 100, phases: [] });
      return { cancel() {}, promise: Promise.resolve(reply) };
    },
  });
  rosterStore.addCharacter('Weights', 'WARRIOR');
  target = document.createElement('div');
  document.body.appendChild(target);
});
afterEach(() => {
  if (app) unmount(app);
  app = null;
  target.remove();
});

it('the Stat Sheet page runs stat weights on a goal as a job for the active preset and renders the table', async () => {
  app = mount(BuildsSheetPage, { target });
  flushSync();
  target.querySelector('[data-testid="stat-weights-run"]').click();
  flushSync();
  const ch = rosterStore.current;
  expect(requests[0]).toMatchObject({ mode: 'statWeights', presetId: ch.activePresetId, characterId: ch.id, realm: 'base', n: 512, goalId: 'dummy', goal: { target: { kind: 'dummy' }, objective: { kind: 'dps' } } });
  expect(requests[0].probes.length % 3).toBe(0);
  expect(requests[0].probes.length).toBeGreaterThan(15);
  await vi.waitFor(() => expect(jobsStore.list[0].status).toBe('finished'));
  flushSync();

  const chart = target.querySelector('[data-chart="weights"]');
  expect(chart.querySelector('h3.micro-label')).not.toBeNull();
  expect(target.querySelector('[data-testid="chart-label"]').textContent).toContain('Training dummy');
  // ranked on one roll; an interval spanning 0 reads "No clear effect" and has no rank
  const rows = [...chart.querySelectorAll('[data-stat]')];
  expect(rows.map((r) => r.dataset.stat)).toEqual(['totalAttackPercent', 'totalCritChance', 'totalSpellDamage']);
  expect(rows[0].textContent).toContain('+7.5%'); // the step is one full stone roll
  expect(rows[0].querySelector('.delta .v').textContent).toBe('+1.90%');
  expect(rows[0].querySelector('[data-rolls="9"]').textContent).toBe('+17.00%');
  expect(rows[0].querySelector('[data-testid="rank"]').textContent.trim()).toBe('#1');
  expect(rows[1].querySelector('[data-testid="flattens"]').textContent).toBe('Flattens by 9 rolls');
  expect(rows[0].querySelector('[data-testid="flattens"]')).toBeNull();
  expect(rows[2].querySelector('[data-testid="rank"]').textContent.trim()).toBe('No clear effect');
  expect(rows[2].querySelector('[data-rolls="9"]').classList.contains('up')).toBe(true);
  expect(chart.querySelectorAll('.axis').length).toBe(1);
  expect(chart.querySelectorAll('.forest .bar').length).toBe(3);
});

const select = (label) => document.getElementById([...target.querySelectorAll('label')].find((l) => l.textContent.trim() === label).htmlFor);
const pick = (label, value) => {
  const el = select(label);
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
};

it('opens on the Drop Check profile that has goals, and Simulate all starts one job per goal', async () => {
  rosterStore.addDropGoal({ target: { kind: 'worldBoss' }, objective: { kind: 'dps' }, role: 'judge', presetIds: null });
  rosterStore.addDropGoal({ target: { kind: 'chapter', chapter: 1, level: 1 }, objective: { kind: 'win-chance' }, role: 'judge', presetIds: null });
  app = mount(BuildsSheetPage, { target });
  flushSync();
  const profile = rosterStore.current.dropCheck.profiles[0];
  expect(select('Goal profile').value).toBe(profile.id);
  expect([...select('Goal profile').options].map((o) => o.textContent)).toEqual([profile.name, 'Other fights']);
  expect([...select('Goal').options]).toHaveLength(2);
  expect(select('Goal').options[0].textContent).toMatch(/World Boss/i);
  target.querySelector('[data-testid="stat-weights-run-all"]').click();
  flushSync();
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  expect(requests.map((r) => r.goal.target.kind).sort()).toEqual(['chapter', 'worldBoss']);
  // Other fights holds the training dummy
  pick('Goal profile', 'other');
  expect([...select('Goal').options].map((o) => o.textContent)).toEqual([expect.stringMatching(/^Training dummy/)]);
  expect(target.querySelector('[data-testid="stat-weights-run-all"]')).toBeNull();
});

it('shows progress while running; Cancel keeps the finished stats and offers Resume', async () => {
  let resolve;
  __resetJobs({
    run: (req, { onProgress } = {}) => {
      onProgress?.({ done: 25, total: 100, phases: [] });
      return {
        cancel() { resolve({ ...RESULT, stats: RESULT.stats.slice(0, 1), aborted: true }); },
        promise: new Promise((r) => { resolve = r; }),
      };
    },
  });
  app = mount(BuildsSheetPage, { target });
  flushSync();
  target.querySelector('[data-testid="stat-weights-run"]').click();
  flushSync();
  expect(target.querySelector('[data-testid="stat-weights-progress"]').textContent).toContain('25%');
  [...target.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel').click();
  await vi.waitFor(() => expect(jobsStore.list[0].status).toBe('cancelled'));
  flushSync();
  expect(target.textContent).toContain('Showing the stats finished so far');
  expect(target.querySelectorAll('[data-chart="weights"] [data-stat]')).toHaveLength(1);
  expect([...target.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Resume')).toBe(true);
});

it('a PVP result lists the opponents by bucket and switches between the bucket and opponent tables', async () => {
  const ATTACK = ['totalAttackPercent', 'ATTACK_PERCENT', 'Attack (bonus)', 7.5];
  const view = (id, kind, label, measure, opponents, est, one) => ({ id, kind, label, measure, scale: 'points', opponents, base: { est, n: 1024 }, stats: [stat(...ATTACK, [[1, one], [3, one * 3], [9, one * 8]], 1)] });
  const views = [
    view('contested', 'bucket', 'Contested', 'win', ['a'], 0.48, 2.5),
    view('reach', 'bucket', 'Out of reach', 'margin', ['b'], -0.4, 1.2),
    view('opp:a', 'opponent', 'Mirror', 'win', ['a'], 0.48, 2.5),
    view('opp:b', 'opponent', 'Wall', 'margin', ['b'], -0.4, 1.2),
  ];
  reply = {
    aborted: false, label: 'PVP vs all saved opponents (3), both seats: PVP win rate', unit: 'p', scale: 'points', measure: 'win', view: 'contested', n: 512, lanes: 6, rolls: [1, 3, 9],
    base: { est: 0.5, lo: 0.45, hi: 0.55, n: 3072 }, stats: views[0].stats, views,
    opponents: [{ id: 'a', name: 'Mirror', winRate: 0.48, margin: 0, bucket: 'contested' }, { id: 'b', name: 'Wall', winRate: 0, margin: -0.4, bucket: 'reach' }, { id: 'c', name: 'Pushover', winRate: 1, margin: 0.9, bucket: 'beaten' }],
  };
  const ch = rosterStore.current;
  rosterStore.setSheet?.(ch.activePresetId, { totalHp: 10000, totalAttack: 1000, totalAttackSpeed: 1 });
  rosterStore.cloneOpponentFromPreset(ch.activePresetId, 'WARRIOR_TANK', 'Mirror');
  app = mount(BuildsSheetPage, { target });
  flushSync();
  pick('Goal profile', 'other');
  expect(select('Goal').options[0].textContent).toMatch(/^PVP vs all saved opponents \(1\), both seats/);
  expect(select('Goal').value).toBe('pvp-all');
  target.querySelector('[data-testid="stat-weights-run"]').click();
  flushSync();
  expect(requests[0].goal).toEqual({ target: expect.objectContaining({ kind: 'pvp', all: true, seats: 'both' }), objective: { kind: 'pvp-winrate' } });
  await vi.waitFor(() => expect(jobsStore.list[0].status).toBe('finished'));
  flushSync();

  const buckets = [...target.querySelectorAll('[data-testid="pvp-buckets"] [data-bucket]')];
  expect(buckets.map((b) => b.dataset.bucket)).toEqual(['contested', 'reach', 'beaten']);
  expect(buckets[0].textContent).toContain('Mirror 48%');
  expect(buckets[2].textContent).toContain('Pushover 100%');
  expect([...select('Show').options].map((o) => o.textContent)).toEqual(['Contested: 1 opponent (win rate)', 'Out of reach: 1 opponent (health margin)', 'Mirror (win rate)', 'Wall (health margin)']);
  const label = () => target.querySelector('[data-testid="chart-label"]').textContent.replace(/\s+/g, ' ');
  const one = () => target.querySelector('[data-stat] .delta .v').textContent;
  expect(label()).toContain('contested opponents');
  expect(label()).toContain('wins 48.0% of these duels');
  expect(one()).toBe('+2.50 pts');
  pick('Show', 'reach');
  expect(label()).toContain('ends these duels 40.0 points of health behind');
  expect(one()).toBe('+1.20 pts');
  expect(target.querySelector('.axis').textContent).toContain('health margin');
  pick('Show', 'opp:b');
  expect(label()).toContain('against Wall');
});

it('editing the goal after a run marks the weights out of date', async () => {
  const goalId = rosterStore.addDropGoal({ target: { kind: 'worldBoss' }, objective: { kind: 'dps' }, role: 'judge', presetIds: null });
  app = mount(BuildsSheetPage, { target });
  flushSync();
  target.querySelector('[data-testid="stat-weights-run"]').click();
  flushSync();
  await vi.waitFor(() => expect(jobsStore.list[0].status).toBe('finished'));
  flushSync();
  expect(isStale(jobsStore.list[0])).toBe(false);
  rosterStore.updateDropGoal(goalId, { target: { kind: 'dummy', seconds: 30 }, objective: { kind: 'dps' }, role: 'judge', presetIds: null });
  flushSync();
  expect(isStale(jobsStore.list[0])).toBe(true);
  expect(target.textContent).toContain('Out of date');
});

it('a run restored after a reload is held against the goal as it is now', async () => {
  const goalId = rosterStore.addDropGoal({ target: { kind: 'worldBoss' }, objective: { kind: 'dps' }, role: 'judge', presetIds: null });
  app = mount(BuildsSheetPage, { target });
  flushSync();
  target.querySelector('[data-testid="stat-weights-run"]').click();
  flushSync();
  await vi.waitFor(() => expect(jobsStore.list[0].status).toBe('finished'));
  const { tool, request, meta, signature } = JSON.parse(JSON.stringify(jobsStore.list[0]));
  const { characters } = rosterStore.roster;
  const now = () => restoredJobSignature({ tool, request, meta, signature }, (id) => characters.find((c) => c.id === id) ?? null, characters);
  expect(now()).toBe(signature);
  rosterStore.updateDropGoal(goalId, { target: { kind: 'dummy', seconds: 30 }, objective: { kind: 'dps' }, role: 'judge', presetIds: null });
  expect(now()).not.toBe(signature);
});
