<script>
  /**
   * VerifyFightLog.svelte - the Verify tab (ia.md §3.4, §5.19): an exported server fight response
   * checked against the engine's rules for that fight (features/verifyLog.js: arena, dungeon, Village
   * Raid, World Boss, Fortress Boss, Celestial Trial, Hell Crusade). The server's dice are not ours, so only what does not depend on
   * them is compared exactly. Each rule reports pass, fail or skipped; a skipped rule compared nothing,
   * and the report says so rather than counting it as a pass.
   *
   * The log says which fight it is but not which step, boss or affinity was fought, nor whose sheet
   * fought it: those are picked here, and a rule that needs one that is not set reports skipped.
   */
  import { untrack } from 'svelte';
  import {
    FIGHT_KINDS, DUNGEON_OPTIONS, RAID_OPTIONS, STEP_OPTIONS, FLOOR_OPTIONS, AFFINITY_OPTIONS, FORTRESS_OPTIONS, oblivionRunOf,
    detectFightKind, verifyFightLog, describeFight, fightKindLabel, fortressGroupOf, isPveKind, celestialSeatOf, celestialPartnersOf, crusadeRunOf, crusadeSeatOf, crusadePartnersOf, arenaOpponentOf, bestArenaCheck, bestRealmCheck,
  } from '../../lib/features/verifyLog.js';
  import { opponentFighter, missingStats } from '../../lib/features/duel.js';
  import Panel from '../ui/Panel.svelte';
  import ImportPointer from '../import/ImportPointer.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import Select from '../ui/Select.svelte';
  import Button from '../ui/Button.svelte';
  import Banner from '../ui/Banner.svelte';

  /**
   * `duel`: what the Duel tab has picked (`{presetId, opponent}`, the opponent null when it is "All opponents").
   * An Arena log is checked against the opponent it was fought with when that one is saved, else the tab's,
   * and against whichever of the character's presets fits it: the game fights with the preset active there.
   * No log names the realm it was fought in, so with Oblivion unlocked the gear of both is tried and the one that
   * fits is named (features/verifyLog.js realmsOfLog).
   * @type {{fighters?: {attacker: Object, defender: Object, label: string}|null, handoff?: {text: string, n: number}|null, pickOne?: boolean, character?: Object|null, duel?: {presetId: string, opponent: Object|null}|null}}
   */
  let { fighters = null, handoff = null, pickOne = false, character = null, duel = null } = $props();

  const NOT_SET = { value: '', label: 'Not set' };
  const withNotSet = (options) => [NOT_SET, ...options];
  const kindOptions = FIGHT_KINDS.map((k) => ({ value: k.id, label: k.label }));

  let text = $state('');
  let kind = $state('arena');
  let detected = $state(null); // the fight the loaded log says it is; null when it does not say
  let useFighters = $state(false);
  let presetPick = $state(null);
  let target = $state({ dungeon: '', raid: '', step: '', floor: '', affinity: '', group: '' });
  let report = $state(null);
  let checkedAs = $state(''); // what the shown report was held against
  let partnerNames = $state([]); // Celestial, party Crusade: the partners whose saved build was checked
  let crusadeSeats = $state(1); // Crusade: the party size of the checked run
  let arenaInfo = $state(null); // Arena: which preset and opponent the check picked, and why
  let error = $state('');

  const STATUS = { pass: ['✓', 'Pass'], fail: ['✕', 'Fail'], skipped: ['–', 'Skipped'] };
  const skipped = $derived(report ? report.rules.filter((r) => r.status === 'skipped') : []);
  const loaded = $derived(!!text.trim());
  const pve = $derived(isPveKind(kind));
  const presets = $derived(character?.presets ?? []);
  /** " in Oblivion gear", only for a character that has two realms to tell apart. */
  const inGear = (realm) => (character?.oblivion?.unlocked ? ` in ${realm === 'oblivion' ? 'Oblivion' : 'base'} gear` : '');
  const preset = $derived(presets.find((p) => p.id === presetPick) ?? presets.find((p) => p.id === character?.activePresetId) ?? presets[0] ?? null);
  const presetOptions = $derived(presets.map((p) => ({ value: p.id, label: p.name })));
  const kindHint = $derived(
    !loaded ? ''
      : !detected ? 'The log does not say which fight it is. Pick it here.'
        : detected === kind ? 'Read from the log.' : `The log looks like ${fightKindLabel(detected)}.`,
  );
  const fightersLabel = $derived(
    pve
      ? preset ? 'Check against one of my presets' : 'Check against one of my presets (no character is selected)'
      : arenaAuto ? (pickOne ? 'Check against my presets and the opponent fought (a saved one, or pick one opponent first)' : 'Check against my presets and the opponent fought')
        : fighters ? `Check against these fighters: ${fighters.label}` : pickOne ? 'Check against the duel fighters (pick one opponent first)' : 'Check against the duel fighters (set up a duel first)',
  );
  // an Arena log picks its own sides when the character has a preset and an opponent to try
  const arenaAuto = $derived(!!character && presets.length > 0 && (character.opponents ?? []).length > 0);
  const canUseFighters = $derived(pve ? !!preset : arenaAuto || !!fighters);

  /** @param {boolean} fresh  a newly loaded log: read the fight (and the fortress) from it first */
  function check(source = text, fresh = false) {
    error = '';
    report = null;
    let parsed;
    try {
      parsed = JSON.parse(source);
    } catch {
      error = 'That file could not be read. Choose a fight log exported from the game.';
      return;
    }
    if (fresh) {
      detected = detectFightKind(parsed);
      kind = detected ?? 'arena';
      const group = fortressGroupOf(parsed);
      if (group) target.group = group;
      // a Celestial log is about the user's own rows: check it against their preset straight away
      // (a Crusade too: a solo run is replayed whole with the preset, a party run from the user's seat)
      if ((kind === 'celestial' || kind === 'crusade') && presets.length) useFighters = true;
      // an Oblivion floor names itself by its mob's Max Health; it is the user's own fight too
      if (kind === 'oblivion') {
        const floor = oblivionRunOf(parsed).floor;
        if (floor) target.floor = floor;
        if (presets.length) useFighters = true;
      }
    }
    arenaInfo = null;
    try {
      if (kind === 'arena' && arenaAuto) {
        const fought = arenaOpponentOf(parsed, character.opponents);
        const opp = fought ?? duel?.opponent ?? null;
        if (fresh && opp) useFighters = true;
        const best = useFighters && opp ? bestArenaCheck(parsed, { character, opponent: opp, prefer: duel?.presetId ?? null }) : null;
        if (best) {
          const nameOf = (id) => presets.find((p) => p.id === id)?.name ?? 'a preset';
          arenaInfo = {
            preset: `${nameOf(best.presetId)}${inGear(best.realm)}`, opponent: opp.name || 'Opponent', known: !!fought, named: typeof parsed.opponentId === 'string',
            tab: duel?.presetId && duel.presetId !== best.presetId ? nameOf(duel.presetId) : '',
            others: best.tried.filter((x) => x.presetId !== best.presetId || x.realm !== best.realm).map((x) => `${nameOf(x.presetId)}${inGear(x.realm)}: ${x.differences} difference${x.differences === 1 ? '' : 's'}`),
          };
          report = best.report;
          checkedAs = `${describeFight(kind, {})}, against ${arenaInfo.preset} vs ${arenaInfo.opponent}`;
          return;
        }
      }
      const seat = kind === 'celestial' ? celestialSeatOf(parsed, character?.name) : null;
      const run = kind === 'crusade' ? crusadeRunOf(parsed) : null;
      const picked = {
        dungeon: target.dungeon, raid: target.raid, step: Number(target.step) || 0, floor: Number(target.floor) || 0, affinity: target.affinity, group: target.group,
        ...(seat ? { member: seat.name ?? undefined, difficulty: seat.difficulty ?? undefined } : {}),
        ...(run ? { difficulty: run.difficulty ?? undefined, mythicPlus: run.mythicPlus, seats: run.seats, member: crusadeSeatOf(parsed, character?.name).name ?? undefined } : {}),
      };
      const against = useFighters && canUseFighters;
      crusadeSeats = run?.seats ?? 1;
      // a partner saved as an opponent (imported from that player's Rankings profile) is checked too
      const others = kind === 'celestial' ? celestialPartnersOf(parsed, character?.name) : kind === 'crusade' ? crusadePartnersOf(parsed, character?.name) : [];
      const partners = others.map((p) => {
        const o = p.playerId ? (character?.opponents ?? []).find((x) => x.imported?.playerId === p.playerId) : null;
        const fighter = o ? opponentFighter(o) : null;
        return fighter && missingStats(fighter).length === 0 ? { index: p.index, name: p.name ?? o.name, fighter } : null;
      }).filter(Boolean);
      partnerNames = partners.map((p) => p.name);
      const best = against && pve ? bestRealmCheck(parsed, { character, presetId: preset.id, kind, target: picked, partners }) : null;
      report = best?.report ?? verifyFightLog(parsed, { kind, target: picked, partners, ...(against ? { attacker: fighters.attacker, defender: fighters.defender } : {}) });
      checkedAs = `${describeFight(kind, picked)}${against ? `, against ${best ? `${preset.name}${inGear(best.realm)}` : fighters.label}` : ''}`;
    } catch (e) {
      error = `Could not check this log: ${e.message}`;
    }
  }
  /** A changed choice re-runs the check on the loaded log, so the report always matches the fields. */
  const recheck = () => { if (loaded) check(); };

  // Another character: its own presets and opponents are what the loaded log is held against now.
  let checkedFor = character?.id ?? null;
  $effect(() => {
    const id = character?.id ?? null;
    if (id === checkedFor) return;
    checkedFor = id;
    untrack(() => { presetPick = null; recheck(); });
  });

  // A fight log from the import dialog: load its text and check it at once (once per handoff).
  let seen = 0;
  $effect(() => {
    if (!handoff || handoff.n === seen) return;
    seen = handoff.n;
    text = handoff.text;
    check(handoff.text, true);
  });

</script>

<div class="panes" data-testid="replay-check">
  <Panel title="Fight log" level="primary" scope="tool">
    <ImportPointer what="a fight log" />
    <p class="note" data-testid="log-state">{loaded ? 'A fight log is loaded.' : 'No fight log imported yet.'}</p>
    <div class="fields" data-testid="verify-setup">
      <Select label="Fight" options={kindOptions} bind:value={kind} hint={kindHint} onchange={recheck} />
      {#if kind === 'dungeon'}
        <div class="two">
          <Select label="Dungeon" options={withNotSet(DUNGEON_OPTIONS)} bind:value={target.dungeon} onchange={recheck} />
          <Select label="Step" options={withNotSet(STEP_OPTIONS)} bind:value={target.step} onchange={recheck} />
        </div>
      {:else if kind === 'raid'}
        <div class="two">
          <Select label="Village Raid" options={withNotSet(RAID_OPTIONS)} bind:value={target.raid} onchange={recheck} />
          <Select label="Step" options={withNotSet(STEP_OPTIONS)} bind:value={target.step} onchange={recheck} />
        </div>
      {:else if kind === 'oblivion'}
        <Select label="Floor" options={withNotSet(FLOOR_OPTIONS)} bind:value={target.floor} onchange={recheck} />
      {:else if kind === 'worldBoss'}
        <Select label="Affinity" options={withNotSet(AFFINITY_OPTIONS)} bind:value={target.affinity} onchange={recheck} />
      {:else if kind === 'fortressBoss'}
        <Select label="Fortress" options={withNotSet(FORTRESS_OPTIONS)} bind:value={target.group} onchange={recheck} />
      {/if}
      <Checkbox bind:checked={useFighters} disabled={!canUseFighters} label={fightersLabel} onchange={recheck} />
      {#if pve && useFighters && preset}
        <Select label="Preset" options={presetOptions} value={preset.id} onchange={(v) => { presetPick = v; recheck(); }} hint="Use the preset you fought with, as it was then." />
      {/if}
    </div>
    <p class="note" data-testid="campaign-note">Campaign is not listed: the game fights it on your device and sends no log.</p>
    {#snippet footer()}
      <Button variant="primary" size="block" disabled={!loaded} onclick={() => check()}>Check log again</Button>
    {/snippet}
  </Panel>

  <Panel title="Replay report" level="primary" scope="tool">
    {#if error}
      <Banner variant="error">{error}</Banner>
    {:else if !report}
      <p class="note">Nothing checked yet. The report lists every rule with its status and what it compared.</p>
    {:else}
      <div class="headline">
        <h3 data-testid="replay-verdict">{report.ok ? 'No rule failed' : `${report.totalMismatches} difference${report.totalMismatches === 1 ? '' : 's'} found`}</h3>
        <p data-testid="replay-checked">Checked as {checkedAs}.</p>
        {#if skipped.length}
          <p data-testid="replay-skipped">
            {skipped.length} rule{skipped.length === 1 ? '' : 's'} skipped: nothing was compared for {skipped.length === 1 ? 'it' : 'them'}, so
            {skipped.length === 1 ? 'it is' : 'they are'} not counted as passes.
          </p>
        {/if}
      </div>
      {#if kind === 'worldBoss'}
        <Banner variant="estimate">
          The game server runs the World Boss fight and not all of its rules are known. Where a rule's note says it used the app's model, a
          failure means the app's estimate differs from this log.
        </Banner>
      {/if}
      {#if kind === 'celestial'}
        <Banner variant="estimate">
          The game server runs the Celestial Trial, and each member is checked from their own seat: boss HP, add HP and the other member's
          fate are taken from the log. {partnerNames.length ? `${partnerNames.join(' and ')} is checked from the saved opponent of that name.` : 'Your partner is not checked: the app has no saved opponent imported from that player.'}
        </Banner>
      {/if}
      {#if arenaInfo}
        <Banner variant={arenaInfo.known ? 'info' : 'estimate'}>
          <span data-testid="arena-sides">
            {#if arenaInfo.known}
              This fight was against {arenaInfo.opponent}, one of your saved opponents.
            {:else if arenaInfo.named}
              The opponent of this fight is not among your saved opponents, so it is checked against {arenaInfo.opponent}, the Duel tab's
              pick. Unless that is who you fought, differences are expected: open the opponent in Rankings to save their build.
            {:else}
              The log does not say who was fought, so it is checked against {arenaInfo.opponent}, the Duel tab's pick. Unless that is who
              you fought, differences are expected.
            {/if}
            The game fights with the preset active there; of yours, {arenaInfo.preset} fits this log best{arenaInfo.others.length ? ` (${arenaInfo.others.join('; ')})` : ''}.{arenaInfo.tab ? ` The Duel tab has ${arenaInfo.tab} picked.` : ''}
          </span>
        </Banner>
      {/if}
      {#if kind === 'crusade'}
        <Banner variant="estimate">
          {#if crusadeSeats > 1}
            <span data-testid="crusade-party">
              The game server runs the Crusade, and each member is checked from their own seat: the boss's HP, whom it swings at and the
              other members' fate are taken from the log. {partnerNames.length ? `${partnerNames.join(' and ')} is checked from the saved opponent of that name.` : 'Your partners are not checked: the app has no saved opponent imported from those players.'}
              Only one party log from the game has tested this check so far, so a difference can still be the check's own.
            </span>
          {:else}
            The game server runs the Crusade. The app replays the whole run with your preset, taking each crit, block, blind and stun from
            the log, and compares every row. Use the preset as it was in that run: a mount, gear or talent changed since shows up as differences.
          {/if}
        </Banner>
      {/if}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrollable region must be keyboard reachable) -->
      <div class="scroll" tabindex="0" role="region" aria-label="Rule results">
        <table class="stat-table" data-testid="replay-rules">
          <thead><tr><th scope="col">Rule</th><th scope="col">Status</th><th scope="col" class="r">Checked</th><th scope="col" class="r">Failed</th><th scope="col">Note</th></tr></thead>
          <tbody>
            {#each report.rules as r (r.rule)}
              <tr class={r.status}>
                <th scope="row" class="lbl">{r.rule}</th>
                <td><span class="st {r.status}"><span aria-hidden="true">{STATUS[r.status]?.[0] ?? '?'}</span> {STATUS[r.status]?.[1] ?? r.status}</span></td>
                <td class="r num">{r.checked}</td>
                <td class="r num">{r.failed}</td>
                <td class="note-cell">{r.note ?? ''}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if report.mismatches.length}
        <ul class="mismatches">
          {#each report.mismatches as m, i (i)}
            <li><span class="num">{m.rule}{m.index !== undefined ? ` #${m.index}` : ''}</span> {m.message}</li>
          {/each}
        </ul>
      {/if}
    {/if}
  </Panel>
</div>

<style>
  .panes { display: grid; grid-template-columns: minmax(280px, var(--setup-w)) minmax(0, 1fr); gap: var(--gutter); align-items: start; }
  @media (max-width: 1100px) { .panes { grid-template-columns: minmax(0, 1fr); } }
  .fields { display: grid; gap: var(--sp-3); }
  .two { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--sp-2); }
  .note { color: var(--text-muted); font-size: var(--fs-13); margin: 0; max-width: 75ch; }
  .headline h3 { margin: 0; font-size: var(--fs-16); }
  .headline p { margin: var(--sp-1) 0 0; color: var(--text-soft); font-size: var(--fs-13); }
  .scroll { overflow: auto; }
  table { border-collapse: collapse; width: 100%; font-size: var(--fs-13); }
  th, td { padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--line-hairline); text-align: left; vertical-align: top; }
  thead th { color: var(--text-muted); font-size: var(--fs-12); }
  .r { text-align: right; }
  .lbl { font-weight: 400; color: var(--text-soft); font-family: var(--font-ui); }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  .note-cell { color: var(--text-soft); min-width: 160px; }
  .st { white-space: nowrap; }
  .st.fail { color: var(--verdict-down); }
  .st.skipped { color: var(--text-muted); }
  .mismatches { margin: 0; padding-left: var(--sp-5); font-size: var(--fs-13); color: var(--text-soft); }
</style>
