<script>
  /**
   * RoutePanel.svelte - the planner: the goal, what the whole route takes, the steps, the materials, and what would
   * speed it up. A route that cannot reach the target shows as far as it goes and says what is missing.
   */
  import { tick } from 'svelte';
  import Panel from '../ui/Panel.svelte';
  import Banner from '../ui/Banner.svelte';
  import Button from '../ui/Button.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import StageList from './StageList.svelte';
  import PriceFields from './PriceFields.svelte';
  import NeedTable from './NeedTable.svelte';
  import MadeOnTheWay from './MadeOnTheWay.svelte';
  import { MATERIALS, SKILL_CAP, itemName, normalChapters } from '../../lib/game/crafting.js';
  import { skillCeiling } from '../../lib/engine/crafting/xp.js';
  import { dailyIncome, firstSources } from '../../lib/features/crafting/income.js';
  import { routeMaterials } from '../../lib/features/crafting/program.js';
  import { formatCount, formatDays, formatMinutes, namesOf } from '../../lib/ui/craftingFormat.js';
  import { formatFlat, formatNumber } from '../../lib/format.js';

  let { s } = $props();

  const GOALS = [
    { value: 'days', label: 'Fewest days' },
    { value: 'time', label: 'Least hearth time' },
    { value: 'gold', label: 'Cheapest' },
  ];
  const WHY = {
    days: 'Finishes soonest with what drops for you each day, and raises your skill as early as it can on the way.',
    time: 'Keeps the hearths busy for the shortest time. Assumes you already have the materials, so check the list below.',
    gold: 'Uses the least Gold worth of materials, at the prices you enter. What you already hold counts too, because you could sell it.',
  };
  const goal = $derived(s.params.goal);
  const t = $derived(s.route?.totals);
  const to = $derived(s.route?.skill);
  const trading = $derived(goal === 'gold' || (goal === 'days' && s.setup.market));
  const income = $derived(dailyIncome(s.params).items);
  // the game's daily skill limit, as far as this route meets it
  const limit = $derived.by(() => {
    const now = Date.now();
    const today = skillCeiling(now);
    return to > today ? { today, next: skillCeiling(now + 86400000) } : null;
  });
  const crafts = $derived(s.route?.steps.reduce((n, x) => n + x.count, 0) ?? 0);

  const rows = $derived(t ? MATERIALS.filter((m) => t.need[m.id]).map((m) => {
    const need = t.need[m.id];
    const held = Math.min(need, s.params.stash[m.id] ?? 0);
    return { id: m.id, need, held, perDay: income[m.id] ?? 0, buy: t.buys[m.id] ?? 0, cost: (s.setup.prices[m.id] ?? 0) * need, label: m.name };
  }) : []);
  const sells = $derived(Object.entries(t?.sells ?? {}));
  // surplus of any material can be sold; the cheapest route only buys what its recipes take
  const levelling = $derived(routeMaterials(s.path.profession, s.path.specialization));
  const priceable = $derived(goal === 'gold' ? MATERIALS.filter((m) => levelling.includes(m.id)) : MATERIALS);
  const unpriced = $derived(priceable.filter((m) => !s.setup.prices[m.id]).map((m) => m.id));
  const columns = $derived([
    { label: 'Needed', cell: (r) => formatCount(r.need) },
    { label: 'In stash', cell: (r) => (r.held ? formatCount(r.held) : '–') },
    ...(goal === 'gold' ? [{ label: 'Cost', cell: (r) => formatFlat(r.cost) }] : [
      { label: 'A day', cell: (r) => (r.perDay ? formatNumber(r.perDay, 1) : '–'), wide: trading },
      { label: 'Days to gather', cell: (r) => (r.need <= r.held ? '0' : r.perDay ? formatFlat(Math.ceil((r.need - r.held) / r.perDay)) : 'no drop') },
    ]),
    ...(goal === 'days' && s.setup.market ? [{ label: 'Buy', cell: (r) => (r.buy > 0.5 ? formatCount(r.buy) : '–') }] : []),
  ]);
  const toBuy = $derived(rows.reduce((sum, r) => sum + (s.setup.prices[r.id] ?? 0) * (r.need - r.held), 0));
  const undropped = $derived(goal === 'gold' ? [] : rows.filter((r) => r.need > r.held && !r.perDay));

  /** Where a material first drops: "Progress from chapter 4 or the Royal Garrison raid". */
  const from = (id) => {
    const { band, raid } = firstSources(id);
    return [band && (normalChapters(band) ? `Progress from chapter ${normalChapters(band).split('-')[0]}` : 'Progress in Hard chapters'), raid && `the ${raid.name} raid`].filter(Boolean).join(' or ');
  };

  let steps = $state();
  let undoBox = $state();
  // The button pressed is gone after each of these: keep the keyboard on the next one, and what was saved in view.
  async function settle(box) {
    await tick();
    (box?.()?.querySelector('button') ?? undoBox?.querySelector('button'))?.focus({ preventScroll: true });
    (undoBox ?? steps)?.scrollIntoView?.({ block: 'nearest' });
  }
  const firstStep = () => steps;
  function done(n) {
    s.finishStages(n);
    return settle(firstStep);
  }
  function takeBack() {
    s.undoStage();
    return settle(firstStep);
  }
  function leaveOut() {
    s.leaveOutDrops();
    return settle();
  }
</script>

<Panel title="{s.path.name}: skill {s.start.skill} to {to ?? s.setup.target}" level="primary">
  <div class="controls">
    <SegmentedControl options={GOALS} value={s.setup.goal} label="Plan for" onchange={(v) => s.saveSetup({ goal: v })} />
    {#if goal === 'days'}
      <Checkbox label="Trade on the Market" checked={s.setup.market} onchange={(v) => s.saveSetup({ market: v })} />
    {/if}
  </div>
  <p class="why">{WHY[goal]}</p>

  {#if trading}
    <div class="trade">
      <p class="note">
        {goal === 'gold' ? 'Enter what each material costs on your Market.' : 'Sells the materials you do not need and buys the ones that hold you up, after the Market fee.'}
        {unpriced.length === priceable.length ? ' Prices are yours to fill in: the app does not know them.' : ''}
      </p>
      <PriceFields {s} items={priceable.map((m) => ({ key: m.id, label: m.name }))} />
    </div>
  {/if}

  {#snippet saved()}
    {#if s.undo}
      <div class="undo saved" bind:this={undoBox}><Banner variant="success" lead="Saved.">
        Skill {s.me.skill}{s.start.xp ? `, ${formatFlat(s.start.xp)} XP into it` : ''}. Your stash now has the parts you made{s.undo.day === null ? '' : `, plus what drops on average in ${formatDays(s.undo.day)}. Were you faster? Leave the drops out and enter what you have`}.
        <span class="saved-actions">
          <Button size="small" onclick={takeBack}>Undo</Button>
          {#if s.undo.day !== null}<Button size="small" variant="ghost" onclick={leaveOut}>Leave out drops</Button>{/if}
        </span>
      </Banner></div>
    {/if}
  {/snippet}

  {#if !s.route}{@render saved()}{/if}
  {#if s.plan.reason === 'done'}
    <EmptyState title={s.start.skill >= SKILL_CAP ? 'Skill 200 reached' : 'Already there'} text={s.start.skill >= SKILL_CAP ? 'Nothing left to level. See what to make now, below.' : `Your skill is at or above ${s.setup.target}. Raise the target to plan further.`} />
  {:else}
    {#if s.plan.reason === 'blocked'}
      <div class="undo"><Banner variant="warn" lead={s.route ? `This stops at skill ${s.plan.reach}.` : 'No route yet.'}>
        {#if goal === 'gold'}
          Still without a price: {namesOf(unpriced.length ? unpriced : s.plan.missing)}.
        {:else if s.plan.gold}
          The Gold you hold and earn cannot pay for the rest. Enter the Gold in your stash, or prices for materials you could sell.
        {:else if s.plan.missing.length}
          {#each s.plan.missing as id, i (id)}{i ? ' ' : ''}{itemName(id)} does not drop for you: it comes from {from(id)}.{/each}
        {/if}
      </Banner></div>
    {/if}
    {#if s.route}
      <dl class="totals" data-testid="route-totals">
        {#if goal === 'days'}<div class="hero"><dt class="micro-label">Time to skill {to}</dt><dd>{formatDays(t.days)}</dd></div>{/if}
        {#if goal === 'gold'}<div class="hero"><dt class="micro-label">Cost</dt><dd>{formatFlat(t.gold)} Gold</dd></div>{#if toBuy < t.gold}<div><dt class="micro-label">Still to buy</dt><dd>{formatFlat(toBuy)} Gold</dd></div>{/if}{/if}
        <div class:hero={goal === 'time'}><dt class="micro-label">Hearth time</dt><dd>{formatMinutes(t.minutes)}</dd></div>
        <div><dt class="micro-label">Crafts</dt><dd>{formatFlat(crafts)}</dd></div>
        {#if goal === 'days' && t.gold > 0}<div><dt class="micro-label">Spent on the Market</dt><dd>{formatFlat(t.gold)} Gold</dd></div>{/if}
      </dl>

      {#if limit}
        <p class="note" data-testid="skill-limit">The game limits your skill to <span class="num">{limit.today}</span> today and <span class="num">{limit.next}</span> after the daily reset (00:00 UTC). At the limit, crafting gives no XP.{goal === 'days' ? ' The days below wait for it.' : ' This plan does not count that wait.'}</p>
      {/if}

      <details class="reading" open={s.start.skill === 1}>
        <summary>Reading the steps</summary>
        <dl class="key">
        <div><dt>Hearth</dt><dd>A crafting slot in the Forge. One batch at a time: up to 100 crafts, or 24 hours.</dd></div>
        {#if goal === 'days'}
          <div><dt>Day</dt><dd>When the step is finished, counted from today.</dd></div>
          <div><dt>Waits for</dt><dd>What holds the step up: a material, Gold, or the game's daily skill limit. Craft as materials drop.</dd></div>
        {/if}
        {#if s.mine}<div><dt>Done</dt><dd>Saves the skill you reach and the parts you made. The plan then starts from there.</dd></div>{/if}
        </dl>
      </details>
      <p class="note">{s.mine ? 'Come back whenever you like: enter your skill and stash above and the route starts from there.' : 'This is the whole route from skill 1.'} Keep the parts you make. Later steps use them.</p>
      {@render saved()}
      <div bind:this={steps}><StageList {s} ondone={done} /></div>

      <h3>Materials for the whole route</h3>
      <NeedTable {rows} {columns} label="Materials for the whole route" />
      {#if undropped.length}
        <p class="note">{#each undropped as r, i (r.id)}{i ? ' ' : ''}{r.label} does not drop for you: it comes from {from(r.id)}.{/each}</p>
      {/if}
      {#if sells.length}
        <p class="note">Sell {#each sells as [id, n], i (id)}{i ? ', ' : ''}<span class="num">{formatFlat(n)}</span> {itemName(id)}{/each} to pay for it.</p>
      {/if}

      <div class="extras">
      <div class="extra"><MadeOnTheWay {s} /></div>

      {#if goal === 'days' && s.plan.ok}
        <div class="extra">
        <h3>What would speed this up</h3>
        {#if s.savings === null}
          <p class="note">Working it out…</p>
        {:else if s.savings === undefined}
          <p class="note">This could not be worked out. It is tried again when you change the setup.</p>
        {:else if s.savings.length}
          <ul class="savings" data-testid="savings">
            {#each s.savings as x (x.id)}
              <li><b>{x.label}</b><span>saves {formatDays(x.saved)}</span>{#if x.gems}<span class="soft">{formatFlat(x.gems)} Gems</span>{/if}</li>
            {/each}
          </ul>
        {:else}
          <p class="note">No Forge skill, chapter or raid step saves as much as half a day from here.</p>
        {/if}
        </div>
      {/if}
      </div>
    {/if}
  {/if}
</Panel>

<style>
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-3) var(--sp-5); }
  .why { margin: calc(-1 * var(--sp-2)) 0 0; max-width: 75ch; font-size: var(--fs-13); color: var(--text-muted); }
  .trade { min-width: 0; }
  .trade .note { margin: 0 0 var(--sp-3); }
  .note { margin: 0; max-width: 75ch; font-size: var(--fs-13); color: var(--text-muted); }
  .totals { display: flex; flex-wrap: wrap; align-items: end; gap: var(--sp-3) var(--sp-8); margin: 0; }
  .totals dd { margin: 0; font-family: var(--font-data); font-variant-numeric: tabular-nums; font-size: var(--fs-16); font-weight: var(--fw-bold); }
  .totals .hero dd { font-size: var(--fs-26); line-height: var(--lh-tight); }
  h3 { margin: var(--sp-2) 0 calc(-1 * var(--sp-2)); font-size: var(--fs-16); }
  .extras { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); gap: var(--sp-4) var(--sp-8); align-items: start; }
  .extra { min-width: 0; }
  .extra:empty { display: none; }
  .extra h3 { margin: 0 0 var(--sp-2); }
  .saved { scroll-margin-top: calc(var(--sticky-top) + var(--sp-8) + var(--sp-8)); scroll-margin-bottom: var(--sp-8); }
  .saved-actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-top: var(--sp-2); }
  .reading { font-size: var(--fs-13); }
  .reading summary { width: fit-content; cursor: pointer; font-weight: var(--fw-medium); color: var(--text-soft); }
  @media (pointer: coarse), (max-width: 700px) { .reading summary { min-height: var(--hit); align-content: center; } }
  .key { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--sp-2) var(--sp-5); margin: var(--sp-2) 0 0; padding: var(--sp-3); background: var(--surface-3); border-radius: var(--r-2); font-size: var(--fs-13); }
  .key dt { font-weight: var(--fw-bold); }
  .key dd { margin: 0; color: var(--text-soft); }
  .savings { display: grid; gap: var(--sp-1); margin: 0; padding: 0; list-style: none; }
  .savings li { display: flex; flex-wrap: wrap; gap: 0 var(--sp-3); font-variant-numeric: lining-nums tabular-nums; }
  .savings b { min-width: 16rem; font-weight: var(--fw-medium); }
  .soft { color: var(--text-muted); }
</style>
