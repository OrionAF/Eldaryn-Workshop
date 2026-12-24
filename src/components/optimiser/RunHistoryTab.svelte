<script>
  /**
   * RunHistoryTab.svelte - the Optimiser's "Run history" tab (ia.md §5.17): saved runs of the current
   * character, newest first. The run's name opens its stored result in Setup & results (`onopen`); Details
   * expands it in place. Rename / notes / pin / delete / Clear unpinned, "Re-run with
   * settings" (loads the run's setup, measures afresh) and a side-by-side compare of two runs. A run's detail
   * offers Apply while the character still matches what was measured; a run saved before per-change effects were measured says "not measured". The headline
   * rows are kept forever; the detail may have compacted away (model/runs.js).
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { viewRun } from '../../lib/ui/optimiserView.js';
  import { runApplyBlock, retiredGoalBlock } from '../../lib/ui/optimiserSetup.js';
  import { fmtScalar, fmtCount } from '../../lib/ui/statsFormat.js';
  import ConfirmButton from '../ConfirmButton.svelte';
  import Button from '../ui/Button.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import Panel from '../ui/Panel.svelte';
  import Select from '../ui/Select.svelte';
  import Textarea from '../ui/Textarea.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Banner from '../ui/Banner.svelte';
  import StepList from '../ui/StepList.svelte';
  import { searchStepRows } from '../../lib/ui/searchSteps.js';
  import OptimiserResults from './OptimiserResults.svelte';
  import RunCompare from './RunCompare.svelte';

  let { onrerun = () => {}, onopen = null, onapply = null } = $props();

  const runs = $derived(rosterStore.current?.runs ?? []);
  let openId = $state(null);
  let picked = $state([]); // run ids chosen for compare (max two)

  const when = (iso) => (iso ? new Date(iso).toLocaleString() : '');
  const gain = (h) => (h.gainPct != null ? `${h.gainPct >= 0 ? '+' : ''}${(h.gainPct * 100).toFixed(2)}%` : null);
  const toggleOpen = (id) => (openId = openId === id ? null : id);
  function togglePick(id, on) {
    picked = on ? [...picked.filter((x) => x !== id), id].slice(-2) : picked.filter((x) => x !== id);
  }
  // Filters (view state only): shown once there are enough runs to scroll through.
  const FILTER_FROM = 5;
  let fPreset = $state('');
  let fText = $state('');
  let fPinned = $state(false);
  const showFilters = $derived(runs.length > FILTER_FROM);
  const presetOptions = $derived([
    { value: '', label: 'All presets' },
    ...[...new Set(runs.map((r) => r.presetName || 'Preset'))].sort().map((n) => ({ value: n, label: n })),
  ]);
  const filtering = $derived(showFilters && (!!fPreset || !!fText.trim() || fPinned));
  const shownRuns = $derived.by(() => {
    if (!filtering) return runs;
    const q = fText.trim().toLowerCase();
    return runs.filter((r) => {
      if (fPreset && (r.presetName || 'Preset') !== fPreset) return false;
      if (fPinned && !r.pinned) return false;
      if (!q) return true;
      return [r.name, r.target?.label, r.objective?.label, r.notes].some((t) => String(t ?? '').toLowerCase().includes(q));
    });
  });
  function clearFilters() {
    fPreset = '';
    fText = '';
    fPinned = false;
  }
  const pair = $derived(picked.length === 2 ? picked.map((id) => runs.find((r) => r.id === id)) : null);
  const view = $derived(openId ? viewRun(runs.find((r) => r.id === openId) ?? {}) : null);
</script>

<div class="history" data-testid="run-history">
  <Panel title="Run history" level="primary" scope="tool">
    <div class="top">
      <span class="hint">{runs.length} run{runs.length === 1 ? '' : 's'}. Finished runs are saved here automatically.</span>
      {#if runs.length}
        <ConfirmButton size="small" label="Clear unpinned" prompt="Pinned runs are kept." onConfirm={() => rosterStore.clearRuns({ keepPinned: true })} />
      {/if}
    </div>

    {#if pair && pair[0] && pair[1]}
      <RunCompare a={pair[0]} b={pair[1]} />
    {:else if runs.length > 1}
      <p class="hint">Tick "Compare" on two runs to see them side by side.</p>
    {/if}

    {#if showFilters}
      <div class="filters" data-testid="run-filters">
        <Select label="Preset" options={presetOptions} bind:value={fPreset} />
        <label class="search">
          <span class="lbl">Search</span>
          <input type="text" bind:value={fText} placeholder="Name, target, objective or notes" />
        </label>
        <Checkbox label="Pinned only" checked={fPinned} onchange={(on) => (fPinned = on)} />
        {#if filtering}<span class="hint num" data-testid="run-count">{shownRuns.length} of {runs.length} runs</span>{/if}
      </div>
    {/if}

    {#each shownRuns as run (run.id)}
      {@const h = run.headline}
      <article class="run" data-testid="run-row">
        <div class="head">
          {#if onopen}
            <button type="button" class="open" onclick={() => onopen(run)} title="Open this result in Setup & results">{run.name}</button>
          {:else}
            <button type="button" class="open" aria-expanded={openId === run.id} onclick={() => toggleOpen(run.id)}>{run.name}</button>
          {/if}
          <span class="meta num">{when(run.at)}</span>
          {#if run.realm === 'oblivion'}<span class="tag rift">Oblivion gear</span>{/if}
          {#if h.realms}<span class="tag">both realms</span>{/if}
          {#if run.pinned}<span class="tag">pinned</span>{/if}
          {#if run.applied}<span class="tag">applied</span>{/if}
          {#if run.schema !== 2}<span class="tag">older run</span>{/if}
          {#if h.aborted}<span class="tag">cancelled</span>{/if}
          <span class="spacer"></span>
          {#if onopen}
            <Button variant="quiet" size="small" aria-expanded={openId === run.id} onclick={() => toggleOpen(run.id)}>Details</Button>
          {/if}
          <Button variant="quiet" size="small" aria-pressed={run.pinned} onclick={() => rosterStore.setRunPinned(run.id, !run.pinned)}>{run.pinned ? 'Unpin' : 'Pin'}</Button>
          <Checkbox label="Compare" checked={picked.includes(run.id)} onchange={(on) => togglePick(run.id, on)} />
        </div>
        <div class="sub">
          <span>{run.presetName || 'Preset'}</span>
          <span>{run.target.label}</span>
          <span>{run.objective.label}</span>
          <span class="num">{fmtCount(h.n)} fights, {fmtCount(h.evaluated)} builds tried</span>
        </div>
        <p class="change num">{fmtScalar(h.unit, h.baseline)} to {fmtScalar(h.unit, h.best)}{#if gain(h)}, <b class:up={h.gainPct > 0}>{gain(h)}</b>{/if}</p>
        {#if h.text}<p class="text">{h.text}</p>{/if}

        {#if openId === run.id}
          <div class="body">
            <div class="edit">
              <label class="name">
                <span class="lbl">Name</span>
                <input type="text" value={run.name} aria-label="Run name" onchange={(e) => rosterStore.setRunName(run.id, e.currentTarget.value)} />
              </label>
              <Button variant="secondary" size="small" disabled={!!retiredGoalBlock(run)} reason={retiredGoalBlock(run)} onclick={() => onrerun(run)}>Run again with these settings</Button>
              <ConfirmButton size="small" label="Delete" onConfirm={() => rosterStore.deleteRun(run.id)} />
            </div>
            <Textarea label="Notes" rows={2} value={run.notes} oninput={(v) => rosterStore.setRunNotes(run.id, v)} />
            <StepList id="run-steps-{run.id}" title="Search steps" steps={searchStepRows(run.steps)} />
            {#if run.schema !== 2}
              <Banner variant="info" lead="Changes not measured one by one.">
                This run was saved before each change was measured on its own. Its numbers and likely ranges are as recorded.
              </Banner>
            {/if}
            {#if view}
              <OptimiserResults
                {view}
                presetName={run.presetName || 'the preset'}
                character={rosterStore.current}
                presetId={run.presetId ?? null}
                unmeasured={() => run.schema !== 2}
                onapply={onapply ? (row) => onapply(run, row) : null}
                applyBlocked={runApplyBlock(run, rosterStore.current)}
                missingWritesReason="This run was saved before it could be applied. Run it again with these settings."
              />
            {:else}
              <p class="hint">The details were removed to save space. The summary above is kept.</p>
            {/if}
          </div>
        {/if}
      </article>
    {:else}
      {#if runs.length}
        <EmptyState title="No runs match" text="No saved run fits these filters.">
          {#snippet action()}<Button variant="secondary" size="small" onclick={clearFilters}>Clear filters</Button>{/snippet}
        </EmptyState>
      {:else}
        <EmptyState title="No runs yet" text="Run the optimiser and the finished result is saved here." />
      {/if}
    {/each}
  </Panel>
</div>

<style>
  .history { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-4); }
  .top { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; justify-content: space-between; }
  .hint { margin: 0; max-width: 75ch; color: var(--text-muted); font-size: var(--fs-13); }
  .filters { display: flex; align-items: flex-end; gap: var(--sp-3); flex-wrap: wrap; }
  .search { display: grid; gap: 4px; flex: 1; min-width: 160px; }
  .search input {
    height: var(--control-h); padding: 0 var(--sp-3); background: var(--surface-1); color: var(--text-ink);
    border: 1px solid var(--line-control); border-radius: var(--r-1); font: inherit; font-size: var(--fs-14);
  }
  .run { border-top: 1px solid var(--line-hairline); padding-top: var(--sp-3); display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-2); }
  .head, .sub, .edit { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; }
  .spacer { flex: 1; }
  .open { background: none; border: 0; padding: 0; min-width: 0; cursor: pointer; color: var(--text-ink); font: inherit; font-size: var(--fs-14); font-weight: var(--fw-medium); text-align: left; overflow-wrap: anywhere; }
  @media (pointer: coarse), (max-width: 700px) { .open { min-height: var(--hit); } }
  .open:hover { color: var(--brass-200); }
  .meta, .sub { color: var(--text-muted); font-size: var(--fs-13); }
  .change { margin: 0; color: var(--text-soft); font-size: var(--fs-14); }
  .change b { font-size: var(--fs-20); font-weight: var(--fw-bold); color: var(--text-ink); }
  .change b.up { color: var(--verdict-up); }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  .text { margin: 0; color: var(--text-soft); font-size: var(--fs-13); }
  .tag { font-size: var(--fs-12); color: var(--text-soft); background: var(--surface-3); border-radius: var(--r-pill); padding: 1px var(--sp-2); }
  .tag.rift { color: var(--scope-oblivion); }
  .body { display: grid; gap: var(--sp-3); }
  .edit { align-items: flex-end; }
  .name { display: grid; gap: 4px; flex: 1; min-width: 160px; }
  .lbl { font-size: var(--fs-12); font-weight: var(--fw-medium); color: var(--text-muted); }
  .name input {
    height: var(--control-h); padding: 0 var(--sp-3); background: var(--surface-1); color: var(--text-ink);
    border: 1px solid var(--line-control); border-radius: var(--r-1); font: inherit; font-size: var(--fs-14);
  }
</style>
