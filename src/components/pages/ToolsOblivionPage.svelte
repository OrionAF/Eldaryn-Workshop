<script>
  /**
   * ToolsOblivionPage.svelte - T5 Oblivion Floors (ia.md §5.20): locked state with inline unlock, summary
   * strip, scan setup, and a per-floor table. The scan is a job (jobs.svelte.js) so it survives navigation;
   * the result is read from the job, never copied. Floor resolution is [SERVER]: every figure here is a
   * model estimate of the client's fight (plan Q1/#105).
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { computePresetStats } from '../../lib/build/stats.js';
  import { go } from '../../lib/router.svelte.js';
  import { startJob, cancelJob, resumeJob, isStale, jobSignature, jobsStore } from '../../lib/jobs.svelte.js';
  import {
    strainRows, WIN_THRESHOLD, FLOOR_EFFORT, floorScanRequest, floorScanInputs,
  } from '../../lib/features/oblivionDungeon.js';
  import { getOblivionSetup, setOblivionSetup } from '../../lib/oblivionSetup.svelte.js';
  import { floorScanSignature } from '../../lib/ui/jobSignatures.js';
  import { untrack } from 'svelte';
  import { formatFlat, formatRate } from '../../lib/format.js';
  import Num from '../ui/Num.svelte';
  import { oblivionFights } from '../../lib/calibration.js';
  import RunEstimate from '../ui/RunEstimate.svelte';
  import Panel from '../ui/Panel.svelte';
  import Banner from '../ui/Banner.svelte';
  import Button from '../ui/Button.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Stepper from '../ui/Stepper.svelte';
  import SegmentedControl from '../ui/SegmentedControl.svelte';

  let { setStatus = () => {} } = $props();

  const LAST_FLOOR = 60;
  const character = $derived(rosterStore.current);
  const unlocked = $derived(character?.oblivion?.unlocked === true);

  // The setup is kept per character for the session, so coming back finds it as it was.
  const keptNum = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
  function readKept(id) {
    const k = id ? getOblivionSetup(id) : null;
    const to = keptNum(k?.to, 1, LAST_FLOOR, 30);
    return {
      from: keptNum(k?.from, 1, to, 1),
      to,
      effort: k?.effort in FLOOR_EFFORT ? k.effort : 'standard',
      threshold: keptNum(k?.threshold, 50, 99, Math.round(WIN_THRESHOLD * 100)),
    };
  }
  const init = untrack(() => readKept(character?.id));
  let from = $state(init.from);
  let to = $state(init.to);
  let effort = $state(init.effort);
  let threshold = $state(init.threshold);
  let loadedId = untrack(() => character?.id);
  $effect(() => {
    // Read every field before any early return: Svelte re-tracks dependencies on each run.
    const snap = { from, to, threshold, effort };
    if (!character) return;
    if (character.id !== loadedId) {
      // Another character was picked while the page is open: load its kept setup, never overwrite it.
      loadedId = character.id;
      const k = untrack(() => readKept(character.id));
      to = k.to; from = k.from; effort = k.effort; threshold = k.threshold;
      return;
    }
    setOblivionSetup(character.id, snap);
  });

  const opts = $derived({ from, to, effort, threshold: threshold / 100 });
  const stats = $derived.by(() => {
    if (!character || !unlocked) return null;
    try {
      return computePresetStats(character, undefined, { realm: 'oblivion' }).effective;
    } catch {
      return null;
    }
  });
  const power = $derived(Math.round(Number(stats?.totalOblivionPower) || 0));
  const flatOrDash = (v) => (v == null ? '-' : formatFlat(v));
  const baseRows = $derived(strainRows(power, from, to));

  // The latest scan of this character; its result is read straight off the job.
  const job = $derived(
    character ? [...jobsStore.list].reverse().find((j) => j.tool === 'oblivion-floors' && j.context === character.id) : null,
  );
  const running = $derived(job?.status === 'running' || job?.status === 'queued');
  const stale = $derived(!!job && job.status !== 'running' && job.status !== 'queued' && isStale(job));
  const result = $derived(job?.result ?? null);
  const byFloor = $derived(Object.fromEntries((result?.rows ?? []).map((r) => [r.floor, r])));

  const frontier = $derived(!stale && result?.maxFloor ? result.maxFloor : null);
  function scanFrontier() {
    const f = frontier; // setting `from` makes the scan stale, which clears `frontier`
    from = Math.max(1, f - 2);
    to = Math.min(LAST_FLOOR, f + 8);
  }

  function scan() {
    if (!character || running) return;
    const o = opts;
    const id = character.id;
    startJob({
      tool: 'oblivion-floors',
      title: `Oblivion floors ${o.from}-${o.to}`,
      context: id,
      request: floorScanRequest(character, o),
      meta: { opts: { ...o } },
      signature: jobSignature({ characterKey: id, inputs: floorScanInputs(character, o) }),
      // The character's kept setup, not this page's state: the job outlives the page that started it.
      currentSignature: () => {
        const k = getOblivionSetup(id);
        const now = k ? { from: k.from, to: k.to, effort: k.effort, threshold: k.threshold / 100 } : o;
        return floorScanSignature(rosterStore.roster.characters.find((c) => c.id === id) ?? null, now);
      },
      openRoute: 'tools/oblivion',
      notice: 'Floor run started',
      summarize: (r) => [{ tone: r?.maxFloor ? 'up' : 'warn', text: r?.maxFloor ? `Floor ${r.maxFloor} (estimate)` : 'No floor reached' }],
    });
  }

  const pct = (p) => formatRate(p, 0);
  const secs = (ms) => (ms == null ? '-' : `${(ms / 1000).toFixed(1)}s`);
  const maxLabel = $derived(
    result?.maxFloor == null ? '-' : result.scanCapped ? `${result.maxFloor}+ (scan limit)` : String(result.maxFloor),
  );
</script>

{#if character}
  <section class="obl">
    <div class="layout">
    {#if !unlocked}
      <div class="locked">
        <Panel title="Oblivion hero" scope="oblivion">
          <EmptyState title="The Oblivion hero is locked" text="Unlock it to estimate how far this build climbs.">
            {#snippet action()}
              <Button variant="primary" onclick={() => rosterStore.setOblivionUnlocked(true)}>Unlock Oblivion</Button>
            {/snippet}
          </EmptyState>
        </Panel>
      </div>
    {:else}
      <div class="side">
      <Panel title="Summary" scope="oblivion">
        <div class="strip">
          <div><span class="cap-label">Oblivion Power</span><strong class="num" data-testid="power"><Num value={power} format={formatFlat} flash="verdict" /></strong></div>
          <div><span class="cap-label">Attack</span><strong class="num"><Num value={stats?.totalAttack} format={flatOrDash} flash="verdict" /></strong></div>
          <div><span class="cap-label">HP</span><strong class="num"><Num value={stats?.totalHp} format={flatOrDash} flash="verdict" /></strong></div>
          <div class="hero">
            <span class="cap-label">Highest floor won {threshold}%+ of the time</span>
            <strong class="num" data-testid="max-floor">{stale ? '-' : maxLabel}</strong>
          </div>
          <div><span class="cap-label">Oblivion Level</span>
            <span class="val"><strong class="num">{character.oblivion.level}</strong><a href="#character/overview">Edit</a></span></div>
        </div>
        <p class="caption">An estimate: the game server decides the real fight. Gear for this realm is on the <a href="#character/gear">Gear page, Oblivion tab</a>.</p>
      </Panel>

      <Panel title="Floor setup" scope="tool">
        <div class="setup field-row">
          <div class="field"><span class="micro-label" aria-hidden="true">From floor</span><Stepper label="From floor" bind:value={from} min={1} max={to} /></div>
          <div class="field"><span class="micro-label" aria-hidden="true">To floor</span><Stepper label="To floor" bind:value={to} min={from} max={LAST_FLOOR} /></div>
          <div class="field"><span class="micro-label" aria-hidden="true">Win chance needed %</span><Stepper label="Win chance needed %" bind:value={threshold} min={50} max={99} /></div>
          <div class="field">
            <span class="micro-label" aria-hidden="true">Effort</span>
            <SegmentedControl
              label="Effort" stack bind:value={effort}
              options={Object.entries(FLOOR_EFFORT).map(([value, n]) => ({ value, label: value[0].toUpperCase() + value.slice(1), sub: `${n} fights per floor` }))}
            />
          </div>
        </div>
        <RunEstimate bound="upper" fights={oblivionFights(to - from + 1, FLOOR_EFFORT[effort] ?? FLOOR_EFFORT.standard)} />
        <div class="actions">
          <Button variant="primary" disabled={running} loading={running} busyLabel="Running…" onclick={scan}>Simulate floors {from}-{to}</Button>
          {#if running}
            <Button variant="ghost" onclick={() => cancelJob(job.id)}>Cancel</Button>
            {#if job?.progress?.floor}<span class="num muted">floor {job.progress.floor}: {job.progress.done}/{job.progress.n}</span>{/if}
          {/if}
        </div>
        {#if frontier}
          <p class="caption">Highest floor won: {frontier}.
            <Button variant="ghost" size="small" onclick={scanFrontier}>Scan from here</Button></p>
        {/if}
        {#if job?.status === 'failed'}<Banner variant="error" lead="The floor run failed">{job.error}</Banner>{/if}
      </Panel>

      </div>

      <div class="main">
      {#if stale}
        <Banner variant="warn" lead="Out of date">Your build or setup changed since this run. Run it again.</Banner>
      {/if}
      {#if job?.status === 'cancelled'}
        <Banner variant="info" lead="Cancelled">
          Showing the floors finished so far.
          {#snippet action()}<Button variant="ghost" size="small" onclick={() => resumeJob(job.id)}>Resume</Button>{/snippet}
        </Banner>
      {/if}
      <Panel title="Floors" scope="oblivion" stale={stale}>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrollable region must be focusable) -->
        <div class="scroll" role="region" aria-label="Floors table" tabindex="0">
        <table class="floors" class:stale aria-label="Oblivion floors">
          <thead>
            <tr>
              <th>Floor</th><th class="r">Instability</th><th class="r">Net strain</th>
              <th class="r">Win %</th><th class="r">Likely range</th>
              <th class="r">Wins</th><th class="r">Deaths</th><th class="r">Ran out of time</th><th class="r">Fights</th><th class="r">Typical clear time</th>
            </tr>
          </thead>
          <tbody>
            {#each baseRows as row (row.floor)}
              {@const r = byFloor[row.floor]}
              <tr data-floor={row.floor} class:ok={r && r.verdict === 'pass'} class:frontier={row.floor === frontier}>
                <td class="num">{row.floor}{#if row.floor === frontier} <span class="tag">◀ highest floor won</span>{/if}</td>
                <td class="num r">{formatFlat(row.instability)}</td>
                <td class="num r">{formatFlat(row.strain)}</td>
                <td class="num r" data-cell="win">
                  {#if r}<span class="bar" style:width="{Math.round(r.p * 100)}%"></span>{pct(r.p)}{:else}-{/if}
                </td>
                <td class="num r muted">{r ? `${pct(r.pLo)} - ${pct(r.pHi)}` : '-'}</td>
                <td class="num r">{r ? r.wins : '-'}</td>
                <td class="num r">{r ? r.deaths : '-'}</td>
                <td class="num r">{r ? r.timeouts : '-'}</td>
                <td class="num r muted">{r ? r.n : '-'}</td>
                <td class="num r muted">{r ? secs(r.medianMs) : '-'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
        </div>
        <p class="caption">Likely range: where the real win rate probably lies, judged from the fights simulated. It is not a value from the game.</p>
      </Panel>
      {#if result?.assumptions?.length}
        <ul class="chips" aria-label="Assumptions">
          {#each result.assumptions as a (a.key)}<li class="chip-static" title={a.text}>{a.text}</li>{/each}
        </ul>
      {/if}
      </div>
    {/if}
    </div>
  </section>
{/if}

<style>
  .cap-label { font-size: var(--fs-13); font-weight: var(--fw-medium); color: var(--text-muted); }
  .obl { container-type: inline-size; }
  .layout, .side, .main { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gutter); align-items: start; min-width: 0; }
  .main { gap: var(--sp-4); }
  .locked { max-width: 32rem; }
  .locked :global(.empty) { padding-block: var(--sp-2) 0; }
  /* wide: the setup stands beside the floors it produces, so neither leaves half the page empty */
  @container (min-width: 1060px) {
    .layout:has(.side) { grid-template-columns: 20rem minmax(0, 1fr); }
  }
  /* above the table the setup has the width, so the three efforts stand side by side again */
  @container (min-width: 700px) and (max-width: 1059px) {
    .setup :global(.seg.stack) { grid-auto-flow: column; }
  }
  /* label over value, tops aligned (a figure with a link beside it no longer lifts its label) */
  .strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr)); gap: var(--sp-4); align-items: start; }
  .strip > div { display: flex; flex-direction: column; gap: var(--sp-1); min-width: 0; }
  .strip strong { font-size: var(--fs-16); font-weight: var(--fw-bold); }
  .strip .hero { grid-column: 1 / -1; order: -1; }
  .strip .hero strong { font-size: var(--fs-26); line-height: var(--lh-tight); }
  .val { display: flex; align-items: baseline; gap: var(--sp-2); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--sp-4); align-items: center; }
  .field { display: flex; flex-direction: column; gap: var(--field-gap); }
  .field .micro-label { line-height: var(--field-label-h); }
  .caption, .muted { color: var(--text-muted); font-size: var(--fs-13); max-width: 75ch; }
  .caption { margin: 0; }
  .chips { display: grid; gap: var(--sp-2); margin: 0; padding-left: var(--sp-5); max-width: 75ch; }
  .chip-static { font-size: var(--fs-13); color: var(--text-muted); }
  .scroll { overflow-x: auto; max-width: 100%; }
  .floors { width: 100%; border-collapse: collapse; font-size: var(--fs-14); }
  .floors th { text-align: left; font-size: var(--fs-12); font-weight: var(--fw-medium); color: var(--text-muted); padding: var(--sp-1) var(--sp-2); vertical-align: bottom; }
  .floors td { padding: var(--sp-1) var(--sp-2); border-top: 1px solid var(--line-hairline); position: relative; white-space: nowrap; }
  .floors .r { text-align: right; }
  .floors.stale { opacity: 0.45; filter: grayscale(1); }
  .bar { position: absolute; left: 0; bottom: 0; height: calc(var(--sp-1) * 0.5); background: var(--brass-500); }
  tr.frontier td { background: var(--brass-tint); border-top-color: var(--brass-500); }
  .tag { font-size: var(--fs-12); color: var(--brass-400); margin-left: var(--sp-2); white-space: nowrap; }
  tr.ok td:first-child { color: var(--brass-400); }
</style>
