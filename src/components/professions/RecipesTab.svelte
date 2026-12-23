<script>
  /**
   * RecipesTab.svelte - every recipe in one table: what it takes, its time, the XP it gives you now and how many your
   * stash covers. Opens one in the calculator. Where the table does not fit each recipe is a card.
   */
  import Panel from '../ui/Panel.svelte';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import ScrollRegion from '../ui/ScrollRegion.svelte';
  import { PROFESSIONS, RECIPES, itemName, qualityName, recipeName, specializationDef } from '../../lib/game/crafting.js';
  import { craftMinutes, craftXp } from '../../lib/engine/crafting/xp.js';
  import { craftableFrom } from '../../lib/features/crafting/breakdown.js';
  import { formatMinutes } from '../../lib/ui/craftingFormat.js';
  import { formatFlat } from '../../lib/format.js';

  let { s, onopen } = $props();

  let shown = $state(null); // null follows the path on screen
  let search = $state('');
  let openOnly = $state(false);
  const profession = $derived(shown ?? s.path.profession);
  const own = $derived(profession === s.path.profession);
  const stash = $derived($state.snapshot(s.me.stash));
  const hasStash = $derived(Object.keys(stash).some((k) => k !== 'gold'));

  const matches = (r, q) => `${recipeName(r)} ${r.inputs.map((i) => itemName(i.key)).join(' ')}`.toLowerCase().includes(q);
  const query = $derived(search.trim().toLowerCase());
  /** Hits in the professions not on screen, so a material search never looks empty by accident. */
  const elsewhere = $derived(query ? PROFESSIONS.filter((p) => p.id !== profession).map((p) => ({ ...p, hits: RECIPES.filter((r) => r.profession === p.id && matches(r, query)).length })).filter((p) => p.hits) : []);
  const rows = $derived(RECIPES.filter((r) => r.profession === profession && (!own || !openOnly || r.skill <= s.start.skill) && matches(r, query)).map((r) => ({
    r,
    open: r.skill <= s.start.skill,
    xp: own ? craftXp(s.start.skill, r) : r.baseXp,
    can: hasStash ? craftableFrom(r, stash, s.craftOptions) : null,
  })));
</script>

<Panel title="All recipes">
  <div class="controls">
    <SegmentedControl options={PROFESSIONS.map((p) => ({ value: p.id, label: p.name }))} value={profession} label="Profession" onchange={(v) => (shown = v)} />
    <label class="search"><span class="visually-hidden">Find a recipe or material</span><input type="search" placeholder="Recipe or material" bind:value={search} /></label>
    {#if own}<Checkbox label="Only what skill {s.start.skill} can make" bind:checked={openOnly} />{/if}
  </div>
  <p class="count"><span role="status">{rows.length} {rows.length === 1 ? 'recipe' : 'recipes'}</span>{#each elsewhere as p (p.id)}<button type="button" class="link" onclick={() => (shown = p.id)}>{p.hits} in {p.name}</button>{/each}</p>
  {#if rows.length}
    <div class="room"><ScrollRegion label="Recipes">
      <!-- the roles are spelled out because the card layout (display: block and flex) takes the table's own away -->
      <!-- svelte-ignore a11y_no_redundant_roles -->
      <table role="table" data-testid="recipes">
        <thead role="rowgroup"><tr role="row">
          <th role="columnheader" scope="col" class="r">Skill</th><th role="columnheader" scope="col">Recipe</th><th role="columnheader" scope="col">Takes</th><th role="columnheader" scope="col" class="r">Time</th>
          <th role="columnheader" scope="col" class="r">{own ? `XP at ${s.start.skill}` : 'XP'}</th>
          {#if hasStash}<th role="columnheader" scope="col" class="r">Stash covers</th>{/if}
          <th role="columnheader" scope="col"><span class="visually-hidden">Calculate</span></th>
        </tr></thead>
        <tbody role="rowgroup">
          {#each rows as { r, open, xp, can } (r.id)}
            <tr role="row" class:locked={own && !open}>
              <td role="cell" class="r num skill" data-label="Skill">{r.skill}</td>
              <th role="rowheader" scope="row">
                {recipeName(r)}{#if r.output.qty > 1}<span class="soft">{` makes ${r.output.qty}`}</span>{/if}
                {#if r.quality}<span class="soft">{` up to ${qualityName(r.quality.proc)}`}</span>{/if}
                {#if r.requiresSpecialization}<span class="soft">{` ${specializationDef(r.requiresSpecialization).name} only`}</span>{/if}
              </th>
              <td role="cell" class="takes">{#each r.inputs as i, k (i.key)}{k ? ', ' : ''}<span class="num">{i.qty}</span> {itemName(i.key)}{/each}</td>
              <td role="cell" class="r num" data-label="Time">{formatMinutes(craftMinutes(r, s.craftOptions.bellowsPct))}</td>
              <td role="cell" class="r num" data-label={own ? `XP at ${s.start.skill}` : 'XP'}>{own && !open ? 'locked' : xp}</td>
              {#if hasStash}<td role="cell" class="r num" data-label="Stash covers">{formatFlat(can)}</td>{/if}
              <td role="cell" class="r go"><button type="button" class="link" onclick={() => onopen(r.id)}>Calculate<span class="visually-hidden"> {recipeName(r)}</span></button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </ScrollRegion></div>
  {:else}
    <p class="none">No recipe matches{search.trim() ? ` "${search.trim()}"` : ''}. <button type="button" class="link" onclick={() => { search = ''; openOnly = false; }}>Show all</button></p>
  {/if}
</Panel>

<style>
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-3) var(--sp-5); margin-bottom: var(--sp-4); }
  .search { flex: 0 1 16rem; }
  .search input { width: 100%; min-height: var(--control-h); }
  .count { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--sp-3); margin: 0 0 var(--sp-2); font-size: var(--fs-13); color: var(--text-muted); font-variant-numeric: lining-nums tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: var(--fs-13); }
  th, td { padding: var(--sp-2) var(--sp-4) var(--sp-2) 0; border-bottom: 1px solid var(--line-hairline); text-align: left; vertical-align: baseline; }
  thead th, .r { white-space: nowrap; }
  tbody th { min-width: 11rem; font-size: var(--fs-14); font-weight: var(--fw-medium); letter-spacing: 0; text-transform: none; color: var(--text-ink); }
  .r { text-align: right; }
  .takes { min-width: 13rem; color: var(--text-soft); }
  .locked th, .locked td { color: var(--text-muted); }
  tbody tr:hover > * { background: var(--surface-3); }
  .soft { font-weight: var(--fw-regular); font-size: var(--fs-12); color: var(--text-muted); }
  .link { padding: 0 var(--sp-1); background: none; border: 0; color: var(--brass-400); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
  .link:hover { color: var(--brass-200); }
  .none { margin: 0; color: var(--text-muted); }
  .room { container-type: inline-size; }
  @container (max-width: 46rem) {
    table, tbody { display: block; }
    thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    tbody tr { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--sp-4); padding: var(--sp-2) 0; border-bottom: 1px solid var(--line-hairline); }
    tbody tr:hover > * { background: none; }
    tbody th, tbody td { padding: 0; border: 0; text-align: left; }
    tbody th { order: -2; flex: 1 1 0; min-width: 0; }
    .skill { order: -1; }
    .takes { flex: 1 0 100%; min-width: 0; padding: var(--sp-1) 0; }
    td[data-label]::before { content: attr(data-label) ' '; font-family: var(--font-ui); font-size: var(--fs-12); color: var(--text-muted); }
    .go { margin-left: auto; }
  }
  @media (pointer: coarse), (max-width: 700px) { .link { min-height: var(--hit); } .search input { min-height: var(--hit); } }
</style>
