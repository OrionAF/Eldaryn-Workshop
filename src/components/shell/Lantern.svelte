<script>
  /**
   * Lantern.svelte - the workshop's mark: a lamp, the one light the whole theme is built on. It takes the
   * accent, so it turns violet with the Oblivion realm. Decorative; the name stands next to it.
   */
  let { size = 24 } = $props();
</script>

<svg class="mark" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
  <path d="M9 5.5h6M12 5.5V3M7.6 8.5h8.8L18 18H6zM7.5 21h9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
  <path class="flame" d="M12 10.5c1.7 1.7 2.3 2.8 2.3 3.8a2.3 2.3 0 0 1-4.6 0c0-1 .6-2.1 2.3-3.8z" />
</svg>

<style>
  .mark { flex: none; color: var(--accent-400); filter: drop-shadow(0 0 8px color-mix(in srgb, var(--accent-500) 55%, transparent)); }
  .flame { fill: var(--accent-500); }
</style>
