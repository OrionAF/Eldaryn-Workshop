<script>
  /**
   * Drawer.svelte - right-side non-modal inspector (design-system §4.21). The page behind stays
   * readable and interactive. On open, focus moves into the drawer; on close (Escape or the close
   * button) it returns to whatever held it before. Unique heading id per instance.
   */
  import { leave } from '../../lib/motion.js';

  let { open = $bindable(false), title, meta, onclose = () => {}, children, footer } = $props();
  const id = $props.id();

  let el = $state(null);
  let opener = null;

  $effect(() => {
    if (open && el) {
      opener = document.activeElement;
      el.focus();
    } else if (!open && opener) {
      if (opener.isConnected) opener.focus?.();
      opener = null;
    }
  });

  function close() {
    open = false;
    onclose();
  }
  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape closes it from any control inside) -->
  <aside class="drawer" bind:this={el} tabindex="-1" aria-labelledby="{id}-title" onkeydown={onKeyDown} out:leave={{ x: 32 }}>
    <header class="drawer-head">
      <div class="titles">
        <h2 id="{id}-title">{title}</h2>
        {@render meta?.()}
      </div>
      <button type="button" class="close" aria-label="Close" onclick={close}>×</button>
    </header>
    <div class="drawer-body">{@render children?.()}</div>
    {#if footer}<footer class="drawer-foot">{@render footer()}</footer>{/if}
  </aside>
{/if}

<style>
  .drawer {
    position: fixed;
    top: var(--topbar-h);
    right: 0;
    bottom: 0;
    width: var(--drawer-w);
    max-width: 100vw;
    z-index: var(--z-drawer);
    background: var(--surface-2);
    border-top-left-radius: var(--r-3);
    box-shadow: var(--elev-3);
    display: flex;
    flex-direction: column;
    animation: slide-in-right var(--dur-3) var(--ease-out);
  }
  .drawer:focus-visible { outline: none; }
  .drawer-head {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-3);
    padding: var(--sp-5) var(--sp-5) var(--sp-3);
    border-bottom: 1px solid var(--line-hairline);
  }
  .titles { flex: 1; min-width: 0; }
  h2 { margin: 0; font-family: var(--font-display); font-size: var(--fs-22); line-height: var(--lh-tight); color: var(--text-ink); }
  .close {
    display: grid;
    place-items: center;
    padding: 0;
    background: none;
    border: 0;
    border-radius: var(--r-1);
    color: var(--text-soft);
    font-size: var(--fs-20);
    line-height: 1;
    width: 32px;
    height: 32px;
    cursor: pointer;
  }
  .close:hover { color: var(--text-ink); background: var(--surface-4); }
  .drawer-body { flex: 1; overflow-y: auto; padding: var(--sp-4) var(--sp-5) var(--sp-5); display: grid; gap: var(--sp-4); align-content: start; }
  .drawer-foot {
    padding: var(--sp-3) var(--sp-5);
    border-top: 1px solid var(--line-hairline);
    display: flex;
    gap: var(--sp-2);
    align-items: center;
  }
  @media (max-width: 1100px) {
    .drawer { width: var(--drawer-w-compact); }
  }
  @media (max-width: 700px) {
    .drawer { top: 0; width: 100vw; border-radius: 0; }
    .close { width: var(--hit); height: var(--hit); }
  }
</style>
