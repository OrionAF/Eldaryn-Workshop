<script>
  /**
   * CharacterTranscendencePage.svelte (C10) - character-wide boards (up to 4 transcendence presets, 'default' always
   * present). Which board a build preset uses is chosen in the Loadout page (transcendencePresetId); a preset
   * with no link follows the active board here (legality.resolveTranscendencePreset), and "Used by" says so.
   * Ichor is information only, never a gate (docs/Reference/Game/transcendence.md §1, §6, §9).
   * Graph rules live in lib/transcendence.js; the stat sums here are display of the same bonuses.
   * The totals (nodes, Ichor, per-side progress, allocated bonuses, glyphs) are the page's inspector content.
   * Glyph sockets (doc §8): a click on a socket opens its editor in a drawer; the glyphs belong to the board.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { classLabel } from '../../lib/game/classes.js';
  import { orderStats } from '../../lib/ui/statOrder.js';
  import { transcendenceBoard, TRANSCENDENCE_CONSTANTS } from '../../lib/game/transcendence.js';
  import {
    boardKeyFor, allocCost, removeRefund, setTotalCost, canAllocateNode, sideProgress,
  } from '../../lib/transcendence.js';
  import { boardGlyphView, boardBonuses, glyphLabel, SOCKET_STATE_TEXT } from '../../lib/build/transcendenceGlyphs.js';
  import { MAX_TRANSCENDENCE_PRESETS, DEFAULT_TRANSCENDENCE_ID } from '../../lib/model/transcendence.js';
  import BoardGrid from '../transcendence/BoardGrid.svelte';
  import NodeDrawer from '../transcendence/NodeDrawer.svelte';
  import GlyphSocketEditor from '../transcendence/GlyphSocketEditor.svelte';
  import Drawer from '../ui/Drawer.svelte';
  import ConfirmButton from '../ConfirmButton.svelte';
  import Panel from '../ui/Panel.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Button from '../ui/Button.svelte';
  import Tabs from '../ui/Tabs.svelte';
  import { inspector } from '../../lib/inspector.svelte.js';
  import { boardUsers } from '../../lib/build/usage.js';
  import { statLabel, formatNodeStat, KIND_LABEL } from '../transcendence/statLabels.js';

  // eslint-disable-next-line no-unused-vars
  let { setStatus = () => {}, onNavigate = () => {}, tab = null } = $props();

  const character = $derived(rosterStore.current);
  const t = $derived(character.transcendence);
  const active = $derived(t.presets.find((p) => p.id === t.activePresetId) ?? t.presets[0]);
  const ids = $derived(active.allocatedNodeIds);

  // Spec of the active build preset's talent set picks the flavour (Mage/Druid, Doomweaver/Deathlord).
  const spec = $derived.by(() => {
    const bp = character.presets.find((p) => p.id === character.activePresetId) ?? character.presets[0];
    return character.talentSets?.[bp?.talentSet ?? 0]?.spec ?? null;
  });
  const boardKey = $derived(boardKeyFor(character.class, spec));
  const board = $derived(boardKey ? transcendenceBoard(boardKey) : null);
  const spent = $derived(boardKey ? setTotalCost(boardKey, ids) : 0);
  const glyphs = $derived(active.glyphs ?? {});
  const glyphView = $derived(boardGlyphView(board, ids, glyphs));
  const bonuses = $derived(board ? orderStats(Object.entries(boardBonuses(board, ids, glyphs)), character.class, ([key]) => key) : []);
  // Sockets holding a glyph, numbered in board order so a row in the inspector can name its socket.
  const socketed = $derived(glyphView.sockets.map((s, i) => ({ ...s, number: i + 1 })).filter((s) => s.glyph));
  const attack = $derived(boardKey ? sideProgress(boardKey, 'attack', ids) : { got: 0, total: 0 });
  const defense = $derived(boardKey ? sideProgress(boardKey, 'defense', ids) : { got: 0, total: 0 });
  const users = $derived(boardUsers(character, active.id));

  // Node Filter: highlight nodes with any selected stat. Session-only UI state.
  let filterStats = $state([]);
  const filterSet = $derived(new Set(filterStats));
  const filterOptions = $derived(board ? orderStats([...new Set(board.nodes.flatMap((n) => n.stats.map((s) => s.stat)))], character.class) : []);
  const toggleFilter = (key) => (filterStats = filterStats.includes(key) ? filterStats.filter((k) => k !== key) : [...filterStats, key]);

  // Registered while the page shows a board; the release clears the slot when the page goes away.
  $effect(() => (character.class && board ? inspector.set(totals) : undefined));

  const presetTabs = $derived(t.presets.map((p) => ({ id: p.id, label: p.name })));

  let renamingKey = $state(null); // the board being renamed: another board or character ends it
  const boardId = $derived(`${character.id}:${active.id}`);
  const renaming = $derived(renamingKey === boardId);
  let renameDraft = $state('');

  let hovered = $state(null);
  let drawerNode = $state(null);
  let isMobile = $state(false);
  $effect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 700px)');
    isMobile = mq.matches;
    const onChange = (e) => (isMobile = e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  });

  // The socket whose editor is open, and whether every glyph's reach is drawn (the game's "Glyph ranges").
  let socketId = $state(null);
  let socketOpen = $state(false);
  let showRanges = $state(false);
  const openSocket = $derived(socketOpen ? glyphView.bySocket.get(socketId) ?? null : null);
  const socketNumber = (id) => glyphView.sockets.findIndex((s) => s.socketId === id) + 1;
  // Ringed on the board: the reach of the socket being edited or hovered, or of every glyph with ranges on.
  const reachIds = $derived.by(() => {
    const focus = openSocket ?? (hovered?.node.kind === 'socket' ? glyphView.bySocket.get(hovered.node.id) : null);
    if (focus) return new Set(focus.reach);
    return showRanges ? new Set(socketed.flatMap((s) => s.reach)) : null;
  });
  // Another board, class or spec has other sockets and picks: close the editor instead of following.
  $effect(() => {
    void boardId; void boardKey;
    socketOpen = false;
    drawerNode = null;
  });

  function editSocket(id) {
    hovered = null;
    socketId = id;
    socketOpen = true;
  }

  function setGlyph(glyph) {
    const result = rosterStore.setTranscendenceGlyph(socketId, glyph);
    if (result !== 'ok') setStatus('That glyph could not be placed');
  }

  const isOwned = (node) => ids.includes(node.id);
  const selectable = (node) => node.kind !== 'socket' && node.kind !== 'start';
  const boostOf = (node, stat) => glyphView.boosts.get(node.id)?.find((b) => b.stat === stat) ?? null;

  function nodeCost(node) {
    if (!selectable(node) || isOwned(node)) return null;
    return allocCost(boardKey, ids, node.id);
  }

  const REASONS = {
    unreachable: 'Allocate an adjacent node first',
    strands: "Can't remove: it would cut off other nodes",
    'no-class': 'Choose a class for this character first',
  };

  function toggleNode(node) {
    if (!selectable(node)) return;
    const result = isOwned(node)
      ? rosterStore.removeTranscendenceNode(node.id)
      : rosterStore.allocateTranscendenceNode(node.id);
    if (result !== 'ok' && REASONS[result]) setStatus(REASONS[result]);
  }

  function onHover(node, x, y) {
    if (isMobile) return;
    hovered = node ? { node, x, y } : null;
  }

  function onSelect(node) {
    if (node.kind === 'socket') return editSocket(node.id);
    if (!selectable(node)) return;
    if (isMobile) drawerNode = node;
    else toggleNode(node);
  }

  function addPreset() {
    if (rosterStore.addTranscendencePreset() == null) setStatus(`At most ${MAX_TRANSCENDENCE_PRESETS} transcendence presets`);
  }

  function duplicatePreset() {
    if (rosterStore.duplicateTranscendencePreset(active.id) == null) setStatus(`At most ${MAX_TRANSCENDENCE_PRESETS} transcendence presets`);
  }

  function commitRename() {
    rosterStore.renameTranscendencePreset(active.id, renameDraft);
    renamingKey = null;
  }
</script>

{#snippet totals()}
  <Panel title="Board totals">
    <dl class="totals">
      <div><dt>Nodes</dt><dd class="num">{ids.length}</dd></div>
      <div><dt>Ichor in use</dt><dd class="num">{spent}</dd></div>
      <div><dt>Offense</dt><dd class="num">{attack.got}/{attack.total}</dd></div>
      <div><dt>Defense</dt><dd class="num">{defense.got}/{defense.total}</dd></div>
    </dl>
    <p class="hint">Ichor is only shown for information. The app does not limit how much you use.</p>
    {#if bonuses.length}
      <ul class="bonus-list" aria-label="Allocated bonuses">
        {#each bonuses as [stat, value] (stat)}
          <li><span>{statLabel(stat)}</span> <strong class="num">{formatNodeStat(stat, value)}</strong></li>
        {/each}
      </ul>
    {:else}
      <p class="hint">No nodes allocated yet.</p>
    {/if}
    {#if socketed.length}
      <h3 class="micro-label glyph-head">Glyphs</h3>
      <ul class="glyph-list" aria-label="Socketed glyphs">
        {#each socketed as s (s.socketId)}
          <li>
            <button type="button" class="glyph-row" onclick={() => editSocket(s.socketId)}>
              <span class="glyph-name">Socket {s.number}: {glyphLabel(s.glyph)}</span>
              <span class="hint">
                {#if s.state !== 'awake'}{SOCKET_STATE_TEXT[s.state]}
                {:else if Object.keys(s.gain).length === 0}Adds nothing yet
                {:else}{orderStats(Object.entries(s.gain), character.class, ([key]) => key).map(([stat, value]) => `${statLabel(stat)} ${formatNodeStat(stat, value)}`).join(', ')}{/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
      <p class="hint">The bonuses above include the glyphs.</p>
    {/if}
  </Panel>
{/snippet}

{#if !character.class}
  <EmptyState title="Choose a class first" text="Transcendence boards depend on the character's class.">
    {#snippet action()}<Button onclick={() => onNavigate('character/overview')}>Go to Overview</Button>{/snippet}
  </EmptyState>
{:else if !board}
  <EmptyState title="No board" text="There is no Transcendence board for {classLabel(character.class)}." />
{:else}
  <Panel title="Boards" scope="character">
  {#snippet meta()}
    <span class="hint">
      Unlocks at level {TRANSCENDENCE_CONSTANTS.unlockLevel}. {classLabel(character.class)}
      {board.flavor === 'DRUID' ? 'druid' : ''} board{character.class === 'MYSTIC' ? ' · style follows the specialization of the active preset' : ''}
    </span>
  {/snippet}

  <div class="board-bar">
  <div class="board-tabs"><Tabs items={presetTabs} value={active.id} label="Transcendence presets" idPrefix="tr" onchange={(id) => rosterStore.setActiveTranscendencePreset(id)} /></div>

  <div class="preset-actions">
    <Button variant="ghost" size="small" disabled={t.presets.length >= MAX_TRANSCENDENCE_PRESETS} onclick={addPreset}>+ Board</Button>
    {#if renaming}
      <input
        type="text"
        class="name-input"
        aria-label="Preset name"
        maxlength={18}
        bind:value={renameDraft}
        onkeydown={(e) => e.key === 'Enter' && commitRename()}
      />
      <Button variant="primary" size="small" onclick={commitRename}>Save</Button>
      <Button variant="ghost" size="small" onclick={() => (renamingKey = null)}>Cancel</Button>
    {:else}
      <Button variant="ghost" size="small" disabled={t.presets.length >= MAX_TRANSCENDENCE_PRESETS} onclick={duplicatePreset}>Duplicate</Button>
      <Button variant="ghost" size="small" onclick={() => { renameDraft = active.name; renamingKey = boardId; }}>Rename</Button>
      <ConfirmButton size="small" label="Reset board" prompt="Clears every node on this board." onConfirm={() => rosterStore.resetTranscendencePreset(active.id)} disabled={ids.length === 0} />
      {#if active.id !== DEFAULT_TRANSCENDENCE_ID}
        <ConfirmButton size="small" label="Delete board" onConfirm={() => rosterStore.deleteTranscendencePreset(active.id)} />
      {/if}
    {/if}
  </div>
  </div>
  <p class="hint" data-testid="board-used-by">
    Used by: {users.linked.length ? users.linked.join(', ') : 'no preset links it'}{#if users.following.length}; follows the active board: {users.following.join(', ')}{/if}
  </p>

  <div class="node-filter">
    <span class="filter-label">Node filter</span>
    <div class="filter-chips">
      {#each filterOptions as key (key)}
        <button type="button" class="filter-chip" class:active={filterSet.has(key)} aria-pressed={filterSet.has(key)} onclick={() => toggleFilter(key)}>
          {statLabel(key)}
        </button>
      {/each}
      {#if filterStats.length > 0}
        <button type="button" class="filter-clear" onclick={() => (filterStats = [])}>Clear</button>
      {/if}
    </div>
    {#if socketed.length}
      <button type="button" class="filter-chip ranges" class:active={showRanges} aria-pressed={showRanges} onclick={() => (showRanges = !showRanges)}>Glyph ranges</button>
    {/if}
  </div>

  {#key boardKey}
    <BoardGrid {boardKey} nodes={board.nodes} allocatedIds={ids} highlightStats={filterSet} {glyphView} {reachIds} {onSelect} {onHover} />
  {/key}

  {#if hovered && !isMobile}
    <div class="tooltip" style="left: {hovered.x + 14}px; top: {hovered.y + 14}px;">
      <div class="tooltip-title">{KIND_LABEL[hovered.node.kind]}{hovered.node.kind === 'minor' ? '' : `: ${hovered.node.name}`}</div>
      {#each hovered.node.stats as s (s.stat)}
        {@const boost = isOwned(hovered.node) ? boostOf(hovered.node, s.stat) : null}
        <div class="tooltip-stat">
          {statLabel(s.stat)}: {formatNodeStat(s.stat, boost ? s.value * (1 + boost.strength) : s.value)}
          {#if boost}<span class="tooltip-boost">({formatNodeStat(s.stat, s.value)}, {Math.round(boost.strength * 100)}% stronger from the glyph in socket {socketNumber(boost.socketId)})</span>{/if}
        </div>
      {/each}
      {#if hovered.node.kind === 'socket'}
        {@const s = glyphView.bySocket.get(hovered.node.id)}
        <div class="tooltip-stat">Socket {socketNumber(hovered.node.id)}{s.glyph ? `: ${glyphLabel(s.glyph)}` : ''}</div>
        <div class="tooltip-cost">{SOCKET_STATE_TEXT[s.state]}</div>
        <div class="tooltip-cost">Click to {s.glyph ? 'change' : 'socket'} a glyph</div>
      {/if}
      {#if nodeCost(hovered.node) != null}
        <div class="tooltip-cost">Cost: {nodeCost(hovered.node)} Ichor</div>
      {:else if isOwned(hovered.node)}
        <div class="tooltip-cost">Refund: {removeRefund(boardKey, ids, hovered.node.id)} Ichor</div>
      {/if}
    </div>
  {/if}

  </Panel>

  <Drawer bind:open={socketOpen} title={openSocket ? `Glyph Socket ${socketNumber(openSocket.socketId)}` : 'Glyph Socket'}>
    {#snippet meta()}<span class="hint">Changes save as you edit · board: {active.name}</span>{/snippet}
    {#if openSocket}
      <GlyphSocketEditor socket={openSocket} {board} allocatedIds={ids} playerClass={character.class} onChange={setGlyph} />
    {/if}
    {#snippet footer()}
      {#if openSocket?.glyph}<Button variant="ghost" size="small" onclick={() => setGlyph(null)}>Remove glyph</Button>{/if}
      <span class="grow"></span>
      <Button variant="primary" onclick={() => (socketOpen = false)}>Done</Button>
    {/snippet}
  </Drawer>

  {#if isMobile && drawerNode}
    <NodeDrawer
      node={drawerNode}
      unlocked={isOwned(drawerNode)}
      disabled={!isOwned(drawerNode) && !canAllocateNode(boardKey, ids, drawerNode.id)}
      cost={nodeCost(drawerNode)}
      onAllocate={() => toggleNode(drawerNode)}
      onClose={() => (drawerNode = null)}
    />
  {/if}
{/if}

<style>
  .hint { font-size: var(--fs-13); color: var(--text-muted); margin: 0; }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  /* boards left, their actions right, on one baseline */
  .board-bar { display: flex; min-width: 0; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-2) var(--sp-4); margin-top: calc(-1 * var(--sp-2)); }
  .board-tabs { min-width: 0; max-width: 100%; }
  .preset-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
  .name-input {
    height: 30px;
    padding: 0 var(--sp-2);
    background: var(--surface-3);
    border: 1px solid var(--line-control);
    border-radius: var(--r-1);
    color: var(--text-ink);
    font: inherit;
    font-size: var(--fs-13);
  }
  .node-filter { display: flex; min-width: 0; align-items: flex-start; flex-wrap: wrap; gap: var(--sp-2); margin-top: calc(-1 * var(--sp-2)); }
  .filter-label { font-size: var(--fs-12); line-height: 24px; font-weight: var(--fw-medium); color: var(--text-muted); }
  .filter-chips { display: flex; flex: 1 1 20rem; min-width: 0; flex-wrap: wrap; gap: var(--sp-1); }
  /* quiet toggles: tone only, lit when on */
  .filter-chip,
  .filter-clear {
    min-height: 24px;
    padding: 0 var(--sp-2);
    border-radius: var(--r-pill);
    background: var(--surface-3);
    border: 1px solid transparent;
    color: var(--text-soft);
    font-family: var(--font-ui);
    font-size: var(--fs-12);
    white-space: nowrap;
    cursor: pointer;
  }
  .filter-chip:hover { background: var(--surface-4); color: var(--text-ink); }
  .filter-chip.active { background: var(--accent-tint); border-color: var(--accent-500); color: var(--accent-200); }
  .filter-clear { background: none; color: var(--accent-400); }
  .ranges { margin-left: auto; }
  @media (pointer: coarse), (max-width: 700px) {
    .filter-label { line-height: var(--hit); }
    /* one swipeable line instead of a tall block above the board */
    .filter-chips { flex: 1 1 0; flex-wrap: nowrap; overflow-x: auto; }
    .filter-chip, .filter-clear { min-height: var(--hit); padding: 0 var(--sp-3); flex: none; }
  }
  .grow { flex: 1; }
  .glyph-head { margin: 0; }
  .glyph-list { list-style: none; padding: 0; margin: 0 0 var(--sp-2); display: grid; gap: var(--sp-1); }
  .glyph-row {
    display: grid;
    gap: 2px;
    width: 100%;
    padding: var(--sp-2);
    background: var(--surface-3);
    border: 0;
    border-radius: var(--r-1);
    color: var(--text-ink);
    font: inherit;
    font-size: var(--fs-13);
    text-align: left;
    cursor: pointer;
  }
  .glyph-row:hover { background: var(--surface-4); }
  .tooltip-boost { color: var(--text-muted); }
  .totals { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-3) var(--sp-4); margin: 0; }
  .totals div { display: grid; gap: 2px; }
  .totals dt { font-size: var(--fs-12); color: var(--text-muted); }
  .totals dd { margin: 0; font-size: var(--fs-20); font-weight: var(--fw-bold); color: var(--text-ink); }
  .bonus-list { list-style: none; padding: 0; margin: 0; display: grid; }
  .bonus-list li { display: flex; justify-content: space-between; gap: var(--sp-3); padding: 5px 0; border-top: 1px solid var(--line-hairline); color: var(--text-soft); font-size: var(--fs-14); }
  .bonus-list strong { color: var(--text-ink); font-weight: var(--fw-medium); }
  .tooltip {
    position: fixed;
    z-index: var(--z-tooltip);
    background: var(--surface-4);
    border-radius: var(--r-2);
    padding: var(--sp-2) var(--sp-3);
    pointer-events: none;
    box-shadow: var(--elev-2);
    max-width: 15rem;
    font-size: var(--fs-12);
  }
  .tooltip-title { font-weight: var(--fw-medium); font-size: var(--fs-13); color: var(--text-ink); margin-bottom: var(--sp-1); }
  .tooltip-stat { color: var(--text-ink); }
  .tooltip-cost { color: var(--text-muted); margin-top: var(--sp-1); }
</style>
