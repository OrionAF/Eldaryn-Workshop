<script module>
  // Per character: the last loot-bag import (entries, prepared rows, job id), so the batch survives
  // navigating away while its job keeps running. View state, never persisted.
  const keptBags = new Map();
  // Per single-drop job id: the rows it was started with, so a finished result is always shown against the
  // rows it was computed for, even after the drop is edited, and which drop they were for.
  const keptRows = new Map();
  const dropPrint = (d) => JSON.stringify([d?.slot, d?.realm, d?.item]);
</script>

<script>
  /**
   * ToolsDropPage.svelte - T1 Drop Check (ia.md, design-system §4.28, plan U9): Single drop and Loot bag.
   *
   * Both tabs run as jobs (jobs.svelte.js), so a run survives navigation and shows in the tray; the page
   * reads its result from the job store and keeps no second copy. A set's verdict is the Holm-judged
   * verdict of every preset wearing it (features/swap.js), judged by the character's goals (DropGoalList,
   * design: drop-check-goals.md); the card says what it covered and what it did not judge. One table per
   * goal with its own labelled axis. The closed-form figure is an ESTIMATE under the simulated one, never
   * coloured. Apply names its scope first. Run more raises the precision step (features/dropView.js runMoreRequest).
   */
  import { untrack, tick } from 'svelte';
  import { prefs, setPrefs } from '../../lib/prefs.svelte.js';
  import { importFlow, takeHandoff } from '../../lib/importFlow.svelte.js';
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { go } from '../../lib/router.svelte.js';
  import { loadUi, saveUi } from '../../lib/uiState.js';
  import { normaliseDropSetup } from '../../lib/ui/dropSetup.js';
  import { resolveDropGoals, goalsForRealm, requestGoals, goalIdsFor, goalsSeeDefence, legacyDropGoals, expandLegacyGoals } from '../../lib/ui/dropGoals.js';
  import { otherCharacters } from '../../lib/ui/optimiserSetup.js';
  import { activeDropProfile, DROP_GOAL_MAX, DROP_PROFILE_MAX } from '../../lib/model/dropCheck.js';
  import { formatHash } from '../../lib/routes.js';
  import { dropSignature } from '../../lib/ui/jobSignatures.js';
  import { jobsStore, startJob, cancelJob, isStale } from '../../lib/jobs.svelte.js';
  import { prepareSwap, setInScope, DROP_PRECISION } from '../../lib/features/swap.js';
  import { equipSetKey } from '../../lib/build/presetInputs.js';
  import { dropFights } from '../../lib/calibration.js';
  import RunEstimate from '../ui/RunEstimate.svelte';
  import { dropHasStats } from '../../lib/model/drop.js';
  import { parseDropBatch, prepareBatch, rankEntries, entryResults, judgeEntry, goalCharacter, withQualityVariants, dropKeyOf, removedDrops, BATCH_SIM } from '../../lib/features/dropBatch.js';
  import { setCards, setLabelOf, chipFor, goalFigure, tally, tallyChips, runMoreRequest, isDowngrade, bagSummaryText, comboView } from '../../lib/features/dropView.js';
  import { EQUIP_SETS } from '../../lib/model/equipment.js';
  import { forestDomain } from '../../lib/ui/forestScale.js';
  import { fmtCount } from '../../lib/ui/statsFormat.js';
  import SlotSilhouette from '../gear/SlotSilhouette.svelte';
  import ItemEditor from '../gear/ItemEditor.svelte';
  import { slotLabel } from '../gear/gearFormat.js';
  import DropGoalList from '../drop/DropGoalList.svelte';
  import GoalProfile from '../drop/GoalProfile.svelte';
  import ImportPointer from '../import/ImportPointer.svelte';
  import DropSetCard from '../drop/DropSetCard.svelte';
  import DropDeepCheck from '../drop/DropDeepCheck.svelte';
  import DropMetricTables from '../drop/DropMetricTables.svelte';
  import { itemDetails, signedPct, dropStatRows, dropStatLines } from '../drop/dropFormat.js';
  import StatTable from '../ui/StatTable.svelte';
  import Panel from '../ui/Panel.svelte';
  import Tabs from '../ui/Tabs.svelte';
  import Button from '../ui/Button.svelte';
  import Banner from '../ui/Banner.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import Select from '../ui/Select.svelte';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import RunProgress from '../ui/RunProgress.svelte';
  import RunPulse from '../ui/RunPulse.svelte';
  import VerdictChip from '../ui/VerdictChip.svelte';
  import ForestAxis from '../ui/ForestAxis.svelte';
  import CIForest from '../ui/CIForest.svelte';
  import ProvenanceTag from '../ui/ProvenanceTag.svelte';
  import EmptyState from '../ui/EmptyState.svelte';

  // eslint-disable-next-line no-unused-vars
  let { setStatus = () => {}, onNavigate = () => {}, tab = null } = $props();

  const EFFORT = [
    { value: 'quick', label: 'Quick', sub: '1%' },
    { value: 'standard', label: 'Standard', sub: '0.5%' },
    { value: 'thorough', label: 'Thorough', sub: '0.25%' },
  ];
  // "Compare against" (a per-device preference): Set 1 only skips the presets wearing Set 2 entirely.
  const SETS = [
    { value: 'all', label: 'Both sets' },
    { value: 'set1', label: 'Set 1 only' },
  ];
  // The Loot bag tab needs game-data import (Settings > Advanced); a bag already loaded keeps it.
  const bagShown = $derived(prefs.showImport || !!bag);
  const TABS = $derived([
    { id: 'single', label: 'Single drop' },
    ...(bagShown ? [{ id: 'bag', label: 'Loot bag', count: bag ? liveCount : undefined }] : []),
  ]);

  const character = $derived(rosterStore.current);
  const unlocked = $derived(character?.oblivion?.unlocked === true);
  const drop = $derived(character?.drop ?? null);
  const realm = $derived(drop?.realm === 'oblivion' && unlocked ? 'oblivion' : 'base');
  const slot = $derived(drop?.slot ?? 'WEAPON');

  let view = $state(untrack(() => (tab === 'bag' ? 'bag' : 'single')));
  function pickTab(id) {
    view = id === 'bag' ? 'bag' : 'single';
    go(formatHash('tools/drop', id === 'bag' ? 'bag' : null), { replace: true });
  }

  // The drop must exist, and cannot sit in a realm the character has not unlocked.
  $effect(() => {
    if (!character) return;
    if (!character.drop) rosterStore.startDrop('WEAPON', 'base');
    else if (character.drop.realm === 'oblivion' && !unlocked) rosterStore.setDropRealm('base');
  });

  // --- shared: jobs ------------------------------------------------------------------------------

  /** Staleness of a job against the saved character: gear, presets and drop (the inputs of any verdict). */
  function storeSignature(extra = '') {
    return dropSignature(rosterStore.current, extra);
  }
  const ownedBy = (j, tool) => j.tool === tool && (() => { try { return JSON.parse(j.signature)[0] === character?.id; } catch { return false; } })();
  const stateOf = (job) => (job?.status === 'queued' ? 'queued' : job?.status === 'running' ? 'running' : 'idle');

  function segmentsOf(job) {
    if (!job) return [];
    const p = job.progress;
    const state = { queued: 'queued', running: 'active', finished: 'done', cancelled: 'cancelled', failed: 'cancelled' }[job.status] ?? 'queued';
    // a loot bag with its combination reports its passes (dropCombo.js): alone, combination, confirm
    if (Array.isArray(p?.phases) && p.phases.length) {
      const over = job.status !== 'queued' && job.status !== 'running';
      return p.phases.map((ph) => ({ id: ph.id, label: ph.label, state: !over ? ph.state : job.status === 'finished' ? 'done' : ph.state === 'done' ? 'done' : 'cancelled', done: ph.done ?? undefined, total: ph.total ?? undefined }));
    }
    return [{ id: 'metrics', label: 'Comparisons', state, done: p?.done, total: p?.total, text: job.status === 'failed' ? 'failed' : undefined }];
  }

  // Measure settings: which presets and effort. Kept per character in the UI key (uiState.js, ui/dropSetup.js),
  // so they are per device and survive leaving the page. The goals are on the character (model/dropCheck.js).
  const loadSetup = (c) => normaliseDropSetup(loadUi().dropSetups[c.id], prefs.defaultEffort);
  /**
   * The old metric toggles (simOn, survivalOn, pvpOn) stored in this character's setup become its goals, once,
   * and only into an empty goal list (ui/dropGoals.js legacyDropGoals). A page never touched stored nothing.
   */
  function importLegacyGoals(c) {
    const raw = loadUi().dropSetups[c.id];
    if (!raw || typeof raw !== 'object' || raw.goalsImported) return;
    const legacy = legacyDropGoals(raw);
    if (legacy.length && !activeDropProfile(c).goals.length) rosterStore.setDropGoals(expandLegacyGoals(legacy, c));
    saveUi({ dropSetups: { [c.id]: { ...raw, goalsImported: true } } });
  }
  untrack(() => importLegacyGoals(character));
  let loadedId = untrack(() => character.id);
  const first = untrack(() => loadSetup(character));
  // JSON of the setup last loaded or saved: the save effect writes only on a real change, so opening the page
  // stores nothing and the default-effort pref keeps applying until the user changes a setting.
  let lastJson = JSON.stringify(first);
  let scope = $state(first.scope);
  let precision = $state(first.precision);
  $effect.pre(() => {
    if (character.id !== loadedId) {
      loadedId = character.id;
      untrack(() => importLegacyGoals(character));
      const next = loadSetup(character);
      lastJson = JSON.stringify(next);
      scope = next.scope; precision = next.precision;
    }
  });
  $effect(() => {
    const snap = $state.snapshot({ scope, precision });
    const json = JSON.stringify(snap);
    if (json === lastJson) return;
    lastJson = json;
    saveUi({ dropSetups: { [loadedId]: { ...snap, goalsImported: true } } });
  });
  let maxNOverride = $state(null);

  const dropSets = $derived(prefs.dropSets);
  const scopedPresets = $derived(character.presets.filter((p) => setInScope(equipSetKey(p, realm), dropSets)));
  const scopeId = $derived(scope === 'all' || scopedPresets.some((p) => p.id === scope) ? scope : 'all');

  // Goals: every saved goal checked against today's character and roster; a drop meets those of its realm.
  const others = $derived(otherCharacters(character, rosterStore.roster?.characters ?? []));
  const resolvedGoals = $derived(resolveDropGoals(activeDropProfile(character).goals, character, others));
  const realmGoals = $derived(goalsForRealm(resolvedGoals, realm));
  const anyGoal = $derived(resolvedGoals.some((r) => r.ok));

  // --- single drop -------------------------------------------------------------------------------

  const hasStats = $derived(drop ? dropHasStats(drop.item) : false);
  const rows = $derived(
    drop && hasStats
      ? prepareSwap(character, { slot: drop.slot, item: drop.item, realm, presetIds: scopeId === 'all' ? null : [scopeId], sets: dropSets })
      : [],
  );
  // each preset meets the goals of the drop's realm that judge it (a goal may be limited to some presets)
  const singleItems = $derived(rows.map((r) => ({ presetId: r.presetId, goalIds: goalIdsFor(realmGoals, realm, r.presetId), before: r.before, after: r.after })));
  const request = $derived.by(() => {
    if (!rows.length || !singleItems.some((it) => it.goalIds.length)) return null;
    return {
      mode: 'dropCheck',
      items: singleItems,
      goals: requestGoals(realmGoals),
      character: goalCharacter(character),
      seed: BATCH_SIM.seed,
      precision,
      ...(maxNOverride ? { maxN: maxNOverride } : {}),
    };
  });
  const requestJson = $derived(request ? JSON.stringify(request) : null);

  const singleJob = $derived(jobsStore.list.findLast((j) => ownedBy(j, 'drop')) ?? null);
  const ran = $derived(singleJob ? keptRows.get(singleJob.id) ?? null : null);
  const shownRows = $derived(ran ? ran.rows : rows);
  const singleResults = $derived(Object.fromEntries((singleJob?.result?.results ?? []).map((r) => [r.presetId, r])));
  const singleCards = $derived(setCards(shownRows, singleResults));
  const singleStale = $derived(!!singleJob && (isStale(singleJob) || (requestJson !== null && JSON.stringify(singleJob.request) !== requestJson)));
  const singleBusy = $derived(singleJob?.status === 'queued' || singleJob?.status === 'running');
  // Apply writes the drop as it is now, so it must still be the one the cards judged. Staleness alone does not
  // block it: applying to one set makes the check stale, and the same drop may then go to the other.
  const applyBlock = $derived(
    !singleJob ? ''
      : ran ? (ran.drop === dropPrint(drop) ? '' : 'The drop changed since this check. Check it again first.')
        : singleStale ? 'This check is out of date. Check the drop again first.' : '',
  );

  function checkDrop(req = request) {
    if (!req) return;
    const snapRows = rows;
    const id = startJob({
      tool: 'drop',
      title: 'Drop Check · Single drop',
      context: `${slotLabel(character.class, slot)}${realm === 'oblivion' ? ' · Oblivion' : ''} · ${snapRows.length} preset${snapRows.length === 1 ? '' : 's'} · seed ${req.seed}`,
      request: req,
      signature: storeSignature(),
      currentSignature: () => storeSignature(),
      openRoute: formatHash('tools/drop'),
      notice: 'Drop check started. Progress is in Jobs.',
      summarize: (res) => {
        const byPreset = Object.fromEntries((res?.results ?? []).map((r) => [r.presetId, r]));
        return tallyChips(tally(setCards(snapRows, byPreset), []));
      },
    });
    keptRows.set(id, { rows: snapRows, drop: dropPrint(drop) });
  }

  function runMoreSingle() {
    const next = runMoreRequest(JSON.parse(requestJson));
    if (!next) return;
    precision = next.precision;
    maxNOverride = next.maxN ?? null;
    // The derived request now equals `next`; start it from there.
    queueMicrotask(() => checkDrop(request));
  }

  /** Put the single drop (or a loot-bag `entry`) into a set; `presets` is how many presets wear that set. */
  function applyTo(setKey, entry = null, presets = singleCards.find((c) => c.setKey === setKey)?.presetNames.length ?? 0) {
    const label = setLabelOf(setKey);
    const ok = rosterStore.applyDropToSet(setKey, entry);
    if (ok) setStatus?.(`Applied to ${label}: ${presets} preset${presets === 1 ? '' : 's'} updated`);
    else setStatus?.(`Could not apply to ${label}`);
    return ok;
  }

  const silhouetteSet = $derived(
    realm === 'oblivion' ? 'oblivion' : `set${character.presets.find((p) => p.id === character.activePresetId)?.equipmentSet ?? 1}`,
  );
  const equippedNow = $derived(
    realm === 'oblivion'
      ? [{ key: 'oblivion', label: 'Oblivion', item: character.equipment.oblivion.items[slot] ?? null }]
      : EQUIP_SETS.filter((s) => s.realm === 'base').map((s) => ({ key: s.key, label: s.label, item: character.equipment[s.key].items[slot] ?? null })),
  );
  /** Start the drop from a copy of the equipped item, so a small change (a reroll) needs no retyping. */
  function copyEquipped(e) {
    if (!e.item) return;
    rosterStore.setDropItem(structuredClone($state.snapshot(e.item)));
    setStatus?.(`Copied the ${e.label} item into the drop`);
  }
  const anySheet = $derived(rows.some((r) => r.source === 'sheet'));
  const dropRows = $derived(drop ? dropStatRows(drop.item) : []);

  // --- loot bag ----------------------------------------------------------------------------------

  let bump = $state(0);
  let batchError = $state('');
  let expandedKey = $state(null);
  const bag = $derived((bump, kept()));
  const bagJob = $derived(bag ? jobsStore.list.find((j) => j.id === bag.jobId) ?? null : null);
  const kept = () => keptBags.get(character?.id) ?? null;

  const bagResults = $derived(bagJob?.result?.results ?? []);
  // Items applied to a set leave the list (view state, kept with the bag); the job's results stay indexed by import order.
  const applied = $derived(new Set(bag?.applied ?? []));
  // drops that left the bag in the game are hidden the same way, and counted apart
  const appliedCount = $derived(applied.size - (bag?.discarded ?? 0));
  // Quality (dropBatch.js withQualityVariants): a drop below Quality 100 is in the bag twice, as dropped and as
  // its Quality 100 variant. The list shows one of the two per drop; `applied` holds drop keys.
  const QUALITY = [
    { value: 'dropped', label: 'As dropped' },
    { value: 'q100', label: 'At Quality 100' },
  ];
  let bagQuality = $state('dropped');
  const variantOfDrop = $derived(new Map((bag?.entries ?? []).filter((e) => e.variantOf).map((e) => [e.variantOf, e])));
  const hasVariants = $derived(variantOfDrop.size > 0);
  const quality = $derived(hasVariants ? bagQuality : 'dropped');
  const liveDrops = $derived(bag ? bag.entries.filter((e) => !e.variantOf && !applied.has(e.key)) : []);
  /** The entry the list shows for each drop in this view. */
  const shownKeys = $derived(new Set(liveDrops.map((e) => (quality === 'q100' ? variantOfDrop.get(e.key)?.key ?? e.key : e.key))));
  const judged = $derived(bag ? rankEntries(bag.entries, bag.rows, bag.offsets, bagResults) : []);
  const bestOf = $derived(new Map(judged.map((r) => [r.entry.key, r.best])));
  const ranked = $derived(judged.filter((r) => shownKeys.has(r.entry.key)));
  const liveCount = $derived(liveDrops.length);
  const liveBag = () => ({ ...bag, entries: liveDrops });
  /** The same drop in the other view: its Quality 100 variant, or the drop a variant was made from. */
  const counterpart = (e) => (e.variantOf ? bag.entries.find((x) => x.key === e.variantOf) ?? null : variantOfDrop.get(e.key) ?? null);
  const counts = $derived(tally(ranked.map((r) => r.best), bag?.skipped ?? []));
  const bagStale = $derived(!!bagJob && (isStale(bagJob) || bag.sets !== dropSets));
  /** The next loot-bag run's request (null before an import), for the run-time estimate. */
  // The screen simulates only the best few drops per slot (dropBatch.js screenKeep); "Check all" runs every one.
  const batchGoals = (all = false) => ({
    goals: requestGoals(resolvedGoals),
    goalIdsFor: (r, presetId) => goalIdsFor(resolvedGoals, r, presetId),
    screen: all ? null : { seesDefence: goalsSeeDefence(resolvedGoals) },
  });
  const batchEntries = (drops) => (prefs.dropQuality100 ? withQualityVariants(drops) : drops);
  const bagRequest = $derived(bag && character ? prepareBatch(character, batchEntries(liveDrops), { sets: dropSets, combine: prefs.dropCombine, ...batchGoals(bag.all) }).request : null);
  // The best combination (dropCombo.js), worked out by the same job after every drop was checked alone. With
  // Quality 100 variants it is worked out once per view (`pool`).
  const comboRaw = $derived(bagJob?.result?.combo ?? null);
  const comboPooled = $derived(!!comboRaw?.sets.some((s) => s.pool != null));
  const combo = $derived(bag ? comboView(comboRaw, bag.entries.filter((e) => !applied.has(dropKeyOf(e))), comboPooled ? quality : undefined) : null);
  const screenedOut = $derived(bag ? (bag.screened ?? []).filter((k) => shownKeys.has(k)).length : 0);
  const bagBusy = $derived(bagJob?.status === 'queued' || bagJob?.status === 'running');
  const bagRowState = $derived(stateOf(bagJob));

  /**
   * The goal the bag table plots: the first goal of the list that judges the drops (the axis must be one goal's).
   * Other goals still count in each verdict; the expanded row shows them all.
   */
  const leadGoal = $derived(resolvedGoals.find((r) => r.ok) ?? null);
  /** One entry's figures for the lead goal: the simulated interval, or the hollow closed-form estimate (percent). */
  function figureOf(best) {
    if (!best) return null;
    if (best.basis === 'sim' && best.res) {
      const m = best.res.goals.find((g) => g.goalId === leadGoal?.goal.id) ?? best.res.goals[0];
      const f = m ? goalFigure(m) : null;
      if (f) return { kind: 'sim', axis: f.axis, unit: m.unit, est: f.est, lo: f.lo, hi: f.hi, n: f.n };
    }
    return { kind: 'est', axis: 'pct', est: best.row.closed.pct, lo: null, hi: null, n: null };
  }
  /** A figure's value on its axis: percent, points or the goal's own unit. */
  const fig = (f, v) => (f?.axis === 'pts' ? `${v > 0 ? '+' : ''}${v.toFixed(1)} pts` : f?.axis === 'raw' ? `${v > 0 ? '+' : ''}${+v.toFixed(3)}` : signedPct(v, 1));
  // "Hide downgrades" is view state only; the summary counts above always cover the whole bag.
  let hideDowngrades = $state(false);
  const shown = $derived(hideDowngrades ? ranked.filter((r) => !isDowngrade(r.best)) : ranked);
  const figures = $derived(shown.map((r) => figureOf(r.best)));
  // The table's axis is the lead goal's; a quick estimate (always percent) is drawn only on a percent axis.
  const bagAxis = $derived(figures.find((f) => f?.kind === 'sim')?.axis ?? 'pct');
  const onAxis = (f) => !!f && f.axis === bagAxis;
  const bagDomain = $derived(forestDomain(figures.map((f) => (onAxis(f) ? { est: f.est, lo: f.lo, hi: f.hi } : null))));
  const bagAxisTitle = $derived(
    bagAxis === 'pts' ? 'Change vs current (pts)' : bagAxis === 'raw' ? `Change vs current (${figures.find((f) => f?.kind === 'sim')?.unit ?? ''})` : 'Change vs current (%)',
  );

  function copyBag() {
    const text = bagSummaryText(shown.map((r, i) => ({ name: r.entry.name, slot: slotLabel(character.class, r.entry.slot), figure: figures[i], verdict: chipOf(r.best).label })));
    navigator.clipboard?.writeText(text).then(
      () => setStatus?.(`Copied ${shown.length} drop${shown.length === 1 ? '' : 's'} as text.`),
      () => setStatus?.('Copying was blocked by the browser.'),
    ) ?? setStatus?.('Copying was blocked by the browser.');
  }

  function bagTone(chip, f) {
    if (f?.kind !== 'sim') return 'est';
    return chip.verdict === 'better' ? 'up' : chip.verdict === 'worse' ? 'down' : 'side';
  }

  function runBatch(base, { precision: withPrecision = precision, maxN = null, all = false } = {}) {
    const sets = dropSets;
    const combine = prefs.dropCombine;
    // the drops, then (when asked for) each one again at Quality 100
    const drops = base.entries.filter((e) => !e.variantOf);
    const entries = batchEntries(drops);
    const prep = prepareBatch(character, entries, { sets, combine, ...batchGoals(all) });
    const key = character.id;
    let jobId = null;
    if (prep.request) {
      const req = { ...prep.request, precision: withPrecision, ...(maxN ? { maxN } : {}) };
      const entryKeys = `${sets}|${entries.map((e) => e.key).join(',')}`;
      jobId = startJob({
        tool: 'drop-bag',
        title: 'Drop Check · Loot bag',
        context: `${drops.length} drop${drops.length === 1 ? '' : 's'}${entries.length > drops.length ? ', also at Quality 100' : ''} · seed ${req.seed}`,
        request: req,
        meta: { extra: entryKeys },
        signature: storeSignature(entryKeys),
        currentSignature: () => storeSignature(entryKeys),
        openRoute: formatHash('tools/drop', 'bag'),
        summarize: (res) => {
          // the tray counts the drops as dropped
          const chips = tallyChips(tally(rankEntries(entries, prep.rows, prep.offsets, res?.results ?? []).filter((r) => !r.entry.variantOf).map((r) => r.best), base.skipped));
          const picks = Math.max(0, ...(res?.combo?.sets ?? []).filter((s) => (s.pool ?? 'dropped') === 'dropped').map((s) => s.picks.length));
          return picks > 1 ? [...chips, { tone: 'up', text: `Best combination: ${picks} drops` }] : chips;
        },
      });
    }
    keptBags.set(key, { entries, skipped: base.skipped, source: base.source, rows: prep.rows, offsets: prep.offsets, jobId, precision: withPrecision, maxN, sets, all, combine, screened: prep.screened });
    bump += 1;
  }

  function importDrops(text) {
    const parsed = parseDropBatch(text, character);
    if (parsed.error) {
      batchError = parsed.error;
      return;
    }
    batchError = '';
    // The same bag read again with drops gone from it (discarded in the game): they leave the list, and the
    // check that already ran still stands for the rest. Anything else is a new bag.
    const gone = bag && bagJob && !bagStale && bagJob.status !== 'failed' && bagJob.status !== 'cancelled' ? removedDrops(liveDrops, parsed.entries) : null;
    if (gone) {
      if (gone.length) {
        if (gone.includes(expandedKey) || gone.includes(expandedKey?.replace('@q100', ''))) expandedKey = null;
        keptBags.set(character.id, { ...bag, skipped: parsed.skipped, applied: [...(bag.applied ?? []), ...gone], discarded: (bag.discarded ?? 0) + gone.length });
        bump += 1;
        setStatus?.(`${gone.length} drop${gone.length === 1 ? '' : 's'} left the bag; the check was kept.`);
      }
      return;
    }
    expandedKey = null;
    runBatch(parsed);
    const n = parsed.entries.length;
    setStatus?.(`Imported ${n} drop${n === 1 ? '' : 's'}${parsed.skipped.length ? `, skipped ${parsed.skipped.length}` : ''}`);
  }

  const bagNext = () => (bag ? runMoreRequest({ precision: bag.precision, ...(bag.maxN ? { maxN: bag.maxN } : {}) }) : null);

  function runMoreBag() {
    if (!bag) return;
    const next = bagNext();
    if (!next) return;
    precision = next.precision;
    runBatch(liveBag(), { precision: next.precision, maxN: next.maxN ?? null, all: bag.all });
  }

  function loadFromBag(entry) {
    rosterStore.startDrop(entry.slot, entry.realm);
    rosterStore.setDropItem(entry.item);
    pickTab('single');
    setStatus?.(`Loaded ${entry.name} into Single drop`);
  }

  /** Apply a loot-bag item without leaving the bag: it goes into the set and leaves the list. The Single drop stays as it was. */
  function applyEntry(entry, setKey) {
    const row = bag.rows[bag.entries.findIndex((e) => e.key === entry.key)] ?? [];
    if (!applyTo(setKey, entry, row.filter((r) => r.setKey === setKey).length)) return;
    const cur = keptBags.get(character.id);
    if (cur) keptBags.set(character.id, { ...cur, applied: [...(cur.applied ?? []), dropKeyOf(entry)] });
    if (expandedKey === entry.key) expandedKey = null;
    bump += 1;
  }

  /** What tells one drop from another of the same name: slot, realm, rarity and item level (the list row's line). */
  const entryMeta = (e) => `${slotLabel(character.class, e.slot)}${e.realm === 'oblivion' ? ' · Oblivion' : ''}${e.item.rarity ? ` · ${e.item.rarity}` : ''}${e.item.itemLevel ? ` · ilvl ${e.item.itemLevel}` : ''}${qualityText(e)}`;
  /** A drop's Quality; its Quality 100 variant also says what it dropped at. */
  function qualityText(e) {
    if (e.variantOf) {
      const from = counterpart(e)?.item.quality;
      return ` · Q100${from != null ? ` (dropped Q${from})` : ''}`;
    }
    return e.item.quality != null ? ` · Q${e.item.quality}` : '';
  }
  /** The same drop in the other view, as one line for its row ("At Q100: +3.0% · Upgrade"); null without one. */
  function otherView(e) {
    const c = bag ? counterpart(e) : null;
    const best = c ? bestOf.get(c.key) : null;
    if (!best) return null;
    const f = figureOf(best);
    const text = f?.kind === 'sim' ? fig(f, f.est) : f?.est != null ? `${signedPct(f.est, 1)} est.` : '';
    return { label: c.variantOf ? 'At Q100' : 'As dropped', text, chip: chipOf(best) };
  }

  /**
   * A drop alone in one gear set, as its list row shows it: the lead goal's figure and the verdict chip. The row
   * itself shows the drop's best set, so the combination of another set asks for its own.
   */
  function aloneIn(entry, setKey) {
    const i = bag.entries.findIndex((e) => e.key === entry.key);
    if (i < 0) return null;
    const res = entryResults(bag.offsets, bag.rows, i, bagResults);
    const at = bag.rows[i].map((_, k) => k).filter((k) => bag.rows[i][k].setKey === setKey);
    const best = judgeEntry(at.map((k) => bag.rows[i][k]), at.map((k) => res[k]));
    return best ? { f: figureOf(best), chip: chipOf(best) } : null;
  }
  const aloneText = (a) => (a?.f?.kind === 'sim' ? `${fig(a.f, a.f.est)} [${fig(a.f, a.f.lo)}, ${fig(a.f, a.f.hi)}]` : '');

  /** Open a drop's row in the list below (its stats and set cards) and bring it into view. */
  async function showInList(entry) {
    if (!shown.some((r) => r.entry.key === entry.key)) hideDowngrades = false;
    expandedKey = entry.key;
    await tick();
    [...document.querySelectorAll('#dc-panel-bag .trow.rank')].find((el) => el.dataset.entry === entry.key)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }

  /** Apply a whole combination to its set: every pick goes into its slot and leaves the list. */
  function applyCombo(set) {
    const done = [];
    for (const { entry } of set.picks) {
      if (rosterStore.applyDropToSet(set.setKey, entry)) done.push(entry);
    }
    const cur = keptBags.get(character.id);
    if (cur) keptBags.set(character.id, { ...cur, applied: [...(cur.applied ?? []), ...done.map(dropKeyOf)] });
    if (done.some((e) => e.key === expandedKey)) expandedKey = null;
    bump += 1;
    const n = set.picks.length;
    setStatus?.(done.length === n ? `Applied ${n} item${n === 1 ? '' : 's'} to ${set.setLabel}` : `Applied ${done.length} of ${n} items to ${set.setLabel}`);
  }

  const cardsOf = (i) => setCards(bag.rows[i], entryResults(bag.offsets, bag.rows, i, bagResults));
  const chipOf = (best) => (best ? chipFor(best.verdict, best.basis, bagRowState) : { verdict: 'queued', label: 'Queued' });

  $effect(() => {
    view = tab === 'bag' && bagShown ? 'bag' : 'single';
  });

  // A loot bag handed over by the import dialog: on mount and whenever another one arrives, take it,
  // show the Loot bag tab and run it.
  $effect(() => {
    importFlow.handoffSeq;
    untrack(() => {
      if (!character) return;
      const text = takeHandoff('lootBag');
      if (text == null) return;
      pickTab('bag');
      importDrops(text);
    });
  });
</script>

{#if drop}
  <div class="page">
    <div class="tabs-row" hidden={TABS.length < 2}>
      <Tabs items={TABS} bind:value={view} label="Drop Check" idPrefix="dc" hideSingle onchange={pickTab} />
    </div>

    {#if view !== 'bag' || !bagShown}
      <div id="dc-panel-single" role="tabpanel" class="grid" class:checked={!!singleJob}>
        <div class="col setup">
          <div class="slot-drop">
            <Panel title="Drop" scope="tool">
              {#if unlocked}
                <div>
                  <SegmentedControl
                    label="Realm"
                    value={realm}
                    options={[{ value: 'base', label: 'Base realm' }, { value: 'oblivion', label: 'Oblivion' }]}
                    onchange={(v) => rosterStore.setDropRealm(v)}
                  />
                </div>
              {/if}
              <!-- pick the slot, with what is worn there beside it; then describe the drop under both -->
              <div class="pick">
                <SlotSilhouette
                  items={character.equipment[silhouetteSet].items}
                  {realm}
                  cls={character.class}
                  selectedSlot={slot}
                  onSelect={(s) => rosterStore.setDropSlot(s)}
                  label="Drop"
                />
                <ul class="equipped" aria-label="Currently equipped in this slot">
                  {#each equippedNow as e (e.key)}
                    {@const d = itemDetails(e.item)}
                    <li class="rarity-card rarity-{d?.rarity?.toLowerCase() ?? 'unknown'}" class:is-empty={!d}>
                      <div class="eq-head">
                        <span class="eq-set">{e.label}</span>
                        <Button
                          variant="secondary"
                          size="small"
                          disabled={!e.item}
                          reason="Nothing equipped in this slot"
                          onclick={() => copyEquipped(e)}
                        >Copy into drop</Button>
                      </div>
                      {#if d}
                        {#if d.title}<p class="eq-title">{d.title}</p>{/if}
                        {#if d.rows.length}
                          <dl class="eq-stats">
                            {#each d.rows as r, k (k)}<div><dt>{r.label}</dt><dd class="stat-value">{r.text}</dd></div>{/each}
                          </dl>
                        {/if}
                      {:else}
                        <p class="hint">empty</p>
                      {/if}
                      {#if e.item?.forge}<p class="hint" data-testid="forge-lost">Changing this item destroys the jewel in its temporary socket (one put in before 3.0.9 goes back to the Stash once). Its temporary seal and kits are lost too.</p>{/if}
                    </li>
                  {/each}
                </ul>
              </div>
              <div class="edit">
                <ItemEditor value={drop.item} {realm} {...{ slot }} class={character.class} onchange={(item) => rosterStore.setDropItem(item)} />
                {#if dropRows.length}
                  <StatTable mode="plain" rows={dropRows} playerClass={character.class} caption="Stats of this drop" />
                {/if}
                <div class="discard">
                  <Button variant="ghost" size="small" onclick={() => { rosterStore.discardDrop(); setStatus?.('Drop discarded'); }}>Discard this drop</Button>
                </div>
              </div>
            </Panel>
          </div>
          <div class="slot-deep">
            <Panel title="Deep check" scope="tool">
              <DropDeepCheck {character} {realm} {drop} resolved={resolvedGoals} {precision} {hasStats} signature={() => storeSignature()} {setStatus} />
            </Panel>
          </div>
        </div>

        <div class="col results">
          <div class="slot-measure">
            <Panel title="Measure" scope="tool">
              <div class="measure">
              <div class="group">
                {#if realm === 'base'}
                  <div class="block">
                    <span class="cap-label">Compare against</span>
                    <SegmentedControl label="Compare against" value={dropSets} options={SETS} onchange={(v) => setPrefs({ dropSets: v })} />
                  </div>
                {/if}
                <div class="presets">
                  <Select
                    label="Presets"
                    value={scopeId}
                    options={[{ value: 'all', label: 'All presets' }, ...scopedPresets.map((p) => ({ value: p.id, label: p.name }))]}
                    onchange={(v) => (scope = v)}
                  />
                </div>
              </div>
              <div class="group goals-group" role="group" aria-labelledby="dc-measure-what">
                <span class="cap-label" id="dc-measure-what">Goals</span>
                <GoalProfile
                  profiles={character.dropCheck.profiles}
                  activeId={character.dropCheck.activeProfileId}
                  max={DROP_PROFILE_MAX}
                  onselect={(id) => rosterStore.selectDropProfile(id)}
                  onadd={(name, from) => rosterStore.addDropProfile(name, { copyFrom: from })}
                  onrename={(id, name) => rosterStore.renameDropProfile(id, name)}
                  onremove={(id) => rosterStore.removeDropProfile(id)}
                />
                <DropGoalList
                  resolved={resolvedGoals}
                  {character}
                  characters={others}
                  {realm}
                  max={DROP_GOAL_MAX}
                  onadd={(g) => rosterStore.addDropGoal(g)}
                  onupdate={(id, g) => rosterStore.updateDropGoal(id, g)}
                  onremove={(id) => rosterStore.removeDropGoal(id)}
                />
              </div>
              <div class="block effort">
                <span class="cap-label">Effort</span>
                <div class="effort-line">
                  <SegmentedControl label="Effort" bind:value={precision} options={EFFORT} onchange={() => (maxNOverride = null)} />
                  <p class="hint">More effort spots smaller differences and takes longer. If an item stays too close to call, the check says so.</p>
                </div>
                <details class="basis">
                  <summary>How this works</summary>
                  <p>
                    Each comparison starts with a few fights and adds more until the item is clearly better or clearly worse, or until it reaches a limit and is reported as too close to call.
                    A drop gets the Godstone and the permanent gem, seal and kits of its slot. Changing the item destroys the jewel in its temporary socket (one put in before 3.0.9 goes back to the Stash once); its temporary seal and kits are lost too.
                    Every goal is checked on its own, and a preset's verdict weighs all its goals together.
                    Effort sets the smallest difference it tries to spot: {EFFORT.map(({ value: k }) => k).map((k) => `${+(DROP_PRECISION[k].rel * 100).toFixed(2)}%`).join(', ')} of DPS, clear time or reward, and {EFFORT.map(({ value: k }) => k).map((k) => +(DROP_PRECISION[k].prob * 100).toFixed(2)).join(', ')} points of a clear chance, survival or win rate (Quick, Standard, Thorough).
                    The limit is {EFFORT.map(({ value: k }) => k).map((k) => fmtCount(DROP_PRECISION[k].maxN)).join(', ')} fights per build and goal.
                  </p>
                </details>
                {#if request}<RunEstimate bound="upper" fights={dropFights(request, request.maxN ?? DROP_PRECISION[precision].maxN)} />{/if}
              </div>
              </div>
              {#snippet footer()}
                <Button variant={singleJob?.status === 'finished' && !singleStale ? 'secondary' : 'primary'} disabled={!request || singleBusy} reason={!hasStats ? 'Enter at least one stat for the drop' : !rows.length ? 'No preset wears Set 1' : !anyGoal ? 'Add a goal to measure' : !realmGoals.length ? `No goal judges ${realm === 'oblivion' ? 'Oblivion' : 'base-realm'} drops` : !request ? 'No goal judges the chosen presets' : ''} loading={singleBusy} busyLabel="Checking…" onclick={() => checkDrop()}>
                  Check drop
                </Button>
                {#if singleBusy}<Button variant="ghost" onclick={() => cancelJob(singleJob.id)}>Cancel</Button>{/if}
              {/snippet}
            </Panel>
          </div>
          <div class="slot-verdict">
            <Panel title="Verdict by gear set" level="primary" scope="tool" stale={singleStale}>
              {#if !hasStats}
                <EmptyState title="No stats yet" text="Enter at least one stat for the drop to see verdicts." />
              {:else}
                {#if singleJob}
                  <RunProgress segments={segmentsOf(singleJob)} />
                  <RunPulse job={singleJob} />
                {/if}
                {#if singleJob?.status === 'failed'}
                  <Banner variant="error" lead="The check failed.">{singleJob.error}</Banner>
                {:else if singleJob?.status === 'cancelled'}
                  <Banner variant="info" lead="Cancelled.">A gear set shows a verdict once every check for it has finished. The rest show only the quick estimate.</Banner>
                {/if}
                {#if singleStale}
                  <Banner variant="warn" lead="Out of date.">The drop, your gear or the settings changed since this check. Check the drop again for up-to-date verdicts.</Banner>
                {/if}
                {#if !singleJob}
                  <Banner variant="estimate" lead="Not checked yet.">The figures below are quick estimates from auto-attacks only. Press Check drop for a real verdict.</Banner>
                {/if}
                {#if !rows.length}
                  <Banner variant="info" lead="Nothing to compare.">No preset wears Set 1. Switch Compare against to Both sets, or give a preset Set 1.</Banner>
                {:else if !anySheet}
                  <p class="hint">
                    These presets have no in-game stats entered, so the numbers come from the app's own calculation.
                    <button type="button" class="link" onclick={() => onNavigate('builds/sheet')}>Enter your in-game stats</button> for more exact results.
                  </p>
                {/if}
                <div class="cards">
                  {#each singleCards as c (c.setKey)}
                    <DropSetCard
                      card={c}
                      phase={stateOf(singleJob)}
                      onapply={(setKey) => applyTo(setKey)}
                      blocked={applyBlock}
                      onrunmore={singleJob?.status === 'finished' && !singleStale && runMoreRequest(request) ? runMoreSingle : null}
                    />
                  {/each}
                </div>
                {#if singleJob?.status === 'finished' && !singleStale}
                  <DropMetricTables cards={singleCards} />
                {/if}
              {/if}
            </Panel>
          </div>
        </div>
      </div>
    {:else}
      <div id="dc-panel-bag" role="tabpanel" class="stack">
        <Panel title="Loot bag" scope="tool">
          <p class="hint">
            Every item in an imported loot bag (or a full game profile) is tried in {dropSets === 'set1' ? 'Set 1 only' : 'every gear set'}. Items of another class are skipped.
          </p>
          <ImportPointer what="a loot bag" />
          {#if batchError}<Banner variant="error">{batchError}</Banner>{/if}
          <div class="bag-options">
            <div class="group">
              <div class="block">
                <span class="cap-label">Compare against</span>
                <SegmentedControl label="Compare against" value={dropSets} options={SETS} onchange={(v) => setPrefs({ dropSets: v })} />
              </div>
              <div class="block">
                <span class="cap-label">Effort</span>
                <SegmentedControl label="Effort" bind:value={precision} options={EFFORT} />
              </div>
            </div>
            <div class="group">
              <div class="option">
                <Checkbox checked={prefs.dropCombine} label="Also find the best combination" onchange={(v) => setPrefs({ dropCombine: v })} />
                <p class="hint">Checks the drops together: what is still worth equipping once the best ones are on.</p>
              </div>
              <div class="option">
                <Checkbox checked={prefs.dropQuality100} label="Also check each drop at Quality 100" onchange={(v) => setPrefs({ dropQuality100: v })} />
                <p class="hint">What a drop would be worth tempered to Quality 100: every secondary stat at its maximum for the item's level. Simulates each drop twice.</p>
              </div>
            </div>
          </div>
          {#if bagRequest}
            <RunEstimate bound="upper" fights={dropFights(bagRequest, DROP_PRECISION[precision].maxN)} />
            {#if prefs.dropCombine}<p class="hint" data-testid="combo-cost">The estimate covers checking each drop alone. The combination adds one more pass over the bag for each upgrade it takes.</p>{/if}
          {:else}
            <p class="hint" data-testid="run-estimate-bag">Run-time estimate appears once a loot bag is imported.</p>
          {/if}
        </Panel>

        {#if bag?.entries.length && (bag.combine || comboRaw)}
          <Panel title="Best combination" scope="tool" stale={bagStale}>
            {#if !comboRaw}
              <p class="hint" data-testid="combo-pending">
                {#if bagBusy}
                  Worked out once every drop has been checked alone: the best upgrade goes on, then the rest are checked again against it, until nothing more is an upgrade.
                {:else if bagJob}
                  The run stopped before the combination was worked out.
                {:else}
                  Add a goal under Single drop to judge these drops.
                {/if}
              </p>
            {:else if !combo.sets.length}
              <p class="hint" data-testid="combo-none">
                {applied.size ? 'Nothing left to combine.' : 'No drop is a clear upgrade on its own, so there is nothing to combine.'}
              </p>
            {:else}
              <p class="hint">
                The best upgrade is put on first, then every other drop is checked again against that gear, and so on until nothing more is a clear upgrade.
                A drop is only taken when no goal gets worse. A pair where neither drop is an upgrade by itself is not found.
                {#if comboPooled && quality === 'q100'}<span data-testid="combo-q100">This is the combination with every drop tempered to Quality 100.</span>{/if}
              </p>
              <div class="combos">
                {#each combo.sets as s (s.setKey)}
                  <section class="combo" data-combo={s.setKey} aria-label="Best combination for {s.setLabel}">
                    <span class="cap-label">Equip in {s.setLabel}</span>
                    <ol class="picks" data-testid="combo-picks">
                      {#each s.picks as p (p.entry.key)}
                        {@const a = aloneIn(p.entry, s.setKey)}
                        <li>
                          <div class="pick-line">
                            <span class="pick-id">
                              <span class="name" style:color="var(--rarity-{String(p.entry.item.rarity ?? '').toLowerCase()}-fg-on-raised, var(--text-ink))">{p.entry.name}</span>
                              <span class="meta">{entryMeta(p.entry)}</span>
                            </span>
                            {#if a}
                              <span class="pick-alone">
                                <span class="meta">Alone{aloneText(a) ? `: ${aloneText(a)}` : ''}</span>
                                <VerdictChip verdict={a.chip.verdict} label={a.chip.label} />
                              </span>
                            {/if}
                            <Button variant="ghost" size="small" onclick={() => showInList(p.entry)}>Show in list</Button>
                          </div>
                          {#if p.note || p.shared}<span class="meta">{[p.note, p.shared ? 'Also picked for another set' : ''].filter(Boolean).join(' · ')}</span>{/if}
                        </li>
                      {/each}
                    </ol>
                    {#if s.leftOut.length}
                      <span class="cap-label">Upgrades alone, not in the combination</span>
                      <ul class="picks" data-testid="combo-left-out">
                        {#each s.leftOut as l (l.entry.key)}
                          {@const a = aloneIn(l.entry, s.setKey)}
                          <li>
                            <div class="pick-line">
                              <span class="pick-id">
                                <span class="name" style:color="var(--rarity-{String(l.entry.item.rarity ?? '').toLowerCase()}-fg-on-raised, var(--text-ink))">{l.entry.name}</span>
                                <span class="meta">{entryMeta(l.entry)}</span>
                              </span>
                              {#if a}
                                <span class="pick-alone">
                                  <span class="meta">Alone{aloneText(a) ? `: ${aloneText(a)}` : ''}</span>
                                  <VerdictChip verdict={a.chip.verdict} label={a.chip.label} />
                                </span>
                              {/if}
                              <Button variant="ghost" size="small" onclick={() => showInList(l.entry)}>Show in list</Button>
                            </div>
                            <span class="meta">Left out: {l.reason}</span>
                          </li>
                        {/each}
                      </ul>
                    {/if}
                    {#if s.status === 'capped'}
                      <p class="hint">Stopped after {combo.rounds} passes. Apply these and Check again to look for more.</p>
                    {:else if s.status === 'cancelled'}
                      <p class="hint">Cancelled part-way: these are the picks so far.</p>
                    {/if}
                    {#if s.card}
                      <p class="hint" data-testid="combo-basis">
                        {s.confirmed
                          ? `The figures are all ${s.picks.length} drops together against your current gear, measured on a fresh set of fights.`
                          : 'One drop on its own: these are its figures from the list below.'}
                      </p>
                      <DropSetCard card={s.card} phase="idle" count={s.picks.length} onapply={() => applyCombo(s)} />
                    {:else if s.gone}
                      <p class="hint" data-testid="combo-gone">A drop in this combination left the list, so it needs a re-check. Check again to measure what is left.</p>
                    {:else}
                      <p class="hint">The combination as a whole was not measured.</p>
                    {/if}
                  </section>
                {/each}
              </div>
            {/if}
          </Panel>
        {/if}

        {#if !bag}
          <Panel title="Drops, best first" level="primary" scope="tool">
            <EmptyState title="No loot bag yet" text="Import a loot bag or a game profile to check every drop at once." />
          </Panel>
        {:else if !bag.entries.length}
          <Panel title="Drops, best first" level="primary" scope="tool">
            <Banner variant="warn" lead="No usable items in that loot bag.">
              {#each bag.skipped as sk, i (i)}<div>{sk.name}: {sk.reason}</div>{/each}
            </Banner>
          </Panel>
        {:else}
          <Panel title="Drops, best first" level="primary" scope="tool" stale={bagStale}>
            {#snippet meta()}
              {#if hasVariants}
                <SegmentedControl label="Judge drops" value={quality} options={QUALITY} onchange={(v) => { bagQuality = v; expandedKey = null; }} />
              {/if}
              <Checkbox bind:checked={hideDowngrades} label="Hide downgrades" />
              <Button variant="ghost" size="small" disabled={!shown.length} onclick={copyBag}>Copy summary</Button>
              {#if bagBusy}
                <Button variant="ghost" size="small" onclick={() => cancelJob(bagJob.id)}>Cancel</Button>
              {:else}
                <Button variant="secondary" size="small" disabled={!liveCount} onclick={() => runBatch(liveBag(), { all: bag.all })}>Check again</Button>
              {/if}
            {/snippet}
            {#if bagJob}<RunProgress segments={segmentsOf(bagJob)} /><RunPulse job={bagJob} />{/if}
            {#if screenedOut && !bagBusy}
              <p class="hint" data-testid="bag-screened">
                {screenedOut} drop{screenedOut === 1 ? '' : 's'} scored well below the best few of {screenedOut === 1 ? 'its' : 'their'} slot on the quick screen and {screenedOut === 1 ? 'was' : 'were'} not simulated.
                <Button variant="ghost" size="small" onclick={() => runBatch(liveBag(), { all: true })}>Check all</Button>
              </p>
            {/if}
            {#if appliedCount}
              <p class="hint" data-testid="bag-applied">{appliedCount} applied item{appliedCount === 1 ? '' : 's'} removed from the list.{liveCount ? ' Check again to compare the rest with your new gear.' : ''}</p>
            {/if}
            {#if bag.discarded}
              <p class="hint" data-testid="bag-discarded">{bag.discarded} drop{bag.discarded === 1 ? '' : 's'} left the bag in the game and {bag.discarded === 1 ? 'was' : 'were'} removed from the list.</p>
            {/if}
            <div class="summary" aria-label="Summary">
              <span class="v up"><span aria-hidden="true">▲</span> <span class="num">{counts.upgrade}</span> upgrade</span>
              <span class="v"><span aria-hidden="true">◆</span> <span class="num">{counts.sidegrade}</span> sidegrade</span>
              <span class="v down"><span aria-hidden="true">▼</span> <span class="num">{counts.downgrade}</span> downgrade</span>
              {#if counts.mixed}<span class="v side"><span class="num">{counts.mixed}</span> mixed</span>{/if}
              {#if counts.inconclusive}<span class="v side" data-count="inconclusive"><span class="num">{counts.inconclusive}</span> too close to call</span>{/if}
              <span class="v"><span class="num">{counts.pending}</span> pending</span>
              <span class="v"><span aria-hidden="true">!</span> <span class="num">{counts.skipped}</span> skipped</span>
            </div>
            {#if bagJob?.status === 'failed'}
              <Banner variant="error" lead="The check failed.">{bagJob.error}</Banner>
            {:else if bagJob?.status === 'cancelled'}
              <Banner variant="info" lead="Cancelled.">Unfinished drops show only the quick estimate.</Banner>
            {/if}
            {#if bagStale}
              <Banner variant="warn" lead="Out of date.">Your gear, presets or the gear sets compared changed since this check. Check again for up-to-date verdicts.</Banner>
            {/if}
            <p class="hint">
              {#if leadGoal}Judged by your goals; the chart shows {leadGoal.label}.{:else}Add a goal under Single drop to judge these drops.{/if}
              {bag.sets === 'set1' ? 'Compared against Set 1 only.' : 'Each drop shows its best gear set.'} A set's verdict covers every preset that wears it.
              {#if quality === 'q100'}
                <span data-testid="bag-q100-note">Each drop is judged as if tempered to Quality 100, against your gear as it is now; a drop already there, or with no secondary stat, is shown as dropped.</span>
              {/if}
            </p>

            <div class="tbl" role="table" aria-label="Drops: change on the first goal, with likely range">
              <div class="trow thead" role="row">
                <span role="columnheader" class="cap-label">Drop</span>
                <div role="columnheader"><ForestAxis domain={bagDomain} title={bagAxisTitle} format={(x) => `${x}`} /></div>
                <span role="columnheader" class="cap-label right">Change · likely range</span>
                <span role="columnheader" class="cap-label">Verdict</span>
              </div>
              {#each shown as r, i (r.entry.key)}
                {@const e = r.entry}
                {@const f = figures[i]}
                {@const chip = chipOf(r.best)}
                {@const open = expandedKey === e.key}
                {@const other = otherView(e)}
                <div class="trow rank" role="row" class:open data-entry={e.key}>
                  <div role="cell" class="item">
                    <button type="button" class="toggle" aria-expanded={open} aria-controls="dc-x-{i}" onclick={() => (expandedKey = open ? null : e.key)}>
                      <span class="chev" aria-hidden="true">{open ? '▾' : '▸'}</span>
                      <span>
                        <span class="name" style:color="var(--rarity-{String(e.item.rarity ?? '').toLowerCase()}-fg-on-raised, var(--text-ink))">{e.name}</span>
                        <span class="meta">{entryMeta(e)}</span>
                      </span>
                    </button>
                  </div>
                  <div role="cell">
                    {#if onAxis(f)}
                      <CIForest
                        domain={bagDomain}
                        est={f.est}
                        lo={f.lo}
                        hi={f.hi}
                        tone={bagTone(chip, f)}
                        label={f.kind === 'sim' ? `${e.name}: ${fig(f, f.est)}, likely range ${fig(f, f.lo)} to ${fig(f, f.hi)}` : `${e.name}: quick estimate ${signedPct(f.est, 1)}, no range`}
                      />
                    {/if}
                  </div>
                  <div role="cell" class="delta">
                    {#if f?.kind === 'sim'}
                      <span class="v num {bagTone(chip, f)}">{fig(f, f.est)}</span>
                      <span class="ci num">[{fig(f, f.lo)}, {fig(f, f.hi)}] · {fmtCount(f.n)} fights</span>
                    {:else if f}
                      <span class="est num">{signedPct(f.est, 1)}</span>
                      <span class="ci"><ProvenanceTag kind="estimate" /> no range</span>
                    {/if}
                    {#if other}
                      <span class="ci other" data-testid="other-quality">{other.label}: <span class="num">{other.text}</span> · {other.chip.label}</span>
                    {/if}
                  </div>
                  <div role="cell" class="vd">
                    <VerdictChip verdict={chip.verdict} label={r.best && r.best.basis === 'sim' ? `${chip.label} · ${setLabelOf(r.best.setKey)}` : chip.label} />
                  </div>
                </div>
                {#if open}
                  {@const lines = dropStatLines(e.item)}
                  <div class="expand" id="dc-x-{i}" role="region" aria-label="{e.name}: verdict by gear set">
                    {#if e.variantOf}
                      <p class="hint" data-testid="q100-basis">
                        Shown at Quality 100: every secondary stat at its maximum for item level {e.item.itemLevel}. Attack, Health and the Conduit are as dropped. Apply writes these Quality 100 stats, so temper the item in the game to match.
                      </p>
                    {/if}
                    <div class="drop-stats" data-testid="drop-stats" aria-label="Stats of {e.name}">
                      <dl class="stat-lines">
                        {#each lines.primary as l (l.label)}<div><dt>{l.label}</dt><dd class="stat-value">{l.text}</dd></div>{/each}
                      </dl>
                      {#if lines.secondary.length}
                        <dl class="stat-lines">
                          {#each lines.secondary as l, k (k)}<div><dt>{l.label}</dt><dd class="stat-value">{l.text}</dd></div>{/each}
                        </dl>
                      {:else}
                        <p class="hint">No secondary stats.</p>
                      {/if}
                    </div>
                    <div class="cards">
                      {#each cardsOf(r.order) as c (c.setKey)}
                        <DropSetCard
                          card={c}
                          phase={bagRowState}
                          onapply={(setKey) => applyEntry(e, setKey)}
                          onrunmore={bagJob?.status === 'finished' && !bagStale && bagNext() ? runMoreBag : null}
                        />
                      {/each}
                    </div>
                    <Button variant="ghost" size="small" onclick={() => loadFromBag(e)}>Open in Single drop</Button>
                  </div>
                {/if}
              {/each}
              {#each bag.skipped as sk, i (i)}
                <div class="trow skipped" role="row">
                  <div role="cell" class="item"><span class="name soft">{sk.name}</span><span class="meta">Skipped: {sk.reason}</span></div>
                  <span role="cell" class="vd"><span class="skip"><span aria-hidden="true">!</span> Skipped</span></span>
                </div>
              {/each}
            </div>
            {#if hideDowngrades && ranked.length && !shown.length}
              <p class="hint" data-testid="bag-all-hidden">Every drop is a downgrade, so none are shown.</p>
            {/if}
          </Panel>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .cap-label { font-size: var(--fs-12); font-weight: var(--fw-medium); color: var(--text-muted); }
  .page { display: grid; gap: var(--sp-4); min-width: 0; }
  /* Left: the drop (pick the slot, describe it) and the deep check. Right: what to measure and the verdict. */
  .grid { display: grid; grid-template-columns: minmax(22rem, 40rem) minmax(24rem, 1fr); gap: var(--gutter); align-items: start; }
  .col { display: flex; flex-direction: column; gap: var(--gutter); min-width: 0; }
  .stack { display: grid; gap: var(--gutter); min-width: 0; }
  .col > div { min-width: 0; }
  .slot-drop { container-type: inline-size; }
  /* Once a check has run, its verdict leads the column. */
  .grid.checked .results .slot-verdict { order: -1; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(30rem, 100%), 1fr)); gap: var(--sp-3); align-items: start; }
  .block { display: grid; gap: var(--sp-2); align-content: start; justify-items: start; }
  .row { display: flex; align-items: center; gap: var(--sp-3); flex-wrap: wrap; }
  .pick { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: var(--sp-4); }
  .edit { display: grid; gap: var(--sp-4); align-content: start; min-width: 0; padding-top: var(--sp-4); border-top: 1px solid var(--line-hairline); }
  .discard { display: flex; justify-content: flex-end; }
  @container (min-width: 30rem) {
    .pick { grid-template-columns: minmax(12rem, 16rem) minmax(0, 1fr); align-items: start; justify-items: stretch; }
  }
  .equipped { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--sp-2); align-content: start; width: 100%; min-width: 0; }
  .equipped li { display: grid; gap: var(--sp-2); padding: var(--sp-3); min-width: 0; }
  .eq-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-2); }
  .eq-set { font-size: var(--fs-13); font-weight: var(--fw-medium); color: var(--text-muted); }
  .eq-title { margin: 0; font-size: var(--fs-14); font-weight: var(--fw-medium); color: var(--r-up, var(--text-ink)); }
  .eq-stats { margin: 0; display: grid; gap: 2px; font-size: var(--fs-13); }
  .eq-stats div { display: flex; justify-content: space-between; align-items: baseline; gap: var(--sp-3); }
  .eq-stats dt { color: var(--text-soft); min-width: 0; }
  .eq-stats dd { margin: 0; color: var(--text-ink); }
  /* Measure: what to compare against | what to measure, then Effort across the panel */
  .measure { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr)); gap: var(--sp-4) var(--sp-6); }
  .group { display: grid; gap: var(--sp-4); align-content: start; min-width: 0; }
  .presets { max-width: 20rem; }
  .goals-group { grid-column: 1 / -1; gap: var(--sp-2); }
  .effort { grid-column: 1 / -1; justify-items: stretch; }
  .effort-line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-4); }
  .effort-line .hint { flex: 1 1 18rem; }
  .hint { color: var(--text-muted); font-size: var(--fs-13); margin: 0; max-width: 75ch; }
  .soft { color: var(--text-soft); }
  .basis { font-size: var(--fs-13); color: var(--text-muted); max-width: 75ch; }
  .basis summary { cursor: pointer; color: var(--accent-400); }
  .basis p { margin: var(--sp-2) 0 0; }
  .link { background: none; border: none; padding: 0; color: var(--accent-400); text-decoration: underline; cursor: pointer; font: inherit; }
  .bag-options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(22rem, 100%), 1fr)); gap: var(--sp-4) var(--sp-6); }
  .option { display: grid; gap: var(--sp-1); }
  .summary { display: flex; flex-wrap: wrap; gap: var(--sp-2); font-size: var(--fs-13); color: var(--text-soft); }
  .summary .v { padding: var(--sp-1) var(--sp-3); border-radius: var(--r-pill); background: var(--surface-3); }
  .summary .up { color: var(--verdict-up); }
  .summary .down { color: var(--verdict-down); }
  .summary .side { color: var(--verdict-side); }
  .tbl { display: grid; min-width: 0; }
  .trow {
    display: grid;
    grid-template-columns: minmax(180px, 1.3fr) minmax(160px, 2fr) minmax(130px, 1fr) minmax(130px, 0.9fr);
    gap: var(--sp-3);
    align-items: center;
    padding: var(--sp-2);
    border-bottom: 1px solid var(--line-hairline);
    min-width: 0;
  }
  .trow.thead { align-items: end; border-bottom-color: var(--line-rule); }
  .trow.rank.open { background: var(--surface-3); border-radius: var(--r-1) var(--r-1) 0 0; }
  .trow.skipped { grid-template-columns: minmax(180px, 1fr) auto; }
  .right { text-align: right; }
  .toggle { display: flex; gap: var(--sp-2); align-items: center; background: none; border: none; color: inherit; text-align: left; cursor: pointer; padding: 0; font: inherit; min-width: 0; min-height: var(--control-h); }
  .toggle:focus-visible { outline: var(--focus-width) solid var(--focus-ring); outline-offset: var(--focus-offset); }
  .name { display: block; font-weight: var(--fw-medium); font-size: var(--fs-14); overflow-wrap: anywhere; }
  .meta { display: block; font-size: var(--fs-12); color: var(--text-muted); }
  .delta { display: grid; justify-items: end; font-size: var(--fs-12); text-align: right; }
  .delta .v { font-size: var(--fs-14); font-weight: var(--fw-bold); color: var(--text-ink); }
  .delta .v.up { color: var(--verdict-up); }
  .delta .v.down { color: var(--verdict-down); }
  .delta .est,
  .delta .ci { color: var(--text-soft); }
  .skip { color: var(--status-warn); font-size: var(--fs-12); }
  .drop-stats { display: grid; gap: var(--sp-1); }
  .stat-lines { display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-4); margin: 0; font-size: var(--fs-13); }
  .stat-lines div { display: flex; gap: var(--sp-2); align-items: baseline; }
  .stat-lines dt { color: var(--text-soft); }
  .stat-lines dd { margin: 0; color: var(--text-ink); }
  .expand { padding: var(--sp-3) var(--sp-2) var(--sp-4); display: grid; gap: var(--sp-3); justify-items: start; border-bottom: 1px solid var(--line-hairline); }
  .expand > .cards,
  .expand > .drop-stats { justify-self: stretch; }
  .combos { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(30rem, 100%), 1fr)); gap: var(--sp-6); align-items: start; }
  .combo { display: grid; gap: var(--sp-2); align-content: start; min-width: 0; }
  .picks { margin: 0; padding-left: var(--sp-5); display: grid; gap: var(--sp-2); }
  .picks li { min-width: 0; }
  .pick-line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-1) var(--sp-3); }
  .pick-id { flex: 1 1 12rem; min-width: 0; }
  .pick-alone { display: inline-flex; align-items: center; gap: var(--sp-2); }
  .pick-alone .meta { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  @media (max-width: 1279px) {
    .grid { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 700px) {
    /* one column: the panels order themselves, and a verdict comes first */
    .col { display: contents; }
    .grid.checked .slot-verdict { order: -1; }
    .slot-deep { order: 1; }
    .trow { grid-template-columns: minmax(0, 1fr); }
    .trow.thead > span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .delta { justify-items: start; text-align: left; }
    .toggle { min-height: var(--hit); }
  }
</style>
