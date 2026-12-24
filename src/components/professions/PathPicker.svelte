<script>
  /**
   * PathPicker.svelte - the five ways to take up a profession as one row of cards: what each makes, and how long it
   * takes to 200 with the setup on this page. Picking one only opens its guide.
   */
  import { CRAFT_PATHS } from '../../lib/game/crafting.js';
  import { guideOf } from '../../lib/features/crafting/guides.js';
  import { formatDays } from '../../lib/ui/craftingFormat.js';

  let { s } = $props();

  const time = (p) => {
    if (!s.compared) return 'Time not available';
    const c = s.compared[p.profession];
    return !c ? 'Working out the time…' : c.days === undefined ? `Stops at skill ${c.reach} with your sources` : `1 to 200: ${formatDays(c.days)}`;
  };
</script>

<div class="paths" role="group" aria-label="Profession">
  {#each CRAFT_PATHS as p (p.id)}
    <button type="button" class="path" aria-pressed={p.id === s.path.id} onclick={() => s.openPath(p.id)}>
      <span class="top">
        <span class="nm">{p.name}</span>
        {#if p.id === s.myPath?.id}<span class="tag">Yours</span>{/if}
      </span>
      <!-- the empty line keeps the descriptions level across the cards -->
      <span class="kind">{p.specialization ? 'Blacksmithing' : ''}</span>
      <span class="gist">{guideOf(p.id).gist}</span>
      <span class="time">{time(p)}</span>
    </button>
  {/each}
</div>

<style>
  /* wraps with the last row filling the width, never leaving an empty cell */
  .paths { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  .path {
    flex: 1 1 9rem;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sp-3);
    text-align: left;
    background: var(--surface-3);
    border: 1px solid transparent;
    border-radius: var(--r-2);
    color: var(--text-ink);
    cursor: pointer;
  }
  .path:hover { background: var(--surface-4); }
  .path[aria-pressed='true'] { background: color-mix(in srgb, var(--accent-500) 13%, var(--surface-3)); border-color: var(--accent-500); }
  .path[aria-pressed='true'] .nm { color: var(--accent-200); }
  .top { display: flex; justify-content: space-between; align-items: baseline; gap: var(--sp-2); }
  .nm { font-weight: var(--fw-medium); font-size: var(--fs-16); }
  .kind { min-height: 1lh; font-size: var(--fs-12); color: var(--text-muted); }
  .gist { font-size: var(--fs-13); color: var(--text-soft); }
  .time { margin-top: auto; padding-top: var(--sp-2); font-size: var(--fs-13); color: var(--text-muted); font-variant-numeric: lining-nums tabular-nums; }
  .path[aria-pressed='true'] .time { color: var(--text-ink); }
  .tag { padding: 0 var(--sp-2); font-size: var(--fs-12); background: var(--surface-1); border-radius: var(--r-pill); color: var(--text-soft); }
  /* on a phone: name and time on one line, so that the setup below is not a long scroll away */
  @media (max-width: 700px) {
    .path { flex-basis: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; padding: var(--sp-2) var(--sp-3); }
    .time { grid-area: 1 / 2; max-width: 9rem; margin: 0; padding: 0; text-align: right; }
    .top { justify-content: flex-start; }
    .kind { display: none; }
    .gist { grid-column: 1 / -1; }
  }
</style>
