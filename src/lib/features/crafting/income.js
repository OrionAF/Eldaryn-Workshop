// What drops in a day, from Progress and raids (Game/professions.md §3). Expected values.
import { MATERIALS, PROGRESS_BANDS, PROGRESS_UNIT_MINUTES, RAIDS, RAID_DAILY_STEPS, RAID_STEPS_PER_RUN, progressYield, raidYield } from '../../game/crafting.js';

const UNITS_PER_DAY = 1440 / PROGRESS_UNIT_MINUTES;

/**
 * `villageCamp`: camped at a village on the world map, which pays x1.1 raid Gold, rounded on every step
 * (raidStepReward 3.0.9 L2375952, worldMapRaidInfluenceMultiplier L1401924).
 * @param {{band: string|null, raid: string|null, raidSteps: number, villageCamp?: boolean}} sources
 * @returns {{gold: number, items: Record<string, number>, rows: Array<{id, progress, raid, total}>}} per day
 */
export function dailyIncome({ band, raid, raidSteps, villageCamp = false }) {
  const b = PROGRESS_BANDS.find((x) => x.id === band) ?? null;
  const r = RAIDS.find((x) => x.id === raid) ?? null;
  const steps = r ? Math.max(0, Math.floor(raidSteps) || 0) : 0;
  const dropSteps = Math.min(RAID_DAILY_STEPS, steps);
  let gold = b ? b.goldPerHour * 24 : 0;
  for (let i = 0; i < steps; i++) {
    const base = r.gold[0] + r.gold[1] * (i % RAID_STEPS_PER_RUN);
    gold += villageCamp ? Math.round(base * 1.1) : base;
  }
  const rows = MATERIALS.map(({ id }) => {
    const progress = (b?.chance[id] ?? 0) * progressYield(id) * UNITS_PER_DAY;
    const fromRaid = dropSteps * (r?.chance[id] ?? 0) * raidYield(id);
    return { id, progress, raid: fromRaid, total: progress + fromRaid };
  });
  return { gold, items: Object.fromEntries(rows.map((x) => [x.id, x.total])), rows };
}

/** The lowest Progress band and raid that drop a material: `{band, raid}`, null where none does. */
export const firstSources = (itemId) => ({
  band: PROGRESS_BANDS.find((b) => b.chance[itemId]) ?? null,
  raid: RAIDS.find((r) => r.chance[itemId]) ?? null,
});
