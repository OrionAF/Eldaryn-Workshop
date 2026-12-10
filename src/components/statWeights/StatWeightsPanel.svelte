<script>
  /**
   * StatWeightsPanel.svelte - backlog §9, redone 2026-12-10: what full enchant-stone rolls of each stat are
   * worth to this preset on one goal, simulated (simulation.md §Stat weights). One forest table
   * (design-system §4.15): the interval mark is one roll, the cells beside it three and nine rolls, so a stat
   * that stops paying shows. A stat whose one-roll range spans 0 reads "No clear effect" and has no rank.
   * The goal is one of the character's Drop Check goals (ui/dropGoals.js), else the training dummy. The run
   * is a job (jobs.svelte.js); the result is read off the job, never copied.
   *
   * Props: character, preset, realm ('base' | 'oblivion').
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { startJob, cancelJob, resumeJob, isStale, jobSignature, jobsStore } from '../../lib/jobs.svelte.js';
  import { statWeightsRequest, statWeightsInputs, STAT_WEIGHT_PRECISION, DEFAULT_GOAL } from '../../lib/features/statWeights.js';
  import { activeDropProfile } from '../../lib/model/dropCheck.js';
  import { resolveDropGoals, goalsForRealm, goalJudgesPreset } from '../../lib/ui/dropGoals.js';
  import { otherCharacters } from '../../lib/ui/optimiserSetup.js';
  import { forestDomain } from '../../lib/ui/forestScale.js';
  import { fmtCount } from '../../lib/ui/statsFormat.js';
  import Panel from '../ui/Panel.svelte';
  import Banner from '../ui/Banner.svelte';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import ForestAxis from '../ui/ForestAxis.svelte';
  import CIForest from '../ui/CIForest.svelte';
  import { weightRows, scaleFormat, scaleAxis, rowSentence } from './statWeightsView.js';

  let { character, preset, realm = 'base' } = $props();

  let precision = $state('standard');
  let goalId = $state('');

  /** The goals this preset can be measured on: its Drop Check judges in this realm, then the training dummy. */
  const goals = $derived.by(() => {
    const others = otherCharacters(character, rosterStore.roster?.characters ?? []);
    const saved = goalsForRealm(resolveDropGoals(activeDropProfile(character).goals, character, others), realm)
      .filter((r) => r.role === 'judge' && goalJudgesPreset(r, preset.id))
      .map((r) => ({ id: r.goal.id, label: r.label, goal: { target: r.goal.target, objective: r.goal.objective }, partner: r.partner }));
    return realm === 'base' ? [...saved, { id: 'dummy', label: 'Training dummy: Damage per second', goal: DEFAULT_GOAL, partner: null }] : saved;
  });
  const goal = $derived(goals.find((g) => g.id === goalId) ?? goals[0] ?? null);

  const job = $derived(
    !goal ? null
      : [...jobsStore.list].reverse().find((j) => j.tool === 'stat-weights' && j.request?.characterId === character.id
        && j.request?.presetId === preset.id && j.request?.realm === realm && j.request?.goalId === goal.id) ?? null,
  );
  const running = $derived(job?.status === 'running' || job?.status === 'queued');
  const stale = $derived(!!job && !running && isStale(job));
  const result = $derived(job?.result?.stats ? job.result : null);
  const rows = $derived(weightRows(result));
  const domain = $derived(forestDomain(rows));
  const f = $derived(scaleFormat(result?.scale, result?.unit));
  const fights = $derived(STAT_WEIGHT_PRECISION[precision]);

  function signatureFor(ch, req) {
    return jobSignature({ characterKey: ch.id, presetId: req.presetId, inputs: statWeightsInputs(req) });
  }
  const requestFor = (ch, pId, g, p, r) => statWeightsRequest(ch, pId, { goal: g.goal, partner: g.partner, precision: p, realm: r });

  function run() {
    if (running || !goal) return;
    const g = goal;
    const request = { ...requestFor(character, preset.id, g, precision, realm), characterId: character.id, goalId: g.id, goalLabel: g.label, presetName: preset.name };
    const chId = character.id;
    const pId = preset.id;
    const p = precision;
    const r = realm;
    startJob({
      tool: 'stat-weights',
      title: 'Stat weights',
      context: `${preset.name} · ${g.label}`,
      request,
      signature: signatureFor(character, request),
      currentSignature: () => {
        const ch = rosterStore.current;
        return ch?.id === chId && ch.presets.some((x) => x.id === pId) ? signatureFor(ch, requestFor(ch, pId, g, p, r)) : '';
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
      Goals come from Drop Check. Flat Attack and Health are not measured: no stone rolls them.
    </p>
  </details>
  {#if !goal}
    <Banner variant="info" lead="No goal for this realm.">Add a Drop Check goal for the Oblivion realm to measure stat weights here.</Banner>
  {:else}
    <div class="setup">
      <div class="goal"><Select label="Goal" options={goals.map((g) => ({ value: g.id, label: g.label }))} value={goal.id} onchange={(v) => (goalId = v)} /></div>
      <SegmentedControl
        label="Effort" bind:value={precision}
        options={Object.entries(STAT_WEIGHT_PRECISION).map(([value, n]) => ({ value, label: value[0].toUpperCase() + value.slice(1), sub: `${fmtCount(n)} fights` }))}
      />
      <Button variant="primary" disabled={running} loading={running} busyLabel="Simulating…" onclick={run} data-testid="stat-weights-run">Simulate stat weights</Button>
      {#if running}
        <Button variant="ghost" onclick={() => cancelJob(job.id)}>Cancel</Button>
        {#if job?.progress?.total}<span class="num muted" data-testid="stat-weights-progress">{pctDone(job.progress)}% of {fmtCount(job.progress.total)} fights</span>{/if}
      {/if}
    </div>
    <p class="caption">{fmtCount(fights)} fights per stat and roll count{#if goal.goal.target.kind === 'pvp'}, against each opponent and seat{/if}.</p>
  {/if}

  {#if job?.status === 'failed'}<Banner variant="error" lead="Run failed">{job.error}</Banner>{/if}
  {#if stale}<Banner variant="warn" lead="Out of date">The preset or the goal changed since these weights were simulated. Run it again.</Banner>{/if}
  {#if job?.status === 'cancelled'}
    <Banner variant="info" lead="Cancelled">
      Showing the stats finished so far.
      {#snippet action()}<Button variant="ghost" size="small" onclick={() => resumeJob(job.id)}>Resume</Button>{/snippet}
    </Banner>
  {/if}

  {#if result?.base}
    <div class="chart" data-chart="weights">
      <h3 class="micro-label">Worth per stone roll</h3>
      <p class="caption" data-testid="chart-label">
        {result.label}. Simulated, not a game value; this preset scores <span class="num">{baseText(result)}</span>
        over <span class="num">{fmtCount(result.n)}</span> fights{#if result.lanes > 1}&nbsp;per matchup{/if}.
      </p>
      <div class="tbl" role="table" aria-label="Stat weights per stone roll, with likely ranges">
        <div class="trow thead" role="row">
          <span role="columnheader" class="cap-label">Stat · one roll</span>
          <div role="columnheader"><ForestAxis {domain} title={scaleAxis(result.scale)} format={(t) => String(Number(t.toFixed(3)))} /></div>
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
      The Enchant stones tab scores each owned stone from the latest result.
    </p>
    <details class="basis">
      <summary>How this works</summary>
      <p>The ranges are simultaneous 95% intervals over every stat and roll count (Bonferroni). A grey cell is a change the fights cannot tell from 0.</p>
    </details>
  {/if}
</Panel>

<style>
  .cap-label { font-size: var(--fs-11); font-weight: var(--fw-heavy); letter-spacing: var(--track-label); text-transform: uppercase; color: var(--text-soft); }
  .basis { font-size: var(--fs-12); color: var(--text-muted); }
  .basis summary { cursor: pointer; color: var(--brass-400); }
  .basis p { margin: var(--sp-2) 0 0; }
  .note, .caption { margin: 0; color: var(--text-muted); font-size: var(--fs-12); }
  .sub { font-size: var(--fs-12); color: var(--text-soft); }
  .setup { display: flex; flex-wrap: wrap; gap: var(--sp-4); align-items: flex-end; margin: var(--sp-3) 0; }
  .muted { color: var(--text-muted); font-size: var(--fs-12); }
  .chart { display: grid; gap: var(--sp-2); margin-top: var(--sp-4); min-width: 0; }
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
  .who { font-size: var(--fs-13); color: var(--text-ink); overflow-wrap: anywhere; }
  .unit { color: var(--text-soft); font-size: var(--fs-12); }
  .delta { display: grid; justify-items: end; font-size: var(--fs-12); }
  .delta .v { font-weight: var(--fw-bold); color: var(--text-ink); }
  .delta .v.up { color: var(--verdict-up); }
  .delta .v.down { color: var(--verdict-down); }
  .delta .ci { color: var(--text-soft); }
  .rank { font-size: var(--fs-12); }
  .goal { min-width: 16rem; }
  .more { text-align: right; font-size: var(--fs-12); color: var(--text-soft); }
  .more.up { color: var(--verdict-up); }
  .more.down { color: var(--verdict-down); }
  .flat { display: block; font-size: var(--fs-11); color: var(--status-warn); }
  @media (max-width: 700px) {
    .trow { grid-template-columns: minmax(0, 1fr); }
    .delta { justify-items: start; }
  }
</style>
