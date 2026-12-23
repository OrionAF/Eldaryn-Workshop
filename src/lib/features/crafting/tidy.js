/**
 * tidy.js - the last pass over a route of whole crafts: fewer, larger steps, in the order that waits least. Every change is
 * replayed and kept only when the route still works. Method: docs/Reference/crafting-planner.md.
 */
import { EARLY } from './program.js';
import { simulate } from './rounding.js';
import { totals } from './schedule.js';

/** How much worse than the rounded optimum a route may get for the sake of fewer steps. */
const SIMPLER = 0.015;
/** The same for how late skill points may come on average. */
const LATER = 0.1;
/** How many steps a step may be pulled ahead of at once. */
const AHEAD = 8;

const merge = (plan) => plan.reduce((out, s) => {
  if (s.count <= 0) return out;
  if (out.at(-1)?.recipe.id === s.recipe.id) out[out.length - 1] = { ...out.at(-1), count: out.at(-1).count + s.count };
  else out.push({ ...s });
  return out;
}, []);

/**
 * How good a simulated route is: `score` is the figure the goal minimises, `early` (goal 'days') the average day on
 * which a skill point is reached.
 */
function measure(ctx, run) {
  const t = totals(ctx, run);
  if (ctx.goal !== 'days') return { score: ctx.goal === 'time' ? t.minutes : t.gold, early: 0 };
  let last = 0;
  let waited = 0;
  run.steps.forEach((s, i) => {
    waited += ((last + t.at[i].day) / 2) * (s.to - s.from);
    last = t.at[i].day;
  });
  return { score: t.days + 1e-5 * t.minutes, early: waited / Math.max(1, run.skill - run.steps[0].from) };
}
const weigh = ({ score, early }) => score + EARLY * early;

/** `plan` with the count of step `i` changed by `by`. */
const changed = (plan, i, by) => plan.map((s, k) => (k === i ? { ...s, count: s.count + by } : s));

/** A route being worked on: its steps, their replay, and how much worse it may get. */
function draft(ctx, plan, from, xp, to) {
  const replay = (steps) => simulate(ctx, steps, from, xp, to);
  const d = { steps: merge(plan), run: null, limit: { score: Infinity, early: Infinity }, replay, measure: (run = d.run) => measure(ctx, run) };
  d.run = replay(d.steps);
  d.take = (steps, run) => Object.assign(d, { steps, run });
  /** Takes the change when the route still works and stays within the limit. */
  d.accept = (steps) => {
    const run = replay(steps);
    if (!run) return false;
    const { score, early } = d.measure(run);
    if (score > d.limit.score || early > d.limit.early) return false;
    d.take(steps, run);
    return true;
  };
  return d;
}

/** Take back crafts nothing needs, from the last step to the first. */
function trim(d) {
  for (let i = d.steps.length - 1; i >= 0; i--) {
    if (!d.steps[i]) continue; // merging can leave fewer steps than there were
    let lo = 0;
    let hi = d.steps[i].count;
    while (lo < hi) {
      const cut = Math.ceil((lo + hi) / 2);
      if (d.replay(merge(changed(d.steps, i, -cut)))) lo = cut;
      else hi = cut - 1;
    }
    if (lo > 0) d.accept(merge(changed(d.steps, i, -lo)));
  }
}

/** While one step waits for materials, a later one that has everything can run: pull it ahead, past several if need be. */
function reorder(d) {
  let moved = false;
  for (let i = 1; i < d.steps.length; i++) {
    let best = weigh(d.measure()) - 1e-6;
    let found = null;
    for (let j = i - 1; j >= Math.max(0, i - AHEAD); j--) {
      const steps = d.steps.slice();
      steps.splice(j, 0, ...steps.splice(i, 1));
      const run = d.replay(steps);
      const w = run ? weigh(d.measure(run)) : Infinity;
      if (w < best) { best = w; found = { steps, run }; }
    }
    if (found) { d.take(found.steps, found.run); moved = true; }
  }
  return moved;
}

/** Fold each step into the nearest one of the same recipe that can take it; the smallest first, they are worth losing. */
function fold(ctx, d) {
  const minutes = (s) => s.count * ctx.minutes(s.recipe);
  for (const s of [...d.steps].sort((a, b) => minutes(a) - minutes(b))) {
    const i = d.steps.indexOf(s);
    if (i < 0) continue;
    const others = d.steps.map((x, k) => (k !== i && x.recipe.id === s.recipe.id ? k : -1)).filter((k) => k >= 0).sort((a, b) => Math.abs(a - i) - Math.abs(b - i));
    others.some((k) => d.accept(merge(changed(changed(d.steps, k, s.count), i, -s.count))));
  }
}

/**
 * Fewer, larger steps at (almost) the same score. Null when the plan does not work or cannot be paid for; `rough` stops
 * once the route is known to work.
 */
export function tidy(ctx, plan, from, xp, to, rough = false) {
  const d = draft(ctx, plan, from, xp, to);
  if (!d.run) return null;
  trim(d);
  if (!Number.isFinite(d.measure().score)) return null; // rounding made a bill nothing can pay
  if (rough) return d.run;
  const days = ctx.goal === 'days';
  if (days) for (let i = 0; i < 4 && reorder(d); i++);
  const rounded = d.measure();
  d.limit = { score: rounded.score * (1 + SIMPLER) + 1e-6, early: rounded.early * (1 + LATER) + 1 };
  for (let pass = 0; pass < 6; pass++) {
    const size = d.steps.length;
    fold(ctx, d);
    trim(d);
    if (d.steps.length === size) break;
  }
  if (days) reorder(d);
  return d.replay(merge(d.steps));
}
