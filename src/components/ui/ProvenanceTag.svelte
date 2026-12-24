<script>
  /**
   * ProvenanceTag.svelte - where a number came from (design-system §4.12). Never a verdict colour.
   * SHEET = entered from the in-game sheet, MODEL = engine computed, ESTIMATE = instant, no
   * interval, STALE = a sheet the build has moved on from.
   */
  import Tooltip from './Tooltip.svelte';

  let { kind = 'model' } = $props();
  const INFO = {
    sheet: ['In-game', 'Entered from your in-game stats.'],
    model: ['App', 'Worked out by the app from your build.'],
    estimate: ['Estimate', 'A quick estimate with no likely range. It never ranks anything.'],
    stale: ['Out of date', 'These in-game stats were entered for an older build and may no longer match.'],
  };
  const info = $derived(INFO[kind] ?? INFO.model);
</script>

<Tooltip text={info[1]}>
  <span class="prov {kind}">{info[0]}</span>
</Tooltip>

<style>
  .prov {
    display: inline-flex;
    align-items: center;
    padding: 0 var(--sp-2);
    border-radius: var(--r-pill);
    background: var(--surface-3);
    font-size: var(--fs-12);
    line-height: 20px;
    white-space: nowrap;
    color: var(--text-muted);
  }
  .sheet { color: var(--accent-200); background: var(--accent-tint); }
  .model { color: var(--text-soft); }
  .estimate { color: var(--status-estimate); }
  .stale { color: var(--status-warn); }
</style>
