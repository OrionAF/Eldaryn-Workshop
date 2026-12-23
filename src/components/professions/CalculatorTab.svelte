<script>
  /**
   * CalculatorTab.svelte - any recipe, any number: materials down to raw, parts to make in order, hearth time, XP,
   * rarity odds and profit at the player's own prices. Uses the same stash, Forge skills and prices as the guide.
   */
  import Panel from '../ui/Panel.svelte';
  import Select from '../ui/Select.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import NeedTable from './NeedTable.svelte';
  import PriceFields from './PriceFields.svelte';
  import { PROFESSIONS, RECIPES, itemName, professionDef, qualityName, recipeDef, recipeName, specializationDef } from '../../lib/game/crafting.js';
  import { breakdown, craftsForChance, pricesOf, xpOf } from '../../lib/features/crafting/breakdown.js';
  import { dailyIncome } from '../../lib/features/crafting/income.js';
  import { maxBatch } from '../../lib/engine/crafting/xp.js';
  import { batchText, formatCount, formatDays, formatMinutes, joinNames, productName } from '../../lib/ui/craftingFormat.js';
  import { formatFlat, formatNumber, formatRate } from '../../lib/format.js';

  let { s, recipeId, onpick } = $props();

  let count = $state(1);
  let upgraded = $state(false);
  let useStash = $state(true);
  let makeAll = $state(false);

  const recipe = $derived(recipeDef(recipeId));
  const profession = $derived(recipe.profession);
  const b = $derived(breakdown(recipe, count, {
    ...s.craftOptions, upgraded, buyOthers: !makeAll, income: dailyIncome($state.snapshot(s.me)),
    stash: useStash ? $state.snapshot(s.me.stash) : {}, prices: $state.snapshot(s.setup.prices),
  }));
  const own = $derived(s.path.profession === profession);
  const xp = $derived(own ? xpOf(b.steps, profession, s.start.skill, s.start.xp) : null);
  const othersInside = $derived(breakdown(recipe, 1).rows.some((r) => r.bought));
  const recipeOptions = $derived(RECIPES.filter((r) => r.profession === profession).map((r) => ({ value: r.id, label: `${recipeName(r)} (skill ${r.skill})` })));
  const priceable = $derived([...b.rows.map((r) => ({ key: r.id, label: itemName(r.id) })), ...pricesOf(recipe).map((p) => ({ key: p.key, label: productName(recipe, p.quality) }))]);
  const unpriced = $derived(priceable.filter((p) => !s.setup.prices[p.key]));
  const rows = $derived(b.rows.map((r) => ({ ...r, label: itemName(r.id), note: r.bought ? `from ${professionDef(r.profession).name}` : null })));
  const undropped = $derived(rows.filter((r) => !r.bought && r.days === null));
  const priced = $derived(rows.some((r) => r.cost !== null));
  const columns = $derived([
    { label: 'Needed', cell: (r) => formatCount(r.qty) },
    { label: 'In stash', cell: (r) => (r.held ? formatCount(r.held) : '–'), wide: priced },
    { label: 'Missing', cell: (r) => (r.short > 0 ? formatCount(r.short) : '0') },
    { label: 'Days to gather', cell: (r) => (r.bought ? 'buy' : r.days === null ? 'no drop' : r.days === 0 ? '0' : formatNumber(Math.max(0.1, r.days), 1)) },
    // nothing to show before the first price is typed in
    ...(priced ? [{ label: 'Cost', cell: (r) => (r.cost === null ? '–' : formatFlat(r.cost)) }] : []),
  ]);
  const usedParts = $derived(Object.entries(b.stashUsed));
  const spare = $derived(Object.entries(b.spare).filter(([, n]) => n >= 1));
</script>

<Panel title="What to make">
  <div class="fields">
    <Select label="Profession" options={PROFESSIONS.map((p) => ({ value: p.id, label: p.name }))} value={profession} onchange={(v) => onpick(RECIPES.find((r) => r.profession === v).id)} />
    <Select label="Recipe" options={recipeOptions} value={recipe.id} onchange={onpick} />
    <NumberField label={upgraded && recipe.quality ? `How many ${qualityName(recipe.quality.proc)}` : 'How many'} flat min={1} max={100000} bind:value={count} />
  </div>
  <div class="checks">
    {#if recipe.quality}<Checkbox label="Count only {qualityName(recipe.quality.proc)} results" bind:checked={upgraded} />{/if}
    <Checkbox label="Use my stash" bind:checked={useStash} />
    {#if othersInside}<Checkbox label="Break down other professions' parts too" bind:checked={makeAll} />{/if}
  </div>
  {#if recipe.requiresSpecialization}<p class="note">Only a {specializationDef(recipe.requiresSpecialization).name} can make this.</p>{/if}
</Panel>

<Panel title="{formatFlat(b.crafts)} × {recipeName(recipe)}" level="primary">
  <dl class="totals" data-testid="calc-totals">
    <div class="hero"><dt class="micro-label">Hearth time</dt><dd>{formatMinutes(b.minutes)}</dd></div>
    <div><dt class="micro-label">Materials drop in</dt><dd>{b.days === null ? 'not from your sources' : b.days === 0 ? 'all in stash' : formatDays(b.days)}</dd></div>
    {#if xp}<div><dt class="micro-label">XP</dt><dd>{formatFlat(xp.gained)}{#if xp.skill > s.start.skill}<span class="soft">{` skill ${s.start.skill} to ${xp.skill}`}</span>{/if}</dd></div>{/if}
    {#if b.money.profit !== null}<div><dt class="micro-label">Profit</dt><dd class:loss={b.money.profit < 0}>{formatFlat(b.money.profit)} Gold</dd></div>{/if}
  </dl>
  {#if own && !xp}<p class="note">You are at skill {s.start.skill}. One of the crafts below opens later, so there is no XP figure yet.</p>{/if}

  {#if b.quality}
    <p class="odds">
      Each craft is {qualityName(b.quality.base)}, with a {formatNumber(b.quality.procPct)}% chance of {qualityName(b.quality.proc)}.
      {b.crafts === 1 ? '' : `From ${formatFlat(b.crafts)} you get ${formatNumber(b.quality.expected, 1)} ${qualityName(b.quality.proc)} on average, and at least one ${formatRate(b.quality.atLeastOne, 1)} of the time.`}
      For a 90% chance of one, plan on {craftsForChance(b.quality.procPct, 0.9)} crafts.
    </p>
  {/if}

  <h3>Materials</h3>
  <NeedTable {rows} {columns} label="Materials" testid="calc-materials" />
  {#if undropped.length}<p class="note">{joinNames(undropped.map((r) => r.label))} {undropped.length === 1 ? 'does' : 'do'} not drop from the chapter and raid in your setup. Change them on the Guide tab, or buy.</p>{/if}
  {#if usedParts.length}<p class="note">Parts taken from your stash: {#each usedParts as [id, n], i (id)}{i ? ', ' : ''}<span class="num">{formatCount(n)}</span> {itemName(id)}{/each}.</p>{/if}

  <h3>Craft in this order</h3>
  <ol class="order" data-testid="calc-order">
    {#each b.steps as step (step.recipe.id)}
      {@const batches = batchText(step.count, maxBatch(step.recipe, s.craftOptions.bellowsPct))}
      <li>
        <span><b class="num">{formatFlat(step.count)}</b>&nbsp;× {recipeName(step.recipe)}</span>
        <span class="soft">skill {step.recipe.skill}{step.recipe.profession !== profession ? `, ${professionDef(step.recipe.profession).name}` : ''} · {formatMinutes(step.minutes)}{batches ? ` · ${batches}` : ''}</span>
      </li>
    {/each}
  </ol>
  {#if spare.length}<p class="note">Left over: {#each spare as [id, n], i (id)}{i ? ', ' : ''}<span class="num">{formatFlat(Math.floor(n))}</span> {itemName(id)}{/each}.</p>{/if}
</Panel>

<Panel title="Cost and profit">
  <p class="lede">Enter Market prices for one piece. The app does not know them; they are kept on this device.</p>
  <PriceFields {s} items={priceable} />
  <dl class="totals">
    <div><dt class="micro-label">Materials</dt><dd>{b.money.cost !== null ? `${formatFlat(b.money.cost)} Gold` : b.money.known > 0 ? `${formatFlat(b.money.known)} Gold so far` : '–'}</dd></div>
    <div><dt class="micro-label">Sale after the {formatNumber(s.craftOptions.fee * 100, 1)}% fee</dt><dd>{b.money.sale === null ? '–' : `${formatFlat(b.money.sale)} Gold`}</dd></div>
    <div><dt class="micro-label">Profit</dt><dd class:loss={b.money.profit < 0}>{b.money.profit === null ? '–' : `${formatFlat(b.money.profit)} Gold`}</dd></div>
    {#if b.money.profit !== null && b.minutes > 0}<div><dt class="micro-label">Profit per hearth hour</dt><dd>{formatFlat((b.money.profit / b.minutes) * 60)} Gold</dd></div>{/if}
  </dl>
  {#if unpriced.length && unpriced.length < priceable.length}<p class="note" data-testid="unpriced">Still without a price: {joinNames(unpriced.map((p) => p.label))}.</p>{/if}
  <p class="note">Costs count every material at its price, also the ones in your stash: using them is giving up what they would sell for.</p>
</Panel>

<style>
  .fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr); gap: var(--sp-3) var(--sp-4); max-width: 60rem; }
  .checks { display: flex; flex-wrap: wrap; gap: var(--sp-2) var(--sp-5); margin-top: var(--sp-4); }
  .totals { display: flex; flex-wrap: wrap; align-items: end; gap: var(--sp-3) var(--sp-8); margin: 0 0 var(--sp-3); }
  .totals dd { margin: 0; font-family: var(--font-data); font-variant-numeric: tabular-nums; font-size: var(--fs-16); }
  .totals .hero dd { font-size: var(--fs-26); line-height: var(--lh-tight); }
  .loss { color: var(--verdict-down); }
  .odds { margin: 0; max-width: 78ch; color: var(--text-soft); }
  h3 { margin: var(--sp-5) 0 var(--sp-2); font-size: var(--fs-16); }
  .order { display: grid; gap: var(--sp-2); margin: 0; padding-left: var(--sp-6); }
  .order li::marker { color: var(--brass-400); }
  .order li > span { margin-right: var(--sp-3); }
  .soft { font-family: var(--font-ui); font-size: var(--fs-13); color: var(--text-muted); font-variant-numeric: lining-nums tabular-nums; }
  .note { margin: var(--sp-3) 0 0; max-width: 78ch; font-size: var(--fs-13); color: var(--text-muted); }
  .lede { margin: 0 0 var(--sp-3); max-width: 72ch; color: var(--text-soft); }
  .lede + :global(.prices) { margin-bottom: var(--sp-4); }
  @media (max-width: 700px) { .fields { grid-template-columns: minmax(0, 1fr); } }
</style>
