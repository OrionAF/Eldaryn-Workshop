<script>
  /**
   * ScopeChip.svelte - what a change writes, and what else it touches (design-system §4.11):
   * "Preset  Farm build only", "Character  Talent Set A, also Boss build". `sideEffects` is a
   * list of preset names (or {name} objects). Reads as one sentence.
   */
  let { scope = 'preset', target = '', sideEffects = [] } = $props();
  const LABEL = { character: 'Character', preset: 'Preset', mount: 'Mount', oblivion: 'Oblivion', tool: 'Tool', global: 'Global' };
  const names = $derived(sideEffects.map((s) => (typeof s === 'string' ? s : s.name)));
</script>

<span class="scope-chip" style="--scope-c: var(--scope-{scope})">
  <b>{LABEL[scope] ?? scope}</b>
  {#if target || names.length}
    <span class="t">{#if target}<span class="tg">{target}</span>{#if names.length}<span class="sep">,</span>{/if}{/if}{#if names.length}{' '}<em>also {names.join(', ')}</em>{/if}</span>
  {/if}
</span>

<style>
  .scope-chip {
    display: inline-flex;
    align-items: baseline;
    gap: var(--sp-2);
    padding: 2px var(--sp-3);
    border-radius: var(--r-pill);
    background: color-mix(in srgb, var(--scope-c) 11%, transparent);
    font-size: var(--fs-12);
    line-height: 20px;
    white-space: nowrap;
    max-width: 100%;
    width: fit-content;
    align-self: flex-start;
    justify-self: start;
  }
  b { color: var(--scope-c); font-weight: var(--fw-medium); }
  /* A block, not a flex box: inside a flex box the space after the comma before <em> is collapsed away. */
  .t {
    display: block;
    min-width: 0;
    color: var(--text-soft);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sep { margin-inline-end: var(--sp-1); }
  em { font-style: normal; color: var(--status-warn); font-weight: var(--fw-medium); }
</style>
