<script>
  /**
   * GodstoneFields.svelte - pick a Godstone: its effect and rarity, and what it does (Game/forge.md §6). Used for
   * the Weapon and Offhand in the item editor and for a saved opponent.
   *
   * Props: value ({effect, rarity} | null), taken (the effect the other slot holds: the game refuses it twice),
   * label (prefix of the field names), onchange(value | null).
   */
  import { GODSTONE_EFFECTS, GODSTONE_RARITIES } from '../../lib/game/professions.js';
  import { godstoneText } from '../../lib/build/effectText.js';
  import Select from '../ui/Select.svelte';

  let { value = null, taken = null, label = 'Godstone', onchange } = $props();

  const titleCase = (r) => r.charAt(0) + r.slice(1).toLowerCase();
  const effectOptions = $derived([
    { value: '', label: 'None' },
    ...GODSTONE_EFFECTS.map((e) => ({ value: e.id, label: e.id === taken ? `${e.name} (in the other slot)` : e.name, disabled: e.id === taken })),
  ]);
  const rarityOptions = GODSTONE_RARITIES.map((r) => ({ value: r, label: titleCase(r) }));
  const top = GODSTONE_RARITIES.at(-1);
</script>

<div class="godstone">
  <div class="fields">
    <Select label="{label} effect" options={effectOptions} value={value?.effect ?? ''} onchange={(v) => onchange?.(v ? { effect: v, rarity: value?.rarity ?? top } : null)} />
    <Select label="{label} rarity" options={rarityOptions} value={value?.rarity ?? top} disabled={!value} onchange={(v) => value && onchange?.({ ...value, rarity: v })} />
  </div>
  {#if value}<p class="text" data-testid="godstone-text">{godstoneText(value)}</p>{/if}
</div>

<style>
  .godstone { display: grid; gap: var(--sp-2); min-width: 0; max-width: 52rem; }
  .fields { display: grid; grid-template-columns: minmax(8rem, 15rem) minmax(6rem, 10rem); gap: var(--sp-1) var(--sp-3); }
  .text { margin: 0; font-size: var(--fs-12); color: var(--text-soft); }
</style>
