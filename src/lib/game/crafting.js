// L1 catalogue: professions, recipes, materials and where they drop. Lookups only.
// Source: Game/professions.md (client 3.0.7); data/crafting.json.
import data from '../../data/game/crafting.json';

export const CRAFT_UNLOCK_LEVEL = data.unlockLevel;
export const SKILL_CAP = data.skillCap;
export const XP_CURVE = data.xpCurve;
/** What the daily skill limit is made of: when it starts, the XP it opens at and how much more each day allows. */
export const SKILL_CEILING = data.skillCeiling;
/** Highest `minDiff` first: the first row a recipe's lag reaches gives its XP percentage. */
export const XP_FADE = data.xpFade;
export const MAX_BATCH = data.maxBatch;
export const MAX_BATCH_MINUTES = data.maxBatchMinutes;

export const PROFESSIONS = data.professions;
const SPECIALIZATIONS = data.specializations;
export const CRAFT_ITEMS = data.items;
export const MATERIALS = CRAFT_ITEMS.filter((i) => i.kind === 'material');
/** Recipes the client shows, in catalogue order. */
export const RECIPES = data.recipes.filter((r) => data.visiblePhases.includes(r.phase));
export const FORGE_SKILLS = data.forgeSkills;
/** Progress (idle) yield bands, by the highest chapter reached. */
export const PROGRESS_BANDS = data.sources.progress;
/** The Normal chapters of a band, "4-6"; null for Hard. */
export const normalChapters = (band) => (band.chapters === 'Hard' ? null : band.chapters.replace('Normal ', ''));
export const RAIDS = data.sources.raids;
/** Raid steps a day that still drop materials; later steps give Gold only. */
export const RAID_DAILY_STEPS = data.sources.raidDailySteps;
export const RAID_STEPS_PER_RUN = data.sources.raidStepsPerRun;
export const PROGRESS_UNIT_MINUTES = data.sources.progressUnitMinutes;
/** Expected pieces per successful Progress roll (Arcane Dust has a chance for a second one). */
export const progressYield = (itemId) => 1 + (data.sources.progressSecondChance[itemId] ?? 0);

/** Every way to take up a profession: `[{id, profession, specialization, name}]`. Only Blacksmithing splits. */
export const CRAFT_PATHS = PROFESSIONS.flatMap((p) => (RECIPES.some((r) => r.profession === p.id && r.requiresSpecialization)
  ? SPECIALIZATIONS.map((s) => ({ id: `${p.id}:${s.id}`, profession: p.id, specialization: s.id, name: s.name }))
  : [{ id: p.id, profession: p.id, specialization: null, name: p.name }]));

const professionById = new Map(PROFESSIONS.map((p) => [p.id, p]));
const specializationById = new Map(SPECIALIZATIONS.map((s) => [s.id, s]));
const itemById = new Map(CRAFT_ITEMS.map((i) => [i.id, i]));
const recipeById = new Map(RECIPES.map((r) => [r.id, r]));
const forgeSkillById = new Map(FORGE_SKILLS.map((s) => [s.id, s]));

export const professionDef = (id) => professionById.get(id) ?? null;
export const specializationDef = (id) => specializationById.get(id) ?? null;
export const craftItem = (id) => itemById.get(id) ?? null;
export const itemName = (id) => itemById.get(id)?.name ?? id;
export const recipeDef = (id) => recipeById.get(id) ?? null;
export const isMaterial = (id) => itemById.get(id)?.kind === 'material';
export const isPart = (id) => itemById.get(id)?.kind === 'part';

const partRecipeByItem = new Map(RECIPES.filter((r) => isPart(r.output.defId)).map((r) => [r.output.defId, r]));
/** The one recipe that makes a part, or null (materials drop; a product can have several recipes). */
export const partRecipe = (itemId) => partRecipeByItem.get(itemId) ?? null;

/** A profession's recipes by skill; a specialization hides the ones tied to another. */
export const recipesOf = (profession, specialization = null) =>
  RECIPES.filter((r) => r.profession === profession && (!r.requiresSpecialization || r.requiresSpecialization === specialization));

/** Recipes that use an item. */
export const recipesUsing = (itemId) => RECIPES.filter((r) => r.inputs.some((i) => i.key === itemId));

/** A forge skill's effect at a level (clamped to its range). */
export function forgeSkillEffect(id, level) {
  const s = forgeSkillById.get(id);
  return s.effects[Math.min(s.effects.length, Math.max(1, Math.floor(level) || 1)) - 1];
}
/** What a set of forge skill levels gives, as the numbers the planner and the calculator take. */
export const forgeNumbers = (levels) => ({
  hearths: forgeSkillEffect('hearth', levels.hearth),
  bellowsPct: forgeSkillEffect('bellows', levels.bellows),
  smeltPct: forgeSkillEffect('smelting', levels.smelting),
  procPct: forgeSkillEffect('masterTouch', levels.masterTouch),
  fee: forgeSkillEffect('tradeLicense', levels.tradeLicense) / 100,
});
/** Gems to raise a forge skill from one level to another. */
export const forgeSkillCost = (id, from, to) => forgeSkillById.get(id).costs.slice(from - 1, to - 1).reduce((a, b) => a + b, 0);

const QUALITY = { COMMON: 'Common', UNCOMMON: 'Uncommon', RARE: 'Rare', EPIC: 'Epic' };
export const qualityName = (q) => QUALITY[q] ?? q;
/** What a recipe is called: its product, with the base quality when the same product has several recipes. */
export function recipeName(recipe) {
  const name = itemName(recipe.output.defId);
  if (recipe.roll === 'gem_precision') return `Precision ${name}`;
  return recipe.quality && RECIPES.filter((r) => r.output.defId === recipe.output.defId).length > 1 ? `${qualityName(recipe.quality.base)} ${name}` : name;
}
/** Expected pieces per successful raid roll (Iron Ore drops 1-2). */
export const raidYield = (itemId) => data.sources.raidYield[itemId] ?? 1;
