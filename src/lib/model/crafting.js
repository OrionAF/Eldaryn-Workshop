// model/crafting.js - persisted character field: crafting (data-model.md §3). The character's profession, its
// skill, the Forge skill levels, the stash the planner may use and where materials come from.
//   crafting = { profession, specialization, skill, xp, forge: {<forge skill id>: level}, stash: {<item id>: count, gold},
//                band, raid, raidSteps, villageCamp: bool }
// Kept on a profile update (merge.js): a captured profile says nothing about professions. The page stores the same
// shape per device for a visitor without a character (uiState.js `crafting.draft`).
import { CRAFT_ITEMS, CRAFT_PATHS, FORGE_SKILLS, PROGRESS_BANDS, RAIDS, RAID_STEPS_PER_RUN, SKILL_CAP } from '../game/crafting.js';

const MAX_COUNT = 1_000_000; // STASH_MAX_STACK (Game/professions.md §3.5)
/** Gold has no stack limit in the client; this only keeps a typo from breaking the planner. */
const MAX_GOLD = 1e12;
/** Raid steps a day the planner accepts: three full raids. Only the first six drop materials. */
export const MAX_RAID_STEPS = 3 * RAID_STEPS_PER_RUN;
const STASH_IDS = new Set(CRAFT_ITEMS.filter((i) => i.kind === 'material' || i.kind === 'part').map((i) => i.id));

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v, min, max, fallback) => {
  const n = Math.floor(Number(v));
  return v !== null && v !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const emptyCrafting = () => ({
  profession: null,
  specialization: null,
  skill: 1,
  xp: 0,
  forge: Object.fromEntries(FORGE_SKILLS.map((s) => [s.id, 1])),
  stash: {},
  // a mid-game start: the last Normal chapters and the third raid
  band: 'D',
  raid: 'raid_3',
  raidSteps: 6,
  villageCamp: false,
});

export const defaultCrafting = () => ({ crafting: emptyCrafting() });

/** Any value -> a valid `crafting`; what does not resolve against the catalogue falls back to the default. */
export function cleanCrafting(raw) {
  const out = emptyCrafting();
  if (!isObj(raw)) return out;
  const path = CRAFT_PATHS.find((p) => p.profession === raw.profession && (p.specialization === null || p.specialization === raw.specialization));
  if (path) Object.assign(out, { profession: path.profession, specialization: path.specialization });
  out.skill = int(raw.skill, 1, SKILL_CAP, 1);
  // the engine caps XP at what the skill needs (clampSkillXp); here it only has to be a sane count
  out.xp = out.skill >= SKILL_CAP ? 0 : int(raw.xp, 0, 1000, 0);
  for (const s of FORGE_SKILLS) out.forge[s.id] = int(raw.forge?.[s.id], 1, s.effects.length, 1);
  if (isObj(raw.stash)) {
    for (const [id, n] of Object.entries(raw.stash)) {
      const count = id === 'gold' ? int(n, 0, MAX_GOLD, 0) : STASH_IDS.has(id) ? int(n, 0, MAX_COUNT, 0) : 0;
      if (count > 0) out.stash[id] = count;
    }
  }
  if (raw.band === null || PROGRESS_BANDS.some((b) => b.id === raw.band)) out.band = raw.band;
  if (raw.raid === null || RAIDS.some((r) => r.id === raw.raid)) out.raid = raw.raid;
  out.raidSteps = int(raw.raidSteps, 0, MAX_RAID_STEPS, 6);
  out.villageCamp = raw.villageCamp === true;
  return out;
}

/** A patch laid over a record (`forge` merges level by level, `stash` is replaced), validated. */
export const patchCrafting = (rec, patch) => cleanCrafting({ ...rec, ...patch, forge: { ...rec.forge, ...(patch.forge ?? {}) } });

export const normaliseCrafting = (rawCharacter) => ({ crafting: cleanCrafting(rawCharacter?.crafting) });

export const migrateCraftingFromV1 = () => ({ value: defaultCrafting(), idMap: {} });

/** Nothing else refers to it. */
export function reconcileCrafting() {}
