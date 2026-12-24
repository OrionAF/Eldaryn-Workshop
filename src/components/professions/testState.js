// A plain stand-in for professionState, so each component can be tested without the roster, timers or the page.
import { vi } from 'vitest';
import { CRAFT_PATHS } from '../../lib/game/crafting.js';
import { cleanCrafting } from '../../lib/model/crafting.js';
import { planRoute } from '../../lib/features/crafting/route.js';
import { stages } from '../../lib/features/crafting/stages.js';
import { routeInput } from '../../lib/features/crafting/whatIf.js';
import { normaliseCraftingSetup } from '../../lib/features/crafting/setup.js';

/** `me` and `setup` patch the crafting record and the page's setup; anything else replaces a field of the state. */
export function fakeState({ pathId = 'BLACKSMITHING:WEAPONSMITHING', me: mine = {}, setup: own = {}, ...rest } = {}) {
  const path = CRAFT_PATHS.find((p) => p.id === pathId);
  const me = cleanCrafting({ profession: path.profession, specialization: path.specialization, band: 'D', raid: 'raid_3', raidSteps: 6, ...mine });
  const setup = normaliseCraftingSetup({ target: 100, ...own });
  const start = { skill: me.skill, xp: me.xp };
  const params = { ...path, ...start, target: setup.target, goal: setup.goal, market: setup.goal === 'days' && setup.market, forge: me.forge, stash: me.stash, band: me.band, raid: me.raid, raidSteps: me.raidSteps, villageCamp: me.villageCamp, prices: setup.prices };
  const plan = planRoute(routeInput(params));
  const route = plan.ok ? plan : (plan.partial ?? null);
  const calls = Object.fromEntries(['saveSetup', 'openPath', 'edit', 'setPrice', 'setStash', 'setSkill', 'setXp', 'takeUpPath', 'useGuestDraft', 'finishStages', 'undoStage', 'leaveOutDrops'].map((k) => [k, vi.fn()]));
  return {
    path, me, setup, start, params, plan, route, stages: route ? stages(route.steps) : [],
    myPath: path, mine: true, hasCharacter: true, compared: {}, savings: [], undo: null, guestDraft: null,
    craftOptions: { bellowsPct: 0, smeltPct: 0, procPct: 25, fee: 0.05 },
    ...calls, ...rest,
  };
}

/** The input or select under a label that starts with `label`. */
export function field(view, label) {
  const l = view.qa('label').find((x) => x.textContent.trim().startsWith(label));
  return l && view.q(`[id="${l.getAttribute('for')}"]`);
}
export const button = (view, text) => view.qa('button').find((b) => b.textContent.trim().startsWith(text));
