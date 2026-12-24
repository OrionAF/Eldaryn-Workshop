<script>
  /**
   * FromTo.svelte - one change as "label: old, then new under it". A board change that moves many nodes would be a
   * wall of node names, so it shows the count and what the board's stats gain and lose, with the nodes one click away.
   */
  import { boardSwap } from '../../lib/ui/optimiserView.js';

  let { c } = $props();
  const swap = $derived(boardSwap(c));
  const nodes = (n) => `${n} node${n === 1 ? '' : 's'}`;
</script>

{#if swap}{c.label}: {nodes(swap.off.length)} off, {nodes(swap.on.length)} on{#if swap.net}<span class="to-line"><span class="arrow">→</span> <b>{swap.net}</b></span>{/if}
  <details>
    <summary>Show the nodes</summary>
    {#each [['Take off', swap.off], ['Put on', swap.on]] as [title, list] (title)}
      {#if list.length}
        <span class="to-line title">{title}</span>
        <ul>{#each list as n, i (i)}<li>{n}</li>{/each}</ul>
      {/if}
    {/each}
  </details>
{:else}{c.label}: {c.from} <span class="to-line"><span class="arrow">→</span> <b>{c.to}</b></span>{/if}

<style>
  /* the new value starts its own line, under what it replaces */
  .to-line { display: block; }
  .arrow { color: var(--text-muted); }
  b { color: var(--change-ink, var(--text-ink)); font-weight: var(--fw-medium); }
  details { margin-top: var(--sp-1); font-size: var(--fs-13); }
  summary { width: fit-content; color: var(--accent-300); cursor: pointer; }
  .title { margin-top: var(--sp-2); color: var(--text-ink); }
  ul { margin: var(--sp-1) 0 0; padding-left: var(--sp-4); columns: 15rem; column-gap: var(--sp-5); color: var(--text-soft); }
  li { break-inside: avoid; }
</style>
