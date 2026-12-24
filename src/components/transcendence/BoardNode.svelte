<script>
  /**
   * TranscendenceNode.svelte - one node in the Transcendence grid, positioned
   * absolutely by its caller (TranscendenceGrid) via CSS custom properties.
   * Drawn like the in-game board (design-system §4.29): dark round common nodes and rounded-square
   * uncommon nodes carrying the extracted emblem, a gold core, teal glyph sockets and a large
   * round Ancient Sigil node.
   *
   * A socket is a button only when the caller passes its `socket` state (boardGlyphView): it then shows
   * its glyph's family letter in the glyph's rarity colour, dimmed while the glyph sleeps. `boosted`
   * marks a node a glyph empowers and `inReach` rings the nodes within a socket's reach.
   *
   * Purely presentational + a click handler - adjacency/unlock validity is
   * decided by the caller (the store rejects an invalid allocation), this component just reflects `unlocked`/`unlockable`
   * state and forwards taps/hovers. The board gives one node the tab stop (`tabindex`) and finds it by `data-node`. `cost` is the Ichor the next allocation would take, shown on unlockable nodes.
   */
  import { KIND_LABEL } from './statLabels.js';
  import { transcendenceImage } from '../../lib/assets/transcendence.js';
  import { rarityClass } from '../../lib/format.js';
  import { glyphLabel, glyphRarityName, isSleeping, SOCKET_STATE_TEXT } from '../../lib/build/transcendenceGlyphs.js';

  let {
    node, unlocked = false, unlockable = false, highlighted = false, removed = false, readOnly = false, cost = null,
    socket = null, boosted = false, inReach = false, tabindex = 0, onSelect = null, onHover = null,
  } = $props();

  const SIDE_ICON = { attack: 'sword', defense: 'shield' };
  const icon = $derived(node.kind === 'socket' ? 'hex' : (SIDE_ICON[node.side] ?? null));
  const emblem = $derived(transcendenceImage(node));
  const glyph = $derived(node.kind === 'socket' ? socket?.glyph ?? null : null);
  const sleeping = $derived(!!glyph && isSleeping(socket.state));
  const inert = $derived(node.kind === 'start' || (node.kind === 'socket' && !socket));
  const showCost = $derived(unlockable && cost != null);
  const checked = $derived(unlocked && (node.kind === 'notable' || node.kind === 'sigil'));
  const socketText = $derived(socket ? `, ${glyph ? `${glyphLabel(glyph)}, ` : ''}${SOCKET_STATE_TEXT[socket.state]}` : '');
  const stateText = $derived(node.kind === 'socket' ? socketText
    : (readOnly ? (removed ? ', removed by this build' : unlocked ? ', allocated' : ', not allocated') : showCost ? `, costs ${cost} Ichor` : unlocked ? ', allocated' : '')
      + (boosted ? ', empowered by a glyph' : ''));
</script>

<button
  type="button"
  class="tnode {node.kind} {glyph ? rarityClass(glyphRarityName(glyph.rarity)) : ''}"
  class:unlocked
  class:unlockable
  class:highlighted
  class:removed
  class:inert
  class:filled={!!glyph}
  class:sleeping
  class:open={socket?.state === 'empty'}
  class:in-reach={inReach}
  class:read-only={readOnly}
  disabled={inert && !readOnly}
  {tabindex}
  data-node={node.id}
  style="--col: {node.col + 13}; --row: {node.row + 25};"
  aria-label="{KIND_LABEL[node.kind]} {node.name} at {node.col},{node.row}{stateText}"
  onclick={(e) => onSelect?.(node, e)}
  onpointerenter={(e) => onHover?.(node, e.clientX, e.clientY)}
  onpointerleave={() => onHover?.(null)}
  onfocus={(e) => { const r = e.currentTarget.getBoundingClientRect(); onHover?.(node, r.right, r.top); }}
  onblur={() => onHover?.(null)}
>
  {#if glyph}
    <span class="family" aria-hidden="true">{glyph.family[0].toUpperCase()}</span>
  {:else if emblem}
    <img class="emblem" src={emblem} alt="" draggable="false" />
  {:else if icon === 'sword'}
    <svg viewBox="0 0 24 24" class="icon" aria-hidden="true">
      <!-- blade -->
      <path d="M19.5 3 9.5 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      <!-- crossguard -->
      <path d="M6.5 10 12 15.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      <!-- grip -->
      <path d="M9.5 13 5.5 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      <!-- pommel -->
      <circle cx="4.5" cy="18.5" r="1.3" fill="currentColor" />
    </svg>
  {:else if icon === 'shield'}
    <svg viewBox="0 0 24 24" class="icon" aria-hidden="true">
      <path
        d="M12 2.5 20 5.5v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6L12 2.5Z"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linejoin="round"
      />
    </svg>
  {:else if icon === 'hex'}
    <svg viewBox="0 0 24 24" class="icon" aria-hidden="true">
      <path d="M12 3.5 19.4 7.75v8.5L12 20.5l-7.4-4.25v-8.5L12 3.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
    </svg>
  {/if}
  {#if sleeping}<span class="soon" aria-hidden="true">Asleep</span>{/if}
  {#if boosted}<span class="boost" aria-hidden="true"></span>{/if}
  {#if showCost}<span class="cost num" aria-hidden="true">{cost}</span>{/if}
  {#if removed}
    <span class="minus" aria-hidden="true">
      <svg viewBox="0 0 12 12"><path d="M3 6h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
    </span>
  {/if}
  {#if checked}
    <span class="check" aria-hidden="true">
      <svg viewBox="0 0 12 12"><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </span>
  {/if}
</button>

<style>
  .tnode {
    position: absolute;
    /* left/top mark the grid point's center, not a corner - translate(-50%,
       -50%) keeps every shape centered on it regardless of that shape's own
       box size, so bigger kinds (notable/sigil) don't drift toward the
       bottom-right of their cell. */
    left: calc(var(--col) * var(--cell-size, 32px));
    top: calc(var(--row) * var(--cell-size, 32px));
    transform: translate(-50%, -50%);
    width: var(--node-size, 24px);
    height: var(--node-size, 24px);
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--tc-node);
    border: 1.5px solid var(--tc-node-ring);
    border-radius: 50%;
    color: var(--text-muted);
    cursor: not-allowed;
    transition: none;
  }

  /* Kinds */
  .tnode.notable {
    border-radius: var(--r-2);
    width: calc(var(--node-size, 24px) * 1.25);
    height: calc(var(--node-size, 24px) * 1.25);
  }
  .tnode.socket {
    border-radius: var(--r-2);
    width: calc(var(--node-size, 24px) * 1.15);
    height: calc(var(--node-size, 24px) * 1.15);
    border-color: var(--tc-socket);
    background: var(--tc-socket-tint);
    color: var(--tc-socket);
  }
  .tnode.start {
    width: calc(var(--node-size, 24px) * 1.5);
    height: calc(var(--node-size, 24px) * 1.5);
    border: 0;
    background: var(--tc-core);
    color: var(--tc-on-core);
    box-shadow: 0 0 12px var(--tc-core);
  }
  .tnode.sigil {
    width: calc(var(--node-size, 24px) * 1.7);
    height: calc(var(--node-size, 24px) * 1.7);
    border: 2px solid var(--tc-sigil);
    color: var(--tc-sigil);
  }
  /* A socket the page can edit: ready for a glyph (dashed), holding one (the glyph's rarity colour), asleep (dimmed). */
  .tnode.socket:not(.inert) { cursor: pointer; }
  .tnode.socket.open { border-style: dashed; }
  .tnode.socket:not(.inert):hover { background: var(--tc-node); }
  .tnode.socket.filled {
    border: 2px solid var(--r-edge);
    background: linear-gradient(var(--tc-socket-tint), var(--tc-socket-tint)) var(--tc-node);
    color: var(--r-up);
    box-shadow: 0 0 8px var(--tc-socket-tint);
  }
  .tnode.socket.sleeping { border-style: dashed; box-shadow: none; opacity: 0.7; }
  .family { font-family: var(--font-ui); font-weight: var(--fw-bold); font-size: calc(var(--node-size, 24px) * 0.6); line-height: 1; }
  /* Within the reach of the socket being looked at: a dotted teal ring outside the node's own border. */
  .tnode.in-reach::after {
    content: '';
    position: absolute;
    inset: calc(var(--node-size, 24px) * -0.2);
    border: 1.5px dotted var(--tc-socket);
    border-radius: inherit;
    pointer-events: none;
  }
  .tnode.inert { cursor: default; }
  /* The Asleep and cost pills hang below the node into the next row. Larger nodes' pills reach further,
     so they stack higher: a socket's pill over a notable below it, a notable's over a minor. */
  .tnode.unlockable { z-index: 1; }
  .tnode.notable.unlockable { z-index: 2; }
  .tnode.socket { z-index: 3; }

  /* Reachable: a dashed ring and the Ichor cost; allocated: a solid ring with a glow (the game's
     two states differ in line style and the cost badge, not in colour alone). */
  .tnode.unlockable {
    cursor: pointer;
    border-style: dashed;
    border-color: var(--tc-reachable-ring);
    color: var(--text-ink);
  }
  .tnode.unlockable:hover { border-color: var(--tc-allocated); }

  .tnode.unlocked {
    cursor: pointer;
    border: 2px solid var(--tc-allocated);
    /* Opaque, so the links drawn underneath never show through the node. */
    background: linear-gradient(var(--tc-allocated-tint), var(--tc-allocated-tint)) var(--tc-node);
    box-shadow: var(--tc-allocated-glow);
    color: var(--text-ink);
  }
  .tnode.unlocked:hover { background: var(--tc-node); }
  .tnode.start.unlocked { background: var(--tc-core); border: 0; box-shadow: 0 0 12px var(--tc-core); }
  .tnode.read-only, .tnode.socket.read-only:not(.inert) { cursor: help; }

  /* Node-filter match ring - an outline (not the border) so it layers on
     top of the unlockable/unlocked border without replacing it. */
  .tnode.highlighted {
    outline: 2px solid var(--brass-200);
    outline-offset: 2px;
  }

  /* Dropped by a recommended tree (RecommendedTree's diff): its own colour, a dashed ring and a minus
     badge, so it never reads as allocated or as merely unallocated. */
  .tnode.removed {
    border: 2px dashed var(--tc-removed);
    background: linear-gradient(var(--tc-removed-tint), var(--tc-removed-tint)) var(--tc-node);
    box-shadow: 0 0 8px var(--tc-removed-tint);
    color: var(--tc-removed);
  }

  .icon {
    width: 55%;
    height: 55%;
  }
  .emblem {
    width: 88%;
    height: 88%;
    object-fit: contain;
    pointer-events: none;
  }

  /* Badges sit on the node's edge in node-size units, so they scale with the board. */
  .cost, .soon {
    position: absolute;
    left: 50%;
    bottom: calc(var(--node-size, 24px) * -0.28);
    transform: translateX(-50%);
    padding: 0 calc(var(--node-size, 24px) * 0.12);
    border-radius: var(--r-pill);
    font-size: calc(var(--node-size, 24px) * 0.32);
    line-height: 1.3;
    white-space: nowrap;
    pointer-events: none;
  }
  .cost {
    display: flex;
    align-items: center;
    gap: calc(var(--node-size, 24px) * 0.08);
    background: var(--tc-board);
    color: var(--text-soft);
  }
  .cost::before {
    content: '';
    width: calc(var(--node-size, 24px) * 0.16);
    height: calc(var(--node-size, 24px) * 0.16);
    border-radius: 50%;
    background: var(--tc-allocated);
  }
  .soon {
    background: var(--tc-board);
    border: 1px solid var(--tc-socket);
    color: var(--tc-socket);
    font-size: calc(var(--node-size, 24px) * 0.26);
  }
  .check {
    position: absolute;
    top: calc(var(--node-size, 24px) * -0.2);
    right: calc(var(--node-size, 24px) * -0.2);
    width: calc(var(--node-size, 24px) * 0.42);
    height: calc(var(--node-size, 24px) * 0.42);
    display: flex;
    border-radius: 50%;
    background: var(--tc-board);
    border: 1px solid var(--text-ink);
    color: var(--text-ink);
    pointer-events: none;
  }
  /* Empowered by a glyph: a teal pip on the node's top-left edge (the check sits top-right). */
  .boost {
    position: absolute;
    top: calc(var(--node-size, 24px) * -0.14);
    left: calc(var(--node-size, 24px) * -0.14);
    width: calc(var(--node-size, 24px) * 0.34);
    height: calc(var(--node-size, 24px) * 0.34);
    border-radius: 50%;
    background: var(--tc-socket);
    border: 1px solid var(--tc-board);
    pointer-events: none;
  }
  .check svg, .minus svg { width: 100%; height: 100%; }
  .minus {
    position: absolute;
    top: calc(var(--node-size, 24px) * -0.2);
    right: calc(var(--node-size, 24px) * -0.2);
    width: calc(var(--node-size, 24px) * 0.42);
    height: calc(var(--node-size, 24px) * 0.42);
    display: flex;
    border-radius: 50%;
    background: var(--tc-removed);
    color: var(--tc-board);
    pointer-events: none;
  }
</style>
