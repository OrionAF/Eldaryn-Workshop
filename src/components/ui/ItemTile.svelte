<script>
  /**
   * ItemTile.svelte - a gear/relic/glyph tile (design-system §4.23). A button on `--surface-3`
   * lit from below in its rarity, which survives selection; the name uses `--r-up` (the on-raised
   * rarity text). Rarity is also in the accessible name as text. `empty` renders the dashed
   * "add" tile. `rarity` is a tier name from format.js RARITY_ORDER.
   */
  import { RARITY_ORDER } from '../../lib/format.js';

  let {
    name = '',
    rarity = null,
    meta,
    art = null,
    selected = false,
    disabled = false,
    empty = false,
    emptyLabel = 'Add an item',
    onclick = () => {},
  } = $props();

  const tier = $derived(RARITY_ORDER.includes(rarity) ? rarity.toLowerCase() : null);
  const vars = $derived(
    tier
      ? `--r-up: var(--rarity-${tier}-fg-on-raised); --r-edge: var(--rarity-${tier}-fg-on-raised); --r-fg: var(--rarity-${tier}-fg-on-raised)`
      : '',
  );
</script>

<button
  type="button"
  class="tile"
  class:is-empty={empty}
  style={vars}
  aria-pressed={empty ? undefined : selected}
  aria-disabled={disabled ? 'true' : undefined}
  onclick={(e) => !disabled && onclick(e)}
>
  <span class="art" aria-hidden="true">{#if art}<img src={art} alt="" />{:else if empty}+{/if}</span>
  <span class="body">
    <span class="name">{name}{#if tier && !empty}<span class="visually-hidden"> ({rarity})</span>{/if}</span>
    <span class="meta">{#if empty}{emptyLabel}{:else}{@render meta?.()}{/if}</span>
  </span>
</button>

<style>
  .tile {
    position: relative;
    display: grid;
    grid-template-columns: 48px minmax(0, 1fr);
    gap: var(--sp-3);
    align-items: center;
    min-height: 68px;
    width: 100%;
    padding: var(--sp-2) var(--sp-3) var(--sp-2) var(--sp-2);
    background: var(--surface-3);
    color: inherit;
    text-align: left;
    font-family: var(--font-ui);
    border: 1px solid transparent;
    border-radius: var(--r-2);
    cursor: pointer;
    transition: transform var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out);
  }
  /* The art stands in a dark niche, lit from below by its own rarity. */
  .art {
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    border-radius: var(--r-1);
    background:
      radial-gradient(circle at 50% 78%, color-mix(in srgb, var(--r-edge, transparent) 38%, transparent), transparent 72%),
      var(--surface-1);
    color: var(--text-muted);
    font-size: var(--fs-20);
  }
  .art img { width: 40px; height: 40px; object-fit: contain; }
  .body { display: grid; gap: 1px; min-width: 0; }
  .name {
    font-weight: var(--fw-medium);
    font-size: var(--fs-14);
    color: var(--r-up, var(--text-ink));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.3;
  }
  .meta { font-size: var(--fs-12); color: var(--text-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tile:hover { background: var(--surface-4); }
  .tile:active { background: var(--surface-3); transform: scale(0.98); transition-duration: var(--dur-press); }
  .tile[aria-disabled='true']:active { transform: none; }
  /* The picked tile lands: it settles into its lit ring (§2.13). */
  .tile[aria-pressed='true'] {
    animation: land var(--dur-3) var(--ease-spring);
    background: var(--surface-4);
    border-color: var(--accent-500);
    box-shadow: 0 0 0 1px var(--accent-500);
  }
  .tile[aria-disabled='true'] { opacity: 0.6; cursor: not-allowed; }
  .tile.is-empty { border: 1px dashed var(--line-control); background: transparent; }
  .tile.is-empty:hover { border-color: var(--line-control-hover); background: var(--surface-3); }
  .tile.is-empty .name { color: var(--text-soft); }
</style>
