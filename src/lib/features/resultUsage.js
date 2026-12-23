// Result usage: in how many saved Optimiser results an owned glyph or stone was picked, out of those that had it
// (features/glyphVerdict.js glyphUsage, features/stoneVerdict.js stoneUsage). Evidence, not proof, and only as
// wide as the targets the user has run.

const zero = () => ({ all: 0, pvp: 0, pve: 0 });

/**
 * A result counts for a thing from the first one known to have had it: the first search it was in
 * (`character.ownedSince`, model/runs.js), or an earlier result that picked it (a result saved before that record).
 * @param {Array<{group: string, run: Object, ids: string[]}>} entries  one per saved result and group it searched
 * @param {string[]} groups  every group name (glyph tiers, stone pools)
 * @param {Object<string, number>} [ownedSince]  id -> time (ms) of the first saved result whose search had it, 0 for all of them
 * @returns {{results: Object<string, {all, pvp, pve}>, of: (id: string, group: string) => {picked, results}|null}}
 *   `results`: every result that searched the group; `of`: one thing's counts, null when no result had it
 */
export function countUsage(entries, groups, ownedSince = {}) {
  const results = Object.fromEntries(groups.map((g) => [g, zero()]));
  const byGroup = Object.fromEntries(groups.map((g) => [g, []]));
  const picked = new Map();
  const since = new Map(Object.entries(ownedSince ?? {}));
  const add = (count, side) => {
    count.all++;
    count[side]++;
  };
  for (const { group, run, ids } of entries) {
    const side = run.target?.kind === 'pvp' ? 'pvp' : 'pve';
    const at = Date.parse(run.at) || 0;
    add(results[group], side);
    byGroup[group].push({ at, side });
    for (const id of ids) {
      if (!picked.has(id)) picked.set(id, zero());
      add(picked.get(id), side);
      since.set(id, Math.min(since.get(id) ?? Infinity, at));
    }
  }
  const of = (id, group) => {
    const from = since.get(id);
    if (from === undefined) return null;
    const had = zero();
    for (const r of byGroup[group] ?? []) if (r.at >= from) add(had, r.side);
    return had.all ? { picked: picked.get(id) ?? zero(), results: had } : null;
  };
  return { results, of };
}
