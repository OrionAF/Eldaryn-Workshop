<script>
  /**
   * BoardGrid.svelte - the pan/zoom canvas. Real DOM elements
   * (TranscendenceNode buttons) absolutely positioned by column:row inside
   * one wrapper div panned/zoomed via `transform: translate() scale()` - not
   * SVG/Canvas, matching the rest of the app's 100% DOM approach and keeping
   * hover/click as plain DOM events.
   *
   * Pan: pointerdown/pointermove/pointerup drag (unified mouse/touch/pen via
   * the Pointer Events API - single-finger touch-drag already works from
   * this alone). Zoom: mouse wheel on desktop, or two-finger pinch on
   * touch - tracked via a Map of active pointers; a second pointer joining
   * switches from single-finger pan to pinch-zoom (toward the midpoint
   * between the two touches) until either finger lifts.
   *
   * Keyboard: the board is one tab stop; arrow keys go to the nearest node that way (boardKeys.js) and pan it into
   * view, Enter or Space selects. The nodes of a compact preview take no focus: its caller has a button of its own.
   */
  import { canAllocateNode, allocCost, boardGraph } from '../../lib/transcendence.js';
  import { TRANSCENDENCE_TIERS } from '../../lib/game/transcendence.js';
  import BoardNode from './BoardNode.svelte';
  import { fitView, startView } from './boardView.js';
  import { nodeInDirection } from './boardKeys.js';
  import Button from '../ui/Button.svelte';

  // `glyphView` (build/transcendenceGlyphs.js boardGlyphView) makes the sockets editable and marks empowered
  // nodes; `reachIds` rings the nodes within the reach of the socket being looked at.
  let {
    boardKey, nodes, allocatedIds = [], highlightStats = null, highlightIds = null, removedIds = null, glyphView = null, reachIds = null,
    readOnly = false, compact = false, onActivate = null, onSelect = null, onHover = null,
  } = $props();

  // Same 700px breakpoint as the rest of the mobile nav contract - nodes are
  // the only interaction on this screen, so they need a real touch target
  // (44px is out of reach without nodes overlapping their neighbors, but
  // this is a meaningful step up from the 24px desktop size).
  let isMobile = $state(false);
  $effect(() => {
    if (typeof window.matchMedia !== 'function') return; // not available in the test environment
    const mq = window.matchMedia('(max-width: 700px)');
    isMobile = mq.matches;
    const onChange = (e) => (isMobile = e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  });

  const CELL_SIZE = $derived(isMobile ? 40 : 32);
  const NODE_SIZE = $derived(isMobile ? 32 : 24);
  const MIN_ZOOM = $derived(compact ? 0.1 : 0.25);
  const MAX_ZOOM = 2.5;

  const allocatedSet = $derived(new Set(allocatedIds));
  // Board space shifts by +13 cols / +25 rows into canvas cells (node CSS does the same).
  const cx = (col) => (col + 13) * CELL_SIZE;
  const cy = (row) => (row + 25) * CELL_SIZE;
  // Links drawn between adjacent allocated nodes, the core counting as owned (Game/transcendence.md §2).
  const edges = $derived.by(() => {
    const g = boardGraph(boardKey);
    if (!g) return [];
    const owned = (id) => id === g.coreId || allocatedSet.has(id);
    const out = [];
    for (const [id, near] of g.neighbors) {
      if (!owned(id)) continue;
      for (const other of near) if (id < other && owned(other)) out.push([g.byId.get(id), g.byId.get(other)]);
    }
    return out;
  });
  // A read-only diff's dropped links: each joins a removed node to a node the baseline tree also owned.
  const removedEdges = $derived.by(() => {
    const g = boardGraph(boardKey);
    if (!g || !removedIds?.size) return [];
    const was = (id) => id === g.coreId || allocatedSet.has(id) || removedIds.has(id);
    const out = [];
    for (const id of removedIds) {
      for (const other of g.neighbors.get(id) ?? []) {
        if (was(other) && !(removedIds.has(other) && other < id)) out.push([g.byId.get(id), g.byId.get(other)]);
      }
    }
    return out;
  });
  // Tier row bands as the game draws them: a tinted band per tier, labelled at its top edge.
  const bands = $derived(TRANSCENDENCE_TIERS.map((t) => ({ ...t, top: cy(t.rowTo) - CELL_SIZE * 0.6, bottom: cy(t.rowFrom) + CELL_SIZE * 0.5 })));
  const costOf = (node, unlockable) => (unlockable ? allocCost(boardKey, allocatedIds, node.id) : null);
  // Board space is col -13..13, row -25..0; node CSS shifts it to 0..26 / 0..25 (core at the bottom).
  const GRID_COLS = 27;
  const GRID_ROWS = 26;

  let panX = $state(0);
  let panY = $state(0);
  let zoom = $state(1);

  let viewportEl;
  let dragging = false;
  let dragStart = { x: 0, y: 0, panX: 0, panY: 0 };
  let moved = false;

  // Active pointers by id, for pinch detection - a plain Map (not $state),
  // it only drives imperative pan/zoom math, never read in the template.
  const activePointers = new Map();
  let pinchStartDistance = 0;
  let pinchStartZoom = 1;

  // Fit the whole board, centred, below the floating controls; a phone opens on the start node at a
  // readable zoom instead (boardView.js).
  function centerOnStart() {
    if (!viewportEl) return;
    const rect = viewportEl.getBoundingClientRect();
    if (rect.width === 0) return;
    ({ zoom, panX, panY } = isMobile && !compact
      ? startView(rect.width, rect.height, CELL_SIZE, NODE_SIZE)
      : fitView(rect.width, rect.height, CELL_SIZE, NODE_SIZE, MIN_ZOOM));
  }

  function pointerDistance() {
    const [a, b] = [...activePointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function pointerMidpoint(rect) {
    const [a, b] = [...activePointers.values()];
    return { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top };
  }

  function zoomTo(nextZoom, cx, cy) {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    panX = cx - ((cx - panX) / zoom) * clamped;
    panY = cy - ((cy - panY) / zoom) * clamped;
    zoom = clamped;
  }

  function onViewportPointerDown(e) {
    touched = true;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      dragging = false; // a second finger joining ends single-finger pan
      pinchStartDistance = pointerDistance();
      pinchStartZoom = zoom;
      // A 2-finger gesture is unambiguous - capture both immediately so a
      // fast pinch that leaves the viewport bounds keeps tracking.
      for (const id of activePointers.keys()) viewportEl.setPointerCapture(id);
    } else if (activePointers.size === 1) {
      dragging = true;
      moved = false;
      dragStart = { x: e.clientX, y: e.clientY, panX, panY };
      // Deliberately NOT capturing the pointer here yet (see pointermove) -
      // capturing on pointerdown redirects the native "click" event
      // (fired on release with no movement) away from the actual node
      // button and onto the viewport, silently breaking click-to-unlock
      // for a plain tap/click.
    }
  }

  function onViewportPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      const rect = viewportEl.getBoundingClientRect();
      const distance = pointerDistance();
      const { x: cx, y: cy } = pointerMidpoint(rect);
      zoomTo(pinchStartZoom * (distance / pinchStartDistance), cx, cy);
      return;
    }

    if (!dragging) return;
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    if (!moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
      moved = true;
      // Now it's a confirmed drag, not a click - capture so it keeps
      // tracking even if the pointer leaves the viewport bounds.
      viewportEl.setPointerCapture(e.pointerId);
    }
    panX = dragStart.panX + dx;
    panY = dragStart.panY + dy;
  }

  function onViewportPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (viewportEl.hasPointerCapture?.(e.pointerId)) {
      viewportEl.releasePointerCapture(e.pointerId);
    }
    dragging = false; // lifting either finger ends the current gesture; a remaining single finger starts a fresh pan on its next move
  }

  function onWheel(e) {
    e.preventDefault();
    touched = true;
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const rect = viewportEl.getBoundingClientRect();
    // Zoom toward the cursor: keep the point under the cursor fixed in screen space.
    zoomTo(zoom * factor, e.clientX - rect.left, e.clientY - rect.top);
  }

  function zoomBy(factor) {
    touched = true;
    const rect = viewportEl.getBoundingClientRect();
    zoomTo(zoom * factor, rect.width / 2, rect.height / 2);
  }
  function resetView() {
    touched = false;
    centerOnStart();
  }

  // Node clicks/pans both fire on pointerup; suppress the click that follows
  // a drag so dragging past a node doesn't also toggle it. Enter and Space click too, with detail 0 and no
  // pointer behind them, so an earlier drag must not swallow those.
  function handleSelect(node, event) {
    if (moved && event?.detail !== 0) return;
    onSelect?.(node);
  }

  const takesFocus = (n) => readOnly || (n.kind !== 'start' && (n.kind !== 'socket' || !!glyphView?.bySocket.get(n.id)));
  const focusable = $derived(compact ? [] : nodes.filter(takesFocus));
  let lastFocused = $state(null);
  /** The node Tab lands on: the last one focused, else one next to the core. */
  const tabStop = $derived.by(() => {
    if (focusable.some((n) => n.id === lastFocused)) return lastFocused;
    const near = boardGraph(boardKey)?.neighbors.get(boardGraph(boardKey).coreId) ?? [];
    return (focusable.find((n) => near.includes(n.id)) ?? focusable[0])?.id ?? null;
  });
  const nodeOf = (el) => nodes.find((n) => n.id === el?.closest?.('[data-node]')?.dataset.node) ?? null;

  function onKeydown(e) {
    const from = nodeOf(e.target);
    const to = from && nodeInDirection(e.key, from, focusable);
    if (!to) return;
    e.preventDefault();
    [...viewportEl.querySelectorAll('[data-node]')].find((el) => el.dataset.node === to.id)?.focus({ preventScroll: true });
  }

  /** Focus from the keyboard brings the node into view; a pressed pointer is already on it. */
  function onFocusin(e) {
    const node = nodeOf(e.target);
    if (!node) return;
    lastFocused = node.id;
    if (activePointers.size) return;
    viewportEl.scrollTo?.(0, 0); // the browser scrolls a clipped box to a focused child; the pan does that here
    const { width, height } = viewportEl.getBoundingClientRect();
    const margin = Math.min(CELL_SIZE * 2, width / 4, height / 4);
    const into = (pos, size) => (pos < margin ? margin - pos : pos > size - margin ? size - margin - pos : 0);
    const dx = into(panX + cx(node.col) * zoom, width);
    const dy = into(panY + cy(node.row) * zoom, height);
    if (!dx && !dy) return;
    touched = true;
    panX += dx;
    panY += dy;
  }

  // Fit on mount and again whenever the viewport is resized or first laid out, until the user
  // pans or zooms; after that the view is theirs (Reset view returns to the fit).
  let touched = false;
  $effect(() => {
    if (!viewportEl) return;
    centerOnStart();
    if (typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(() => !touched && centerOnStart());
    ro.observe(viewportEl);
    return () => ro.disconnect();
  });
</script>

<div class="board-wrap">
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions, a11y_no_static_element_interactions (pointer pan/zoom; a compact preview's keyboard path is its caller's own button) -->
<div
  class="viewport"
  class:compact
  role="group"
  aria-label={readOnly ? 'Recommended Transcendence tree, read only' : 'Transcendence board. Arrow keys move between nodes.'}
  bind:this={viewportEl}
  onpointerdown={onViewportPointerDown}
  onpointermove={onViewportPointerMove}
  onpointerup={onViewportPointerUp}
  onpointercancel={onViewportPointerUp}
  onwheel={onWheel}
  onkeydown={onKeydown}
  onfocusin={onFocusin}
  onclick={() => { if (!moved) onActivate?.(); }}
>
  <div
    class="canvas"
    style="--cell-size: {CELL_SIZE}px; --node-size: {NODE_SIZE}px; transform: translate({panX}px, {panY}px) scale({zoom}); width: {(GRID_COLS + 1) * CELL_SIZE}px; height: {(GRID_ROWS + 1) * CELL_SIZE}px;"
  >
    {#each bands as b (b.tier)}
      <div class="band" style="--tier: {b.color}; top: {b.top}px; height: {b.bottom - b.top}px;" aria-hidden="true"></div>
    {/each}
    <svg class="edges" width={(GRID_COLS + 1) * CELL_SIZE} height={(GRID_ROWS + 1) * CELL_SIZE} aria-hidden="true">
      {#each edges as [a, z] (a.id + z.id)}
        <line x1={cx(a.col)} y1={cy(a.row)} x2={cx(z.col)} y2={cy(z.row)} />
      {/each}
      {#each removedEdges as [a, z] (a.id + z.id)}
        <line class="removed" x1={cx(a.col)} y1={cy(a.row)} x2={cx(z.col)} y2={cy(z.row)} />
      {/each}
    </svg>
    {#each nodes as node (node.id)}
      {@const unlockable = !readOnly && canAllocateNode(boardKey, allocatedIds, node.id)}
      <BoardNode
        {node}
        unlocked={allocatedSet.has(node.id)}
        {unlockable}
        cost={costOf(node, unlockable)}
        {readOnly}
        removed={!!removedIds?.has(node.id)}
        socket={glyphView?.bySocket.get(node.id) ?? null}
        boosted={!!glyphView?.boosts.has(node.id)}
        inReach={!!reachIds?.has(node.id)}
        highlighted={!!highlightIds?.has(node.id) || (!!highlightStats?.size && node.stats.some((s) => highlightStats.has(s.stat)))}
        tabindex={node.id === tabStop ? 0 : -1}
        onSelect={handleSelect}
        {onHover}
      />
    {/each}
  </div>
  {#if !compact}
    <!-- Labels stay at the viewport's left edge at any pan or zoom, as in the game; only their height follows the board. -->
    {#each bands as b (b.tier)}
      <span class="band-label" style="--tier: {b.color}; top: {panY + b.top * zoom}px;" aria-hidden="true">Tier {b.tier} <small>{b.name.charAt(0) + b.name.slice(1).toLowerCase()}</small></span>
    {/each}
  {/if}
</div>
{#if !compact}<div class="tools" role="group" aria-label="Board view">
  <Button variant="ghost" size="small" aria-label="Zoom in" onclick={() => zoomBy(1.25)}>+</Button>
  <Button variant="ghost" size="small" aria-label="Zoom out" onclick={() => zoomBy(1 / 1.25)}>−</Button>
  <Button variant="ghost" size="small" aria-label="Reset view" onclick={resetView}>⟲</Button>
</div>
{/if}
</div>

<style>
  .board-wrap { position: relative; min-width: 0; }
  /* zoom in, zoom out and reset are one control */
  .tools { position: absolute; top: var(--sp-2); right: var(--sp-2); display: flex; background: var(--surface-3); border-radius: var(--r-1); overflow: hidden; }
  .tools :global(.btn) { border-radius: 0; background: transparent; min-width: 34px; }
  .tools :global(.btn:hover) { background: var(--surface-4); }
  .tools :global(.btn:focus-visible) { outline-offset: var(--focus-offset-inset); }
  @media (pointer: coarse), (max-width: 700px) {
    .tools :global(.btn) { min-width: var(--hit); }
  }
  .viewport {
    position: relative;
    width: 100%;
    height: 65vh;
    min-height: 20rem;
    overflow: hidden;
    background: var(--tc-board);
    border-radius: var(--r-2);
    touch-action: none;
    cursor: grab;
  }
  .viewport:active {
    cursor: grabbing;
  }
  .viewport.compact { height: 18rem; min-height: 0; cursor: zoom-in; }
  .canvas {
    position: absolute;
    top: 0;
    left: 0;
    transform-origin: 0 0;
  }
  /* Bands run far past the board's sides so they fill the viewport at any pan, like the game's. */
  .band {
    position: absolute;
    left: -200vw;
    right: -200vw;
    border-top: 1px solid color-mix(in srgb, var(--tier) 28%, transparent);
    background: linear-gradient(to bottom, color-mix(in srgb, var(--tier) 9%, transparent), transparent 75%);
    pointer-events: none;
  }
  .band-label {
    position: absolute;
    left: var(--sp-2);
    padding-top: var(--sp-1);
    color: var(--tier);
    font-size: var(--fs-12);
    font-weight: var(--fw-medium);
    white-space: nowrap;
    pointer-events: none;
  }
  /* the tier's name stacks under its number, clear of the side sigils */
  .band-label small {
    display: block;
    font-size: var(--fs-11);
    font-weight: var(--fw-regular);
    opacity: 0.75;
  }
  .edges {
    position: absolute;
    top: 0;
    left: 0;
    overflow: visible;
    pointer-events: none;
  }
  .edges line {
    stroke: var(--tc-allocated);
    stroke-width: calc(var(--cell-size) * 0.1);
    stroke-linecap: round;
    filter: drop-shadow(0 0 3px var(--tc-allocated));
  }
  .edges line.removed {
    stroke: var(--tc-removed);
    stroke-width: calc(var(--cell-size) * 0.07);
    stroke-dasharray: calc(var(--cell-size) * 0.12) calc(var(--cell-size) * 0.16);
    filter: none;
  }
</style>
