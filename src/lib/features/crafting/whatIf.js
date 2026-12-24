/**
 * whatIf.js - what would speed a route up: the same plan with one thing improved. Each is a
 * full re-plan, so it counts what a change really moves (a second hearth does nothing while ore is the limit).
 */
import { FORGE_SKILLS, PROGRESS_BANDS, RAIDS, RAID_DAILY_STEPS, forgeNumbers, forgeSkillCost, normalChapters } from '../../game/crafting.js';
import { dailyIncome } from './income.js';
import { planRoute } from './route.js';

/** The planner's input for a setup: forge skill levels and drop sources turned into numbers, planned from `now`. */
export function routeInput({ profession, specialization, skill, xp, target, goal, market, forge, stash, band, raid, raidSteps, villageCamp, prices, now = Date.now() }) {
  return {
    profession, specialization, skill, xp, target, goal, market, stash, prices, now,
    ...forgeNumbers(forge),
    income: dailyIncome({ band, raid, raidSteps, villageCamp }),
  };
}

const next = (list, id) => list[list.findIndex((x) => x.id === id) + 1] ?? null;

/** The changes worth trying from a setup: `[{id, label, gems, setup}]`. `gems` is null when it is not bought with Gems. */
export function improvements(setup) {
  const out = [];
  for (const id of ['hearth', 'bellows', 'smelting']) {
    const def = FORGE_SKILLS.find((s) => s.id === id);
    const level = setup.forge[id];
    if (level >= def.effects.length) continue;
    const to = id === 'hearth' ? level + 1 : def.effects.length;
    out.push({ id, label: `${def.name} to level ${to}`, gems: forgeSkillCost(id, level, to), setup: { ...setup, forge: { ...setup.forge, [id]: to } } });
  }
  const band = setup.band ? next(PROGRESS_BANDS, setup.band) : PROGRESS_BANDS[0];
  if (band) out.push({ id: 'band', label: `Run Progress in ${normalChapters(band) ? `chapters ${normalChapters(band)}` : 'Hard chapters'}`, gems: null, setup: { ...setup, band: band.id } });
  const raid = setup.raid ? next(RAIDS, setup.raid) : RAIDS[0];
  if (raid) out.push({ id: 'raid', label: `Farm the ${raid.name} raid`, gems: null, setup: { ...setup, raid: raid.id, raidSteps: setup.raid ? setup.raidSteps : RAID_DAILY_STEPS } });
  if (setup.raid && setup.raidSteps < RAID_DAILY_STEPS) out.push({ id: 'steps', label: `All ${RAID_DAILY_STEPS} raid steps that drop materials`, gems: null, setup: { ...setup, raidSteps: RAID_DAILY_STEPS } });
  return out;
}

/**
 * What one improvement is worth: the same plan with it, for the goal 'days'.
 * @returns {{id, label, gems, days: number, saved: number}|null} null when it saves less than half a day
 */
export function savingOf({ setup, ...row }, days) {
  const plan = planRoute(routeInput({ ...setup, goal: 'days' }));
  return plan.ok && days - plan.totals.days >= 0.5 ? { ...row, days: plan.totals.days, saved: days - plan.totals.days } : null;
}
