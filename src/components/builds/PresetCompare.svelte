<script>
  /**
   * PresetCompare.svelte - B1 (ia.md §5.7): one column per preset, one row per property. Stat rows show
   * the effective value (the entered sheet when it applies, else the model) and the "Stats come from" row
   * says which. Stats and the gear row are those of the realm the character is in, as on the Stat Sheet; a sheet the build has moved on from reads Stale. Clicking a loadout cell makes its preset active and opens Loadout. Clicking a column's name makes that
   * preset active (G2). Move left / right, Duplicate and Delete are per column, and say why they are disabled.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import { computePresetStats } from '../../lib/build/stats.js';
  import { sheetKeysForClass } from '../../lib/engine/pipeline/sheet.js';
  import { MIN_PRESETS, MAX_PRESETS } from '../../lib/model/presets.js';
  import { checkPreset, relicSlotCap, sigilSlotCap } from '../../lib/model/legality.js';
  import Panel from '../ui/Panel.svelte';
  import Button from '../ui/Button.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import ProvenanceTag from '../ui/ProvenanceTag.svelte';
  import ConfirmButton from '../ConfirmButton.svelte';
  import { SET_LABELS, petLabel, mountLabel, talentSetLabel, transcendenceLabel, filledSlots } from './presetLabels.js';
  import { effectiveTranscendencePreset } from '../../lib/model/legality.js';
  import { statText } from './statText.js';
  import { orderStats } from '../../lib/ui/statOrder.js';
  import { go } from '../../lib/router.svelte.js';
  import { deletePresetWithUndo } from '../../lib/deleteUndo.js';

  let { character, setStatus = () => {} } = $props();

  let diffOnly = $state(false);

  const HEADLINE = [
    'totalAttack', 'totalHp', 'totalAttackSpeed', 'totalCritChance', 'totalCritDamage',
    'totalDoubleHit', 'totalLifesteal', 'totalPenetration',
  ];
  const LABEL = {
    totalAttack: 'Attack', totalHp: 'Health', totalAttackSpeed: 'Attack speed', totalCritChance: 'Crit chance',
    totalCritDamage: 'Crit damage', totalDoubleHit: 'Double hit', totalLifesteal: 'Lifesteal', totalPenetration: 'Penetration',
  };

  const presets = $derived(character.presets);
  const realm = $derived(activeRealmOf(character));
  const shown = $derived(new Set(sheetKeysForClass(character.class)));
  const stats = $derived(Object.fromEntries(presets.map((p) => [p.id, computePresetStats(character, p.id, { realm })])));
  const relicCap = $derived(relicSlotCap(character.level, character.extraRelicSlots));

  function boardOf(p) {
    const b = effectiveTranscendencePreset(character, p);
    return b ? (transcendenceLabel(character, b.id) ?? b.name ?? 'Board') : 'None';
  }

  const rows = $derived.by(() => {
    const out = [];
    for (const key of orderStats(HEADLINE, character.class)) {
      if (!shown.has(key)) continue;
      const raw = presets.map((p) => stats[p.id].effective[key]);
      const nums = raw.filter((v) => typeof v === 'number' && Number.isFinite(v));
      const top = Math.max(...nums);
      // Every headline stat is higher-is-better; a tie (or a lone value) marks nobody.
      const marks = nums.length > 1 && Math.min(...nums) < top;
      out.push({
        id: key, label: LABEL[key], mono: true,
        cells: raw.map((v) => statText(key, v)),
        best: raw.map((v) => marks && v === top),
      });
    }
    out.push(
      { id: 'gear', edit: true, label: 'Gear set', cells: presets.map((p) => (realm === 'oblivion' ? `Oblivion · ${filledSlots(character, 'oblivion')} items` : `${SET_LABELS[p.equipmentSet]} · ${filledSlots(character, `set${p.equipmentSet}`)} items`)) },
      { id: 'talents', edit: true, label: 'Talent set', cells: presets.map((p) => talentSetLabel(character, p.talentSet)) },
      { id: 'pet', edit: true, label: 'Pet', cells: presets.map((p) => petLabel(character, p.petId) ?? 'None') },
      { id: 'mount', edit: true, label: 'Mount', cells: presets.map((p) => mountLabel(character, p.mountId) ?? 'None') },
      { id: 'relics', edit: true, label: 'Relics', cells: presets.map((p) => `${p.relicIds.length} of ${relicCap}`) },
      {
        id: 'sigils',
        edit: true,
        label: 'Sigils',
        cells: presets.map((p) => {
          const n = p.sigilSpecies.length + (p.utilitySigilSpecies ? 1 : 0) + (p.ancientSigilSpecies ? 1 : 0);
          return `${n} equipped (${p.sigilSpecies.length + (p.ancientSigilSpecies ? 1 : 0)} of ${sigilSlotCap(character.level, character.class)} slots)`;
        }),
      },
      { id: 'board', edit: true, label: 'Transcendence board', cells: presets.map(boardOf) },
      { id: 'checks', label: 'Issues', cells: presets.map((p) => String(checkPreset(character, p).length)), checks: true },
    );
    return diffOnly ? out.filter((r) => new Set(r.cells).size > 1) : out;
  });

  const atMax = $derived(presets.length >= MAX_PRESETS);
  const atMin = $derived(presets.length <= MIN_PRESETS);

  function addPreset() {
    if (!rosterStore.addPreset()) setStatus(`At most ${MAX_PRESETS} presets.`);
  }
  /** Make the preset active and open Loadout, where its choices are changed. */
  function edit(p) {
    rosterStore.setActivePreset(p.id);
    go('#/builds/loadout');
  }
  function rename(p, e) {
    const name = e.target.value;
    if (name.trim()) rosterStore.renamePreset(p.id, name);
    else e.target.value = p.name;
  }
</script>

<Panel title="Compare presets" level="primary" scope="preset">
  {#snippet meta()}
    <Checkbox bind:checked={diffOnly} label="Differences only" />
    <Button variant="secondary" size="small" disabled={atMax} reason={atMax ? `At most ${MAX_PRESETS} presets` : ''} onclick={addPreset}>
      New preset
    </Button>
  {/snippet}
  {#if realm === 'oblivion'}
    <p class="realm" data-testid="compare-realm"><span aria-hidden="true">◆</span> Stats use your <b>Oblivion gear</b>, which every preset shares. Switch to the base realm to compare the presets' own gear sets.</p>
  {/if}
  <p class="scroll-hint">Scroll sideways to see every preset. The property names stay in view.</p>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrollable region must be focusable) -->
  <div class="scroll" tabindex="0" role="region" aria-label="Preset comparison, scrolls sideways on narrow screens">
    <table class="compare" data-testid="preset-compare" style="--cols: {presets.length}">
      <thead>
        <tr>
          <th scope="col" class="sticky"><span class="visually-hidden">Property</span></th>
          {#each presets as p, i (p.id)}
            {@const active = p.id === character.activePresetId}
            <th scope="col" class:active data-preset-id={p.id}>
              <button type="button" class="colname" aria-pressed={active} onclick={() => rosterStore.setActivePreset(p.id)}>
                {p.name}
              </button>
              {#if active}<span class="active-tag">Active</span>{/if}
              <input
                class="rename"
                type="text"
                aria-label={`Rename ${p.name}`}
                value={p.name}
                onblur={(e) => rename(p, e)}
                onkeydown={(e) => e.key === 'Enter' && e.target.blur()}
              />
              <div class="actions">
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Move ${p.name} left`}
                  disabled={i === 0}
                  reason={i === 0 ? 'Already first' : ''}
                  onclick={() => rosterStore.movePreset(p.id, -1)}>←</Button
                >
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Move ${p.name} right`}
                  disabled={i === presets.length - 1}
                  reason={i === presets.length - 1 ? 'Already last' : ''}
                  onclick={() => rosterStore.movePreset(p.id, 1)}>→</Button
                >
                <Button
                  variant="ghost"
                  size="small"
                  disabled={atMax}
                  reason={atMax ? `At most ${MAX_PRESETS} presets` : ''}
                  onclick={() => rosterStore.duplicatePreset(p.id)}>Duplicate</Button
                >
                <ConfirmButton
                  variant="danger"
                  size="small"
                  label="Delete"
                  confirmLabel="Confirm delete"
                  prompt={`Delete ${p.name}?`}
                  disabled={atMin}
                  onConfirm={() => deletePresetWithUndo(p)}
                />
              </div>
            </th>
          {/each}
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" class="lbl sticky">Stats come from</th>
          {#each presets as p (p.id)}
            {@const s = stats[p.id]}
            <td data-testid="source-chip">
              {#if s.source === 'sheet'}<ProvenanceTag kind="sheet" />{/if}
              {#if s.sheetStatus === 'stale'}<ProvenanceTag kind="stale" />{/if}
              {#if s.source !== 'sheet'}<ProvenanceTag kind="model" />{/if}
            </td>
          {/each}
        </tr>
        {#each rows as r (r.id)}
          <tr data-row={r.id}>
            <th scope="row" class="lbl sticky">{r.label}</th>
            {#each r.cells as c, i (presets[i].id)}
              <td class:num={r.mono} class:diff={new Set(r.cells).size > 1} class:best={r.best?.[i]}>
                {#if r.edit}
                  <button type="button" class="cell-link" aria-label={`Edit ${r.label} of ${presets[i].name}`} onclick={() => edit(presets[i])}>{c}</button>
                {:else}{c}{/if}{#if r.best?.[i]}<span class="visually-hidden"> (highest)</span>{/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#snippet footer()}
    <span class="hint">
      Bold marks the highest value in each stat row. {presets.length} of {MAX_PRESETS} presets. You need at least {MIN_PRESETS} and can have up to {MAX_PRESETS}.
      Change what a preset uses in <a href="#/builds/loadout">Loadout</a>. Its in-game stats are in <a href="#/builds/sheet">Stat Sheet</a>.
    </span>
  {/snippet}
</Panel>

<style>
  .realm { margin: 0 0 var(--sp-2); color: var(--text-soft); font-size: var(--fs-13); }
  .realm b, .realm span { color: var(--scope-oblivion); }
  .scroll { overflow-x: auto; max-width: 100%; }
  .scroll-hint { display: none; margin: 0 0 var(--sp-2); font-size: var(--fs-12); color: var(--text-muted); }
  /* The property column stays put while the preset columns scroll under it. */
  th.sticky { position: sticky; left: 0; z-index: 1; background: var(--surface-2); }
  thead th.sticky { background: var(--surface-3); }
  /* Columns sized to what they hold (a preset column is a column of values, not a third of the screen), so
     values being compared sit close together; more presets widen the table and the wrapper scrolls. */
  table.compare { width: max-content; max-width: none; border-collapse: collapse; font-size: var(--fs-13); min-width: 520px; }
  thead th {
    text-align: left;
    vertical-align: top;
    padding: var(--sp-3);
    background: var(--surface-3);
    border-bottom: 1px solid var(--line-rule);
    width: 19rem;
    min-width: 150px;
  }
  thead th.sticky { width: 13rem; }
  thead th.active { box-shadow: inset 0 3px 0 var(--brass-400); background: var(--surface-4); }
  .colname {
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: var(--fs-14);
    font-weight: var(--fw-bold);
    color: var(--text-ink);
  }
  .colname:hover { text-decoration: underline; }
  .active-tag {
    margin-left: var(--sp-2);
    font-size: var(--fs-11);
    font-weight: var(--fw-heavy);
    letter-spacing: var(--track-label);
    text-transform: uppercase;
    color: var(--verdict-up);
  }
  .rename { display: block; width: 100%; margin-top: var(--sp-2); }
  .actions { display: flex; gap: var(--sp-2); margin-top: var(--sp-2); flex-wrap: wrap; }
  td, tbody th {
    padding: var(--sp-2) var(--sp-3);
    border-bottom: 1px solid var(--line-hairline);
    color: var(--text-ink);
    font-weight: inherit;
    text-align: left;
    vertical-align: middle;
  }
  /* row headers name a property; not the global th micro label */
  tbody th.lbl { font-family: var(--font-ui); font-size: var(--fs-13); font-weight: var(--fw-regular); letter-spacing: normal; text-transform: none; color: var(--text-soft); white-space: nowrap; }
  td.num { font-family: var(--font-data); font-variant-numeric: tabular-nums; text-align: right; }
  td.best { font-weight: var(--fw-bold); color: var(--verdict-up); }
  .cell-link {
    background: none; border: 0; padding: 0; cursor: pointer; text-align: left;
    font: inherit; color: inherit;
  }
  .cell-link:hover { text-decoration: underline; color: var(--brass-200); }
  .hint { color: var(--text-muted); font-size: var(--fs-12); }
  @media (max-width: 700px) {
    .scroll-hint { display: block; }
    /* The label column and two presets fit a 375px screen, so the values being compared are on screen
       without scrolling; a third preset scrolls in. */
    table.compare { table-layout: fixed; min-width: 0; width: max(100%, calc(6.5rem + var(--cols, 2) * 6.5rem)); }
    thead th { width: auto; min-width: 0; padding: var(--sp-2); }
    thead th.sticky { width: 6.5rem; }
    td, tbody th { padding: var(--sp-2); overflow-wrap: anywhere; }
    tbody th.lbl { white-space: normal; overflow-wrap: break-word; }
    .rename { padding-left: var(--sp-2); padding-right: var(--sp-2); min-height: var(--hit); }
    .colname, .cell-link { min-height: var(--hit); }
    .actions { gap: var(--sp-1); }
  }
  .visually-hidden { position: absolute; top: 0; left: 0; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
