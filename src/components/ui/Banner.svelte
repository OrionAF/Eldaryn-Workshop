<script>
  /**
   * Banner.svelte - static inline notice (design-system §4.36). Error uses role=alert, the rest
   * role=status. The glyph is decorative; the lead word carries the meaning.
   */
  let { variant = 'info', lead = '', onclose = null, children, action } = $props();
  const GLYPH = { info: 'ⓘ', warn: '⚠', error: '✕', estimate: '≈', success: '✓' };
</script>

<div class="banner {variant}" role={variant === 'error' ? 'alert' : 'status'}>
  <span class="glyph" aria-hidden="true">{GLYPH[variant] ?? GLYPH.info}</span>
  <div class="text">
    {#if lead}<b>{lead}</b>{' '}{/if}{@render children?.()}
  </div>
  <div class="side">
    {@render action?.()}
    {#if onclose}<button type="button" class="close" aria-label="Dismiss" onclick={onclose}>×</button>{/if}
  </div>
</div>

<style>
  .banner {
    --bn: var(--status-info);
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) auto;
    gap: var(--sp-3);
    align-items: start;
    padding: var(--sp-3) var(--sp-4);
    background: color-mix(in srgb, var(--bn) 9%, transparent);
    border-radius: var(--r-2);
    font-size: var(--fs-13);
    color: var(--text-soft);
  }
  .banner.success { --bn: var(--verdict-up); }
  .banner.warn { --bn: var(--status-warn); }
  .banner.error { --bn: var(--verdict-down); }
  .banner.estimate { --bn: var(--text-muted); }
  .glyph { color: var(--bn); line-height: 1.5; }
  b { color: var(--text-ink); }
  .side { display: flex; gap: var(--sp-2); align-items: center; }
  /* On a phone a banner's button goes under its text instead of squeezing it; a lone × stays in the corner. */
  @media (max-width: 700px) { .side:has(> :global(:not(.close))) { grid-column: 2; } }
  .close { display: grid; place-items: center; padding: 0; background: none; border: 0; color: var(--text-soft); font-size: var(--fs-16); cursor: pointer; min-width: 24px; min-height: 24px; }
  .close:hover { color: var(--text-ink); background: var(--surface-4); }
</style>
