<script>
  /**
   * CharacterGearPage.svelte - C3: gear and enchant stones (ia.md §5.9). Sub-tabs Set 1 / Set 2 / Oblivion,
   * each with an Equipment tab (paper doll + item editor + socket line) and an Enchant stones tab.
   * The base realm edits Set 1 and Set 2 (9 slots each, one shared stone pool); the Oblivion realm
   * edits its single 12-slot loadout and its own stone pool (gear.md §1/§8, stones.md §4). The
   * `realm` prop pins the realm and hides the set tabs.
   *
   * Each item is scored for a spec of the character's class (features/gearScore.js), on the same
   * leaderboard stat priorities and spec choice as Pet Cores (uiState.js coreScoreSpec).
   *
   * On the Enchant stones tab, stones no build can use are marked Surplus (features/stoneVerdict.js) and have
   * their own Show filter. Each stone also says in how many saved Optimiser results the best build socketed it
   * (stoneUsage over character.runs), how well its stats suit the spec picked for gear (features/stoneGrade.js),
   * and what it is worth on the latest Stat weights result of this session (features/statWeights.js stoneWorth
   * over the job's result; Builds > Stat sheet runs it). Grade and Worth put every stone at the same quality and
   * Amplify level; only "Worth now" reads it as it stands.
   *
   * The base realm also has named stone sets (gear/StoneSets.svelte): while one is edited, StoneSetEditor takes the
   * form's place and the grid fills the set. DefenceReminder shows on both tabs. Under the sets, the stone check
   * (gear/StoneCheck.svelte) simulates which stones to keep, level or grind; its latest finished result marks the tiles
   * and adds the three marks to the Show filter.
   */
  import { tick, untrack } from 'svelte';
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { EQUIP_SETS, otherGodstoneEffect } from '../../lib/model/equipment.js';
  import { dropAscension } from '../../lib/model/drop.js';
  import { forgeStackExcess } from '../../lib/model/forge.js';
  import { FORGE_STAT_STACK_LIMIT } from '../../lib/game/forge.js';
  import { slotsForRealm, socketSlots } from '../../lib/game/gear.js';
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import { STONE_TYPES } from '../../lib/game/stones.js';
  import Tabs from '../ui/Tabs.svelte';
  import Panel from '../ui/Panel.svelte';
  import Select from '../ui/Select.svelte';
  import Button from '../ui/Button.svelte';
  import ConfirmButton from '../ConfirmButton.svelte';
  import { notify } from '../../lib/notify.svelte.js';
  import SlotSilhouette from '../gear/SlotSilhouette.svelte';
  import ItemEditor from '../gear/ItemEditor.svelte';
  import StoneGrid from '../gear/StoneGrid.svelte';
  import StoneForm from '../gear/StoneForm.svelte';
  import StoneSets from '../gear/StoneSets.svelte';
  import StoneCheck from '../gear/StoneCheck.svelte';
  import { markText, MARK_LABEL } from '../gear/stoneCheckView.js';
  import { stoneMarks } from '../../lib/features/stoneCheck.js';
  import StoneSetEditor from '../gear/StoneSetEditor.svelte';
  import DefenceReminder from '../gear/DefenceReminder.svelte';
  import { STONE_SET_SIZE, usableStones } from '../../lib/model/stoneSets.js';
  import { STONE_COLOR, slotLabel, statLabel, formatStatValue, stoneFullLabel } from '../gear/gearFormat.js';
  import { stoneStatValue } from '../../lib/engine/sources/stones.js';
  import { stoneImage } from '../../lib/assets/stones.js';
  import { coreScoreBasis } from '../../lib/features/coreScore.js';
  import { gearScore } from '../../lib/features/gearScore.js';
  import { loadUi, saveUi } from '../../lib/uiState.js';
  import { stoneVerdicts, stoneUsage } from '../../lib/features/stoneVerdict.js';
  import { stoneWorth } from '../../lib/features/statWeights.js';
  import { stoneGrade } from '../../lib/features/stoneGrade.js';
  import { jobsStore, isStale } from '../../lib/jobs.svelte.js';
  import { scaleFormat } from '../statWeights/statWeightsView.js';

  // `tab` is the optional third hash segment: 'stones' opens the Enchant stones tab, 'oblivion' the Oblivion set.
  let { realm: realmProp = null, tab = null } = $props();

  const character = $derived(rosterStore.current);
  // opens on the gear of the realm the character is in; the 'oblivion' tab segment asks for that set
  let setTab = $state(untrack(() => (tab === 'oblivion' || activeRealmOf(rosterStore.current) === 'oblivion' ? 'oblivion' : 'set1')));
  let view = $state('equipment');
  let selectedSlot = $state('WEAPON');
  let selectedStoneId = $state(null);
  let filterType = $state('');
  let sortBy = $state('default');
  let show = $state('all');

  let priorityData = $state.raw(null);
  import('../../data/statPriority.json').then(
    (m) => (priorityData = m.default),
    () => {}, // no data: items show the roll only
  );
  let scoreSpec = $state(loadUi().coreScoreSpec);
  const basis = $derived(priorityData && character ? coreScoreBasis(priorityData, character.class, character.level, scoreSpec) : null);
  const specOptions = $derived(basis ? basis.specs.map((s) => ({ value: s.spec, label: s.specName })) : []);
  function pickSpec(v) {
    scoreSpec = v;
    saveUi({ coreScoreSpec: v });
  }

  const unlocked = $derived(character?.oblivion?.unlocked === true);
  const setKey = $derived(realmProp === 'oblivion' ? 'oblivion' : setTab === 'oblivion' && !unlocked ? 'set1' : setTab);
  const realm = $derived(setKey === 'oblivion' ? 'oblivion' : 'base');
  const setMeta = $derived(EQUIP_SETS.find((s) => s.key === setKey));
  const equip = $derived(character?.equipment[setKey]);
  const pool = $derived(realm === 'oblivion' ? character?.oblivionEnchantStones : character?.enchantStones);
  /** The sets whose sockets draw from this realm's stone pool. */
  const poolSets = $derived(
    EQUIP_SETS.filter((s) => s.realm === realm).map((s) => ({ key: s.key, label: s.label, enchantSlots: character.equipment[s.key].enchantSlots, riftSocket: character.equipment[s.key].riftSocket })),
  );
  const verdicts = $derived(stoneVerdicts(pool, poolSets));
  const surplusDust = $derived([...verdicts.values()].reduce((sum, v) => sum + v.dust, 0));
  const usage = $derived(stoneUsage(character?.runs, character?.ownedSince));
  const poolResults = $derived(usage.results[realm]);
  /** id -> {picked, results} for every active stone a result's search had; a stone no result has had is left out. */
  const usageById = $derived(
    new Map((pool ?? []).filter((s) => s.activated).map((s) => [s.id, usage.of(s.id, realm)]).filter(([, u]) => u)),
  );
  /** This session's Stat weights results for this character and realm, newest first, one per preset and goal. */
  const weightsJobs = $derived.by(() => {
    const seen = new Set();
    return [...jobsStore.list].reverse().filter((j) => {
      if (j.tool !== 'stat-weights' || j.request?.characterId !== character?.id || j.request?.realm !== realm || !j.result?.stats?.length) return false;
      const key = `${j.request.presetId}|${j.request.goalId}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
  });
  let worthJobId = $state(null);
  /** The result the stones are scored on: the picked one while it exists, else the latest. */
  const weightsJob = $derived(weightsJobs.find((j) => j.id === worthJobId) ?? weightsJobs[0] ?? null);
  /** A PVP result scores the stones on its first table: the contested opponents, else how close the lost fights end. */
  const viewNote = (v) => (!v ? '' : `, ${v.kind === 'bucket' ? `${v.label.toLowerCase()} opponents` : `against ${v.label}`}${v.measure === 'margin' ? ' by health margin' : ''}`);
  const basisOf = (j) => `${j.request.goalLabel ?? j.result.label}${viewNote(j.result.views?.[0])} for ${j.request.presetName ?? 'a preset'}`;
  const worth = $derived(new Map(weightsJob ? (pool ?? []).map((s) => [s.id, stoneWorth(s, weightsJob.result)]).filter(([, v]) => v) : []));
  const worthFormat = $derived(scaleFormat(weightsJob?.result?.scale, weightsJob?.result?.unit));
  const worthBasis = $derived(weightsJob ? basisOf(weightsJob) : '');
  const isRift = $derived(realm === 'oblivion');
  /** What every stone of the pool is raised to for the grade and the worth: a pool holds Oblivion stones only, or none. */
  const FULL = $derived(stoneFullLabel(isRift ? 'OBLIVION' : null));
  const NOT_GRADED = $derived(isRift ? 'Quality, Amplify and rarity do not count' : 'Quality and Amplify do not count');
  const stoneGrades = $derived(new Map((pool ?? []).map((s) => [s.id, stoneGrade(s, basis?.weights ?? null, character.class)]).filter(([, g]) => g)));
  const stoneGradeTitle = (g) =>
    `How high ${basis?.spec.specName} players rank the stats this stone drew, against the best it could have drawn. ${NOT_GRADED}: any stone can be raised to ${FULL}. PVP Attack, PVP Defense and Oblivion Power are not graded.${g.unrated.length ? ` No leaderboard data for ${g.unrated.map(statLabel).join(' and ')}, so left out.` : ''}`;
  /** The stone checks of this session for this character, newest first: the marks come from the last one that finished. */
  const checks = $derived(realm === 'base' ? [...jobsStore.list].reverse().filter((j) => j.tool === 'stone-check' && j.request?.characterId === character?.id) : []);
  const checked = $derived(checks.find((j) => j.status === 'finished' && j.result) ?? null);
  const marks = $derived(checked ? stoneMarks(checked.result, character) : new Map());
  const markTexts = $derived(new Map([...marks].map(([id, m]) => [id, markText(m, checked.result.fights)])));
  const marked = (mark) => new Set([...marks].filter(([, m]) => m.mark === mark).map(([id]) => id));
  const SHOWN = $derived({
    all: null,
    ...(marks.size ? { keep: marked('keep'), level: marked('level'), grind: marked('grind') } : {}),
    surplus: new Set(verdicts.keys()),
    unpicked: new Set([...usageById].filter(([, u]) => u.picked.all === 0).map(([id]) => id)),
  });
  const showOptions = $derived(
    [
      ['all', 'All'],
      ...(marks.size ? Object.entries(MARK_LABEL) : []),
      ['surplus', 'Surplus (never used)'],
      ['unpicked', 'Never picked by the Optimiser'],
    ].map(([value, label]) => ({ value, label: `${label} (${SHOWN[value]?.size ?? pool?.length ?? 0})` })),
  );
  const slot = $derived(slotsForRealm(realm).includes(selectedSlot) ? selectedSlot : 'WEAPON');
  const slotList = $derived(slotsForRealm(realm));
  const scores = $derived(Object.fromEntries(slotList.map((s) => [s, gearScore(equip?.items[s], basis?.weights ?? null, realm)])));
  const grades = $derived(Object.fromEntries(slotList.map((s) => [s, scores[s]?.grade ?? null])));
  /** Stats more gems and seals of this set carry than the game allows. */
  const excess = $derived(forgeStackExcess(equip));
  const slotIndex = $derived(slotList.indexOf(slot));
  /** Moves the selection by `delta` slots, wrapping at both ends. */
  function stepSlot(delta) {
    selectedSlot = slotList[(slotIndex + delta + slotList.length) % slotList.length];
  }
  /** `[` / `]` step through slots, except while typing in a field. */
  function onLayoutKey(e) {
    if (e.key !== '[' && e.key !== ']') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest('input, select, textarea, [contenteditable="true"]')) return;
    e.preventDefault();
    stepSlot(e.key === ']' ? 1 : -1);
  }
  const usersOf = (key) =>
    key === 'oblivion' ? [] : character.presets.filter((p) => p.equipmentSet === (key === 'set2' ? 2 : 1)).map((p) => p.name);
  /** Base realm only: the other base set, and whether it has anything to copy. */
  const otherKey = $derived(setKey === 'set1' ? 'set2' : setKey === 'set2' ? 'set1' : null);
  const otherLabel = $derived(EQUIP_SETS.find((s) => s.key === otherKey)?.label);
  const otherHasItems = $derived(!!otherKey && Object.values(character.equipment[otherKey].items).some(Boolean));
  function copyFromOther() {
    const from = otherLabel;
    if (rosterStore.copyEquipmentSet(otherKey, setKey)) notify(`Copied ${from} to ${setMeta.label}.`, { kind: 'success' });
  }

  // ---- stone sets (base realm) ----
  let editingId = $state(null);
  const editing = $derived(realm === 'base' ? (character?.stoneSets.sets.find((s) => s.id === editingId) ?? null) : null);
  function editSet(id) {
    editingId = id;
    selectedStoneId = null;
  }
  /** Open one stone beside the grid, from a list above it. */
  function showStone(id) {
    editingId = null;
    show = 'all';
    filterType = '';
    selectedStoneId = id;
    tick().then(() => document.querySelector('.stone-tile.selected')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }));
  }
  /** Socket a stone set in the app; the game is not touched. */
  function putSet(set, key = setKey) {
    const n = rosterStore.wearStoneSet(set.id, key);
    if (n) notify(`${set.name} is in ${EQUIP_SETS.find((s) => s.key === key).label} in the app: ${n} stone${n === 1 ? '' : 's'} swapped. Socket ${n === 1 ? 'it' : 'them'} in the game too.`, { kind: 'success' });
  }

  const setTabs = $derived([
    { id: 'set1', label: 'Set 1', sub: usersOf('set1').length ? `used by ${usersOf('set1').join(', ')}` : 'unused' },
    { id: 'set2', label: 'Set 2', sub: usersOf('set2').length ? `used by ${usersOf('set2').join(', ')}` : 'unused' },
    { id: 'oblivion', label: 'Oblivion', sub: unlocked ? 'own loadout and stones' : undefined, disabled: !unlocked, reason: 'Unlock Oblivion on Overview first' },
  ]);
  const viewTabs = $derived([
    { id: 'equipment', label: 'Equipment' },
    { id: 'stones', label: 'Enchant stones', count: pool.length },
  ]);

  /** Slot -> colour of the stone socketed there in the selected set (dot on the silhouette). */
  const stoneColors = $derived.by(() => {
    const out = {};
    for (const s of socketSlots(setKey)) {
      const stone = pool?.find((x) => x.id === equip?.enchantSlots[s]);
      out[s] = stone ? STONE_COLOR[stone.type]?.color : null;
    }
    return out;
  });
  const equippedStoneId = $derived(socketSlots(setKey).includes(slot) ? (equip?.enchantSlots[slot] ?? null) : null);
  const equippedStone = $derived(pool.find((s) => s.id === equippedStoneId) ?? null);
  const socketable = $derived(socketSlots(setKey).includes(slot));
  const typeName = (t) => STONE_TYPES.find((x) => x.enum === t)?.name ?? t;
  const typeOptions = $derived([
    { value: '', label: 'All types' },
    ...STONE_TYPES.filter((t) => (realm === 'oblivion' ? t.enum === 'OBLIVION' : t.enum !== 'OBLIVION')).map((t) => ({ value: t.enum, label: t.name })),
  ]);

  // Switching sets inside a realm keeps the stone selection (the pool is shared); switching realms cannot.
  let lastRealm = untrack(() => realm);
  $effect(() => {
    if (realm !== lastRealm) {
      lastRealm = realm;
      selectedStoneId = null;
      filterType = '';
      show = 'all';
    }
  });
  $effect(() => {
    if (selectedStoneId && !pool.some((s) => s.id === selectedStoneId)) selectedStoneId = null;
  });
  $effect(() => {
    if (tab === 'stones') view = 'stones';
  });
</script>

{#if character}
  <!-- The set tabs already say which presets use each set. Under them: the segmented view switch, and the copy action
       at the far end. -->
  {#if realmProp === 'oblivion'}
    <h2 class="pinned-title">Oblivion Gear</h2>
  {:else}
    <Tabs items={setTabs} bind:value={setTab} label="Equipment sets" idPrefix="gear-set" />
  {/if}
  <div class="toolbar">
    <div class="view-seg"><Tabs items={viewTabs} bind:value={view} label="Gear sections" idPrefix="gear-view" /></div>
    {#if realm === 'oblivion'}
      <p class="scope-line">One loadout. The rest of the active preset carries over into the Oblivion realm.</p>
    {/if}
    {#if otherKey}
      <div class="copy">
        <ConfirmButton
          variant="ghost"
          size="small"
          label="Copy from {otherLabel}"
          confirmLabel="Confirm copy"
          prompt="Replaces every item and stone socket in {setMeta.label}."
          disabled={!otherHasItems}
          onConfirm={copyFromOther}
        />
      </div>
    {/if}
  </div>

  {#if realm === 'base'}
    <div class="reminder"><DefenceReminder {character}>
      {#snippet action(gap)}<Button size="small" onclick={() => putSet(gap.set, gap.setKey)}>Put them back in</Button>{/snippet}
    </DefenceReminder></div>
  {/if}

  {#if view === 'equipment'}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_interactive_supports_focus -->
    <div class="layout" role="tabpanel" id="gear-view-panel-equipment" onkeydown={onLayoutKey}>
      <div class="silhouette-col">
        <SlotSilhouette
          items={equip.items}
          {realm}
          cls={character.class}
          label={setMeta.label}
          selectedSlot={slot}
          {stoneColors}
          {grades}
          onSelect={(s) => {
            selectedSlot = s;
          }}
        />
        {#if specOptions.length}
          <div class="score-for">
            <Select label="Score for" options={specOptions} value={basis.spec.spec} onchange={pickSpec} />
            <p class="muted">
              {#if basis.weights}
                Graded on {basis.spec.specName} leaderboard stat priorities, levels <span class="mono">{basis.bracket.key}</span>, and each secondary's roll.
              {:else}
                No leaderboard stat priorities for {basis.spec.specName} yet, so items show the roll only.
              {/if}
            </p>
          </div>
        {/if}
      </div>

      <Panel title={slotLabel(character.class, slot)} scope={realm === 'oblivion' ? 'oblivion' : null}>
        {#snippet meta()}
          <span class="step">
            <Button variant="ghost" size="small" aria-label="Previous slot" title="Previous slot ([)" onclick={() => stepSlot(-1)}>&lsaquo;</Button>
            <span class="step-count mono">Slot {slotIndex + 1} of {slotList.length}</span>
            <Button variant="ghost" size="small" aria-label="Next slot" title="Next slot (])" onclick={() => stepSlot(1)}>&rsaquo;</Button>
          </span>
        {/snippet}
        <div class="editor">
          <ItemEditor
            value={equip.items[slot]}
            {realm}
            {slot}
            class={character.class}
            showSlotLabel={false}
            ascension={dropAscension(character) || null}
            score={scores[slot]}
            specName={basis?.spec.specName ?? ''}
            godstone={equip.godstones?.[slot] ?? null}
            godstoneTaken={otherGodstoneEffect(equip, slot)}
            ongodstone={(g) => rosterStore.setGodstone(setKey, slot, g)}
            slotForge={equip.forge?.[slot] ?? null}
            onslotforge={(f) => rosterStore.setSlotForge(setKey, slot, f)}
            onchange={(item) => rosterStore.setEquipmentItem(setKey, slot, item)}
          />
          {#if excess.length}
            <p class="excess" role="status" data-testid="forge-excess">
              The game allows {FORGE_STAT_STACK_LIMIT} gems and seals with the same stat in a gear set. {setMeta.label} has {excess.map((e) => `${e.count} with ${statLabel(e.stat)}`).join(', ')}.
            </p>
          {/if}
        </div>
        {#snippet footer()}
          <div class="socket-foot">
            {#if !socketable}
              <span class="muted">This slot has no stone socket (sockets are on the 9 base slots).</span>
            {:else if equippedStone}
              {@const stoneArt = stoneImage(equippedStone.type)}
              <span class="socket-line">
                {#if stoneArt}<img class="socket-art" src={stoneArt} alt="" />{/if}
                {slotLabel(character.class, slot)} socket: <strong>{typeName(equippedStone.type)}</strong>
                {#if !equippedStone.activated}<em>(inactive)</em>{/if}
                {#each equippedStone.stats as st (st.type)}
                  <span class="mono stat">{statLabel(st.type)} {formatStatValue(st.type, stoneStatValue(equippedStone, st))}</span>
                {/each}
              </span>
              <span class="socket-actions">
                <Button variant="ghost" size="small" onclick={() => rosterStore.unsocketStone(setKey, slot)}>Unsocket</Button>
                <Button
                  variant="ghost"
                  size="small"
                  onclick={() => {
                    selectedStoneId = equippedStone.id;
                    view = 'stones';
                  }}>Change</Button
                >
              </span>
            {:else}
              <span class="socket-line">{slotLabel(character.class, slot)} socket: empty</span>
              <Button variant="ghost" size="small" onclick={() => (view = 'stones')}>Choose a stone</Button>
            {/if}
          </div>
        {/snippet}
      </Panel>
    </div>
  {:else}
    <div class="stones-panel" role="tabpanel" id="gear-view-panel-stones">
      {#if realm === 'base'}
        <StoneSets {character} {setKey} setLabel={setMeta.label} editingId={editing?.id ?? null} onedit={editSet} onput={(set) => putSet(set)} />
        <StoneCheck {character} run={checks[0] ?? null} done={checked} {marks} onselect={showStone} />
      {/if}
      <Panel title={realm === 'oblivion' ? 'Oblivion stones' : 'Stones for Set 1 and Set 2'} scope={realm === 'oblivion' ? 'oblivion' : null}>
        <div class="stones-layout">
          <div class="form-col">
            {#if editing}
              {#key editing.id}<StoneSetEditor {character} set={editing} onedit={editSet} />{/key}
            {:else}{#key realm}
              <StoneForm
                {realm}
                stones={pool}
                cls={character.class}
                {setKey}
                setLabel={setMeta.label}
                selectedSlot={slot}
                canSocket={socketable}
                {selectedStoneId}
                onSelect={(id) => (selectedStoneId = id)}
              />
            {/key}{/if}
          </div>
          <div class="grid-col">
            <div class="grid-controls">
              <Select label="Type" options={typeOptions} bind:value={filterType} />
              <Select
                label="Sort"
                options={[
                  { value: 'default', label: 'Socketed, then rarity' },
                  { value: 'quality', label: 'Quality' },
                  { value: 'grade', label: 'Grade' },
                  { value: 'picked', label: 'Most picked' },
                  { value: 'worth', label: `Worth at ${FULL}` },
                  { value: 'worthNow', label: 'Worth now' },
                ]}
                bind:value={sortBy}
              />
              <Select label="Show" options={showOptions} bind:value={show} />
              {#if specOptions.length}
                <Select label="Grade for" options={specOptions} value={basis.spec.spec} onchange={pickSpec} />
              {/if}
              {#if weightsJobs.length > 1}
                <Select label="Worth on" options={weightsJobs.map((j) => ({ value: j.id, label: basisOf(j) }))} value={weightsJob.id} onchange={(v) => (worthJobId = v)} />
              {/if}
            </div>
            {#if verdicts.size}
              <p class="hint" data-testid="surplus-hint">
                <span class="mono">{verdicts.size}</span> {verdicts.size === 1 ? 'stone is' : 'stones are'} surplus: no build can use {verdicts.size === 1 ? 'it' : 'them'}, so
                {verdicts.size === 1 ? 'it is' : 'they are'} free to grind for <span class="mono">{surplusDust}</span> Stone Dust.
              </p>
            {/if}
            <p class="hint" data-testid="usage-hint">
              {#if poolResults.all === 0}
                No saved Optimiser result has searched {realm === 'oblivion' ? 'Oblivion stones' : 'stones'} yet. Once one has, each stone says how often the best build socketed it.
              {:else}
                Each stone says how often the best build of a saved Optimiser result socketed it:
                <span class="mono">{poolResults.all}</span> {poolResults.all === 1 ? 'result' : 'results'} searched {realm === 'oblivion' ? 'Oblivion stones' : 'stones'}. A stone counts from the first result known to have had it, so a new one says nothing until it has been in a run. It covers only the targets you have run.
              {/if}
            </p>
            {#if basis}
              <p class="hint" data-testid="grade-hint">
                {#if basis.weights}
                  The grade says how well a stone's stats suit {basis.spec.specName}, on leaderboard stat priorities for levels <span class="mono">{basis.bracket.key}</span>. {NOT_GRADED}, so a new stone and a built one compare fairly.
                {:else}
                  No leaderboard stat priorities for {basis.spec.specName} yet, so stones have no grade.
                {/if}
              </p>
            {/if}
            <p class="hint" data-testid="worth-hint">
              {#if weightsJob}
                Worth is each stone's own gain on {worthBasis}, from {weightsJobs.length > 1 ? 'the Stat weights result picked above' : 'the latest Stat weights result'}{#if isStale(weightsJob)}&nbsp;(out of date: the preset changed since){/if}.
                It is given with every stone at {FULL}, and as the stone is now. It adds up the stone's stats one stone at a time, so it does not see a stat flattening across several stones.{#if isRift}&nbsp;Rarity counts through the base Attack, base Health and Oblivion Power it gives.{/if}
              {:else}
                Run Stat weights on Builds &gt; Stat sheet to see what each stone is worth on a goal.
              {/if}
            </p>
            <StoneGrid
              stones={pool}
              sets={poolSets}
              cls={character.class}
              {selectedStoneId}
              {equippedStoneId}
              typeFilter={filterType}
              {sortBy}
              {verdicts}
              usage={usageById}
              only={SHOWN[show] ?? null}
              grades={stoneGrades}
              gradeTitle={stoneGradeTitle}
              {worth}
              {worthFormat}
              worthTitle={weightsJob ? `This stone's stats, each as a share of a full roll after Amplify, times that stat's worth per roll on ${worthBasis}. ${isRift ? 'Its rarity adds base Attack, base Health and Oblivion Power, measured the same way. ' : ''}At ${FULL} every stone has had all it can get, so all stones compare alike. A stat with no clear effect counts 0.` : ''}
              onSelect={(id) => (selectedStoneId = id)}
              picked={editing ? new Set(editing.stoneIds) : null}
              pickFull={!!editing && usableStones(character, editing).length >= STONE_SET_SIZE}
              onPick={(id) => rosterStore.toggleStoneInSet(editing.id, id)}
              marks={markTexts}
            />
          </div>
        </div>
      </Panel>
    </div>
  {/if}
{/if}

<style>
  .pinned-title { margin: 0; }
  .toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-2) var(--sp-4); margin: var(--sp-3) 0 var(--sp-4); }
  .copy { margin-left: auto; }
  .scope-line { font-size: var(--fs-13); color: var(--text-muted); margin: 0; max-width: 75ch; }
  /* The second tab row reads as a segmented control; it is still a tablist. */
  .view-seg { max-width: 100%; }
  .view-seg :global(.tabs) { display: inline-flex; max-width: 100%; gap: 2px; padding: 3px; border-radius: var(--r-2); background: var(--surface-1); box-shadow: none; isolation: isolate; }
  .view-seg :global(.tab) { height: calc(var(--control-h) - 6px); border-radius: var(--r-1); }
  .view-seg :global(.tab:hover) { background: var(--surface-2); }
  .view-seg :global(.tab[aria-selected='true']) { background: transparent; color: var(--accent-200); }
  .view-seg :global(.tab[aria-selected='true']::after) { inset: 0; height: auto; z-index: -1; border-radius: var(--r-1); background: var(--surface-4); }
  .layout { display: grid; grid-template-columns: 22rem minmax(0, 1fr); gap: var(--gutter); align-items: start; }
  /* a soft surface under the doll, so it stands on something */
  .silhouette-col { min-width: 0; display: flex; flex-direction: column; align-items: center; gap: var(--sp-4); padding: var(--sp-4); border-radius: var(--r-3); background: var(--surface-2); }
  .score-for { display: grid; gap: var(--sp-1); width: 100%; max-width: 19rem; }
  .score-for p { margin: 0; }
  .step { display: inline-flex; align-items: center; gap: var(--sp-2); }
  .step-count { font-size: var(--fs-12); color: var(--text-muted); }
  .excess { margin: var(--sp-3) 0 0; font-size: var(--fs-13); color: var(--status-warn); }
  .socket-foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-3); }
  .socket-line { font-size: var(--fs-13); color: var(--text-soft); display: inline-flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; }
  .socket-line strong { font-weight: var(--fw-medium); color: var(--text-ink); }
  .socket-actions { display: inline-flex; gap: var(--sp-2); }
  .socket-art { width: 24px; height: 24px; object-fit: contain; }
  .stat { color: var(--text-muted); font-size: var(--fs-12); }
  .muted { color: var(--text-muted); font-size: var(--fs-13); }
  .reminder:not(:empty) { margin-bottom: var(--gutter); }
  .stones-panel { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gutter); }
  .stones-layout { display: grid; grid-template-columns: minmax(14rem, 19rem) minmax(0, 1fr); gap: var(--gutter); align-items: start; margin-top: var(--sp-1); }
  /* the grid of stones is long: the form for the picked one stays beside it */
  .form-col { position: sticky; top: calc(var(--sticky-top) + var(--sp-3)); max-height: calc(100vh - var(--sticky-top) - var(--sp-6)); overflow-y: auto; padding: var(--sp-1); margin: calc(-1 * var(--sp-1)); min-width: 0; }
  .grid-col { display: grid; gap: var(--sp-3); min-width: 0; align-content: start; }
  .hint { margin: 0; max-width: 75ch; font-size: var(--fs-13); color: var(--text-muted); }
  .grid-controls { display: flex; flex-wrap: wrap; gap: var(--sp-3); }
  @media (max-width: 900px) {
    .layout, .stones-layout { grid-template-columns: minmax(0, 1fr); }
    .form-col { position: static; max-height: none; }
    .score-for { text-align: center; }
  }
</style>
