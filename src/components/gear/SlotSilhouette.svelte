<script>
  /**
   * SlotSilhouette.svelte - the gear slot layout (adapted from the v1 silhouette):
   *            [Head]
   *            [Shoulders]
   * [Weapon]   [Chest]      [Off-hand]
   * [Ring]     [Legs]       [Trinket]
   *            [Boots]
   * and, for the Oblivion realm, a fourth row: [Belt] [Gloves] [Rift Core].
   * A filled slot shows the item's game art (assets/gear.js gearImage) in a dark niche lit by its rarity,
   * its item level bottom-right and, from `grades` (slot -> letter, features/gearScore.js), its grade
   * bottom-left; an empty slot shows its name. Selection state is owned by the parent. `stoneColors`
   * maps a slot to the CSS colour of the stone socketed there (top-left dot); the selected slot has
   * the accent ring.
   */
  import { slotsForRealm } from '../../lib/game/gear.js';
  import { gearImage } from '../../lib/assets/gear.js';
  import { slotLabel, rarityColor } from './gearFormat.js';

  let { items, realm = 'base', cls = null, selectedSlot, onSelect, label = 'Gear', stoneColors = {}, grades = {} } = $props();

  const slots = $derived(slotsForRealm(realm));
</script>

<div class="silhouette" class:oblivion={realm === 'oblivion'} role="group" aria-label={`${label} gear slots`}>
  {#each slots as slot (slot)}
    {@const item = items?.[slot] ?? null}
    {@const art = gearImage(item, slot, cls)}
    <button
      type="button"
      class="slot"
      class:selected={selectedSlot === slot}
      class:filled={!!item}
      style="grid-area: {slot.toLowerCase()}; --slot-rarity: {rarityColor(item?.rarity)}"
      data-slot={slot}
      title={slotLabel(cls, slot)}
      onclick={() => onSelect(slot)}
      aria-pressed={selectedSlot === slot}
    >
      {#if art}<img class="slot-art" src={art} alt="" loading="lazy" draggable="false" />{/if}
      {#if stoneColors[slot]}
        <span class="stone-dot" style="background-color: {stoneColors[slot]}"></span>
      {/if}
      <span class="slot-name" class:visually-hidden={!!art}>{slotLabel(cls, slot)}</span>
      {#if grades[slot]}<span class="slot-grade roll-grade grade-{grades[slot]}" aria-label="grade {grades[slot]}">{grades[slot]}</span>{/if}
      {#if item?.itemLevel}<span class="slot-level mono">{item.itemLevel}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .silhouette {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    grid-template-areas:
      '.      head      .'
      '.      shoulders .'
      'weapon chest     offhand'
      'ring   leggings  trinket'
      '.      boots     .';
    gap: var(--sp-2);
    /* a set width: centred in a flex column (the phone layout) it would otherwise shrink to its icons */
    width: 100%;
    max-width: 19rem;
  }
  .silhouette.oblivion {
    grid-template-areas:
      '.      head      .'
      '.      shoulders .'
      'weapon chest     offhand'
      'ring   leggings  trinket'
      '.      boots     .'
      'belt   gloves    rift_core';
  }
  .slot {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    aspect-ratio: 1;
    padding: var(--sp-1);
    border: 1px dashed var(--line-control);
    background: transparent;
    cursor: pointer;
    font-size: var(--fs-12);
    color: var(--text-muted);
    border-radius: var(--r-2);
    overflow: hidden;
  }
  .slot:hover { background: var(--surface-3); }
  /* The art stands in a dark niche, lit from below by its rarity. */
  .slot.filled {
    border: 1px solid transparent;
    color: var(--text-soft);
    background:
      radial-gradient(circle at 50% 80%, color-mix(in srgb, var(--slot-rarity) 34%, transparent), transparent 70%),
      var(--surface-1);
  }
  .slot.filled:hover {
    background:
      radial-gradient(circle at 50% 80%, color-mix(in srgb, var(--slot-rarity) 52%, transparent), transparent 74%),
      var(--surface-1);
  }
  .slot-art {
    position: absolute;
    inset: 8%;
    width: 84%;
    height: 84%;
    object-fit: contain;
    pointer-events: none;
  }
  .slot-level,
  .slot-grade {
    position: absolute;
    bottom: 3px;
    padding: 0 4px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--surface-0) 78%, transparent);
    font-size: var(--fs-11);
    line-height: 1.35;
  }
  .slot-level {
    right: 3px;
    color: var(--text-ink);
  }
  .slot-grade { left: 3px; }
  .slot.selected {
    border: 1px solid var(--accent-500);
    color: var(--accent-200);
    box-shadow: inset 0 0 0 1px var(--accent-500);
  }
  .stone-dot {
    position: absolute;
    top: 6px;
    left: 6px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    opacity: 0.85;
    z-index: 1;
  }
</style>
