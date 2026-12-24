<script>
  /**
   * OpponentPanel.svelte - the T4 editor for one saved opponent (ia.md §3.4, §5.19): name, class and
   * spec, the stat sheet typed from the arena profile, and the combat loadout. An opponent has no
   * gear, so its sheet IS its stat block. The rows it leaves blank are listed with the neutral value
   * the duel reads for them (data-model.md §7); the three rows with no neutral value are the
   * "Needs" line. Writes go through rosterStore.updateOpponent / setOpponentSheet (re-normalised).
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { SPECS, classLabel } from '../../lib/game/classes.js';
  import { sheetKeysForClass } from '../../lib/engine/pipeline/sheet.js';
  import { MAX_OPPONENTS } from '../../lib/model/opponents.js';
  import { NEUTRAL_VALUE_TEXT } from '../../lib/engine/pvp/resolver.js';
  import { opponentFighter, missingStats, defaultedLabels, requiredStatsText } from '../../lib/features/duel.js';
  import Chip from '../Chip.svelte';
  import ConfirmButton from '../ConfirmButton.svelte';
  import SheetTable from '../builds/SheetTable.svelte';
  import Panel from '../ui/Panel.svelte';
  import Banner from '../ui/Banner.svelte';
  import Button from '../ui/Button.svelte';
  import OpponentLoadout from './OpponentLoadout.svelte';
  import PasteSheetDialog from '../builds/PasteSheetDialog.svelte';
  import { deleteOpponentWithUndo } from '../../lib/deleteUndo.js';

  let { opponent, onRemoved = () => {}, onRestored = () => {} } = $props();

  const keys = $derived(sheetKeysForClass(opponent.class, 'base').filter((k) => k !== 'totalDominion'));
  const fighter = $derived(opponentFighter(opponent));
  const missing = $derived(missingStats(fighter));
  const blank = $derived(defaultedLabels(fighter.defaulted));
  const full = $derived(rosterStore.current.opponents.length >= MAX_OPPONENTS);

  function onSheetChange(key, value) {
    const next = { ...opponent.sheet.values };
    if (value === null) delete next[key];
    else next[key] = value;
    rosterStore.setOpponentSheet(opponent.id, next);
  }

  let pasteOpen = $state(false);

  function remove() {
    if (deleteOpponentWithUndo(opponent, onRestored)) onRemoved();
  }
</script>

<div data-testid="opponent-editor">
  <Panel title={opponent.name} level="primary" scope="tool">
    {#snippet meta()}
      <Button variant="ghost" size="small" disabled={full} onclick={() => rosterStore.duplicateOpponent(opponent.id)}>Duplicate</Button>
      <ConfirmButton size="small" label="Delete" prompt="Delete this opponent?" onConfirm={remove} />
    {/snippet}

    {#if missing.length}
      <Banner variant="warn" lead={`${requiredStatsText()}.`}>
        <span data-testid="opponent-needs">Not entered yet: {missing.join(', ')}. A duel cannot start until they are.</span>
      </Banner>
    {/if}
    {#if blank.length}
      <Banner variant="info" lead={NEUTRAL_VALUE_TEXT.bannerLead}>
        <span data-testid="opponent-defaulted">The duel reads these as 0 (Crit Damage as 150%): {blank.join(', ')}.</span>
      </Banner>
    {/if}

    <div class="identity">
    <div class="group">
      <label class="lbl" for="opp-name-{opponent.id}">Name</label>
      <input
        id="opp-name-{opponent.id}"
        type="text"
        aria-label="Opponent name"
        value={opponent.name}
        onblur={(e) => rosterStore.updateOpponent(opponent.id, { name: e.currentTarget.value })}
        onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </div>

    <div class="group">
      <span class="lbl">Class and spec</span>
      <div class="chips">
        {#each SPECS as s (s.key)}
          <Chip
            label={`${classLabel(s.class)} · ${s.name}`}
            size="compact"
            selected={opponent.spec === s.key}
            onClick={() => rosterStore.updateOpponent(opponent.id, { class: s.class, spec: s.key })}
          />
        {/each}
      </div>
      <p class="note">Changing class or spec removes sigils and glyphs the new spec cannot use.</p>
    </div>
    </div>

    <div class="group section">
      <div class="lbl-row">
        <h3>Stat sheet</h3>
        <Button variant="ghost" size="small" data-testid="opponent-paste" onclick={() => (pasteOpen = true)}>Paste stats</Button>
      </div>
      <div class="sheet-grid">
      <p class="note">
        Type the numbers from the opponent's arena profile. In plain-number rows "." separates thousands ("48.124" is 48124); in percentage
        rows it is a decimal point. The app adds the PVP Health buff (x8 at level 50 up to x24 at level 95) itself, so enter plain Health.
      </p>
      <div class="sheet-col">
        <SheetTable {keys} playerClass={opponent.class} values={opponent.sheet.values} computed={null} onChange={onSheetChange} />
      </div>
      </div>
    </div>

    <div class="section">
      <h3>Loadout</h3>
      <OpponentLoadout {opponent} />
    </div>
  </Panel>
</div>

<PasteSheetDialog
  bind:open={pasteOpen}
  {keys}
  values={opponent.sheet.values}
  playerClass={opponent.class}
  onapply={(v) => rosterStore.setOpponentSheet(opponent.id, v)}
/>

<style>
  .identity { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-4) var(--sp-6); align-items: start; }
  @media (min-width: 1280px) { .identity { grid-template-columns: minmax(0, 260px) minmax(0, 1fr); } }
  .group { display: grid; gap: var(--field-gap); min-width: 0; align-content: start; }
  .section { display: grid; gap: var(--sp-2); min-width: 0; padding-top: var(--sp-4); border-top: 1px solid var(--line-hairline); }
  h3 { margin: 0; }
  .section { container-type: inline-size; }
  .sheet-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); align-items: start; }
  .sheet-col { min-width: 0; display: grid; gap: var(--sp-2); }
  /* the table is as wide as its figures, so how to type them stands beside it where there is room */
  @container (min-width: 640px) {
    .sheet-grid { grid-template-columns: auto minmax(0, 1fr); gap: var(--sp-6); }
    .sheet-col { order: -1; }
    .sheet-grid .note { position: sticky; top: calc(var(--sticky-top) + var(--sp-4)); }
  }
  .lbl-row { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); }
  .lbl { font-size: var(--fs-12); line-height: var(--field-label-h); font-weight: var(--fw-medium); color: var(--text-muted); }
  .chips { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  .note { color: var(--text-muted); font-size: var(--fs-13); max-width: 75ch; margin: 0; }
  input[type='text'] { height: var(--control-h); padding: 0 var(--sp-3); width: 100%; max-width: 320px; }
  input[type='text']:hover { border-color: var(--line-control-hover); }
  @media (pointer: coarse), (max-width: 700px) { input[type='text'] { height: var(--hit); } }
</style>
