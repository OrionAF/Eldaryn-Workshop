<script>
  /**
   * NodeDrawer.svelte - mobile-only bottom sheet, the tap equivalent of the
   * desktop hover tooltip + click-to-toggle. Tapping a node opens this
   * instead of toggling it directly - the actual allocate/remove action
   * lives on the button here, so a stray tap never silently spends/refunds
   * a node. The backdrop, the close button and Escape close it without
   * acting. It takes focus while open, keeps Tab inside, and gives focus
   * back to the node.
   */
  import { statLabel, formatNodeStat, KIND_LABEL } from './statLabels.js';
  import Button from '../ui/Button.svelte';

  let { node, unlocked = false, disabled = false, cost = null, onAllocate = null, onClose = null } = $props();

  let el = $state(null);
  $effect(() => {
    if (!el) return undefined;
    const opener = document.activeElement;
    el.focus();
    return () => { if (opener?.isConnected) opener.focus?.(); };
  });

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose?.();
    } else if (event.key === 'Tab') {
      const stops = [...el.querySelectorAll('button:not(:disabled)')];
      const edge = event.shiftKey ? stops[0] : stops.at(-1);
      if (document.activeElement !== edge && !(event.shiftKey && document.activeElement === el)) return;
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0]).focus();
    }
  }
</script>

<div class="backdrop" role="presentation" onclick={onClose}></div>
<div class="drawer" role="dialog" aria-modal="true" aria-label="{KIND_LABEL[node.kind]} details" tabindex="-1" bind:this={el} onkeydown={onKeyDown}>
  <div class="drawer-head">
    <div class="drawer-title">{KIND_LABEL[node.kind]}{node.kind === 'minor' ? '' : `: ${node.name}`}</div>
    <button type="button" class="close" aria-label="Close" onclick={() => onClose?.()}>×</button>
  </div>
  {#each node.stats as s (s.stat)}
    <div class="drawer-stat">{statLabel(s.stat)}: {formatNodeStat(s.stat, s.value)}</div>
  {/each}
  {#if node.effect}
    <div class="drawer-stat effect">{node.effect}</div>
  {/if}
  {#if cost != null && !unlocked}
    <div class="drawer-cost">Cost: {cost} Ichor</div>
  {/if}
  {#if node.kind !== 'socket' && node.kind !== 'start'}
    <div class="allocate">
      <Button variant={unlocked ? 'ghost' : 'primary'} size="block" {disabled} onclick={onAllocate}>{unlocked ? 'Remove' : 'Allocate'}</Button>
    </div>
  {/if}
</div>

<style>
  .backdrop { position: fixed; inset: 0; background: var(--surface-scrim); z-index: var(--z-modal); }
  .drawer {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: calc(var(--z-modal) + 1);
    background: var(--surface-2);
    border-top: 1px solid var(--line-rule);
    border-radius: var(--r-3) var(--r-3) 0 0;
    box-shadow: var(--elev-3);
    padding: var(--sp-4);
    padding-bottom: calc(var(--sp-4) + env(safe-area-inset-bottom, 0px));
  }
  .drawer:focus { outline: none; }
  .drawer-head { display: flex; align-items: center; gap: var(--sp-3); margin-bottom: var(--sp-2); }
  .drawer-title { flex: 1; min-width: 0; font-weight: var(--fw-bold); font-size: var(--fs-16); color: var(--text-ink); }
  .close { display: grid; place-items: center; width: var(--hit); height: var(--hit); margin: calc(var(--sp-2) * -1); padding: 0; background: none; border: 0; color: var(--text-soft); font-size: var(--fs-20); line-height: 1; cursor: pointer; }
  .drawer-stat { font-size: var(--fs-14); margin-bottom: var(--sp-1); color: var(--text-soft); }
  .effect { color: var(--text-muted); font-size: var(--fs-12); }
  .drawer-cost { font-size: var(--fs-13); color: var(--text-muted); margin: var(--sp-2) 0; font-family: var(--font-data); }
  .allocate { margin-top: var(--sp-3); }
</style>
