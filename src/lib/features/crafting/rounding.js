/**
 * rounding.js - from the programme's fractions to a route somebody can craft: whole batches, replayed with the client's
 * own XP rule. `tidy.js` then makes it fewer and better placed steps. Method: docs/Reference/crafting-planner.md.
 */
import { isPart, partRecipe } from '../../game/crafting.js';
import { applyCraftXp, clampSkillXp, craftXp } from '../../engine/crafting/xp.js';

/** One step's crafts applied to a running state; returns the step as shown. Mutates `state`. */
function craft(ctx, state, recipe, count) {
  const before = { skill: state.skill, xp: state.xp };
  const after = applyCraftXp(state, recipe, count);
  for (const { key, qty } of recipe.inputs) state.stock[key] = (state.stock[key] ?? 0) - qty * count;
  state.stock[recipe.output.defId] = (state.stock[recipe.output.defId] ?? 0) + ctx.output(recipe) * count;
  state.skill = after.skill;
  state.xp = after.xp;
  return { recipe, count, from: before.skill, fromXp: before.xp, to: after.skill, toXp: after.xp, gained: after.gained, minutes: ctx.minutes(recipe) * count };
}

const limited = (ctx, key) => ctx.own.has(key) || ctx.capped(key);

/** Replay `[{recipe, count}]`; null when a step is locked, short of parts or of capped stock, or the target is missed. */
export function simulate(ctx, plan, from, xp, to) {
  const state = { skill: from, xp: clampSkillXp(from, xp), stock: { ...ctx.stash } };
  const steps = [];
  for (const { recipe, count } of plan) {
    if (count <= 0) continue;
    if (state.skill < recipe.skill) return null;
    if (recipe.inputs.some(({ key, qty }) => limited(ctx, key) && (state.stock[key] ?? 0) + 1e-6 < qty * count)) return null;
    steps.push(craft(ctx, state, recipe, count));
  }
  return state.skill >= to ? { steps, stock: state.stock, skill: state.skill, xp: state.xp } : null;
}

/** Recipes that still raise skill here, most XP a minute first. */
const fillers = (ctx, skill) => ctx.recipes.map((c) => c.recipe).filter((r) => r.skill <= skill && craftXp(skill, r) > 0)
  .sort((a, b) => craftXp(skill, b) / ctx.minutes(b) - craftXp(skill, a) / ctx.minutes(a));

/**
 * The running state while a route is put together: `add` crafts all of it, parts it lacks first, or nothing;
 * `addUpTo` as many as the stock allows, and returns how many.
 */
function workbench(ctx, from, xp) {
  const state = { skill: from, xp: clampSkillXp(from, xp), stock: { ...ctx.stash } };
  const plan = [];
  const push = (recipe, count) => {
    // making one missing part can use up another (fittings take ingots), so look again after each
    const short = ({ key, qty }) => ctx.own.has(key) && qty * count - (state.stock[key] ?? 0) > 1e-6;
    for (let input = recipe.inputs.find(short); input; input = recipe.inputs.find(short)) {
      const made = partRecipe(input.key);
      if (!push(made, Math.ceil((input.qty * count - (state.stock[input.key] ?? 0)) / ctx.output(made) - 1e-9))) return false;
    }
    if (recipe.inputs.some(({ key, qty }) => ctx.capped(key) && qty * count - (state.stock[key] ?? 0) > 1e-6)) return false;
    plan.push({ recipe, count });
    craft(ctx, state, recipe, count);
    return true;
  };
  const add = (recipe, count) => {
    const before = { ...state, stock: { ...state.stock } };
    const length = plan.length;
    if (push(recipe, count)) return true;
    plan.length = length;
    Object.assign(state, before);
    return false;
  };
  const addUpTo = (recipe, count) => {
    if (add(recipe, count)) return count;
    let left = count;
    for (let size = Math.floor(count / 2); left > 0 && size > 0; size = Math.min(Math.floor(size / 2), left)) {
      while (size <= left && add(recipe, size)) left -= size;
    }
    return count - left;
  };
  return { state, plan, add, addUpTo };
}

/** Band by band, a part before what it goes into, then by the skill it opens at. */
const inOrder = (a, b) => a.b - b.b || Number(isPart(b.r.output.defId)) - Number(isPart(a.r.output.defId)) || a.r.skill - b.r.skill;

/**
 * Whole batches from the fractional optimum: rounded per band, missing parts made on the way, then topped up. A batch
 * the capped stock cannot cover is cut to what it can, and other recipes fill the gap. Null when the target is missed.
 */
export function integerise(ctx, sol, from, xp, to) {
  const { state, plan, add, addUpTo } = workbench(ctx, from, xp);
  const due = new Map(); // fractions are carried from band to band, so that they add up to whole crafts
  const done = new Map();
  let filler = null; // the last recipe that raised skill: the first choice for topping up
  const reach = (skill) => {
    for (let guard = 0; state.skill < skill && guard < 5000; guard++) {
      if (filler && craftXp(state.skill, filler) > 0 && add(filler, 1)) continue;
      if (!fillers(ctx, state.skill).some((r) => add(r, 1))) return false;
    }
    return state.skill >= skill;
  };
  for (const v of [...sol.crafts].sort(inOrder)) {
    const id = v.r.id;
    const part = isPart(v.r.output.defId);
    due.set(id, (due.get(id) ?? 0) + v.n);
    const n = (part ? Math.ceil(due.get(id) - 1e-4) : Math.round(due.get(id))) - (done.get(id) ?? 0);
    if (n <= 0) continue;
    if (!reach(v.r.skill)) return null;
    done.set(id, (done.get(id) ?? 0) + addUpTo(v.r, n));
    if (!part || v.xp > 0) filler = v.r;
  }
  return reach(to) ? plan : null;
}
