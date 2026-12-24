<script>
  /**
   * ContextControls.svelte - G2 (ia.md §2.1): the one place the active preset and the realm are
   * changed. Both are character-wide and persisted. The realm control is enabled only once Oblivion
   * is unlocked. Changes are announced in a polite live region.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import Select from '../ui/Select.svelte';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import Tooltip from '../ui/Tooltip.svelte';

  const character = $derived(rosterStore.current);
  const unlocked = $derived(character.oblivion?.unlocked === true);
  const realm = $derived(activeRealmOf(character));
  const presetOptions = $derived(character.presets.map((p) => ({ value: p.id, label: p.name })));

  let announcement = $state('');

  function pickPreset(id) {
    rosterStore.setActivePreset(id);
    announcement = `Active preset: ${character.presets.find((p) => p.id === id)?.name ?? ''}`;
  }

  function pickRealm(value) {
    if (rosterStore.setActiveRealm(value)) announcement = `Realm: ${value === 'oblivion' ? 'Oblivion' : 'Base'}`;
  }
</script>

<div class="context">
  <div class="preset" id="context-preset">
    <Select label="Preset" options={presetOptions} value={character.activePresetId} onchange={pickPreset} />
  </div>
  <div class="realm" id="context-realm" class:rift={realm === 'oblivion'}>
    <span class="micro-label">Realm</span>
    {#if unlocked}
      <SegmentedControl
        label="Realm"
        value={realm}
        options={[{ value: 'base', label: 'Base' }, { value: 'oblivion', label: 'Oblivion' }]}
        onchange={pickRealm}
      />
    {:else}
      <Tooltip text="Unlock Oblivion on Overview">
        <SegmentedControl
          label="Realm"
          value="base"
          options={[{ value: 'base', label: 'Base' }, { value: 'oblivion', label: 'Oblivion', disabled: true }]}
        />
      </Tooltip>
    {/if}
  </div>
  <span class="sr-only" role="status" aria-live="polite">{announcement}</span>
</div>

<style>
  .context { display: flex; align-items: center; gap: var(--sp-5); min-width: 0; }
  /* one line: the label stands beside its control, not above it */
  .preset { min-width: 0; width: 260px; }
  .preset :global(.field) { grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: var(--sp-2); }
  .preset :global(label) { overflow: visible; }
  .realm { display: flex; align-items: center; gap: var(--sp-2); }
  /* the top bar is as dark as a well, so its two controls are raised instead of sunk */
  .preset :global(.select) { background: var(--surface-3); border-color: transparent; }
  .preset :global(.select:hover) { background: var(--surface-4); }
  .realm :global(.seg) { background: var(--surface-2); }
  .sr-only { position: absolute; top: 0; left: 0; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (max-width: 1279px) {
    .preset { width: 190px; }
    .preset :global(label) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .realm .micro-label { display: none; }
  }
  @media (max-width: 700px) {
    /* the labels are gone (the controls keep their accessible names), so both fit one 44px row under the first */
    /* the preset name must stay readable: a floor wide enough for a few characters, then it grows */
    .context { flex: 1 1 auto; }
    .preset { min-width: 7rem; flex: 1 1 7rem; width: auto; }
  }
</style>
