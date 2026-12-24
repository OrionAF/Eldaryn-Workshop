<script>
  /**
   * StatWeightsPanel.svelte - backlog §9, redone 2026-12-10: what full enchant-stone rolls of each stat are
   * worth to this preset on one goal, simulated (simulation.md §Stat weights). One forest table
   * (design-system §4.15): the interval mark is one roll, the cells beside it three and nine rolls, so a stat
   * that stops paying shows. A stat whose one-roll range spans 0 reads "No clear effect" and has no rank.
   * The Profile picker holds the character's Drop Check goal profiles and "Other fights" (the fights of saved
   * Optimiser results, the training dummy); the Goal picker one of its goals (ui/statWeightGoals.js). One goal
   * is one job, and "Simulate all goals" starts one per goal of the profile; the table shows the picked goal's.
   * The run
   * is a job (jobs.svelte.js); the result is read off the job, never copied.
   *
   * Props: character, preset, realm ('base' | 'oblivion').
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { startJob, cancelJob, resumeJob, isStale, jobsStore } from '../../lib/jobs.svelte.js';
  import { statWeightsRequest, STAT_WEIGHT_PRECISION, PVP_BUCKET, PVP_BUCKET_LABEL } from '../../lib/features/statWeights.js';
  import { statWeightGoals, statWeightProfiles, defaultStatWeightProfile } from '../../lib/ui/statWeightGoals.js';
  import { otherCharacters } from '../../lib/ui/optimiserSetup.js';
  import { statWeightsRequestSignature, statWeightsSignature } from '../../lib/ui/jobSignatures.js';
  import { forestDomain } from '../../lib/ui/forestScale.js';
  import { fmtCount } from '../../lib/ui/statsFormat.js';
  import Panel from '../ui/Panel.svelte';
  import Banner from '../ui/Banner.svelte';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import ForestAxis from '../ui/ForestAxis.svelte';
  import CIForest from '../ui/CIForest.svelte';
  import { weightRows, scaleFormat, scaleAxis, rowSentence, bucketSummary, viewLabel, viewBase } from './statWeightsView.js';

  let { character, preset, realm = 'base' } = $props();

  let precision = $state('standard');
  let goalId = $state('');
  let profileId = $state(null);
  let viewId = $state('');

  const scope = $derived({ characters: otherCharacters(character, rosterStore.roster?.characters ?? []), realm, presetId: preset.id });
  const profiles = $derived(statWeightProfiles(character));
  /** The picked profile while it still exists, else the one the panel opens on. */
  const profile = $derived(profiles.find((p) => p.id === profileId) ?? profiles.find((p) => p.id === defaultStatWeightProfile(character, scope)));
  /** The goals of the picked profile that run for this preset in this realm. */
  const goals = $derived(statWeightGoals(character, { ...scope, profileId: profile.id }));
  const SOURCE = { drop: '', pvp: 'Every saved opponent in both seats. The run sorts them by how close each fight is.', run: 'From a saved Optimiser result', default: '' };
  const goal = $derived(goals.find((g) => g.id === goalId) ?? goals[0] ?? null);

  const jobFor = (g) => [...jobsStore.list].reverse().find((j) => j.tool === 'stat-weights' && j.request?.characterId === character.id
    && j.request?.presetId === preset.id && j.request?.realm === realm && j.request?.goalId === g.id) ?? null;
  const isRunning = (j) => j?.status === 'running' || j?.status === 'queued';
  const job = $derived(goal ? jobFor(goal) : null);
  /** Goals of the profile with no run under way: what "Simulate all goals" starts. */
  const idle = $derived(goals.filter((g) => !isRunning(jobFor(g))));
  const running = $derived(job?.status === 'running' || job?.status === 'queued');
  const stale = $derived(!!job && !running && isStale(job));
  const result = $derived(job?.result?.stats ? job.result : null);
  /** A PVP result has one table per bucket and opponent; `shown` is the picked one (default: the result's own). */
  const views = $derived(result?.views ?? null);
  const shown = $derived(views ? views.find((v) => v.id === viewId) ?? views[0] ?? null : null);
  const buckets = $derived(views ? bucketSummary(result, PVP_BUCKET_LABEL) : []);
  const table = $derived(views ? shown : result);
  const rows = $derived(weightRows(table));
  const domain = $derived(forestDomain(rows));
  const f = $derived(scaleFormat(table?.scale, result?.unit));
  const fights = $derived(STAT_WEIGHT_PRECISION[precision]);

  function run(g = goal) {
    if (!g || isRunning(jobFor(g))) return;
    const request = { ...statWeightsRequest(character, preset.id, { goal: g.goal, partner: g.partner, precision, realm }), characterId: character.id, goalId: g.id, goalLabel: g.label, presetName: preset.name };
    const chId = character.id;
    // kept with the job: this component's picks are gone once the panel remounts or the app reloads
    const meta = { presetId: preset.id, realm, precision, profileId: profile.id, goal: { id: g.id, source: g.source, label: g.label } };
    startJob({
      tool: 'stat-weights',
      title: 'Stat weights',
      context: `${preset.name} · ${g.label}`,
      request,
      meta,
      signature: statWeightsRequestSignature(character.id, request),
      currentSignature: () => {
        const characters = rosterStore.roster?.characters ?? [];
        return statWeightsSignature(characters.find((c) => c.id === chId), meta, characters) ?? '';
      },
      openRoute: 'builds/sheet',
      notice: 'Stat weights started',
      summarize: (res) => {
        const top = res?.stats?.find((b) => b.rank === 1);
        return [{ tone: top ? 'up' : 'warn', text: top ? `Top stat per stone roll: ${top.label}` : 'No stat clearly helps at one roll' }];
      },
    });
  }

  const pctDone = (pr) => (pr?.total ? Math.round((pr.done / pr.total) * 100) : 0);
  const baseText = (r) => (r.scale === 'points' ? `${(r.base.est * 100).toFixed(1)}%` : `${fmtCount(Math.round(r.base.est))}${r.unit && r.unit !== 'p' ? ` ${r.unit}` : ''}`);
</script>

<Panel title="Stat weights" scope={realm === 'oblivion' ? 'oblivion' : 'preset'} {stale}>
  {#snippet meta()}
    <span class="sub">Simulated, this preset only</span>
  {/snippet}

  <p class="note">
    Shows what one more full enchant-stone roll of each stat is worth to this preset on the goal you pick, and what three and nine rolls are worth, so a stat that stops paying shows.
  </p>
  <details class="basis">
    <summary>How this works</summary>
    <p>
      Each stat gets one, three and nine full stone rolls added to the raw total, then the game's soft cap is applied. The change is measured in the goal's own fights, on the same random draws as the preset itself.
      Goals come from Drop Check's goal profiles and from the fights of your saved Optimiser results.
      {#if realm === 'oblivion'}
        The run also measures what an Ancient stone's rarity gives: base Attack, base Health and Oblivion Power. No stone rolls those, so they are not in the table; they count in each stone's worth on the Enchant stones tab.
      {:else}
        Flat Attack and Health are not measured: no stone rolls them.
      {/if}
    </p>
  </details>
  <div class="setup pickers">
    <div class="goal">
      <Select label="Goal profile" options={profiles.map((p) => ({ value: p.id, label: p.name }))} value={profile.id} onchange={(v) => { profileId = v; goalId = ''; }}
        hint="Drop Check's goal profiles, and the fights of your saved Optimiser results." />
    </div>
    {#if goal}
      <div class="goal"><Select label="Goal" options={goals.map((g) => ({ value: g.id, label: g.label }))} value={goal.id} onchange={(v) => (goalId = v)} hint={SOURCE[goal.source]} /></div>
    {/if}
  </div>
  {#if !goal}
    <Banner variant="info" lead="No goal here.">This profile has no goal that judges this preset in this realm. Pick another profile, or add a goal to it on Drop Check.</Banner>
  {:else}
    <div class="setup">
      <SegmentedControl
        label="Effort" bind:value={precision}
        options={Object.entries(STAT_WEIGHT_PRECISION).map(([value, n]) => ({ value, label: value[0].toUpperCase() + value.slice(1), sub: `${fmtCount(n)} fights` }))}
      />
      <Button disabled={running} loading={running} busyLabel="Simulating…" onclick={() => run()} data-testid="stat-weights-run">Simulate this goal</Button>
      {#if goals.length > 1}
        <Button variant="ghost" disabled={idle.length === 0} onclick={() => idle.forEach((g) => run(g))} data-testid="stat-weights-run-all">Simulate all {goals.length} goals</Button>
      {/if}
      {#if running}
        <Button variant="ghost" onclick={() => cancelJob(job.id)}>Cancel</Button>
        {#if job?.progress?.total}<span class="num muted" data-testid="stat-weights-progress">{pctDone(job.progress)}% of {fmtCount(job.progress.total)} fights</span>{/if}
      {/if}
    </div>
    <p class="caption">
      {fmtCount(fights)} fights per stat and roll count{#if goal.goal.target.kind === 'pvp'}, against each opponent and seat. Opponents you already beat {PVP_BUCKET.beaten * 100}% of the time are fought once and then skipped{/if}.
      {#if goals.length > 1}Each goal is its own run and its own table: pick a goal to see its result.{/if}
    </p>
  {/if}

  {#if job?.status === 'failed'}<Banner variant="error" lead="Run failed">{job.error}</Banner>{/if}
  {#if stale}<Banner variant="warn" lead="Out of date">The preset or the goal changed since these weights were simulated. Run it again.</Banner>{/if}
  {#if job?.status === 'cancelled'}
    <Banner variant="info" lead="Cancelled">
      Showing the stats finished so far.
      {#snippet action()}<Button variant="ghost" size="small" onclick={() => resumeJob(job.id)}>Resume</Button>{/snippet}
    </Banner>
  {/if}

  {#if views}
    <div class="buckets" data-testid="pvp-buckets">
      <h3 class="micro-label">Opponents by how close the fight is</h3>
      {#each buckets as b (b.id)}
        <p class="bucket" data-bucket={b.id}>
          <strong>{b.label} ({b.opponents.length}):</strong>
          {#each b.opponents as o, i (o.id)}{i ? ', ' : ''}{o.name} <span class="num">{o.text}</span>{/each}.
          <span class="muted">{b.note}</span>
        </p>
      {/each}
    </div>
    {#if !shown}
      <Banner variant="info" lead="Nothing to measure.">This preset already wins {PVP_BUCKET.beaten * 100}% or more against every opponent of the goal, so no stone roll has anything to win.</Banner>
    {:else if views.length > 1}
      <div class="setup"><div class="goal"><Select label="Show" options={views.map((v) => ({ value: v.id, label: viewLabel(v) }))} value={shown.id} onchange={(v) => (viewId = v)} /></div></div>
    {/if}
  {/if}
  {#if result?.base && table}
    <div class="chart" data-chart="weights">
      <h3 class="micro-label">Worth per stone roll</h3>
      <p class="caption" data-testid="chart-label">
        {#if shown}
          {result.label}, {shown.kind === 'bucket' ? `${shown.label.toLowerCase()} opponents` : `against ${shown.label}`}. Simulated, not a game value; this preset {viewBase(shown)},
          <span class="num">{fmtCount(result.n)}</span> per matchup.
        {:else}
          {result.label}. Simulated, not a game value; this preset scores <span class="num">{baseText(result)}</span>
          over <span class="num">{fmtCount(result.n)}</span> fights{#if result.lanes > 1}&nbsp;per matchup{/if}.
        {/if}
      </p>
      <div class="tbl" role="table" aria-label="Stat weights per stone roll, with likely ranges">
        <div class="trow thead" role="row">
          <span role="columnheader" class="cap-label">Stat · one roll</span>
          <div role="columnheader"><ForestAxis {domain} title={scaleAxis(table.scale, table.measure)} format={(t) => String(Number(t.toFixed(3)))} /></div>
          <span role="columnheader" class="cap-label right">One roll · likely range</span>
          {#each result.rolls.slice(1) as k (k)}<span role="columnheader" class="cap-label right">{k} rolls</span>{/each}
          <span role="columnheader" class="cap-label">Rank</span>
        </div>
        {#each rows as r (r.key)}
          <div class="trow" role="row" data-stat={r.key}>
            <span role="cell" class="who">
              {r.label} <span class="unit num">{r.unit}</span>
              {#if r.flattens}<span class="flat" title="By {r.flattens} rolls, each roll is worth under 60% of what the first clear one is." data-testid="flattens">Flattens by {r.flattens} rolls</span>{/if}
            </span>
            <div role="cell"><CIForest {domain} est={r.est} lo={r.lo} hi={r.hi} tone={r.tone} label={rowSentence(r, f)} /></div>
            <div role="cell" class="delta">
              <span class="v num {r.tone}">{f(r.est)}</span>
              <span class="ci num">[{f(r.lo)}, {f(r.hi)}]</span>
            </div>
            {#each r.more as m (m.rolls)}
              <span role="cell" class="more num {m.tone}" title={m.measurable ? `${m.rolls} rolls together` : `${m.rolls} rolls together: no clear effect`} data-rolls={m.rolls}>{f(m.est)}</span>
            {/each}
            <span role="cell" class="rank" data-testid="rank">
              {#if r.measurable}<span class="num">#{r.rank}</span>{:else}<span class="muted">No clear effect</span>{/if}
            </span>
          </div>
        {/each}
      </div>
    </div>
    <p class="caption">
      A stat whose likely range includes 0 has no clear effect at one roll at this effort and gets no rank; its three and nine roll cells may still show one.
      The Enchant stones tab scores each owned stone from the latest result{#if views}&nbsp;({views[0]?.kind === 'bucket' ? `its ${views[0].label.toLowerCase()} opponents` : 'this table'}){/if}.
    </p>
    <details class="basis">
      <summary>How this works</summary>
      <p>The ranges are simultaneous 95% intervals over every stat and roll count (Bonferroni). A grey cell is a change the fights cannot tell from 0.</p>
    </details>
  {/if}
</Panel>

<style>
  .buckets { display: flex; flex-direction: column; gap: var(--sp-1); margin-top: var(--sp-3); }
  .bucket { margin: 0; font-size: var(--fs-14); }
  .cap-label { font-size: var(--fs-12); font-weight: var(--fw-medium); color: var(--text-muted); }
  .basis { font-size: var(--fs-13); color: var(--text-muted); max-width: 75ch; }
  .basis summary { cursor: pointer; color: var(--brass-400); }
  .basis p { margin: var(--sp-2) 0 0; }
  .note, .caption { margin: 0; max-width: 75ch; color: var(--text-muted); font-size: var(--fs-13); }
  .sub { font-size: var(--fs-12); color: var(--text-soft); }
  .setup { display: flex; flex-wrap: wrap; gap: var(--sp-4); align-items: center; }
  .pickers { align-items: flex-start; }
  .muted { color: var(--text-muted); font-size: var(--fs-12); }
  .chart { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-2); min-width: 0; }
  .chart h3 { margin: 0; }
  .tbl { display: grid; min-width: 0; }
  .trow {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1.8fr) minmax(0, 1.2fr) minmax(0, 0.6fr) minmax(0, 0.6fr) minmax(0, 0.8fr);
    gap: var(--sp-3);
    align-items: center;
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--line-hairline);
    min-width: 0;
  }
  .trow.thead { align-items: end; border-bottom-color: var(--line-rule); }
  .right { text-align: right; }
  .who { font-size: var(--fs-14); color: var(--text-ink); overflow-wrap: anywhere; }
  .unit { color: var(--text-soft); font-size: var(--fs-12); }
  .delta { display: grid; justify-items: end; font-size: var(--fs-12); }
  .delta .v { font-size: var(--fs-14); }
  .delta .v { font-weight: var(--fw-bold); color: var(--text-ink); }
  .delta .v.up { color: var(--verdict-up); }
  .delta .v.down { color: var(--verdict-down); }
  .delta .ci { color: var(--text-soft); }
  .rank { font-size: var(--fs-13); }
  .goal { min-width: 16rem; }
  .more { text-align: right; font-size: var(--fs-14); color: var(--text-soft); }
  .more.up { color: var(--verdict-up); }
  .more.down { color: var(--verdict-down); }
  .flat { display: block; font-size: var(--fs-11); color: var(--status-warn); }
  /* a phone: name and rank, the range bar, then one roll, three and nine side by side */
  @media (max-width: 700px) {
    .trow { grid-template-columns: repeat(3, minmax(0, 1fr)); row-gap: var(--sp-1); }
    .trow > :nth-child(1) { grid-column: 1 / 3; }
    .trow > :nth-child(2) { grid-column: 1 / -1; }
    .rank { grid-column: 3; grid-row: 1; text-align: right; }
    .delta { justify-items: start; align-self: start; }
    .more { align-self: start; }
    .more::before { content: attr(data-rolls) ' rolls'; display: block; color: var(--text-muted); font-size: var(--fs-12); }
    .thead > :nth-child(n + 3) { display: none; }
    .thead > :nth-child(1) { grid-column: 1 / -1; }
  }
</style>
