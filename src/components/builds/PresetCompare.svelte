<script>
  /**
   * PresetCompare.svelte - B1 (ia.md §5.7): one column per preset, one row per property. Stat rows show
   * the effective value (the entered sheet when it applies, else the model) and the "Stats come from" row
   * says which. Stats and the gear row are those of the realm the character is in, as on the Stat Sheet; a sheet the build has moved on from reads Stale. Clicking a loadout cell makes its preset active and opens Loadout. A column's name renames in place, and
   * its "Set active" button makes the preset active (G2). Move left / right, Duplicate and Delete are per column, and say why they are disabled.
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
        id: key, group: 'Stats', label: LABEL[key], mono: true,
        cells: raw.map((v) => statText(key, v)),
        best: raw.map((v) => marks && v === top),
      });
    }
    out.push(
      { id: 'gear', group: 'Build', edit: true, label: 'Gear set', cells: presets.map((p) => (realm === 'oblivion' ? `Oblivion · ${filledSlots(character, 'oblivion')} items` : `${SET_LABELS[p.equipmentSet]} · ${filledSlots(character, `set${p.equipmentSet}`)} items`)) },
      { id: 'talents', group: 'Build', edit: true, label: 'Talent set', cells: presets.map((p) => talentSetLabel(character, p.talentSet)) },
      { id: 'pet', group: 'Build', edit: true, label: 'Pet', cells: presets.map((p) => petLabel(character, p.petId) ?? 'None') },
      { id: 'mount', group: 'Build', edit: true, label: 'Mount', cells: presets.map((p) => mountLabel(character, p.mountId) ?? 'None') },
      { id: 'relics', group: 'Build', edit: true, label: 'Relics', cells: presets.map((p) => `${p.relicIds.length} of ${relicCap}`) },
      {
        id: 'sigils',
        group: 'Build',
        edit: true,
        label: 'Sigils',
        cells: presets.map((p) => {
          const n = p.sigilSpecies.length + (p.utilitySigilSpecies ? 1 : 0) + (p.ancientSigilSpecies ? 1 : 0);
          return `${n} equipped (${p.sigilSpecies.length + (p.ancientSigilSpecies ? 1 : 0)} of ${sigilSlotCap(character.level, character.class)} slots)`;
        }),
      },
      { id: 'board', group: 'Build', edit: true, label: 'Transcendence board', cells: presets.map(boardOf) },
      { id: 'checks', group: 'Build', label: 'Issues', cells: presets.map((p) => String(checkPreset(character, p).length)), checks: true },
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
              <!-- the name is shown once: the field is the column's heading and renames in place -->
              <input
                class="rename"
                type="text"
                aria-label={`Rename ${p.name}`}
                value={p.name}
                onblur={(e) => rename(p, e)}
                onkeydown={(e) => e.key === 'Enter' && e.target.blur()}
              />
              <button type="button" class="colname" aria-pressed={active} aria-label={`${active ? 'Active' : 'Set active'}: ${p.name}`} onclick={() => rosterStore.setActivePreset(p.id)}>
                {#if active}<span aria-hidden="true">●</span> Active{:else}Set active{/if}
              </button>
              <div class="actions">
                <Button
                  variant="quiet"
                  size="small"
                  aria-label={`Move ${p.name} left`}
                  disabled={i === 0}
                  reason={i === 0 ? 'Already first' : ''}
                  onclick={() => rosterStore.movePreset(p.id, -1)}>←</Button
                >
                <Button
                  variant="quiet"
                  size="small"
                  aria-label={`Move ${p.name} right`}
                  disabled={i === presets.length - 1}
                  reason={i === presets.length - 1 ? 'Already last' : ''}
                  onclick={() => rosterStore.movePreset(p.id, 1)}>→</Button
                >
                <Button
                  variant="quiet"
                  size="small"
                  disabled={atMax}
                  reason={atMax ? `At most ${MAX_PRESETS} presets` : ''}
                  onclick={() => rosterStore.duplicatePreset(p.id)}>Duplicate</Button
                >
                <span class="del">
                  <ConfirmButton
                    variant="danger"
                    size="small"
                    label="Delete"
                    confirmLabel="Confirm delete"
                    prompt={`Delete ${p.name}?`}
                    disabled={atMin}
                    reason={atMin ? `A character keeps at least ${MIN_PRESETS} presets` : ''}
                    onConfirm={() => deletePresetWithUndo(p)}
                  />
                </span>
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
            <td data-testid="source-chip" class:active={p.id === character.activePresetId}>
              {#if s.source === 'sheet'}<ProvenanceTag kind="sheet" />{/if}
              {#if s.sheetStatus === 'stale'}<ProvenanceTag kind="stale" />{/if}
              {#if s.source !== 'sheet'}<ProvenanceTag kind="model" />{/if}
            </td>
          {/each}
        </tr>
        {#each rows as r, n (r.id)}
          {#if r.group !== rows[n - 1]?.group}
            <tr class="group">
              <th scope="colgroup" class="sticky">{r.group}</th>
              <td colspan={presets.length}></td>
            </tr>
          {/if}
          <tr data-row={r.id}>
            <th scope="row" class="lbl sticky">{r.label}</th>
            {#each r.cells as c, i (presets[i].id)}
              <td class:num={r.mono} class:diff={new Set(r.cells).size > 1} class:best={r.best?.[i]} class:active={presets[i].id === character.activePresetId}>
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
  .realm { margin: 0; color: var(--text-soft); font-size: var(--fs-13); }
  .realm b, .realm span { color: var(--scope-oblivion); }
  .scroll { overflow-x: auto; max-width: 100%; }
  .scroll-hint { display: none; margin: 0; font-size: var(--fs-12); color: var(--text-muted); }
  /* The property column stays put while the preset columns scroll under it. */
  th.sticky { position: sticky; left: 0; z-index: 1; background: var(--surface-2); }
  /* The table fills the panel; past what fits, each preset keeps a readable column and the wrapper scrolls. */
  table.compare {
    table-layout: fixed;
    width: max(100%, calc(12rem + var(--cols, 2) * 15.5rem));
    border-collapse: separate;
    border-spacing: 0;
    font-size: var(--fs-14);
  }
  thead th {
    text-align: left;
    vertical-align: top;
    padding: var(--sp-3);
    border-bottom: 1px solid var(--line-rule);
    font-weight: inherit;
  }
  thead th.sticky { width: 12rem; }
  thead th.active {
    background: linear-gradient(180deg, var(--accent-tint), color-mix(in srgb, var(--accent-500) 6%, transparent)), var(--surface-2);
    border-radius: var(--r-2) var(--r-2) 0 0;
    box-shadow: inset 0 2px 0 var(--accent-500);
  }
  .rename {
    display: block;
    width: 100%;
    margin: 0 0 var(--sp-2) calc(-1 * var(--sp-2));
    padding: 0 var(--sp-2);
    background: color-mix(in srgb, var(--text-ink) 5%, transparent); /* a faint field: the name can be edited */
    border-color: transparent;
    font-family: var(--font-ui);
    font-size: var(--fs-16);
    font-weight: var(--fw-bold);
    color: var(--text-ink);
    text-overflow: ellipsis;
  }
  .rename:hover, .rename:focus { background: var(--surface-1); border-color: var(--line-control); }
  .colname {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    min-height: 26px;
    padding: 0 var(--sp-2);
    border: 0;
    border-radius: var(--r-pill);
    background: var(--surface-3);
    cursor: pointer;
    font-family: var(--font-ui);
    font-size: var(--fs-12);
    font-weight: var(--fw-medium);
    color: var(--text-soft);
  }
  .colname:hover { background: var(--surface-4); color: var(--text-ink); }
  .colname[aria-pressed='true'] { background: var(--accent-tint); color: var(--accent-200); }
  .actions { display: flex; align-items: center; gap: 2px; margin: var(--sp-2) 0 0 calc(-1 * var(--sp-2)); flex-wrap: wrap; }
  .actions :global(.btn:not(.is-confirming)) { color: var(--text-muted); }
  .actions :global(.btn:not(.is-confirming):hover) { color: var(--text-ink); }
  .actions :global(.btn[aria-disabled='true']), .actions :global(.btn:disabled) { color: var(--text-disabled); background: transparent; }
  .actions :global(.btn-sm) { padding-inline: var(--sp-2); }
  /* Delete sits apart, at the far end, and only takes its red under the pointer. */
  .del { margin-left: auto; }
  .del :global(.btn-danger:not(.is-confirming)) { background: transparent; }
  .del :global(.btn-danger:not(.is-confirming):hover:not(:disabled)) { background: var(--verdict-down-tint); color: var(--verdict-down); }
  td, tbody th {
    padding: var(--sp-2) var(--sp-3);
    height: var(--row-h);
    border-bottom: 1px solid var(--line-hairline);
    color: var(--text-soft);
    font-weight: inherit;
    text-align: left;
    vertical-align: middle;
    overflow-wrap: anywhere;
  }
  td.active { background: color-mix(in srgb, var(--accent-500) 6%, transparent); color: var(--text-ink); }
  /* row headers name a property; not the global th micro label */
  tbody th.lbl { font-family: var(--font-ui); font-size: var(--fs-13); font-weight: var(--fw-regular); color: var(--text-muted); }
  tr.group th, tr.group td { padding-top: var(--sp-5); height: auto; border-bottom-color: var(--line-rule); }
  tr.group th { font-family: var(--font-ui); font-size: var(--fs-13); font-weight: var(--fw-bold); color: var(--text-ink); text-transform: none; letter-spacing: 0; text-align: left; }
  tr.group td { background: transparent; }
  td.num { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  td.best { font-weight: var(--fw-bold); color: var(--text-ink); }
  td.best::after { content: '▲'; margin-left: var(--sp-2); font-size: var(--fs-11); color: var(--verdict-up); }
  .cell-link {
    background: none; border: 0; padding: 0; cursor: pointer; text-align: left;
    font: inherit; color: inherit;
  }
  .cell-link:hover { text-decoration: underline; color: var(--accent-200); }
  .hint { color: var(--text-muted); font-size: var(--fs-13); }
  @media (max-width: 700px) {
    .scroll-hint { display: block; }
    /* The label column and two presets fit a 375px screen, so the values being compared are on screen
       without scrolling; a third preset scrolls in. */
    table.compare { width: max(100%, calc(6.5rem + var(--cols, 2) * 7rem)); }
    thead th { padding: var(--sp-2); }
    thead th.sticky { width: 6.5rem; }
    td, tbody th { padding: var(--sp-2); }
    .rename { margin-left: 0; min-height: var(--hit); }
    .colname, .cell-link { min-height: var(--hit); }
    .rename { font-size: var(--fs-14); padding: 0 var(--sp-1); }
    tbody th.lbl { font-size: var(--fs-12); overflow-wrap: break-word; }
    .actions { gap: var(--sp-1); margin-left: 0; }
    .del { margin-left: 0; }
  }
  .visually-hidden { position: absolute; top: 0; left: 0; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
