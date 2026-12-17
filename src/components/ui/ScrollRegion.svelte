<script>
  /**
   * ScrollRegion.svelte - a named region for something wide (a table), which scrolls sideways inside itself. It is a
   * Tab stop, so that the keyboard can scroll it, only while there is something to scroll.
   */
  let { label, children } = $props();

  let el = $state();
  let scrolls = $state(false);
  const measure = () => { if (el) scrolls = el.scrollWidth > el.clientWidth; };
  $effect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="scroll-x" role="region" aria-label={label} tabindex={scrolls ? 0 : undefined} bind:this={el}>{@render children?.()}</div>

<style>
  .scroll-x { overflow-x: auto; max-width: 100%; }
</style>
