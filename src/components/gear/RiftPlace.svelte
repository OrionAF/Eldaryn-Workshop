<script>
  /**
   * RiftPlace.svelte - the second Enchant Stone place of the Rift Core (Oblivion set, Game/forge.md §1): whether a Rift
   * Chisel has opened it, and the stone in it. Props: stones (the Oblivion pool), cls.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { oblivionGrade } from '../../lib/game/stones.js';
  import { slotLabel, statLabel } from './gearFormat.js';
  import Checkbox from '../ui/Checkbox.svelte';
  import Select from '../ui/Select.svelte';

  let { stones, cls = null } = $props();

  const equip = $derived(rosterStore.current?.equipment.oblivion);
  const place = $derived(equip?.riftSocket ?? null);
  const slotOf = (id) => Object.keys(equip?.enchantSlots ?? {}).find((slot) => equip.enchantSlots[slot] === id);
  function stoneName(s) {
    const slot = slotOf(s.id);
    return [
      `Q${s.quality ?? '?'}`,
      `grade ${s.oblivionLevel} ${oblivionGrade(s.oblivionLevel)?.grade ?? ''}`.trim(),
      ...s.stats.filter((x) => !x.type.startsWith('PVP')).map((x) => statLabel(x.type)),
      ...(s.activated ? [] : ['inactive']),
      ...(slot ? [`now in ${slotLabel(cls, slot)}`] : []),
    ].join(', ');
  }
  const options = $derived([{ value: '', label: 'Empty' }, ...stones.map((s) => ({ value: s.id, label: stoneName(s) }))]);
</script>

<div class="rift-place" data-testid="rift-place">
  <Checkbox checked={!!place} label="Second stone place in the Rift Core is open" onchange={(open) => rosterStore.setRiftSocketOpen(open)} />
  {#if place}
    <Select label="Stone in the second place" {options} value={place.stone ?? ''} onchange={(id) => rosterStore.setRiftSocketStone(id || null)} />
  {:else}
    <p class="hint">A Rift Chisel opens it in the game.</p>
  {/if}
</div>

<style>
  .rift-place { display: grid; gap: var(--sp-2); margin-bottom: var(--sp-4); padding: var(--sp-3); background: var(--surface-3); border-radius: var(--r-2); }
  .hint { margin: 0; font-size: var(--fs-13); color: var(--text-muted); }
</style>
