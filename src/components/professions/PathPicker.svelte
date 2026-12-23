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
      {#if p.specialization}<span class="kind">Blacksmithing</span>{/if}
      <span class="gist">{guideOf(p.id).gist}</span>
      <span class="time">{time(p)}</span>
    </button>
  {/each}
</div>

<style>
  .paths { display: grid; grid-template-columns: repeat(auto-fit, minmax(11.5rem, 1fr)); gap: var(--sp-2); }
  .path {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sp-3);
    text-align: left;
    background: var(--surface-2);
    border: 1px solid var(--line-rule);
    border-radius: var(--r-2);
    color: var(--text-ink);
    cursor: pointer;
  }
  .path:hover { background: var(--surface-3); border-color: var(--line-control); }
  .path[aria-pressed='true'] { background: var(--surface-3); border-color: var(--brass-500); }
  .path[aria-pressed='true']::before { content: ''; position: absolute; left: -1px; top: var(--sp-2); bottom: var(--sp-2); width: 3px; background: var(--ember-500); }
  .top { display: flex; justify-content: space-between; align-items: baseline; gap: var(--sp-2); }
  .nm { font-weight: var(--fw-bold); font-size: var(--fs-16); }
  .kind { font-size: var(--fs-12); color: var(--text-muted); }
  .gist { font-size: var(--fs-13); color: var(--text-soft); }
  .time { margin-top: auto; padding-top: var(--sp-2); font-size: var(--fs-12); color: var(--brass-400); font-variant-numeric: lining-nums tabular-nums; }
  .tag { padding: 0 var(--sp-2); font-size: var(--fs-11); border: 1px solid var(--brass-500); border-radius: var(--r-pill); color: var(--brass-200); }
  /* on a phone: name and time on one line, so that the setup below is not a long scroll away */
  @media (max-width: 700px) {
    .path { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; padding: var(--sp-2) var(--sp-3); }
    .time { grid-area: 1 / 2; max-width: 9rem; margin: 0; padding: 0; text-align: right; }
    .top { justify-content: flex-start; }
    .kind { display: none; }
    .gist { grid-column: 1 / -1; }
  }
</style>
