<script>
  /**
   * ToolsOpponentsPage.svelte - T4 Opponents (ia.md §3.4, §5.19): the saved opponent library (up to
   * 12), a blank opponent of a chosen spec, "Clone my preset as..." and the editor. Duel, Drop Check
   * and the Optimiser read this library; this page is where it is written.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import { go } from '../../lib/router.svelte.js';
  import { requestImportFocus } from '../../lib/importFlow.svelte.js';
  import { prefs } from '../../lib/prefs.svelte.js';
  import { loadUi, saveUi } from '../../lib/uiState.js';
  import { noteOpponentViewed } from '../../lib/ui/lastOpponent.js';
  import { SPECS, classLabel } from '../../lib/game/classes.js';
  import { MAX_OPPONENTS } from '../../lib/model/opponents.js';
  import { opponentFighter, missingStats } from '../../lib/features/duel.js';
  import { deleteAllOpponentsWithUndo } from '../../lib/deleteUndo.js';
  import ConfirmButton from '../ConfirmButton.svelte';
  import Panel from '../ui/Panel.svelte';
  import Select from '../ui/Select.svelte';
  import Button from '../ui/Button.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import OpponentPanel from '../duel/OpponentPanel.svelte';

  // eslint-disable-next-line no-unused-vars
  let { setStatus = () => {}, onNavigate = () => {}, tab = null } = $props();

  const character = $derived(rosterStore.current);
  const specLabel = (key) => {
    const s = SPECS.find((x) => x.key === key);
    return s ? `${classLabel(s.class)} · ${s.name}` : key;
  };
  const specOptions = SPECS.map((s) => ({ value: s.key, label: specLabel(s.key) }));

  const ui0 = loadUi().opponents;
  let selectedId = $state(ui0.selectedId);
  let order = $state(ui0.order);
  let query = $state('');
  const orderOptions = [
    { value: 'added', label: 'Order added' },
    { value: 'newest', label: 'Newest first' },
    { value: 'name', label: 'Name' },
    { value: 'ready', label: 'Ready first' },
  ];
  function pick(id) {
    selectedId = id;
    saveUi({ opponents: { selectedId: id } });
    noteOpponentViewed(character.id, id);
  }
  let newSpec = $state('WARRIOR_DPS');
  let cloneSpecPick = $state(null); // null: follow the chosen preset's talent-set spec
  let clonePick = $state(null);

  const full = $derived(character.opponents.length >= MAX_OPPONENTS);
  const clonePreset = $derived(character.presets.some((p) => p.id === clonePick) ? clonePick : character.activePresetId);
  // The spec the preset plays: its chosen talent set's spec, else the class's first spec.
  const presetSpec = (id) => {
    const p = character.presets.find((x) => x.id === id);
    return character.talentSets?.[p?.talentSet === 1 ? 1 : 0]?.spec ?? SPECS.find((x) => x.class === character.class)?.key ?? 'WARRIOR_DPS';
  };
  const cloneSpec = $derived(cloneSpecPick ?? presetSpec(clonePreset));
  const presetOptions = $derived(character.presets.map((p) => ({ value: p.id, label: p.name })));
  const allRows = $derived(
    character.opponents.map((o) => {
      const missing = missingStats(opponentFighter(o));
      return { o, missing };
    }),
  );
  // View-only: the stored library is never reordered.
  const rows = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const shown = q ? allRows.filter(({ o }) => `${o.name} ${specLabel(o.spec)}`.toLowerCase().includes(q)) : allRows.slice();
    if (order === 'newest') shown.reverse();
    else if (order === 'name') shown.sort((a, b) => a.o.name.localeCompare(b.o.name));
    else if (order === 'ready') shown.sort((a, b) => (a.missing.length > 0) - (b.missing.length > 0));
    return shown;
  });
  // A stale or missing id falls back to the top of the displayed list.
  const selected = $derived(character.opponents.find((o) => o.id === selectedId) ?? rows[0]?.o ?? null);

  function add() {
    const id = rosterStore.addOpponent(newSpec);
    if (id) pick(id);
    else setStatus(`At most ${MAX_OPPONENTS} saved opponents.`);
  }
  function removeAll() {
    if (deleteAllOpponentsWithUndo()) pick(null);
  }
  function clone() {
    const id = rosterStore.cloneOpponentFromPreset(clonePreset, cloneSpec);
    if (id) {
      pick(id);
      setStatus(`Copied your preset${activeRealmOf(character) === 'oblivion' ? ' in your Oblivion gear' : ''}. Adjust the stats to match the real opponent.`);
    } else setStatus(`At most ${MAX_OPPONENTS} saved opponents.`);
  }
</script>

<div class="panes" class:is-empty={!allRows.length}>
  <div class="stack">
    <Panel title="Opponent library" level="primary" scope="tool">
      {#snippet meta()}<span class="count" data-testid="opponent-count">{character.opponents.length} of {MAX_OPPONENTS}</span>{/snippet}
      <div data-testid="opponent-picker">
        {#if allRows.length > 1}
          <div class="tools">
            <Select label="Order" options={orderOptions} bind:value={order} onchange={(v) => saveUi({ opponents: { order: v } })} />
            <div class="field">
              <label for="opp-filter">Filter</label>
              <input id="opp-filter" type="text" placeholder="Name or spec" bind:value={query} />
            </div>
          </div>
        {/if}
        {#if rows.length}
          <ul class="list" aria-label="Saved opponents">
            {#each rows as { o, missing } (o.id)}
              <li>
                <button type="button" class="row" class:is-sel={selected?.id === o.id} aria-current={selected?.id === o.id ? 'true' : undefined} onclick={() => pick(o.id)}>
                  <span class="name">{o.name}</span>
                  <span class="sub">{specLabel(o.spec)}{o.imported ? ` · from Rankings, level ${o.imported.level}` : ''}</span>
                  <span class="state" class:warn={missing.length > 0}>{missing.length ? `Needs ${missing.join(', ')}` : 'Ready'}</span>
                </button>
              </li>
            {/each}
          </ul>
          <div class="clear">
            <ConfirmButton size="small" variant="ghost" label="Remove all" confirmLabel="Confirm remove all"
              prompt={`Remove all ${character.opponents.length} saved opponents?`} onConfirm={removeAll} />
          </div>
        {:else if allRows.length}
          <EmptyState title="No opponent matches" text="Clear the filter to see all saved opponents." />
        {:else}
          <EmptyState title="No saved opponents yet" text="Add one, or copy one of your presets as a starting point. Its editor opens beside the list." />
        {/if}
      </div>
    </Panel>

    <Panel title="Add an opponent" scope="tool">
      <div class="add">
        <div class="add-grid">
          <div class="add-group">
            <Select label="New opponent spec" options={specOptions} bind:value={newSpec} />
            <Button variant="primary" disabled={full} reason={full ? `At most ${MAX_OPPONENTS} saved opponents.` : ''} onclick={add}>+ New opponent</Button>
          </div>
          <div class="add-group clone">
            <Select label="Copy my preset" options={presetOptions} value={clonePreset} onchange={(v) => { clonePick = v; cloneSpecPick = null; }} />
            <Select label="as spec" options={specOptions} value={cloneSpec} onchange={(v) => (cloneSpecPick = v)} />
            <Button variant="secondary" disabled={full} reason={full ? `At most ${MAX_OPPONENTS} saved opponents.` : ''} onclick={clone}>Copy as opponent</Button>
          </div>
        </div>
      </div>
    </Panel>

    {#if selected}
      <Button variant="ghost" onclick={() => go('#/tools/duel')}>Duel an opponent</Button>
    {/if}
    {#if prefs.showImport}
      <p class="note" data-testid="rankings-import-note">
        <a href="#/settings" onclick={requestImportFocus}>Import a player from Rankings in Settings → Advanced</a>.
        {#if selected?.imported}
          {selected.name} came from Rankings (level {selected.imported.level}){selected.imported.importedAt ? `, ${selected.imported.importedAt.slice(0, 10)}` : ''}: import the same player's profile again to refresh it.
        {/if}
      </p>
    {:else if selected?.imported}
      <p class="note" data-testid="rankings-import-note">
        {selected.name} came from Rankings (level {selected.imported.level}){selected.imported.importedAt ? `, ${selected.imported.importedAt.slice(0, 10)}` : ''}.
      </p>
    {/if}
  </div>

  <!-- with an empty library the one empty state is the library's own -->
  {#if selected}
    <div class="editor">
      {#key selected.id}
        <OpponentPanel opponent={selected} onRemoved={() => pick(null)} onRestored={pick} />
      {/key}
    </div>
  {/if}
</div>

<style>
  .panes { display: grid; grid-template-columns: minmax(260px, var(--setup-w-compact)) minmax(0, 1fr); gap: var(--gutter); align-items: start; }
  @media (max-width: 1100px) { .panes { grid-template-columns: minmax(0, 1fr); } }
  .stack { display: grid; gap: var(--gutter); min-width: 0; }
  .editor { min-width: 0; }
  .stack > :global(.btn) { justify-self: start; }
  /* nothing saved yet: the library and the two ways to fill it stand side by side */
  .panes.is-empty { grid-template-columns: minmax(0, 1fr); max-width: 960px; }
  @media (min-width: 701px) {
    .panes.is-empty .stack { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: stretch; }
    .panes.is-empty .stack > .note { grid-column: 1 / -1; }
  }
  /* New | Clone: one above the other in the side column, side by side when the panel spans the page */
  .add { container-type: inline-size; }
  .add-grid { display: grid; gap: var(--sp-4); }
  /* the button closes its group, so side by side + New opponent and Clone share one line */
  .add-group { display: flex; flex-direction: column; gap: var(--sp-2); }
  .add-group > :global(:last-child) { margin-top: auto; }
  .add-group.clone { padding-top: var(--sp-4); border-top: 1px solid var(--line-hairline); }
  @container (min-width: 36rem) {
    .add-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-8); }
    .add-group.clone { padding-top: 0; border-top: 0; padding-left: calc(var(--sp-8) / 2); border-left: 1px solid var(--line-hairline); margin-left: calc(var(--sp-8) / -2); }
  }
  .count { font-family: var(--font-data); font-size: var(--fs-12); color: var(--text-muted); }
  .tools { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); margin-bottom: var(--sp-3); }
  .field { display: grid; gap: var(--field-gap); min-width: 0; }
  .field label { font-size: var(--fs-12); line-height: var(--field-label-h); font-weight: var(--fw-medium); color: var(--text-muted); }
  input[type='text'] { height: var(--control-h); padding: 0 var(--sp-3); width: 100%; }
  input[type='text']:hover { border-color: var(--line-control-hover); }
  @media (pointer: coarse), (max-width: 700px) { input[type='text'] { height: var(--hit); } }
  .list { list-style: none; margin: 0; padding: 0; }
  .list li + li { border-top: 1px solid var(--line-hairline); }
  .row {
    width: 100%;
    min-height: var(--hit);
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0 var(--sp-3);
    text-align: left;
    padding: var(--sp-2) var(--sp-3);
    background: transparent;
    color: var(--text-ink);
    border: 1px solid transparent;
    border-radius: var(--r-1);
    cursor: pointer;
    font-family: var(--font-ui);
  }
  .row:hover { background: var(--surface-3); }
  .row.is-sel { background: var(--accent-tint); border-color: var(--accent-500); }
  .name { font-size: var(--fs-14); font-weight: var(--fw-medium); overflow-wrap: anywhere; }
  .sub { grid-column: 1; color: var(--text-muted); font-size: var(--fs-12); }
  .state { grid-column: 2; grid-row: 1 / span 2; align-self: center; color: var(--text-muted); font-size: var(--fs-12); }
  /* what is missing is a sentence of its own, under the name */
  .state.warn { grid-column: 1 / -1; grid-row: auto; color: var(--status-warn); }
  .note { margin: 0; font-size: var(--fs-13); color: var(--text-muted); max-width: 75ch; }
  .clear { display: flex; justify-content: flex-end; margin-top: var(--sp-3); }
</style>
