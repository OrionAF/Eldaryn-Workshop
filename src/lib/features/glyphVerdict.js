// Glyph verdict (Character > Mounts & Glyphs): which owned glyphs no build can ever use, so they are free
// to give up for an ascend or a reforge (Game/mounts-glyphs.md §12). An app convention; the rules it rests
// on are the search's own glyph rules (docs/Reference/simulation.md §Build space, minor and major glyphs):
//   - one glyph may sit on every mount (§8), so a glyph is needed at most once;
//   - minor: a mount has three minor sockets, and within one stat a row always uses that stat's strongest
//     glyphs, so from the fourth-strongest of a stat down a glyph is never used;
//   - major: only the highest rarity of a type is active, so every other copy of the type is never used.
// Sealed glyphs (stat not rolled yet), minor glyphs without an entered stat and mythic-tier glyphs (no
// ascend or reforge exists for them; which property is best is a question for the fights) get no verdict.
import { MOUNT_GLYPH_SOCKETS, GLYPH_RARITY_LADDER, glyphSecondaryDef, glyphSecondaryValue, glyphTier } from '../model/glyphs.js';
import { countUsage } from './resultUsage.js';

/**
 * @param {Array<Object>} glyphs  model glyphs ({id, glyphType, rarity, sealed, secondary})
 * @param {Array<Object>} [mounts]  model mounts; a socketed glyph is kept ahead of an equal one
 * @returns {Map<string, {kind: 'surplus', tier: 'minor'|'major', stat: string|null, ahead: number}>}
 *   only the glyphs that are never used; `ahead` is how many owned glyphs are as strong or stronger
 */
export function glyphVerdicts(glyphs, mounts = []) {
  const socketed = new Set(mounts.flatMap((m) => Object.values(m.glyphs ?? {}).flat()).filter(Boolean));
  const keepFirst = (a, b) => socketed.has(b.id) - socketed.has(a.id) || String(a.id).localeCompare(String(b.id));
  const groups = new Map();
  const add = (key, g) => groups.set(key, [...(groups.get(key) ?? []), g]);
  for (const g of glyphs ?? []) {
    if (!g || g.sealed) continue;
    const tier = glyphTier(g.glyphType);
    if (tier === 'minor' && glyphSecondaryDef(g.secondary?.stat)) add(`minor|${g.secondary.stat}`, g);
    else if (tier === 'major') add(`major|${g.glyphType}`, g);
  }
  const out = new Map();
  for (const [key, list] of groups) {
    const [tier] = key.split('|');
    const strength = tier === 'minor' ? (g) => glyphSecondaryValue(g.secondary) : (g) => GLYPH_RARITY_LADDER.indexOf(g.rarity);
    const keep = tier === 'minor' ? MOUNT_GLYPH_SOCKETS.minor : 1;
    list
      .toSorted((a, b) => strength(b) - strength(a) || keepFirst(a, b))
      .forEach((g, i) => {
        if (i >= keep) out.set(g.id, { kind: 'surplus', tier, stat: tier === 'minor' ? g.secondary.stat : null, ahead: i });
      });
  }
  return out;
}

/**
 * How often saved Optimiser results picked each glyph (model/runs.js `glyphsUsed`). A result counts for a tier when
 * it searched that tier, and for a glyph when its search had the glyph (resultUsage.js countUsage).
 * @param {Array<Object>} runs  the character's saved runs
 * @param {Object<string, number>} [ownedSince]  the character's `ownedSince` record
 * @returns {ReturnType<typeof countUsage>}  groups 'minor' and 'major'
 */
export function glyphUsage(runs, ownedSince) {
  const tiers = ['minor', 'major'];
  const entries = (runs ?? []).flatMap((run) => tiers.filter((t) => run?.glyphsUsed?.[t]).map((group) => ({ group, run, ids: run.glyphsUsed[group] })));
  return countUsage(entries, tiers, ownedSince);
}
