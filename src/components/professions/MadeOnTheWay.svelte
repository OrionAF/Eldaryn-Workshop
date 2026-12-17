<script>
  /** MadeOnTheWay.svelte - the products a route makes for their XP, and what they sell for at the player's own prices. */
  import { isPart, recipeName } from '../../lib/game/crafting.js';
  import { pricesOf, saleOf } from '../../lib/features/crafting/breakdown.js';
  import { joinNames, productNames } from '../../lib/ui/craftingFormat.js';
  import { formatFlat } from '../../lib/format.js';

  let { s } = $props();

  /** [[recipe, crafts]]; parts are left out, the route uses those. */
  const products = $derived.by(() => {
    const out = new Map();
    for (const { recipe, count } of s.route?.steps ?? []) if (!isPart(recipe.output.defId)) out.set(recipe, (out.get(recipe) ?? 0) + count);
    return [...out];
  });
  const sale = $derived(saleOf(products, { ...s.craftOptions, prices: s.setup.prices }));
  const noPrices = $derived(sale.unpriced.length === products.flatMap(([r]) => pricesOf(r)).length);
</script>

{#if products.length}
  <h3>What you make on the way</h3>
  <p class="made">{joinNames(products.map(([r, n]) => `${formatFlat(n * r.output.qty)} ${recipeName(r)}`))}. Use them or sell them: the route does not need them again.</p>
  <p class="note" data-testid="made-worth">
    {#if noPrices}
      Enter their prices in the calculator to see here what they sell for.
    {:else}
      {#if sale.gold > 0}Together they sell for about <span class="num">{formatFlat(sale.gold)}</span> Gold after the fee, at the prices you entered.{/if}
      {#if sale.unpriced.length}Still without a price: {joinNames(productNames(sale.unpriced))}. Prices go in the calculator.{/if}
    {/if}
  </p>
{/if}

<style>
  h3 { margin: var(--sp-6) 0 var(--sp-2); font-size: var(--fs-16); }
  .made { margin: 0; max-width: 78ch; color: var(--text-soft); font-variant-numeric: lining-nums tabular-nums; }
  .note { margin: var(--sp-3) 0 0; max-width: 78ch; font-size: var(--fs-13); color: var(--text-muted); }
</style>
