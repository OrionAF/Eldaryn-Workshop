<script>
  /**
   * ToolsDuelPage.svelte - T3 Duel (ia.md §3.4, §5.19): one of my presets against a saved opponent,
   * from either seat or both, as a session job. Reports the win rate with its Wilson interval,
   * a verdict with the N that would resolve it, "Run more", the fighters as the resolver reads them
   * and one sample duel. The Verify tab checks an exported fight log. Reads the character; writes
   * nothing. The result lives in the job store, so it survives navigation (plan U3).
   * My fighter wears the gear of the realm the character is in (Game/pve-content.md §9); a run keeps the realm it
   * was made in (`meta.realm`), and the page says so when that is not the current one.
   * "All opponents" queues one duel job per saved opponent (same N and seed) and lists them in a table.
   * "Fortress boss" fights the clan-war boss instead (simulation.md §Fortress boss): a few thousand 60 s fights,
   * reported as the average raw damage and the damage credited to the clan. Stars, the shield and defender
   * kills only scale the credit, so the result follows those fields without a new run.
   */
  import { untrack } from 'svelte';
  import { revealTop } from '../../lib/motion.js';
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { prefs } from '../../lib/prefs.svelte.js';
  import { importFlow, takeHandoff } from '../../lib/importFlow.svelte.js';
  import { getDuelSetup, setDuelSetup } from '../../lib/duelSetup.svelte.js';
  import { noteOpponentViewed } from '../../lib/ui/lastOpponent.js';
  import { go } from '../../lib/router.svelte.js';
  import { formatHash } from '../../lib/routes.js';
  import { startJob, cancelJob, resumeJob, isStale, jobsStore } from '../../lib/jobs.svelte.js';
  import { runOptimizerTask } from '../../lib/optimizerClient.js';
  import { duelSignature, fortressDuelSignature } from '../../lib/ui/jobSignatures.js';
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import {
    presetDuelFighter,
    opponentFighter,
    missingStats,
    arrange,
    seatsFromResult,
    winRateVerdict,
    simulatedColumns,
    defaultedLabels,
    requiredStatsText,
    rosterRows,
  } from '../../lib/features/duel.js';
  import { defaultBossSpec, resolveBoss, bossDamage, fortressColumns, bossOutcomeText } from '../../lib/features/fortressDuel.js';
  import { fmtCount } from '../../lib/ui/statsFormat.js';
  import { formatFlat } from '../../lib/format.js';
  import { orderStats, orderedStatLabel } from '../../lib/ui/statOrder.js';
  import { duelVerdictText, duelHeadline, duelJobChips, bossJobChips } from '../../lib/ui/duelFormat.js';
  import Panel from '../ui/Panel.svelte';
  import Tabs from '../ui/Tabs.svelte';
  import Select from '../ui/Select.svelte';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import Button from '../ui/Button.svelte';
  import Banner from '../ui/Banner.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import RunProgress from '../ui/RunProgress.svelte';
  import RunPulse from '../ui/RunPulse.svelte';
  import GearRealm from '../optimiser/GearRealm.svelte';
  import FortressBossFields, { fortressGroupLabel } from '../tools/FortressBossFields.svelte';
  import WinRateTable from '../duel/WinRateTable.svelte';
  import FightersTable from '../duel/FightersTable.svelte';
  import SampleDuel from '../duel/SampleDuel.svelte';
  import VerifyFightLog from '../duel/VerifyFightLog.svelte';
  import RosterTable from '../duel/RosterTable.svelte';
  import { duelFights } from '../../lib/calibration.js';
  import RunEstimate from '../ui/RunEstimate.svelte';

  // eslint-disable-next-line no-unused-vars
  let { setStatus = () => {}, onNavigate = () => {}, tab = null } = $props();

  /** Duels per seat. Effort sets precision only (plan Q4); the number is always on the button. */
  const EFFORT = { quick: 200, standard: 800, thorough: 3200 };
  const RUN_MORE_FACTOR = 4;
  const MAX_N = 25600;
  const SEED = 1;
  /** The Opponent select's "All opponents" value: one job per saved opponent. */
  const ALL = '__all__';
  /** The Opponent select's "Fortress boss" value. */
  const BOSS = '__fortress_boss__';
  /** Fights against the boss: an average needs more fights than a win rate, and a boss fight is cheap. */
  const BOSS_EFFORT = { quick: 1000, standard: 3000, thorough: 10000 };
  const BOSS_MAX_N = 40000;

  const character = $derived(rosterStore.current);
  const readOnly = (id) => [{ value: id, label: id }];

  /** What the page shows for a character: its kept setup, its latest run and its latest All opponents run. */
  function loadFor(c) {
    const kept = getDuelSetup(c.id);
    const own = jobsStore.list.filter((j) => j.tool === 'duel' && j.request?.meta?.characterId === c.id);
    // With no kept setup, a boss run shown on arrival (after a reload) brings its boss into the setup.
    const lastBoss = kept ? null : own.at(-1)?.request.meta.boss ?? null;
    // The latest All opponents run: {id, myName, skipped: [{id, name, reason}]}, found again from its jobs.
    const m = own.filter((j) => j.request.meta.roster).at(-1)?.request.meta;
    return {
      presetPick: kept?.presetPick ?? null,
      opponentPick: kept?.opponentPick ?? (lastBoss ? BOSS : null),
      boss: kept?.boss ?? lastBoss ?? defaultBossSpec(c),
      seat: kept?.seat ?? 'both',
      effort: kept?.effort ?? prefs.defaultEffort,
      jobId: own.at(-1)?.id ?? null,
      rosterState: m ? { characterId: m.characterId, id: m.roster, myName: m.myName, skipped: m.rosterSkipped ?? [] } : null,
    };
  }

  let tabId = $state('duel'); // follows the route's tab segment (effect below)
  let loadedId = untrack(() => character.id);
  const init = untrack(() => loadFor(character));
  let presetPick = $state(init.presetPick);
  let opponentPick = $state(init.opponentPick);
  let boss = $state(init.boss);
  let seat = $state(init.seat);
  let effort = $state(init.effort);
  let logHandoff = $state(null); // {text, n}: a fight log from the import dialog, for the Verify tab
  let handoffCount = 0;
  // The setup is kept for the session, so leaving the page and coming back finds it as it was.
  // `loadedId`, not the current character: the values on screen are still the old one's until the effect below.
  $effect(() => {
    setDuelSetup(loadedId, { presetPick, opponentPick, seat, effort, boss: $state.snapshot(boss) });
  });
  let jobId = $state(init.jobId);
  let rosterState = $state(init.rosterState);
  // A roster result belongs to the character it was run for; another character never shows it.
  const roster = $derived(rosterState && rosterState.characterId === character.id ? rosterState : null);
  let rosterSeq = 0;
  let reroll = $state(null); // {jobId, trace, traceResult}
  let rerolling = $state(false);
  // Another character was picked while the page is open: show its own setup and results.
  $effect.pre(() => {
    if (character.id === loadedId) return;
    loadedId = character.id;
    untrack(() => {
      const next = loadFor(character);
      ({ presetPick, opponentPick, boss, seat, effort, jobId, rosterState } = next);
      reroll = null;
    });
  });

  const preset = $derived(character.presets.find((p) => p.id === presetPick) ?? character.presets.find((p) => p.id === character.activePresetId) ?? character.presets[0]);
  // the boss needs no saved opponent, so it is also what the page offers while there is none
  const bossMode = $derived(opponentPick === BOSS || character.opponents.length === 0);
  const bossInfo = $derived(resolveBoss($state.snapshot(boss), character));
  const allMode = $derived(!bossMode && opponentPick === ALL && character.opponents.length > 1);
  const opponent = $derived(bossMode ? null : character.opponents.find((o) => o.id === opponentPick) ?? character.opponents[0] ?? null);
  const realm = $derived(activeRealmOf(character));
  const mine = $derived(presetDuelFighter(character, preset.id, { realm }));
  const theirs = $derived(opponent ? opponentFighter(opponent) : null);

  /** One warning per fighter, naming every stat it lacks (not one banner per missing stat). */
  const blockerFor = (fighter, name, fix, to) => {
    const missing = missingStats(fighter);
    return missing.length ? [{ text: `${name} has no ${missing.join(', ')}.`, fix, to }] : [];
  };
  const blockers = $derived([
    ...blockerFor(mine, preset.name, 'Open Stat Sheet', '#/builds/sheet'),
    ...(theirs && !allMode ? blockerFor(theirs, opponent.name, 'Open Opponents', '#/tools/opponents') : []),
  ]);
  const blankRows = $derived(!allMode && theirs?.defaulted?.length ? defaultedLabels(theirs.defaulted) : []);
  // All opponents: an opponent whose sheet lacks a required stat is skipped and listed with the reason.
  const rosterPlan = $derived(
    allMode
      ? character.opponents.map((o) => {
          const fighter = opponentFighter(o);
          const missing = missingStats(fighter);
          return { o, fighter, reason: missing.length ? `${o.name} has no ${missing.join(', ')}.` : null };
        })
      : [],
  );
  const runnable = $derived(rosterPlan.filter((x) => !x.reason));
  const perSeat = $derived((bossMode ? BOSS_EFFORT : EFFORT)[effort]);
  const total = $derived(bossMode ? perSeat : perSeat * (seat === 'both' ? 2 : 1) * (allMode ? runnable.length : 1));

  // ---- the job ---------------------------------------------------------------------------------

  function launch(request, meta) {
    // what a run depends on: the two fighters as the engine will read them, the seat and N
    const sig = () => (meta.boss
      ? fortressDuelSignature(rosterStore.current, meta.presetId, meta.boss.group, meta.n, meta.realm)
      : duelSignature(rosterStore.current, meta.presetId, meta.opponentId, meta.seat, meta.n, meta.realm));
    const gear = meta.realm === 'oblivion' ? ' · Oblivion gear' : '';
    return startJob({
      tool: 'duel',
      title: `${meta.myName} vs ${meta.theirName}`,
      context: meta.boss
        ? `Fortress boss · ${fmtCount(meta.n)} fights${gear}`
        : `${meta.seat === 'both' ? 'both seats' : `${meta.seat} seat`} · ${fmtCount(meta.n)} fights${meta.seat === 'both' ? ' each' : ''}${gear}`,
      request: { ...request, meta },
      signature: sig(),
      currentSignature: sig,
      openRoute: formatHash('tools/duel'),
      summarize: (r) => (meta.boss ? bossJobChips(r, resolveBoss(meta.boss).fortress) : duelJobChips(r, meta.seat)),
    });
  }

  /** One duel job: my preset against one opponent, in the chosen seat(s), with the effort's N. */
  function launchAgainst(o, fighter, extraMeta = {}) {
    const n = perSeat;
    const pair = arrange(mine, fighter, seat === 'defender' ? 'defender' : 'attacker');
    const labels = seat === 'both' ? ['I attack', 'I defend'] : [seat === 'attacker' ? 'I attack' : 'I defend'];
    return launch(
      { mode: 'duel', ...pair, n, seed: SEED, trace: true, both: seat === 'both', phaseLabels: labels },
      { seat, n, seed: SEED, characterId: character.id, presetId: preset.id, realm, opponentId: o.id, myName: preset.name, theirName: o.name, ...extraMeta },
    );
  }

  /** One Fortress boss job: my preset attacks the boss of the chosen fortress, with the effort's N. */
  function runBoss() {
    if (blockers.length || !bossInfo.spec) return;
    const n = perSeat;
    jobId = launch(
      { mode: 'fortressDuel', fighter: mine, group: bossInfo.group, n, seed: SEED, trace: true },
      { seat: 'attacker', n, seed: SEED, characterId: character.id, presetId: preset.id, realm, boss: bossInfo.spec, myName: preset.name, theirName: bossInfo.name },
    );
  }

  let output = $state(); // the results column

  function run() {
    revealTop(output);
    if (bossMode) return runBoss();
    if (allMode) return runAll();
    if (blockers.length || !opponent) return;
    jobId = launchAgainst(opponent, theirs);
  }

  function runAll() {
    if (blockers.length || !runnable.length) return;
    const id = `roster-${Date.now()}-${++rosterSeq}`;
    const skipped = rosterPlan.filter((x) => x.reason).map((x) => ({ id: x.o.id, name: x.o.name, reason: x.reason }));
    for (const x of runnable) launchAgainst(x.o, x.fighter, { roster: id, rosterSkipped: skipped });
    rosterState = { characterId: character.id, id, myName: preset.name, skipped };
  }

  const rosterJobs = $derived(roster ? jobsStore.list.filter((j) => j.tool === 'duel' && j.request?.meta?.roster === roster.id) : []);
  const rosterBusy = $derived(rosterJobs.some((j) => j.status === 'queued' || j.status === 'running'));
  const rosterRealm = $derived(rosterJobs[0]?.request.meta.realm ?? 'base');
  const rosterDone = $derived(rosterJobs.filter((j) => j.status === 'finished').length);
  const rosterTableRows = $derived.by(() => {
    if (!roster) return [];
    const entries = rosterJobs.map((j) => {
      const m = j.request.meta;
      const s = j.result ? seatsFromResult(j.result, m.seat) : null;
      const unfinished = !!s && m.seat === 'both' && !(s.attack && s.defend);
      return { id: m.opponentId, jobId: j.id, name: m.theirName, status: j.status, summary: unfinished ? null : s?.total ?? null, stale: isStale(j) };
    });
    return rosterRows([...entries, ...roster.skipped.map((x) => ({ ...x, status: 'skipped' }))]);
  });

  function cancelRoster() {
    for (const j of rosterJobs) if (j.status === 'queued' || j.status === 'running') cancelJob(j.id);
  }

  function pickOpponent(id) {
    opponentPick = id;
    if (id !== ALL && id !== BOSS) noteOpponentViewed(character.id, id);
  }

  /** A row of the All opponents table opens that opponent's duel on its own. */
  function pickFromRoster(id) {
    const row = rosterTableRows.find((r) => r.id === id);
    pickOpponent(id);
    if (row?.jobId) jobId = row.jobId;
  }

  const job = $derived(jobsStore.list.find((j) => j.id === jobId) ?? null);
  const meta = $derived(job?.request?.meta ?? null);
  const busy = $derived(job?.status === 'queued' || job?.status === 'running');
  const stale = $derived(job ? isStale(job) : false);
  const otherGear = $derived(!!meta && (meta.realm ?? 'base') !== realm); // the shown run used the other realm's gear
  const bossJob = $derived(!!meta?.boss);
  // The credit follows the setup's fields while it names the run's fortress (they only scale the result);
  // otherwise it is the run's own.
  const followsSetup = $derived(bossJob && bossMode && !!bossInfo.spec && bossInfo.group === meta.boss.group);
  const creditBoss = $derived(bossJob ? (followsSetup ? bossInfo : resolveBoss(meta.boss)) : null);
  const damage = $derived(bossJob && job?.result?.n > 0 ? bossDamage(job.result, creditBoss.fortress) : null);
  const seats = $derived(job?.result && meta && !bossJob ? seatsFromResult(job.result, meta.seat) : null);
  // A Both-seats run stopped before both seats had samples says so instead of judging from one seat.
  const partial = $derived(!!seats && meta?.seat === 'both' && !(seats.attack && seats.defend));
  const verdict = $derived(partial ? null : winRateVerdict(seats?.total));
  const tableRows = $derived.by(() => {
    if (!seats?.total) return [];
    const rows = [];
    if (meta.seat === 'both') {
      if (!partial) rows.push({ id: 'total', label: 'Both seats', summary: seats.total });
      if (seats.attack) rows.push({ id: 'attack', label: 'I attack', summary: seats.attack });
      if (seats.defend) rows.push({ id: 'defend', label: 'I defend', summary: seats.defend });
    } else {
      rows.push({ id: 'total', label: meta.seat === 'attacker' ? 'I attack' : 'I defend', summary: seats.total });
    }
    return rows;
  });
  const segments = $derived(
    (job?.progress?.phases ?? []).map((p) => ({
      id: p.id,
      label: p.label,
      state: job.status === 'cancelled' && p.state === 'current' ? 'cancelled' : p.state === 'current' ? 'active' : p.state,
      done: p.done,
      total: p.total,
    })),
  );
  const maxN = $derived(bossJob ? BOSS_MAX_N : MAX_N);
  const nextN = $derived(meta ? Math.min(maxN, meta.n * RUN_MORE_FACTOR) : 0);
  const canMore = $derived(!!meta && !busy && meta.n < maxN && job?.status === 'finished');

  function runMore() {
    if (!canMore || stale) return;
    // A longer run of one opponent stands alone: it does not join the All opponents table.
    const { roster: _r, rosterSkipped: _s, ...rest } = meta; // eslint-disable-line no-unused-vars
    const next = { ...rest, n: nextN };
    jobId = launch({ ...job.request, n: nextN, meta: next }, next);
  }

  // ---- the sample duel --------------------------------------------------------------------------

  const sample = $derived(reroll?.jobId === jobId ? reroll : job?.result?.trace ? job.result : null);
  const mineSide = $derived(meta?.seat === 'defender' ? 'defender' : 'attacker');
  const sampleNames = $derived(
    mineSide === 'attacker'
      ? { attacker: meta?.myName, defender: meta?.theirName }
      : { attacker: meta?.theirName, defender: meta?.myName },
  );

  async function rerollSample() {
    if (!job || rerolling) return;
    rerolling = true;
    const forJob = job.id;
    try {
      const { attacker, defender, fighter, group } = job.request;
      const fight = job.request.mode === 'fortressDuel' ? { mode: 'fortressDuel', fighter, group } : { mode: 'duel', attacker, defender };
      const r = await runOptimizerTask({ ...fight, n: 0, seed: SEED, trace: true, traceSeed: Math.floor(Math.random() * 1e9) }).promise;
      if (jobId === forJob) reroll = { jobId: forJob, trace: r.trace, traceResult: r.traceResult };
    } catch (e) {
      setStatus(`Could not show another sample: ${e.message}`);
    } finally {
      rerolling = false;
    }
  }

  // ---- tabs and display -------------------------------------------------------------------------

  // The Verify tab needs game-data import (Settings > Advanced); a log already handed over keeps it.
  const verifyShown = $derived(prefs.showImport || !!logHandoff);
  const TABS = $derived([
    { id: 'duel', label: 'Duel' },
    ...(verifyShown ? [{ id: 'verify', label: 'Verify a fight log' }] : []),
  ]);
  const onTab = (id) => go(formatHash('tools/duel', id === 'verify' ? 'verify' : null), { replace: true });
  $effect(() => {
    tabId = tab === 'verify' && verifyShown ? 'verify' : 'duel';
  });

  // A fight log handed over by the import dialog: on mount and whenever another one arrives, take it,
  // show the Verify tab and let it check the log.
  $effect(() => {
    importFlow.handoffSeq;
    untrack(() => {
      const text = takeHandoff('fightLog');
      if (text == null) return;
      logHandoff = { text, n: ++handoffCount };
      tabId = 'verify';
      go(formatHash('tools/duel', 'verify'), { replace: true });
    });
  });

  const columns = $derived.by(() => {
    if (allMode || blockers.length) return [];
    const rows = bossMode ? (bossInfo.spec ? fortressColumns(mine, bossInfo.group) : []) : opponent ? simulatedColumns(mine, theirs) : [];
    return orderStats(rows, character.class, (row) => row.key).map((row) => ({ ...row, label: orderedStatLabel(row.key, row.label, character.class) }));
  });
  const theirLabel = $derived(bossMode ? bossInfo.name ?? 'Fortress boss' : opponent?.name ?? '');
  const verifyFighters = $derived(
    opponent && !allMode && !blockers.length
      ? { ...arrange(mine, theirs, 'attacker'), label: `${preset.name} vs ${opponent.name}` }
      : null,
  );
  const presetOptions = $derived(character.presets.map((p) => ({ value: p.id, label: p.name })));
  const opponentOptions = $derived([
    ...(character.opponents.length > 1 ? [{ value: ALL, label: 'All opponents' }] : []),
    ...character.opponents.map((o) => ({ value: o.id, label: o.name })),
    { value: BOSS, label: 'Fortress boss' },
  ]);
  const runReason = $derived(
    bossMode ? (blockers.length ? blockers[0].text : bossInfo.error)
    : !opponent ? 'Add an opponent first.' : blockers.length ? blockers[0].text : allMode && !runnable.length ? 'No opponent has the stats a duel needs.' : '',
  );
  const seatOptions = [
    { value: 'attacker', label: 'Attacker' },
    { value: 'defender', label: 'Defender' },
    { value: 'both', label: 'Both' },
  ];
  const effortOptions = $derived(
    [['quick', 'Quick'], ['standard', 'Standard'], ['thorough', 'Thorough']]
      .map(([value, label]) => ({ value, label, sub: `${fmtCount((bossMode ? BOSS_EFFORT : EFFORT)[value])} fights` })),
  );
  const mult = (x) => `x ${x.toFixed(2)}`;
  const range = (a, b) => `${formatFlat(a)} to ${formatFlat(b)}`;
</script>

{#snippet otherRealm(ran)}
  <div data-testid="other-realm">
    {#if ran === 'oblivion'}
      <Banner variant="warn" lead="Fought with your Oblivion gear.">You are in the base realm now. Run again to fight with your base gear.</Banner>
    {:else}
      <Banner variant="warn" lead="Fought with your base gear.">You are in the Oblivion realm now. Run again to fight with your Oblivion gear, or switch back to the base realm.</Banner>
    {/if}
  </div>
{/snippet}

{#snippet progress()}
  {#if segments.length}
    <div data-testid="duel-progress"><RunProgress {segments} /></div>
  {/if}
{/snippet}

<div class="page-tabs" hidden={TABS.length < 2}>
  <Tabs items={TABS} bind:value={tabId} label="Duel sections" idPrefix="duel" hideSingle onchange={onTab} />
</div>

{#if tabId === 'verify' && verifyShown}
  <div role="tabpanel" id="duel-panel-verify">
    <VerifyFightLog fighters={verifyFighters} handoff={logHandoff} pickOne={allMode} {character} duel={{ presetId: preset.id, opponent: allMode ? null : opponent }} />
  </div>
{:else}
  <div role="tabpanel" id="duel-panel-duel" class="panes">
    <div data-testid="duel-setup">
      <Panel title="Setup" level="primary" scope="tool">
        <div class="group">
        <h3>Fighters</h3>
        <Select label="My preset" options={presetOptions} value={preset.id} onchange={(v) => (presetPick = v)} />
        <GearRealm {character} {preset} {realm} verb="Fights with" />
        <Select
          label="Opponent"
          options={opponentOptions}
          value={bossMode ? BOSS : allMode ? ALL : opponent.id}
          onchange={pickOpponent}
          hint={bossMode ? 'The clan-war boss. You attack it for 60 seconds.' : allMode ? 'Runs one duel per opponent, with the same fights and seed.' : 'Edit opponents on the Opponents page.'}
        />
        {#if bossMode}
          <div class="field" data-testid="duel-boss">
            <FortressBossFields bind:target={boss} fortress={bossInfo.fortress ?? null} note="Stars, the shield and defender kills change the credited damage only, not the fight." />
            {#if bossInfo.error}<p class="hint warn" role="alert" data-testid="boss-error">{bossInfo.error}</p>{/if}
          </div>
          {#if !character.opponents.length}
            <p class="hint" data-testid="no-opponents">
              No saved opponents yet. A duel against a player needs an opponent's stat sheet.
              <Button variant="ghost" size="small" onclick={() => go('#/tools/opponents')}>Open Opponents</Button>
            </p>
          {/if}
        {/if}
        </div>
        <div class="group">
        <h3>Run options</h3>
        {#if !bossMode}
          <div class="field">
            <span class="lbl">Seat</span>
            <SegmentedControl label="Seat" options={seatOptions} bind:value={seat} />
            <span class="hint" data-testid="seat">
              {seat === 'both' ? 'You attack, then defend. Ties go to the defender, so the seat matters.' : `You are the ${seat}. Ties go to the defender.`}
            </span>
          </div>
        {/if}
        <div class="field">
          <span class="lbl">Effort</span>
          <SegmentedControl label="Effort" stack options={effortOptions} bind:value={effort} />
          <RunEstimate fights={duelFights(perSeat, bossMode ? 1 : (seat === 'both' ? 2 : 1) * (allMode ? runnable.length : 1))} />
          {#if bossMode}
            <span class="hint">Fights against the boss. More fights narrow the likely range of the average. Seed <span class="num">{SEED}</span>: the same seed gives the same result.</span>
          {:else}
            <span class="hint">Fights per seat. More effort spots smaller differences and takes longer. Seed <span class="num">{SEED}</span>: the same seed gives the same result.</span>
          {/if}
        </div>
        </div>
        {#each blockers as b (b.text)}
          <Banner variant="warn">
            {b.text} {requiredStatsText()}.
            {#snippet action()}<Button variant="ghost" size="small" onclick={() => go(b.to)}>{b.fix}</Button>{/snippet}
          </Banner>
        {/each}
        {#if !blockers.length && blankRows.length}
          <Banner variant="info" lead="Blank rows use neutral values.">
            {opponent.name}'s sheet leaves {blankRows.join(', ')} blank, so the duel counts them as 0 (Crit Damage as 150%).
          </Banner>
        {/if}
        {#snippet footer()}
          {#if allMode && rosterBusy}
            <Button variant="danger" size="block" onclick={cancelRoster}>Cancel all</Button>
          {:else if !allMode && busy}
            <Button variant="danger" size="block" onclick={() => cancelJob(job.id)}>Cancel</Button>
          {:else}
            <Button
              variant="primary"
              size="block"
              disabled={!!runReason}
              reason={runReason}
              onclick={run}>Run {fmtCount(total)} {bossMode ? 'fights' : 'duels'}</Button
            >
          {/if}
        {/snippet}
      </Panel>
    </div>

    <div class="stack output" data-testid="duel-output" bind:this={output}>
      {#if allMode}
        <Panel title={roster ? `${roster.myName} vs all opponents` : 'All opponents'} level="primary" scope="tool">
          {#if roster}
            {#if rosterJobs.length && rosterRealm !== realm}{@render otherRealm(rosterRealm)}{/if}
            <p class="note" data-testid="roster-progress">
              <span class="num">{rosterDone}</span> of <span class="num">{rosterJobs.length}</span> duels finished{roster.skipped.length ? `, ${roster.skipped.length} skipped` : ''}. Pick a name to open that duel.
            </p>
            <RosterTable rows={rosterTableRows} onpick={pickFromRoster} />
            <p class="note">Each row is its own job in the Jobs tray. The likely range is a 95% interval on the win rate.</p>
          {:else}
            <EmptyState title="No run yet" text="Run your preset against every saved opponent. Each win rate appears here with its likely range." />
          {/if}
        </Panel>
      {:else if job}
        <Panel title={meta ? `${meta.myName} vs ${meta.theirName}` : 'Result'} level="primary" scope="tool" stale={stale}>
          {#if job.status !== 'finished'}
            {@render progress()}
            <RunPulse {job} count={job.progress?.done ?? null} />
          {/if}
          {#if job.status === 'failed'}
            <Banner variant="error" lead="The duel could not finish.">{job.error}</Banner>
          {/if}
          {#if stale}
            <Banner variant="warn" lead="Setup changed since this run.">{bossJob ? 'The preset is not what was simulated.' : 'The preset or the opponent is not what was simulated.'} Run again for a current result.</Banner>
          {/if}
          {#if otherGear}{@render otherRealm(meta.realm ?? 'base')}{/if}
          {#if job.status === 'cancelled'}
            <Banner variant="info" lead="Cancelled.">
              Showing the fights finished so far.
              {#snippet action()}<Button variant="ghost" size="small" onclick={() => resumeJob(job.id)}>Resume</Button>{/snippet}
            </Banner>
          {/if}
          {#if bossJob && damage}
            {@const f = creditBoss.fortress}
            {@const s = creditBoss.spec}
            <div class="headline" data-testid="boss-result">
              <h3>Average damage a fight</h3>
              <p>Over <span class="num">{fmtCount(job.result.n)}</span> fights of 60 seconds against {meta.theirName}.</p>
            </div>
            <div class="tiles" data-testid="boss-damage">
              {#each [['raw', 'Raw damage', damage.raw], ['credited', 'Credited to the clan', damage.credited]] as [id, label, d] (id)}
                <div class="tile" data-testid="boss-{id}">
                  <span class="micro-label">{label}{id === 'credited' ? ` (${mult(damage.multiplier)})` : ''}</span>
                  <span class="big num">{formatFlat(d.mean)}</span>
                  <span class="sub" title="95% interval on the average">Likely <span class="num">{range(d.lo, d.hi)}</span></span>
                  <span class="sub" title="8 of 10 fights fall in this range">8 of 10 fights: <span class="num">{range(d.p10, d.p90)}</span></span>
                  {#if id === 'credited'}
                    <div class="all" data-testid="boss-credited-all">
                      <span class="micro-label">All {damage.attacks} attacks</span>
                      <span class="total num">{formatFlat(damage.creditedAll.mean)}</span>
                      <span class="sub" title="95% interval on the total">Likely <span class="num">{range(damage.creditedAll.lo, damage.creditedAll.hi)}</span></span>
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
            <p class="note" data-testid="boss-multipliers">
              Credited is raw <span class="num">{mult(f.total)}</span>:
              shield <span class="num">{Number(f.shieldPercent.toFixed(1))}%</span> (<span class="num">{mult(f.shieldMultiplier)}</span>),
              <span class="num">{s.kills}</span> defender {s.kills === 1 ? 'kill' : 'kills'} (<span class="num">{mult(f.contributionBonus)}</span>){#if s.group !== 'CORE'},
              <span class="num">{s.stars}</span> {s.stars === 1 ? 'star' : 'stars'} (<span class="num">{mult(f.starVulnerability)}</span>){/if}.
              {fortressGroupLabel(s.group)}.
              {followsSetup ? 'Change the stars, shield or kills in the setup and this updates without a new run.' : ''}
            </p>
            <dl class="facts">
              <div><dt>Raw damage a second</dt><dd>{formatFlat(Math.round(job.result.mean / 60))}</dd></div>
              <div><dt>You died</dt><dd>{(job.result.diedShare * 100).toFixed(1)}%</dd></div>
              {#if job.result.killedShare > 0}<div><dt>Boss killed</dt><dd>{(job.result.killedShare * 100).toFixed(1)}%</dd></div>{/if}
              <div><dt>Average length</dt><dd>{job.result.meanMs != null ? `${(job.result.meanMs / 1000).toFixed(1)} s` : 'n/a'}</dd></div>
              <div><dt>Seed</dt><dd>{meta.seed}</dd></div>
            </dl>
            <p class="note">The game server runs this fight, so the app can only estimate it from the game's own tables. Results are close, not exact. A fight ends at 60 seconds, or sooner if you die.</p>
            <details class="basis">
              <summary>How this works</summary>
              {#each creditBoss.assumptions as a (a.id)}<p>{a.label}{a.value ? `: ${a.value}` : ''}</p>{/each}
              <p>The likely range is a 95% interval on the average. More fights narrow it. The boss's shield, your defender kills and the fortress's stars never change the fight: the game multiplies your raw damage by them to get the damage your clan is credited.</p>
              <p>All {damage.attacks} attacks is the day's {damage.attacks} siege tokens all spent on the boss: {damage.attacks} times the average, with the same shield, kills and stars for each fight. A token spent on a defender is one boss fight fewer.</p>
            </details>
            <div class="more">
              <Button variant="secondary" disabled={!canMore || stale} reason={stale ? 'Setup changed since this run.' : meta.n >= maxN ? 'Already at the most fights allowed.' : ''} onclick={runMore}>
                Run more fights ({fmtCount(nextN)})
              </Button>
            </div>
          {:else if tableRows.length}
            <div class="headline" data-testid="duel-result">
              {#if partial}
                <h3 data-testid="duel-partial">Not finished yet</h3>
                <p>Only one seat has fights so far. The result for both seats appears once both finish.</p>
              {:else}
                <h3>{duelHeadline(verdict, meta.myName)}</h3>
                <p data-testid="duel-verdict">{duelVerdictText(verdict)}</p>
              {/if}
            </div>
            <WinRateTable rows={tableRows} {partial} />
            <dl class="facts">
              <div><dt>Average length</dt><dd>{seats.total.meanMs != null ? `${(seats.total.meanMs / 1000).toFixed(1)} s` : 'n/a'}</dd></div>
              <div><dt>Ran out of time</dt><dd>{seats.total.timeoutShare != null ? `${(seats.total.timeoutShare * 100).toFixed(1)}%` : 'n/a'}</dd></div>
              <div><dt>Seed</dt><dd>{meta.seed}</dd></div>
            </dl>
            <p class="note">A tie, or running out of time with equal Health, goes to the defender, as in the game. The PVP Health buff (x8 to x24 by the attacker's level) and double damage after 40 seconds are already included.</p>
            <details class="basis">
              <summary>How this works</summary>
              <p>Each fight is simulated with the game's own combat rules. The likely range is a 95% interval on the win rate. A result is clearly better or worse only when the whole range is on one side of 50%. Otherwise it is too close to call, and the estimate of how many fights would settle it assumes you want to spot a difference of at least 3 points.</p>
            </details>
            <div class="more">
              <Button variant="secondary" disabled={!canMore || stale} reason={stale ? 'Setup changed since this run.' : meta.n >= MAX_N ? 'Already at the most fights allowed.' : ''} onclick={runMore}>
                Run more fights ({fmtCount(nextN)} per seat)
              </Button>
            </div>
          {:else if busy}
            <p class="note">Running…</p>
          {/if}
          {#if job.status === 'finished'}
            <div class="done-runs">{@render progress()}</div>
          {/if}
        </Panel>

        {#if columns.length && meta && !otherGear}
          <Panel title="Stats used in the fight" scope="tool">
            <FightersTable rows={columns} myName={preset.name} theirName={theirLabel} />
          </Panel>
        {/if}

        {#if sample && meta}
          <SampleDuel
            title={bossJob ? 'One sample fight (a single fight, not the average)' : undefined}
            outcome={bossJob ? bossOutcomeText(sample.traceResult) : null}
            trace={sample.trace}
            traceResult={sample.traceResult}
            attackerName={sampleNames.attacker}
            defenderName={sampleNames.defender}
            {mineSide}
            seed={reroll?.jobId === jobId ? null : meta.seed}
            {rerolling}
            onreroll={rerollSample}
          />
        {/if}
      {:else}
        <Panel title="Result" level="primary" scope="tool">
          <EmptyState
            title="No duel run yet"
            text={bossMode
              ? 'Pick a preset and a fortress, then run. Your average raw damage and the damage credited to the clan appear here.'
              : 'Pick a preset, an opponent and a seat, then run. The win rate appears here with its likely range.'}
          />
        </Panel>
        {#if columns.length}
          <Panel title="Stats used in the fight" scope="tool">
            <FightersTable rows={columns} myName={preset.name} theirName={theirLabel} />
          </Panel>
        {/if}
      {/if}
    </div>
  </div>
{/if}

<style>
  .page-tabs { margin-bottom: var(--sp-4); }
  .panes { display: grid; grid-template-columns: minmax(0, var(--setup-w-compact)) minmax(0, 1fr); gap: var(--gutter); align-items: start; }
  .panes > * { min-width: 0; }
  /* The setup stays in reach beside a long result: it pins under the top bar, its fields scroll if the
     window is short and the Run button never leaves it. */
  @media (min-width: 1101px) {
    [data-testid='duel-setup'] { position: sticky; top: calc(var(--sticky-top) + var(--sp-4)); }
    [data-testid='duel-setup'] :global(.panel) { display: flex; flex-direction: column; max-height: calc(100vh - var(--sticky-top) - var(--sp-8)); }
    [data-testid='duel-setup'] :global(.panel-body) { min-height: 0; overflow-y: auto; }
  }
  @media (min-width: 1280px) { .panes { grid-template-columns: minmax(0, var(--setup-w)) minmax(0, 1fr); } }
  @media (max-width: 1100px) { .panes { grid-template-columns: minmax(0, 1fr); } }
  /* stacked above the result, the setup uses the width: fighters beside the run options */
  @media (min-width: 701px) and (max-width: 1100px) {
    [data-testid='duel-setup'] :global(.panel-body) { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--sp-8); align-items: start; }
    [data-testid='duel-setup'] :global(.panel-body > .banner) { grid-column: 1 / -1; }
    [data-testid='duel-setup'] .group + .group { border-top: 0; padding-top: 0; }
  }
  /* on a phone the Run button rides above the tab bar while the setup is on screen */
  @media (max-width: 700px) {
    [data-testid='duel-setup'] :global(.panel-foot) { position: sticky; bottom: var(--tabbar-h); z-index: var(--z-sticky); background: var(--surface-2); border-radius: 0 0 var(--r-3) var(--r-3); }
  }
  .group { display: grid; gap: var(--sp-3); align-content: start; min-width: 0; }
  .group + .group { padding-top: var(--sp-4); border-top: 1px solid var(--line-hairline); }
  .group h3 { margin: 0; font-size: var(--fs-14); }
  .stack { display: grid; gap: var(--gutter); min-width: 0; }
  .output { scroll-margin-top: calc(var(--sticky-top) + var(--sp-4)); }
  .field { display: grid; gap: var(--field-gap); min-width: 0; }
  /* The segmented Seat and Effort controls fill the panel and wrap their segments instead of overflowing it. */
  .field :global(.seg) { width: 100%; max-width: 100%; box-sizing: border-box; }
  .field :global(.seg:not(.stack)) { display: flex; flex-wrap: wrap; }
  .field :global(.seg:not(.stack) button) { flex: 1 1 auto; justify-content: center; white-space: normal; min-width: 0; }
  .lbl { font-size: var(--fs-12); font-weight: var(--fw-medium); color: var(--text-muted); }
  .hint { color: var(--text-muted); font-size: var(--fs-12); margin: 0; overflow-wrap: anywhere; }
  .note { color: var(--text-muted); font-size: var(--fs-13); max-width: 75ch; margin: 0; overflow-wrap: anywhere; }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  .headline h3 { margin: 0; font-size: var(--fs-16); }
  .headline p { margin: var(--sp-1) 0 0; color: var(--text-soft); font-size: var(--fs-13); max-width: 75ch; }
  .facts { display: flex; flex-wrap: wrap; gap: var(--sp-2) var(--sp-6); margin: 0; font-size: var(--fs-13); }
  .facts div { display: flex; gap: var(--sp-2); align-items: baseline; }
  .facts dt { color: var(--text-muted); }
  .facts dd { margin: 0; font-family: var(--font-data); font-variant-numeric: tabular-nums; color: var(--text-ink); }
  .more { display: flex; gap: var(--sp-2); }
  .basis { font-size: var(--fs-13); color: var(--text-muted); max-width: 75ch; }
  .basis summary { cursor: pointer; color: var(--text-soft); }
  .basis p { margin: var(--sp-2) 0 0; }
  .done-runs { padding-top: var(--sp-4); border-top: 1px solid var(--line-hairline); }
  .hint.warn { color: var(--status-warn); }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: var(--sp-3); }
  .tile { display: grid; align-content: start; gap: var(--sp-1); padding: var(--sp-4); background: var(--surface-3); border-radius: var(--r-2); min-width: 0; }
  .tile .big { font-size: var(--fs-32); line-height: var(--lh-tight); font-weight: var(--fw-bold); color: var(--text-ink); overflow-wrap: anywhere; }
  .tile .sub { color: var(--text-soft); font-size: var(--fs-13); overflow-wrap: anywhere; }
  .tile .all { display: grid; gap: var(--sp-1); margin-top: var(--sp-2); padding-top: var(--sp-3); border-top: 1px solid var(--line-hairline); }
  .tile .total { font-size: var(--fs-20); font-weight: var(--fw-bold); color: var(--text-ink); overflow-wrap: anywhere; }
</style>
