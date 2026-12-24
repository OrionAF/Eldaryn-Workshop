<script>
  import { formatRate } from '../../lib/format.js';
  /**
   * StoneGrid.svelte - one pool of enchant stones as a grid of tiles (adapted from the v1 grid).
   * Display order: socketed first, then rarest type first, then quality descending; the stored
   * array is never reordered. Each tile grades its roll (model/stones.js stoneRollGrade): a letter
   * on the roll as it stands, the mean % of range, plus one bar per stat. Values show
   * after Amplify (engine stoneStatValue); bars and grade read the stored roll. Props:
   *   stones          the pool (character.enchantStones or .oblivionEnchantStones)
   *   sets            the sets that draw from this pool: [{ key, label, enchantSlots, riftSocket? }]
   *   selectedStoneId, onSelect(id | null), equippedStoneId (stone in the selected slot: quiet accent ring)
   *   verdicts        Map id -> verdict (features/stoneVerdict.js): a stone no build can use is marked Surplus
   *   usage           Map id -> {picked, results} (each {all, pvp, pve}; stoneVerdict.js stoneUsage): in how many
   *                   saved Optimiser results the best build socketed the stone. No entry: nothing to say
   *   worth           Map id -> {score} (features/statWeights.js stoneScore) with `worthFormat(score)`: what the
   *                   stone is worth on the latest Stat weights result; sortBy 'worth' puts the highest first
   *   only            Set of ids to show, or null for all; sortBy 'picked' puts the most picked first
   */
  import { STONE_TYPES, oblivionGrade } from '../../lib/game/stones.js';
  import { slotLabel, statLabel, formatStatValue, STONE_COLOR } from './gearFormat.js';
  import { statRollFraction, stoneRollGrade } from '../../lib/model/stones.js';
  import { socketedStoneIds } from '../../lib/model/equipment.js';
  import { stoneStatValue } from '../../lib/engine/sources/stones.js';
  import { stoneImage } from '../../lib/assets/stones.js';

  let { stones, sets, cls = null, selectedStoneId = null, onSelect, equippedStoneId = null, typeFilter = '', sortBy = 'default', verdicts = new Map(), usage = new Map(), only = null, worth = new Map(), worthFormat = String, worthTitle = '' } = $props();

  const typeRank = new Map(STONE_TYPES.map((t, i) => [t.enum, i]));
  const socketedIds = $derived(new Set(sets.flatMap((s) => [...socketedStoneIds(s)])));
  const grades = $derived(new Map(stones.map((s) => [s.id, stoneRollGrade(s)])));
  const sorted = $derived(
    [...stones.filter((x) => (!typeFilter || x.type === typeFilter) && (!only || only.has(x.id)))].sort((a, b) => {
      if (sortBy === 'worth') return (worth.get(b.id)?.score ?? -Infinity) - (worth.get(a.id)?.score ?? -Infinity);
      if (sortBy === 'picked') return (usage.get(b.id)?.picked.all ?? -1) - (usage.get(a.id)?.picked.all ?? -1);
      if (sortBy === 'quality') return (b.quality ?? 0) - (a.quality ?? 0);
      if (sortBy === 'roll') return (grades.get(b.id)?.fraction ?? -1) - (grades.get(a.id)?.fraction ?? -1);
      const bySocketed = (socketedIds.has(b.id) ? 1 : 0) - (socketedIds.has(a.id) ? 1 : 0);
      if (bySocketed !== 0) return bySocketed;
      const byType = (typeRank.get(b.type) ?? -1) - (typeRank.get(a.type) ?? -1);
      return byType !== 0 ? byType : (b.quality ?? 0) - (a.quality ?? 0);
    }),
  );

  function typeName(t) {
    return STONE_TYPES.find((x) => x.enum === t)?.name ?? t;
  }
  /** PVP stats first, then the rest in stored order. */
  function lines(stone) {
    const pvp = (s) => (s.type.startsWith('PVP') ? 0 : 1);
    return [...stone.stats].sort((a, b) => pvp(a) - pvp(b));
  }
  function socketStatus(stoneId) {
    return sets
      .map((s) => {
        const slot = Object.keys(s.enchantSlots).find((x) => s.enchantSlots[x] === stoneId);
        const place = slot ? slotLabel(cls, slot) : s.riftSocket?.stone === stoneId ? `${slotLabel(cls, 'RIFT_CORE')}, second place` : 'No';
        return `${s.label}: ${place}`;
      })
      .join(' | ');
  }
  const pct = (f) => formatRate(f, 0);
  const isRift = $derived(sets.some((s) => s.key === 'oblivion'));
  const SOCKETS = $derived(isRift ? 'the Oblivion set has twelve sockets, thirteen with a Rift Chisel' : 'a set has nine sockets, and one stone can sit in Set 1 and Set 2 at once');
  const verdictTitle = (v) =>
    `No build can use this stone: ${v.ahead} owned stones give every one of its stats at an equal or higher value, and ${SOCKETS}. Grinding it gives ${v.dust} Stone Dust.`;
  const usageTitle = (u) =>
    `In the best build of ${u.picked.pvp} of ${u.results.pvp} PVP results and ${u.picked.pve} of ${u.results.pve} PVE results. Counted from saved Optimiser results that searched stones; it only covers the targets you have run.`;
</script>

<div class="stone-grid">
  {#if stones.length === 0}
    <p class="empty-note">No stones added yet.</p>
  {:else if sorted.length === 0}
    <p class="empty-note">No stone matches these filters.</p>
  {:else}
    {#each sorted as stone (stone.id)}
      {@const sc = STONE_COLOR[stone.type]}
      {@const roll = grades.get(stone.id)}
      {@const verdict = verdicts.get(stone.id)}
      {@const use = usage.get(stone.id)}
      {@const art = stoneImage(stone.type)}
      <button
        type="button"
        class="stone-tile"
        class:selected={selectedStoneId === stone.id}
        class:equipped={equippedStoneId === stone.id}
        style="--tile-color: {sc?.color}; --tile-light: {sc?.light}"
        onclick={() => onSelect(selectedStoneId === stone.id ? null : stone.id)}
        aria-pressed={selectedStoneId === stone.id}
      >
        <span class="stone-head">
          <span class="stone-art" aria-hidden="true">{#if art}<img src={art} alt="" loading="lazy" draggable="false" />{:else}<span class="gem"></span>{/if}</span>
          <span class="stone-title">
            <span class="stone-type">{typeName(stone.type)}</span>
            <span class="stone-figures">
              {#if roll}
                <span
                  class="stone-roll"
                  title="How far up their possible ranges this stone's stats sit now, on average. The letter grades that. Attuning can raise any stone to Q100, where every stat is at its maximum."
                >
                  <span class="roll-grade grade-{roll.grade}">{roll.grade}</span>
                  <span class="roll-pct mono">Roll {pct(roll.fraction)}</span>
                </span>
              {/if}
              <span class="stone-quality mono">{stone.quality != null ? `Q${stone.quality}` : 'Q?'}</span>
            </span>
          </span>
        </span>
        {#if stone.amplifyLevel > 0 || stone.oblivionLevel || !stone.activated}
          <span class="stone-tags mono">
            {#if !stone.activated}<span>Inactive</span>{/if}
            {#if stone.oblivionLevel}<span>Grade {stone.oblivionLevel} {oblivionGrade(stone.oblivionLevel)?.grade ?? ''}</span>{/if}
            {#if stone.amplifyLevel > 0}<span>+{stone.amplifyLevel}</span>{/if}
          </span>
        {/if}
        {#each lines(stone) as line (line.type)}
          {@const f = statRollFraction(line.type, line.value)}
          <span class="stone-stat">
            <span class="stat-label">{statLabel(line.type)}</span>
            <span
              class="stat-value"
              title={stone.amplifyLevel > 0 ? `${formatStatValue(line.type, line.value)} before Amplify +${stone.amplifyLevel}` : undefined}
              >{formatStatValue(line.type, stoneStatValue(stone, line))}</span
            >
            {#if f != null}
              <span class="stat-bar" title="{pct(f)} of range"><span class="stat-fill" style="width: {pct(f)}"></span></span>
            {/if}
          </span>
        {/each}
        {#if worth.has(stone.id)}
          <span class="stone-worth" title={worthTitle} data-testid="stone-worth">Worth <span class="mono">{worthFormat(worth.get(stone.id).score)}</span></span>
        {/if}
        {#if verdict}
          <span class="stone-verdict" title={verdictTitle(verdict)} data-testid="stone-verdict">
            <span class="verdict-tag">Surplus</span> <span class="mono">{verdict.ahead}</span> stones are as strong or stronger
          </span>
        {/if}
        {#if use}
          <span class="stone-usage" class:never={use.picked.all === 0} title={usageTitle(use)} data-testid="stone-usage">
            {#if use.picked.all === 0}Never picked in{:else}Picked in <span class="mono">{use.picked.all}</span> of{/if}
            <span class="mono">{use.results.all}</span> {use.results.all === 1 ? 'result' : 'results'}
          </span>
        {/if}
        <span class="stone-socketed" class:in-use={socketedIds.has(stone.id)}>{socketStatus(stone.id)}</span>
      </button>
    {/each}
  {/if}
</div>

<style>
  .stone-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(12rem, 100%), 1fr));
    gap: var(--sp-2);
  }
  .stone-tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 3px;
    padding: var(--sp-2) var(--sp-3) var(--sp-2);
    background: var(--surface-3);
    border: 0;
    border-radius: var(--r-2);
    text-align: left;
    color: var(--text-soft);
    min-width: 0;
    cursor: pointer;
  }
  .stone-tile:hover,
  .stone-tile.selected {
    background: var(--surface-4);
  }
  .stone-tile.equipped {
    box-shadow: inset 0 0 0 1px var(--accent-700);
  }
  .stone-tile.selected {
    box-shadow: inset 0 0 0 2px var(--accent-500);
  }
  .stone-head {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    margin-bottom: var(--sp-1);
    min-width: 0;
  }
  /* The stone stands in a dark niche, lit from below by its own colour. */
  .stone-art {
    flex: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: var(--r-1);
    background:
      radial-gradient(circle at 50% 78%, color-mix(in srgb, var(--tile-color, transparent) 40%, transparent), transparent 72%),
      var(--surface-1);
  }
  .stone-art img { width: 32px; height: 32px; object-fit: contain; }
  /* no picture for this type: a cut gem in its colour */
  .gem { width: 14px; height: 14px; border-radius: 3px; transform: rotate(45deg); background: var(--tile-color, var(--line-control)); }
  .stone-title { display: grid; flex: 1; min-width: 0; }
  .stone-type {
    font-weight: var(--fw-medium);
    font-size: var(--fs-14);
    color: var(--tile-light, var(--text-ink));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .stone-figures { display: flex; justify-content: space-between; align-items: baseline; gap: var(--sp-2); }
  .stone-quality {
    margin-left: auto;
    font-size: var(--fs-12);
    color: var(--text-muted);
    white-space: nowrap;
  }
  .stone-tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    font-size: var(--fs-12);
    color: var(--text-soft);
  }
  .stone-roll {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: var(--fs-12);
    color: var(--text-muted);
    white-space: nowrap;
  }
  .stone-stat {
    display: grid;
    grid-template-columns: 1fr auto;
    column-gap: var(--sp-2);
    width: 100%;
    font-size: var(--fs-12);
  }
  .stat-bar {
    grid-column: 1 / -1;
    height: 3px;
    margin-block: 1px 2px;
    background: var(--surface-1);
    border-radius: var(--r-pill);
    overflow: hidden;
  }
  .stat-fill {
    display: block;
    height: 100%;
    border-radius: var(--r-pill);
    background: color-mix(in srgb, var(--tile-color, var(--brass-400)) 75%, transparent);
  }
  .stat-label {
    color: var(--text-muted);
  }
  .stat-value {
    font-family: var(--font-data);
    font-variant-numeric: tabular-nums;
    color: var(--text-ink);
    white-space: nowrap;
  }
  .stone-worth {
    padding-top: var(--sp-1);
    font-size: var(--fs-12);
    color: var(--text-ink);
  }
  .stone-verdict,
  .stone-usage {
    font-size: var(--fs-12);
    color: var(--text-muted);
  }
  .stone-verdict {
    padding-top: var(--sp-1);
  }
  .verdict-tag {
    padding: 0 6px;
    border-radius: var(--r-pill);
    background: color-mix(in srgb, var(--status-warn) 14%, transparent);
    color: var(--status-warn);
    font-weight: var(--fw-medium);
  }
  .stone-usage.never {
    color: var(--status-warn);
  }
  .stone-socketed {
    margin-top: auto; /* pinned to the tile's foot, so every footer in a row sits on one line */
    padding-top: var(--sp-1);
    border-top: 1px solid var(--line-hairline);
    font-size: var(--fs-12);
    color: var(--text-muted);
  }
  .stone-socketed.in-use {
    font-weight: var(--fw-medium);
    color: var(--text-ink);
  }
  .empty-note {
    color: var(--text-muted);
  }
</style>
