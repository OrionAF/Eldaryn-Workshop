<script>
  /**
   * SegmentedControl.svelte - 2-4 mutually exclusive options that change a view immediately
   * (design-system §4.5). A role=group of button[aria-pressed]; Left/Right move the selection.
   *
   * options: [{ value, label, sub?, disabled? }]; `sub` is the mono sub-label (Effort's N range).
   * Cells are equal width and never wrap: an inline grid of 1fr columns sizes every cell to the widest one, so
   * a long `sub` widens the control instead of spilling into the next cell. `stack` lays them out vertically
   * for a narrow column.
   */
  import { glide } from '../../lib/motion.js';

  let { options, value = $bindable(), label = '', stack = false, onchange = () => {} } = $props();

  function pick(opt) {
    if (opt.disabled || opt.value === value) return;
    value = opt.value;
    onchange(opt.value);
  }

  function onKeyDown(event) {
    const live = options.filter((o) => !o.disabled);
    const i = live.findIndex((o) => o.value === value);
    let next = null;
    if (event.key === 'ArrowRight') next = live[Math.min(live.length - 1, i + 1)];
    else if (event.key === 'ArrowLeft') next = live[Math.max(0, i - 1)];
    if (!next) return;
    event.preventDefault();
    pick(next);
    [...event.currentTarget.querySelectorAll('[data-value]')].find((b) => b.dataset.value === String(next.value))?.focus();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="seg" class:stack role="group" aria-label={label || undefined} tabindex="-1" onkeydown={onKeyDown} use:glide={{ on: value, selector: '[aria-pressed="true"]', pseudo: ['::before', '::after'] }}>
  {#each options as opt (opt.value)}
    <button
      type="button"
      data-value={opt.value}
      aria-pressed={opt.value === value}
      disabled={opt.disabled}
      onclick={() => pick(opt)}
    >
      {opt.label}{#if opt.sub}<span class="num">{opt.sub}</span>{/if}
    </button>
  {/each}
</div>

<style>
  /* Cells share the widest cell's width while there is room; squeezed (a phone, a narrow column) they shrink
     to their longest word and the label wraps, so the control never pushes past its column. */
  .seg {
    display: inline-grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(min-content, 1fr);
    justify-self: start;
    max-width: 100%;
    border: 1px solid var(--line-control);
    border-radius: var(--r-1);
    background: var(--surface-2);
    padding: 2px;
    gap: 2px;
    isolation: isolate; /* the pressed cell's thumb sits at z-index -1: over this background, under every label */
  }
  button {
    position: relative;
    display: inline-flex;
    min-width: 0;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 0 var(--sp-2);
    min-height: calc(var(--control-h) - 6px);
    padding: 2px var(--sp-3);
    line-height: 1.15;
    text-align: center;
    border: 0;
    border-radius: var(--r-1);
    background: transparent;
    cursor: pointer;
    color: var(--text-soft);
    font-family: var(--font-ui);
    font-weight: var(--fw-medium);
    font-size: var(--fs-14);
    transition: color var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out);
  }
  button:hover { color: var(--text-ink); background: var(--surface-3); }
  button:active { background: var(--surface-4); }
  /* The pressed cell draws its fill as a thumb (::before) and its rule as ::after, so both can glide from
     the cell that was pressed before (lib/motion.js glide). */
  button[aria-pressed='true'] { background: transparent; color: var(--text-ink); font-weight: var(--fw-bold); }
  button[aria-pressed='true']::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: var(--r-1);
    background: var(--surface-4);
  }
  button[aria-pressed='true']::after {
    content: '';
    position: absolute;
    left: var(--sp-2);
    right: var(--sp-2);
    bottom: 0;
    height: 3px;
    background: var(--brass-400);
  }
  button:disabled { color: var(--text-disabled); cursor: not-allowed; background: transparent; }
  .seg.stack { grid-auto-flow: row; }
  .seg.stack button { justify-content: flex-start; }
  /* the sub-label is a quiet aside to the option's name, not a second label */
  .num { font-family: var(--font-data); font-size: var(--fs-11); font-weight: var(--fw-regular); color: var(--text-muted); }
  @media (pointer: coarse), (max-width: 700px) {
    /* the gap around a cell belongs to the cell, so that a tap there counts; it looks the same */
    .seg { padding: 0; gap: 0; }
    button { min-height: calc(var(--hit) - 2px); border: 2px solid transparent; border-width: 2px 1px; background-clip: padding-box; }
  }
</style>
