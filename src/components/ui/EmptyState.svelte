<script>
  /** EmptyState.svelte - brass diamond, title, one sentence, one action (design-system §4.22). */
  let { title, text = '', icon, action } = $props();
</script>

<div class="empty">
  <span class="glyph" aria-hidden="true"><span>{#if icon}{@render icon()}{:else}◇{/if}</span></span>
  <b>{title}</b>
  {#if text}<p>{text}</p>{/if}
  {#if action}<div class="act">{@render action()}</div>{/if}
</div>

<style>
  .empty {
    display: grid;
    justify-items: center;
    text-align: center;
    gap: var(--sp-2);
    padding: var(--sp-8) var(--sp-4);
    color: var(--text-soft);
  }
  .glyph {
    width: 48px;
    height: 48px;
    margin-bottom: var(--sp-1);
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--accent-tint);
    color: var(--accent-400);
    font-size: var(--fs-20);
  }
  b { color: var(--text-ink); font-size: var(--fs-16); font-weight: var(--fw-bold); }
  p { margin: 0; font-size: var(--fs-14); max-width: 48ch; text-wrap: balance; }
  .act { margin-top: var(--sp-3); }
</style>
