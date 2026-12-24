<script>
  /**
   * Button.svelte - the five button variants (design-system §4.10).
   *
   * A disabled button given a `reason` stays focusable (aria-disabled + title) so the reason can be
   * read; without one it is natively disabled. `loading` swaps the label for `busyLabel`, sets
   * aria-busy and ignores clicks. Width is locked while loading so the row does not jump.
   */
  let {
    variant = 'secondary',
    size = 'default',
    type = 'button',
    disabled = false,
    reason = '',
    loading = false,
    busyLabel = 'Running…',
    confirming = false,
    onclick = () => {},
    children,
    ...rest
  } = $props();

  let el = $state(null);
  let lockedWidth = $state(null);
  $effect(() => {
    if (loading && el && lockedWidth === null) lockedWidth = el.getBoundingClientRect().width;
    if (!loading) lockedWidth = null;
  });

  const soft = $derived(disabled && !!reason);
  function handle(event) {
    if (disabled || loading) {
      event.preventDefault();
      return;
    }
    onclick(event);
  }
</script>

<button
  bind:this={el}
  {type}
  class="btn btn-{variant}"
  class:btn-sm={size === 'small'}
  class:btn-block={size === 'block'}
  class:is-confirming={confirming}
  disabled={disabled && !reason}
  aria-disabled={soft ? 'true' : undefined}
  aria-busy={loading ? 'true' : undefined}
  title={soft ? reason : undefined}
  style={lockedWidth ? `min-width:${lockedWidth}px` : undefined}
  onclick={handle}
  {...rest}
>
  {#if loading}{busyLabel}{:else}{@render children?.()}{/if}
</button>

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--sp-2);
    height: var(--control-h);
    padding: 0 var(--sp-4);
    border-radius: var(--r-1);
    border: 1px solid transparent;
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: var(--fs-14);
    font-weight: var(--fw-medium);
    white-space: nowrap;
    transition: transform var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
  }
  /* Press (§2.13): gives under the pointer at once, comes back on release. A full-width button moves less. */
  .btn:active { transform: scale(0.97); transition-duration: var(--dur-press); }
  .btn-block:active { transform: scale(0.99); }
  /* Fills, not outlines: the lit one is the page's main action, and each step down is quieter. */
  .btn-primary { background: var(--accent-500); color: var(--on-accent); font-weight: var(--fw-bold); }
  .btn-primary:hover { background: var(--accent-300); }
  .btn-primary:active { background: var(--accent-600); }
  .btn-secondary { background: var(--surface-4); color: var(--text-ink); }
  .btn-secondary:hover { background: color-mix(in srgb, var(--surface-4) 88%, white); }
  .btn-secondary:active { background: var(--surface-3); }
  /* a veil over whatever it sits on, so it shows on a page, a panel and a raised card alike */
  .btn-ghost { background: color-mix(in srgb, var(--text-ink) 7%, transparent); color: var(--text-soft); }
  .btn-ghost:hover { color: var(--text-ink); background: color-mix(in srgb, var(--text-ink) 13%, transparent); }
  .btn-ghost:active { background: color-mix(in srgb, var(--text-ink) 5%, transparent); }
  .btn-quiet { background: transparent; color: var(--accent-400); padding: 0 var(--sp-2); }
  .btn-quiet:hover { color: var(--accent-200); background: var(--accent-tint); }
  .btn-quiet:active { background: var(--surface-4); }
  .btn-danger { background: var(--verdict-down-tint); color: var(--verdict-down); }
  .btn-danger:hover { background: color-mix(in srgb, var(--verdict-down) 22%, transparent); }
  .btn-danger.is-confirming { background: var(--verdict-down); color: var(--on-accent); }
  .btn-sm { height: 30px; padding: 0 var(--sp-3); font-size: var(--fs-12); }
  .btn-block { width: 100%; height: var(--hit); }
  .btn:disabled,
  .btn[aria-disabled='true'] {
    background: color-mix(in srgb, var(--surface-4) 40%, transparent);
    color: var(--text-disabled);
    cursor: not-allowed;
    text-decoration: none;
    box-shadow: none;
    transform: none;
  }
  .btn[aria-busy='true'] { position: relative; overflow: hidden; pointer-events: none; }
  .btn[aria-busy='true']::after {
    content: '';
    position: absolute;
    left: 0;
    bottom: 0;
    height: 2px;
    width: 40%;
    background: currentColor;
    animation: btn-run 1.2s var(--ease-out) infinite;
  }
  @keyframes btn-run { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
  @media (pointer: coarse), (max-width: 700px) {
    .btn { min-height: var(--hit); min-width: var(--hit); }
  }
</style>
