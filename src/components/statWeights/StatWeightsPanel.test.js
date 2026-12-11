import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import BuildsSheetPage from '../pages/BuildsSheetPage.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { __resetJobs, jobsStore } from '../../lib/jobs.svelte.js';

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
let target;
let app;

beforeEach(() => {
  localStorage.clear();
  requests = [];
  __resetJobs({
    run: (req, { onProgress } = {}) => {
      requests.push(req);
      onProgress?.({ done: 10, total: 100, phases: [] });
      return { cancel() {}, promise: Promise.resolve(RESULT) };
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
