// The client's profession skill rules (Game/professions.md §2.3, §2.5, §5.2). Pure.
import { MAX_BATCH, MAX_BATCH_MINUTES, SKILL_CAP, SKILL_CEILING, XP_CURVE, XP_FADE } from '../../game/crafting.js';

const clampSkill = (skill) => Math.min(SKILL_CAP, Math.max(1, Math.floor(skill)));

// port of xpForSkill 3.0.4 L2114613
/** XP from this skill to the next. */
export function xpForSkill(skill) {
  const s = Math.min(SKILL_CAP - 1, clampSkill(skill));
  const row = XP_CURVE.find((r) => s >= r.from && s <= r.to) ?? XP_CURVE.at(-1);
  return row.to === row.from ? row.xpFrom : Math.round(row.xpFrom + ((s - row.from) * (row.xpTo - row.xpFrom)) / (row.to - row.from));
}

// port of totalXpAt 3.0.4 L2114800
const TOTAL = [0, 0];
for (let s = 1; s < SKILL_CAP; s++) TOTAL.push(TOTAL[s] + xpForSkill(s));
/** XP earned since skill 1. */
export const totalXpAt = (skill, xp = 0) => TOTAL[clampSkill(skill)] + xp;

const DAY_MS = 86400000;
const dayStart = (ms) => Math.floor(ms / DAY_MS) * DAY_MS; // the game's day turns at 00:00 UTC
const OPENS_AT = Date.parse(SKILL_CEILING.opensAt);

// port of skillFor and the table in module 7050, 3.0.7 L2153872-2154091
/** The highest skill of each day since Professions opened. */
const CEILING = [];
for (let xp = SKILL_CEILING.firstDayXp; CEILING.at(-1) !== SKILL_CAP;) {
  CEILING.push(TOTAL.findLastIndex((total) => total <= xp));
  xp += xp < totalXpAt(SKILL_CEILING.slowFromSkill) ? SKILL_CEILING.xpPerDay : SKILL_CEILING.xpPerDaySlow;
}

// port of skillCeiling 3.0.7 L2153917
/** The highest skill crafting still gives XP to at `now` (ms), on a server that was open when Professions started. */
export function skillCeiling(now) {
  if (now < OPENS_AT) return SKILL_CAP;
  return CEILING[Math.min(CEILING.length - 1, (dayStart(now) - dayStart(OPENS_AT)) / DAY_MS)];
}

/** Days from `now` until the daily limit allows this skill; 0 once it does. */
export const daysUntilSkill = (skill, now) =>
  Math.max(0, (dayStart(OPENS_AT) + CEILING.findIndex((s) => s >= skill) * DAY_MS - now) / DAY_MS);

// port of clampSkillXp 3.0.4 L2114692
export const clampSkillXp = (skill, xp) =>
  (skill >= SKILL_CAP || !Number.isFinite(xp) || xp <= 0 ? 0 : Math.min(Math.floor(xp), xpForSkill(skill) - 1));

// port of xpFadePct 3.0.4 L2114725
/** Percentage of its XP a recipe still gives; 0 below its skill too (it cannot be crafted there). */
export const xpFadePct = (skill, recipeSkill) => XP_FADE.find((r) => skill - recipeSkill >= r.minDiff)?.pct ?? 0;

// port of craftXp 3.0.4 L2114766
export const craftXp = (skill, recipe) => (skill >= SKILL_CAP ? 0 : Math.floor((recipe.baseXp * xpFadePct(skill, recipe.skill)) / 100));

// port of applyCraftXp 3.0.4 L2114865
/** Skill and XP after `count` crafts of one recipe, the XP of each read at the skill it was made at. */
export function applyCraftXp(state, recipe, count) {
  let { skill } = state;
  let xp = clampSkillXp(skill, state.xp);
  let gained = 0;
  let left = count;
  while (left > 0) {
    const each = craftXp(skill, recipe);
    if (each === 0) break;
    // every craft at one skill gives the same XP, so take them in one step
    const n = Math.min(left, Math.ceil((xpForSkill(skill) - xp) / each));
    xp += n * each;
    gained += n * each;
    left -= n;
    while (skill < SKILL_CAP && xp >= xpForSkill(skill)) {
      xp -= xpForSkill(skill);
      skill += 1;
    }
    if (skill >= SKILL_CAP) xp = 0;
  }
  return { skill, xp, gained };
}

// port of craftUnitMs / applyForgeCraftTime 3.0.4 L891545
/** Minutes one craft takes with a Bellows cut (0-30 %). */
export const craftMinutes = (recipe, bellowsPct = 0) => Math.max(1, Math.round((recipe.minutes * 60000 * (100 - bellowsPct)) / 100)) / 60000;

/** Crafts one batch can hold: 100, or a day's worth. */
export const maxBatch = (recipe, bellowsPct = 0) =>
  Math.max(1, Math.min(MAX_BATCH, Math.floor(MAX_BATCH_MINUTES / craftMinutes(recipe, bellowsPct))));
