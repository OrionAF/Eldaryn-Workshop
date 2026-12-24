import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { createBackgroundPlans } from './backgroundPlans.svelte.js';

const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('../../lib/optimizerClient.js', () => ({ runOptimizerTask: run }));

const TIMES = { times: { ARTIFICING: { days: 9 } } };
const SAVINGS = { savings: [{ id: 'hearth' }] };
let jobs;
let stop;
beforeEach(() => {
  vi.useFakeTimers();
  jobs = [];
  run.mockImplementation((request) => {
    const job = { request, cancel: vi.fn() };
    job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
    jobs.push(job);
    return job;
  });
});
afterEach(() => { stop(); vi.useRealTimers(); vi.restoreAllMocks(); });

function start() {
  let params = $state.raw({ goal: 'days', skill: 1, band: 'D' });
  let made;
  stop = $effect.root(() => { made = createBackgroundPlans(() => params, () => ({ ok: true, totals: { days: 50 } })); });
  flushSync();
  return { made, edit: (patch) => { params = { ...params, ...patch }; flushSync(); } };
}
const settle = () => vi.advanceTimersByTimeAsync(1000);
const of = (mode) => jobs.filter((j) => j.request.mode === mode);

it('asks once the edits have settled, and hands over both answers', async () => {
  const { made, edit } = start();
  edit({ skill: 2 });
  expect(jobs).toEqual([]);
  await settle();
  expect(jobs.map((j) => j.request.mode).sort()).toEqual(['professionSavings', 'professionTimes']);
  expect(made).toMatchObject({ compared: {}, savings: null });
  of('professionTimes')[0].resolve(TIMES);
  of('professionSavings')[0].resolve(SAVINGS);
  await settle();
  expect(made).toMatchObject({ compared: TIMES.times, savings: SAVINGS.savings });
});

it('a new skill leaves the times alone; a late answer to an old question is dropped', async () => {
  const { made, edit } = start();
  await settle();
  const [old] = of('professionSavings');
  edit({ skill: 40 });
  expect(old.cancel).toHaveBeenCalled();
  await settle();
  expect(of('professionTimes')).toHaveLength(1);
  expect(of('professionSavings')).toHaveLength(2);
  old.resolve(SAVINGS);
  await settle();
  expect(made.savings).toBeNull();
});

it('keeps the old times while new ones are worked out, and tells when either failed', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { made, edit } = start();
  await settle();
  of('professionTimes')[0].resolve(TIMES);
  of('professionSavings')[0].reject(new Error('no'));
  await settle();
  expect(made.savings).toBeUndefined();
  edit({ band: 'E' });
  await settle();
  expect(of('professionTimes')).toHaveLength(2);
  expect(made.compared).toEqual(TIMES.times);
  of('professionTimes')[1].reject(new Error('no'));
  await settle();
  expect(made.compared).toBeNull();
});

it('asks again when the village camp changes: it changes the income behind every time', async () => {
  const { edit } = start();
  await settle();
  const before = of('professionTimes').length;
  edit({ villageCamp: true });
  await settle();
  expect(of('professionTimes')).toHaveLength(before + 1);
  expect(of('professionTimes').at(-1).request.setup.villageCamp).toBe(true);
});
