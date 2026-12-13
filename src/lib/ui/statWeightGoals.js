// ui/statWeightGoals.js - the goals the Stat weights panel offers for one preset (simulation.md §Stat weights),
// grouped as the panel's Profile picker shows them: each Drop Check goal profile with its judges, and "Other
// fights": every saved PVP opponent at once (sorted into buckets by the run), the fights of the character's
// saved Optimiser results, then the training dummy.
// Pure. A goal is an Optimiser target and objective (search/objectives.js), resolved against today's character
// by ui/dropGoals.js, so one that no longer runs (a deleted opponent, a lost partner) is left out.
import { activeDropProfile, normaliseDropGoal } from '../model/dropCheck.js';

/** The Profile picker's entry for goals that belong to no Drop Check profile. */
export const OTHER_FIGHTS = 'other';
import { DROP_OBJECTIVE_KINDS } from '../features/swap.js';
import { DEFAULT_GOAL } from '../features/statWeights.js';
import { resolveDropGoal, resolveDropGoals, goalsForRealm, goalInRealm, goalJudgesPreset } from './dropGoals.js';

/** Saved results looked at, newest first, and the most goals taken from them. */
const RUNS_SCANNED = 60;
export const RUN_GOAL_MAX = 8;
/** The id of the built-in goal "all saved opponents, both seats". */
export const ALL_OPPONENTS_GOAL = 'pvp-all';

/**
 * What a saved result fought, as a goal: its target with the objective a single build can be measured by.
 * A win-rate or Push result is measured by the chance to win the same fight; a kind with no such reading gives null.
 */
function runGoal(run) {
  const kind = run?.objective?.kind;
  const objective = DROP_OBJECTIVE_KINDS.includes(kind) ? run.objective : kind === 'win-rate' || kind === 'push' ? { kind: 'win-chance' } : null;
  return objective ? normaliseDropGoal({ id: `run:${run.id}`, target: run.target, objective, role: 'judge', presetIds: null }) : null;
}

/** The Profile picker's entries: the character's Drop Check profiles, then Other fights. */
export function statWeightProfiles(character) {
  return [...(character?.dropCheck?.profiles ?? []).map((p) => ({ id: p.id, name: p.name })), { id: OTHER_FIGHTS, name: 'Other fights' }];
}

/**
 * The goals of one Profile picker entry that run for the preset in the realm.
 * @param {Object} character  a normalised v2 Character
 * @param {{characters?: Object[], realm?: 'base'|'oblivion', presetId?: string, profileId?: string}} [o]  `characters`
 *   are the other roster characters (a Celestial partner is looked up there); `profileId` a Drop Check profile's id
 *   or OTHER_FIGHTS (default: the active profile)
 * @returns {Array<{id: string, label: string, source: 'drop'|'pvp'|'run'|'default', goal: {target: Object, objective: Object}, partner: Object|null}>}
 */
export function statWeightGoals(character, { characters = [], realm = 'base', presetId = null, profileId = activeDropProfile(character).id } = {}) {
  const out = [];
  const seen = new Set();
  const add = (r, source) => {
    if (!r.ok || !goalInRealm(r, realm) || seen.has(r.label)) return;
    seen.add(r.label);
    out.push({ id: r.goal.id, label: r.label, source, goal: { target: r.goal.target, objective: r.goal.objective }, partner: r.partner });
  };
  if (profileId !== OTHER_FIGHTS) {
    const profile = (character?.dropCheck?.profiles ?? []).find((p) => p.id === profileId);
    for (const r of goalsForRealm(resolveDropGoals(profile?.goals ?? [], character, characters), realm)) {
      if (r.role === 'judge' && (!presetId || goalJudgesPreset(r, presetId))) add(r, 'drop');
    }
    return out;
  }
  // unresolved (no opponent that can duel) leaves it out
  add(resolveDropGoal({ id: ALL_OPPONENTS_GOAL, target: { kind: 'pvp', all: true, seats: 'both' }, objective: { kind: 'pvp-winrate' }, role: 'judge', presetIds: null }, character, characters), 'pvp');
  const fixed = out.length;
  for (const run of (character?.runs ?? []).slice(0, RUNS_SCANNED)) {
    if (out.length - fixed >= RUN_GOAL_MAX) break;
    const goal = runGoal(run);
    if (goal) add(resolveDropGoal(goal, character, characters), 'run');
  }
  if (realm === 'base') add(resolveDropGoal({ id: 'dummy', ...DEFAULT_GOAL, role: 'judge', presetIds: null }, character, characters), 'default');
  return out;
}

/** The entry the panel opens on: the active profile when it has a goal that runs here, else the first that has, else Other fights. */
export function defaultStatWeightProfile(character, o = {}) {
  const has = (id) => statWeightGoals(character, { ...o, profileId: id }).length > 0;
  const active = activeDropProfile(character).id;
  return has(active) ? active : statWeightProfiles(character).find((p) => has(p.id))?.id ?? OTHER_FIGHTS;
}
