<script>
  /**
   * NeedTable.svelte - materials down the side, figures across: the one table the planner and the calculator share.
   * `columns`: [{label, cell: (row) => string, wide?}], `wide` ones only where there is room; a row is {id, label, note?}. Scrolls in its own region when too wide.
   */
  import ScrollRegion from '../ui/ScrollRegion.svelte';

  let { rows, columns, label, testid = null } = $props();
</script>

<ScrollRegion {label}>
  <table data-testid={testid}>
    <thead><tr><th scope="col">Item</th>{#each columns as c (c.label)}<th scope="col" class="r" class:wide={c.wide}>{c.label}</th>{/each}</tr></thead>
    <tbody>
      {#each rows as r (r.id)}
        <tr>
          <th scope="row">{r.label}{#if r.note}<span class="soft">{` ${r.note}`}</span>{/if}</th>
          {#each columns as c (c.label)}<td class="r num" class:wide={c.wide}>{c.cell(r)}</td>{/each}
        </tr>
      {/each}
    </tbody>
  </table>
</ScrollRegion>

<style>
  table { border-collapse: collapse; min-width: min(100%, 36rem); font-size: var(--fs-13); }
  th, td { padding: var(--sp-2) var(--sp-4) var(--sp-2) 0; border-bottom: 1px solid var(--line-hairline); text-align: left; white-space: nowrap; }
  tbody th { font-size: var(--fs-14); font-weight: var(--fw-regular); letter-spacing: 0; text-transform: none; color: var(--text-ink); }
  .r { text-align: right; }
  .soft { font-size: var(--fs-13); color: var(--text-muted); }
  @media (max-width: 700px) {
    table { min-width: 100%; }
    .wide { display: none; }
    th, td { padding-right: var(--sp-2); }
    th { white-space: normal; vertical-align: bottom; }
    th:last-child, td:last-child { padding-right: 0; }
  }
</style>
