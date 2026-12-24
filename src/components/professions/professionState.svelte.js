/**
 * professionState.svelte.js - what the three Professions tabs share: the path on screen, the crafting record being
 * edited (the current character's, or this device's draft when there is none), and the route planned from them. Made
 * once by the page, during its setup (it owns effects).
 */
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { loadUi, saveUi } from '../../lib/uiState.js';
import { patchCrafting } from '../../lib/model/crafting.js';
import { normaliseCraftingSetup } from '../../lib/features/crafting/setup.js';
import { CRAFT_PATHS, forgeNumbers } from '../../lib/game/crafting.js';
import { clampSkillXp } from '../../lib/engine/crafting/xp.js';
import { planRoute, stockAfter } from '../../lib/features/crafting/route.js';
import { stages } from '../../lib/features/crafting/stages.js';
import { routeInput } from '../../lib/features/crafting/whatIf.js';
import { createBackgroundPlans } from './backgroundPlans.svelte.js';

export function createProfessionState() {
  let setup = $state(normaliseCraftingSetup(loadUi().crafting));
  let undo = $state.raw(null); // {who, before, day, crafted}: the step just saved, for that character only
  let opened = $state.raw(null); // {who, id}: the guide picked in this visit, for that character only

  // another tab's data replaced this record: its Undo would write the old one over it
  $effect(() => rosterStore.onExternalChange(() => { undo = null; }));

  const me = $derived(rosterStore.current?.crafting ?? setup.draft);
  const myPath = $derived(CRAFT_PATHS.find((p) => p.profession === me.profession && p.specialization === me.specialization) ?? null);
  const who = $derived(rosterStore.current?.id ?? null);
  // a character opens on its own profession; without one, on the guide last read on this device
  const path = $derived(CRAFT_PATHS.find((p) => p.id === (opened?.who === who ? opened.id : null)) ?? myPath ?? CRAFT_PATHS.find((p) => p.id === setup.path) ?? CRAFT_PATHS[0]);
  // until a profession is taken up, the skill typed belongs to whichever path is open
  const mine = $derived(!myPath || myPath.id === path.id);
  const start = $derived(mine ? { skill: me.skill, xp: clampSkillXp(me.skill, me.xp) } : { skill: 1, xp: 0 });
  const params = $derived($state.snapshot({
    profession: path.profession, specialization: path.specialization, ...start, target: setup.target, goal: setup.goal, market: setup.goal === 'days' && setup.market,
    forge: me.forge, stash: me.stash, band: me.band, raid: me.raid, raidSteps: me.raidSteps, villageCamp: me.villageCamp, prices: setup.prices,
  }));
  const plan = $derived(planRoute(routeInput(params)));
  const route = $derived(plan.ok ? plan : (plan.partial ?? null));
  const list = $derived(route ? stages(route.steps) : []);
  const background = createBackgroundPlans(() => params, () => plan);

  function saveSetup(patch) {
    setup = normaliseCraftingSetup({ ...$state.snapshot(setup), ...patch });
    saveUi({ crafting: $state.snapshot(setup) });
  }
  /** Change the crafting record; `keepUndo` is for the edit an undo would take back. */
  function edit(patch, { keepUndo = false } = {}) {
    if (!keepUndo) undo = null;
    if (rosterStore.current) rosterStore.setCrafting(patch);
    else saveSetup({ draft: patchCrafting($state.snapshot(setup.draft), patch) });
  }
  const takeUp = () => ({ profession: path.profession, specialization: path.specialization });

  function openPath(id) {
    opened = { who, id };
    saveSetup({ path: id });
  }

  /** The first `n` stages made: the skill they reach, and the stash by the day the last one is finished. */
  function finishStages(n) {
    const before = $state.snapshot(me);
    const made = list.slice(0, n).flatMap((g) => g.steps);
    const last = made.at(-1);
    const input = routeInput(params);
    edit({ ...takeUp(), skill: last.to, xp: last.toXp, stash: stockAfter(input, made) }, { keepUndo: true });
    undo = { who, before, day: params.goal === 'days' ? last.day : null, crafted: stockAfter(input, made, { drops: false }) };
  }

  return {
    get setup() { return setup; },
    get me() { return me; },
    get hasCharacter() { return !!rosterStore.current; },
    get myPath() { return myPath; },
    get path() { return path; },
    get mine() { return mine; },
    get start() { return start; },
    get plan() { return plan; },
    get route() { return route; },
    get stages() { return list; },
    get params() { return params; },
    get compared() { return background.compared; },
    get savings() { return background.savings; },
    get undo() { return undo?.who === who ? undo : null; },
    /** What a visitor typed before this character existed, while the character has no profession of its own. */
    get guestDraft() { return rosterStore.current && !myPath && setup.draft.profession ? setup.draft : null; },
    useGuestDraft: () => {
      const { draft } = $state.snapshot(setup);
      edit(draft);
      saveSetup({ draft: null });
    },
    saveSetup,
    openPath,
    edit,
    setPrice: (key, value) => {
      const prices = { ...$state.snapshot(setup.prices) };
      if (value > 0) prices[key] = value;
      else delete prices[key];
      saveSetup({ prices });
    },
    setStash: (id, n) => edit({ stash: { ...$state.snapshot(me.stash), [id]: n ?? 0 } }),
    setSkill: (skill) => edit({ ...takeUp(), skill, xp: 0 }),
    setXp: (xp) => edit({ ...takeUp(), xp }),
    /** Make the open path this character's: the game starts it at skill 1. */
    takeUpPath: () => edit({ ...takeUp(), skill: 1, xp: 0 }),
    finishStages,
    /** Keep the skill and the parts of the stages just recorded, but not the average drops. */
    leaveOutDrops: () => {
      const { before, crafted } = undo;
      edit({ stash: crafted }, { keepUndo: true });
      undo = { who, before, day: null, crafted };
    },
    undoStage: () => { const { before } = undo; edit(before); },
    /** The calculator's engine options from the record. */
    get craftOptions() { return forgeNumbers(me.forge); },
  };
}
