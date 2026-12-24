<script>
  /**
   * FightersTable.svelte - "Fighters as simulated" (ia.md §3.4): both stat blocks exactly as the
   * resolver reads them (blank rows completed, HP after the PVP buff at the attacker's level), so the inputs sit next to
   * the output. A row a side left blank is marked `default` and named in the cell's label.
   */
  import { displayStat } from '../../lib/features/duel.js';
  import { NEUTRAL_VALUE_TEXT } from '../../lib/engine/pvp/resolver.js';

  /** @type {{rows: Array<{key: string, label: string, mine: number|null, theirs: number|null, mineDefaulted: boolean, theirsDefaulted: boolean}>, myName: string, theirName: string}} */
  let { rows, myName, theirName } = $props();
  // two columns of stats side by side when there is room, so three short columns don't stretch across the page
  const half = $derived(Math.ceil(rows.length / 2));
  const parts = $derived([rows.slice(0, half), rows.slice(half)].filter((p) => p.length));
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrollable region must be keyboard reachable) -->
<div class="scroll" tabindex="0" role="region" aria-label="Stats used in the fight">
  <div class="pairs" data-testid="fighters-table">
    {#each parts as part, i (i)}
      <table class="stat-table">
        <thead>
          <tr><th scope="col">Stat</th><th scope="col" class="r">{myName}</th><th scope="col" class="r">{theirName}</th></tr>
        </thead>
        <tbody>
          {#each part as r (r.key)}
            <tr>
              <th scope="row" class="lbl">{r.label}</th>
              <td class="r num" class:dflt={r.mineDefaulted} data-defaulted={r.mineDefaulted ? 'true' : undefined}>
                {displayStat(r.key, r.mine)}{#if r.mineDefaulted}<span class="tag"><span class="visually-hidden"> (</span>default<span class="visually-hidden">: {NEUTRAL_VALUE_TEXT.cellHint})</span></span>{/if}
              </td>
              <td class="r num" class:dflt={r.theirsDefaulted} data-defaulted={r.theirsDefaulted ? 'true' : undefined}>
                {displayStat(r.key, r.theirs)}{#if r.theirsDefaulted}<span class="tag"><span class="visually-hidden"> (</span>default<span class="visually-hidden">: {NEUTRAL_VALUE_TEXT.cellHint})</span></span>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/each}
  </div>
</div>

<style>
  .scroll { overflow-x: auto; container-type: inline-size; }
  .pairs { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0 var(--sp-8); align-items: start; }
  @container (min-width: 620px) { .pairs { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  /* stacked, the second half continues the first: its column names are not repeated on screen */
  @container (max-width: 619px) {
    table + table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    table { table-layout: fixed; }
    th:first-child { width: 44%; }
  }
  table { border-collapse: collapse; width: 100%; font-size: var(--fs-13); }
  th, td { padding: 2px var(--sp-2); border-bottom: 1px solid var(--line-hairline); }
  thead th { color: var(--text-muted); font-size: var(--fs-12); text-align: left; }
  thead th.r, .r { text-align: right; }
  .lbl { text-align: left; font-weight: 400; color: var(--text-muted); font-family: var(--font-ui); }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; color: var(--text-soft); }
  .dflt { color: var(--text-muted); }
  .tag {
    margin-left: var(--sp-2);
    font-family: var(--font-ui);
    font-size: var(--fs-11);
    color: var(--text-muted);
    background: var(--surface-3);
    border-radius: var(--r-pill);
    padding: 0 6px;
  }
</style>
