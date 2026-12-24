<script>
  import { formatRate } from '../../lib/format.js';
  /**
   * StoneGrid.svelte - one pool of enchant stones as a grid of tiles (adapted from the v1 grid).
   * Display order: socketed first, then rarest type first, then quality descending; the stored
   * array is never reordered. Values show after Amplify (engine stoneStatValue); the bar under
   * each stat reads the stored roll. Props:
   *   stones          the pool (character.enchantStones or .oblivionEnchantStones)
   *   sets            the sets that draw from this pool: [{ key, label, enchantSlots, riftSocket? }]
   *   selectedStoneId, onSelect(id | null), equippedStoneId (stone in the selected slot: quiet accent ring)
   *   verdicts        Map id -> verdict (features/stoneVerdict.js): a stone no build can use is marked Surplus
   *   usage           Map id -> {picked, results} (each {all, pvp, pve}; stoneVerdict.js stoneUsage): in how many
   *                   saved Optimiser results the best build socketed the stone. No entry: nothing to say
   *   grades          Map id -> {fit, grade} (features/stoneGrade.js): how well the stats it drew suit a spec,
   *                   whatever its quality, Amplify or rarity; `gradeTitle(grade)` explains it. sortBy 'grade'
   *   worth           Map id -> {score, now} (features/statWeights.js stoneWorth) with `worthFormat(value)`: what
   *                   the stone is worth on a Stat weights result at full (gearFormat.js stoneFullLabel), and as it stands;
   *                   sortBy 'worth' and 'worthNow'
   *   picked          Set of ids while a stone set is being filled (StoneSetEditor), else null: a click then calls onPick(id),
   *                   and with `pickFull` only stones in the set can be clicked. An inactive stone cannot be added
   *   marks           Map id -> {mark, label, text, title} (stoneCheckView.js markText): what the stone check says to do
   *   only            Set of ids to show, or null for all; sortBy 'picked' puts the most picked first
   * Every sort puts the highest first and breaks ties in the default order.
   */
  import { STONE_TYPES, oblivionGrade } from '../../lib/game/stones.js';
  import { slotLabel, statLabel, formatStatValue, stoneFullLabel, STONE_COLOR } from './gearFormat.js';
  import { statRollFraction } from '../../lib/model/stones.js';
  import { socketedStoneIds } from '../../lib/model/equipment.js';
  import { stoneStatValue } from '../../lib/engine/sources/stones.js';
  import { stoneImage } from '../../lib/assets/stones.js';

  let { stones, sets, cls = null, selectedStoneId = null, onSelect, equippedStoneId = null, typeFilter = '', sortBy = 'default', verdicts = new Map(), usage = new Map(), only = null, grades = new Map(), gradeTitle = () => '', worth = new Map(), worthFormat = String, worthTitle = '', picked = null, pickFull = false, onPick = () => {}, marks = new Map() } = $props();

  const typeRank = new Map(STONE_TYPES.map((t, i) => [t.enum, i]));
  const socketedIds = $derived(new Set(sets.flatMap((s) => [...socketedStoneIds(s)])));
  /** sortBy -> the number it ranks a stone on; a stone without one goes last. */
  const RANK = {
    worth: (s) => worth.get(s.id)?.score,
    worthNow: (s) => worth.get(s.id)?.now,
    picked: (s) => usage.get(s.id)?.picked.all,
    grade: (s) => grades.get(s.id)?.fit,
    quality: (s) => s.quality,
  };
  const sorted = $derived(
    [...stones.filter((x) => (!typeFilter || x.type === typeFilter) && (!only || only.has(x.id)))].sort((a, b) => {
      const rank = RANK[sortBy];
      if (rank) {
        const [x, y] = [rank(a) ?? -Infinity, rank(b) ?? -Infinity];
        if (x !== y) return y - x;
      }
      const bySocketed = (socketedIds.has(b.id) ? 1 : 0) - (socketedIds.has(a.id) ? 1 : 0);
      if (bySocketed !== 0) return bySocketed;
      const byType = (typeRank.get(b.type) ?? -1) - (typeRank.get(a.type) ?? -1);
      return byType !== 0 ? byType : (b.quality ?? 0) - (a.quality ?? 0);
    }),
  );

  const isOn = (stone) => (picked ? picked.has(stone.id) : selectedStoneId === stone.id);
  function press(stone) {
    if (picked) onPick(stone.id);
    else onSelect(isOn(stone) ? null : stone.id);
  }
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
      {@const grade = grades.get(stone.id)}
      {@const verdict = verdicts.get(stone.id)}
      {@const use = usage.get(stone.id)}
      {@const art = stoneImage(stone.type)}
      <button
        type="button"
        class="stone-tile"
        class:selected={isOn(stone)}
        class:equipped={equippedStoneId === stone.id}
        style="--tile-color: {sc?.color}; --tile-light: {sc?.light}"
        disabled={!!picked && !isOn(stone) && (pickFull || !stone.activated)}
        onclick={() => press(stone)}
        aria-pressed={isOn(stone)}
      >
        <span class="stone-head">
          <span class="stone-art" aria-hidden="true">{#if art}<img src={art} alt="" loading="lazy" draggable="false" />{:else}<span class="gem"></span>{/if}</span>
          <span class="stone-title">
            <span class="stone-type">{typeName(stone.type)}</span>
            <span class="stone-figures">
              {#if grade}
                <span class="stone-grade" title={gradeTitle(grade)} data-testid="stone-grade">
                  <span class="roll-grade grade-{grade.grade}">{grade.grade}</span>
                  <span class="mono">Stats {pct(grade.fit)}</span>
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
          {@const w = worth.get(stone.id)}
          <span class="stone-worth" title={worthTitle} data-testid="stone-worth">
            <span>Worth at {stoneFullLabel(stone.type)}</span> <span class="mono">{worthFormat(w.score)}</span>
            <span class="worth-now">Worth now</span> <span class="mono worth-now">{worthFormat(w.now)}</span>
          </span>
        {/if}
        {#if marks.has(stone.id)}
          {@const m = marks.get(stone.id)}
          <span class="stone-mark" title={m.title} data-testid="stone-mark"><span class="mark-tag mark-{m.mark}">{m.label}</span> {m.text}</span>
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
  .stone-tile:disabled { opacity: 0.5; cursor: default; }
  .stone-tile:hover:not(:disabled),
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
  .stone-grade {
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
    display: grid;
    grid-template-columns: 1fr auto;
    column-gap: var(--sp-2);
    padding-top: var(--sp-1);
    font-size: var(--fs-12);
    color: var(--text-ink);
  }
  .worth-now {
    color: var(--text-muted);
  }
  .stone-verdict,
  .stone-mark,
  .stone-usage {
    font-size: var(--fs-12);
    color: var(--text-muted);
  }
  .stone-verdict,
  .stone-mark {
    padding-top: var(--sp-1);
  }
  .verdict-tag,
  .mark-tag {
    --tag: var(--status-warn);
    padding: 0 6px;
    border-radius: var(--r-pill);
    background: color-mix(in srgb, var(--tag) 14%, transparent);
    color: var(--tag);
    font-weight: var(--fw-medium);
  }
  .mark-keep { --tag: var(--text-soft); }
  .mark-level { --tag: var(--verdict-up); }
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
