/**
 * backgroundPlans.svelte.js - the plans beside the one on screen: how long each profession takes with this setup, and
 * what would speed the route up. Worked out in a worker (tasks/professions.js) once the edits have settled.
 */
import { runOptimizerTask } from '../../lib/optimizerClient.js';

const SETTLE_MS = 300; // quiet time after an edit before the background plans run

/** Runs a worker task once the edits have settled and hands over its result; returns a cancel function. */
function inBackground(request, done, failed) {
  let job = null;
  let live = true;
  const timer = setTimeout(() => {
    job = runOptimizerTask({ ...request, workers: 1 });
    job.promise.then((r) => { if (live) done(r); }, (err) => {
      console.error(err);
      if (live) failed?.();
    });
  }, SETTLE_MS);
  return () => {
    live = false;
    clearTimeout(timer);
    job?.cancel();
  };
}

/** `params` and `plan` are getters: what the page plans from, and its route. Owns effects, so call it during setup. */
export function createBackgroundPlans(params, plan) {
  let compared = $state.raw({});
  let savings = $state.raw(null);

  // Keyed by what the times depend on, so a new skill or goal does not ask again; the old times stay on screen until the
  // new ones are in.
  const common = $derived.by(() => {
    const { forge, stash, band, raid, raidSteps, villageCamp, market, prices } = params();
    return JSON.stringify({ forge, stash, band, raid, raidSteps, villageCamp, market, prices });
  });
  $effect(() => inBackground({ mode: 'professionTimes', setup: JSON.parse(common) }, (r) => { compared = r.times; }, () => { compared = null; }));

  $effect(() => {
    savings = null;
    const { ok, totals } = plan();
    if (!ok || params().goal !== 'days') return undefined;
    return inBackground({ mode: 'professionSavings', setup: params(), days: totals.days }, (r) => { savings = r.savings; }, () => { savings = undefined; });
  });

  return {
    /** `{<profession>: {days} | {reach}}`, empty until the first answer, null when that failed. */
    get compared() { return compared; },
    /** Null while being worked out, undefined when that failed. */
    get savings() { return savings; },
  };
}
