// Worker tasks of the Professions page: the plans beside the one on screen, a few hundred ms each set, so that typing
// never waits for them. Method: docs/Reference/crafting-planner.md. No progress and no checkpoint; cancelling resolves
// with aborted: true.
//   'professionTimes'   {setup} -> {times: {<profession>: {days} | {reach}}}: each profession from skill 1 with this setup
//   'professionSavings' {setup, days} -> {savings}: what would shorten a route of `days`, best first
import { CRAFT_PATHS, PROFESSIONS, SKILL_CAP } from '../game/crafting.js';
import { planRoute } from '../features/crafting/route.js';
import { improvements, routeInput, savingOf } from '../features/crafting/whatIf.js';

/** One plan per turn of the event loop, so that a cancel is heard; null when it was. */
async function each(list, plan, signal) {
  const out = [];
  for (const x of list) {
    await new Promise((r) => setTimeout(r, 0));
    if (signal?.aborted) return null;
    out.push(plan(x));
  }
  return out;
}

export async function professionTimes({ setup }, { signal } = {}) {
  const base = { ...setup, skill: 1, xp: 0, target: SKILL_CAP, goal: 'days' };
  const times = await each(PROFESSIONS, ({ id }) => {
    // the specializations of a profession level the same way, so any of its paths will do
    const { specialization } = CRAFT_PATHS.find((p) => p.profession === id);
    const r = planRoute(routeInput({ ...base, profession: id, specialization }));
    return [id, r.ok ? { days: r.totals.days } : { reach: r.reach }];
  }, signal);
  return times ? { times: Object.fromEntries(times) } : { aborted: true };
}

export async function professionSavings({ setup, days }, { signal } = {}) {
  const found = await each(improvements(setup), (i) => savingOf(i, days), signal);
  return found ? { savings: found.filter(Boolean).sort((a, b) => b.saved - a.saved) } : { aborted: true };
}
