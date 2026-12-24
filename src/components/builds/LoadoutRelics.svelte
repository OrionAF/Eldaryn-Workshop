<script>
  /**
   * LoadoutRelics.svelte - B2 relic tray (ia.md §5.7): slots up to the character's cap (2 plus bought
   * extras, none below the unlock level), then the class's relics to pick from. A relic at level 0 cannot
   * be equipped and links to Relics. The cap message is inline and explains what to do.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { relicsForClass, relicById } from '../../lib/game/relics.js';
  import { relicSlotCap, UNLOCK_LEVELS } from '../../lib/model/legality.js';
  import Panel from '../ui/Panel.svelte';
  import ItemTile from '../ui/ItemTile.svelte';
  import { relicImage } from '../../lib/assets.js';

  let { character, preset } = $props();

  const cap = $derived(relicSlotCap(character.level, character.extraRelicSlots));
  const defs = $derived(relicsForClass(character.class));
  const equipped = $derived(preset.relicIds.map((id) => relicById(id)).filter(Boolean));
  let error = $state('');

  function toggle(def) {
    const has = preset.relicIds.includes(def.id);
    if (!has && preset.relicIds.length >= cap) {
      error = `All ${cap} relic slots are full. Remove a relic first${cap < 4 ? ', or buy more slots in Relics' : ''}.`;
      return;
    }
    error = '';
    rosterStore.togglePresetRelic(preset.id, def.id);
  }
</script>

<Panel title="Relics" scope="preset">
  {#snippet meta()}<span class="note"><span class="num">{preset.relicIds.length}</span> of <span class="num">{cap}</span> slots</span>{/snippet}
  {#if cap === 0}
    <p class="hint">Relics unlock at level {UNLOCK_LEVELS.RELICS}.</p>
  {:else}
    <div class="slots" aria-label="Relic slots">
      {#each Array.from({ length: cap }, (_, i) => i) as i (i)}
        {#if equipped[i]}
          <div class="slot filled" data-testid="relic-slot">
            <span class="niche" aria-hidden="true"><img src={relicImage(equipped[i].tier)} alt="" /></span>
            <span class="what"><span class="big">{equipped[i].name}</span> <span class="num">Lv{character.relics[equipped[i].id] ?? 0}</span></span>
          </div>
        {:else}
          <div class="slot empty" data-testid="relic-slot">Empty</div>
        {/if}
      {/each}
    </div>
    <div class="grid" role="group" aria-label="Relics">
      {#each defs as def (def.id)}
        {@const lv = character.relics[def.id] ?? 0}
        {@const on = preset.relicIds.includes(def.id)}
        <div class="cell">
          <!-- the level-0 note sits inside the tile, so every tile in the grid is the same height -->
          <ItemTile name={def.name} art={relicImage(def.tier)} selected={on} disabled={lv === 0 && !on} onclick={() => toggle(def)}>
            {#snippet meta()}{lv === 0 && !on ? 'Level 0: set it on Relics' : `Level ${lv}`}{/snippet}
          </ItemTile>
        </div>
      {/each}
    </div>
    <a class="hint link" href="#/character/relics">Set relic levels on Relics</a>
    {#if error}<p class="err" role="alert">{error}</p>{/if}
  {/if}
</Panel>

<style>
  /* the chosen relics, large, in one row of equal slots; the class's relics below */
  .slots { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--sp-2); }
  .slot { display: grid; justify-items: center; align-content: center; gap: var(--sp-2); min-height: 132px; padding: var(--sp-3); border-radius: var(--r-2); text-align: center; }
  .slot.filled { background: var(--surface-3); box-shadow: inset 0 0 0 1px var(--accent-edge); }
  .slot.empty { border: 1px dashed var(--line-control); color: var(--text-muted); font-size: var(--fs-13); }
  .niche { display: grid; place-items: center; width: 72px; height: 72px; border-radius: var(--r-1); background: var(--surface-1); }
  .niche img { width: 60px; height: 60px; object-fit: contain; }
  .what { display: grid; }
  .big { font-size: var(--fs-14); font-weight: var(--fw-medium); color: var(--text-ink); }
  .what .num { font-size: var(--fs-12); color: var(--text-soft); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: var(--sp-2); }
  .cell { display: grid; gap: var(--sp-1); }
  .hint, .note { font-size: var(--fs-13); color: var(--text-muted); }
  .note { font-size: var(--fs-12); }
  .link { justify-self: start; }
  .err { margin: 0; color: var(--verdict-down); font-size: var(--fs-12); }
  .num { font-family: var(--font-data); }
  @media (max-width: 700px) {
    .slot { min-height: 0; }
    /* two to a row: a small niche, and the name and level may wrap */
    .grid { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); }
    .cell :global(.tile) { grid-template-columns: 32px minmax(0, 1fr); gap: var(--sp-2); }
    .cell :global(.art) { width: 32px; height: 32px; }
    .cell :global(.art img) { width: 28px; height: 28px; }
    .cell :global(.name), .cell :global(.meta) { white-space: normal; }
  }
</style>
