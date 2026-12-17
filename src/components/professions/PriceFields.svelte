<script>
  /** PriceFields.svelte - Market prices typed in by the player, shared by the planner and the calculator (per device). */
  import NumberField from '../ui/NumberField.svelte';

  /** items: [{key, label}] */
  let { s, items } = $props();
</script>

<div class="prices">
  {#each items as i (i.key)}
    <NumberField label={i.label} flat nullable min={1} max={1000000000} unit="Gold" value={s.setup.prices[i.key] ?? null} onchange={(v) => s.setPrice(i.key, v)} />
  {/each}
</div>

<style>
  .prices { display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); gap: var(--sp-3) var(--sp-4); }
  @media (max-width: 700px) { .prices { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; gap: var(--sp-3); } }
</style>
