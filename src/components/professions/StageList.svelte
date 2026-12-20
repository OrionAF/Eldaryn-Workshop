<script>
  /**
   * StageList.svelte - the route as numbered steps: what to craft, the parts to make first, what it uses, and the day
   * it can be finished. Every step can be marked done, which records it and the ones before it.
   */
  import Button from '../ui/Button.svelte';
  import { itemName, recipeName, recipeDef, recipesOf } from '../../lib/game/crafting.js';
  import { maxBatch } from '../../lib/engine/crafting/xp.js';
  import { batchText, formatCount, formatDays, formatMinutes, joinNames, recipeNamesWithSkill } from '../../lib/ui/craftingFormat.js';
  import { formatFlat } from '../../lib/format.js';

  let { s, ondone } = $props();

  const recipes = $derived(recipesOf(s.path.profession, s.path.specialization));
  const days = $derived(s.params.goal === 'days');

  const own = $derived(new Set(recipes.map((r) => r.output.defId)));

  /** What a stage takes: `fresh` from outside (materials), `kept` parts made in an earlier step. */
  function uses(stage) {
    const left = new Map();
    for (const { recipe, count } of stage.steps) {
      for (const { key, qty } of recipe.inputs) left.set(key, (left.get(key) ?? 0) + qty * count);
    }
    for (const { recipe, count } of stage.prep) left.set(recipe.output.defId, (left.get(recipe.output.defId) ?? 0) - recipe.output.qty * count);
    const all = [...left].filter(([, n]) => n >= 1);
    return { fresh: all.filter(([id]) => !own.has(id)), kept: all.filter(([id]) => own.has(id)) };
  }
  const others = (step) => step.same.filter((id) => id !== step.recipe.id).map((id) => recipeName(recipeDef(id)));
  /** "or Common Sapphire"; the four Seals are named as a set. */
  const orSame = (step) => (step.recipe.roll === 'seal' ? ' or any other Seal of this kind' : ` or ${joinNames(others(step), 'or')}`);
  /** A stage's batches cut at each craft of its main recipe. */
  function roundsOf(stage) {
    const out = [[]];
    for (const step of stage.steps) {
      out.at(-1).push(step);
      if (step.recipe.id === stage.main.recipe.id) out.push([]);
    }
    return out.filter((x) => x.length);
  }
  const WAITS = { gold: 'waits for Gold', limit: 'waits for the daily skill limit' };
  const dayOf = (x) => formatFlat(Math.max(1, Math.round(x.day)));
  const opens = (stage) => recipes.filter((r) => r.skill > stage.from && r.skill <= stage.to);
  const batches = (step) => batchText(step.count, maxBatch(step.recipe, s.craftOptions.bellowsPct));
</script>

<ol class="stages">
  {#each s.stages as g, i (`${i}-${g.main.recipe.id}`)}
    {@const { fresh, kept } = uses(g)}
    <li class="stage" data-testid="stage">
      <div class="skill num"><span class="visually-hidden">Skill </span>{g.from}<span class="to" aria-hidden="true">→</span><span class="visually-hidden"> to </span><b>{g.to}</b></div>
      <div class="body">
        {#if g.prep.length}
          <p class="prep">First make {#each g.prep as p, k (p.recipe.id)}{k ? (k === g.prep.length - 1 ? ' and ' : ', ') : ''}<span class="num">{formatFlat(p.count)}</span>&nbsp;× {recipeName(p.recipe)}{/each}.</p>
        {/if}
        <p class="craft">Craft <b class="num">{formatFlat(g.main.count)}</b>&nbsp;× <b>{recipeName(g.main.recipe)}</b>{#if others(g.main).length}<span class="soft">{`${orSame(g.main)}, same cost and XP`}</span>{/if}</p>
        <p class="meta">
          {#if g.rounds > 1}<span>In {g.rounds} rounds, as materials come in</span>{:else if batches(g.main)}<span>{batches(g.main)}</span>{/if}
          <span>{formatMinutes(g.minutes)} of hearth time</span>
          {#if fresh.length}<span>Uses {#each fresh as [id, n], k (id)}{k ? ', ' : ''}<span class="num">{formatCount(n)}</span> {itemName(id)}{/each}</span>{/if}
          {#if kept.length}<span>From earlier steps {#each kept as [id, n], k (id)}{k ? ', ' : ''}<span class="num">{formatFlat(n)}</span> {itemName(id)}{/each}</span>{/if}
        </p>
        {#if opens(g).length}<p class="opens">Opens {joinNames(recipeNamesWithSkill(opens(g)))}</p>{/if}
        {#if g.rounds > 1}
          <details>
            <summary>Show the {g.rounds} rounds<span class="visually-hidden"> of {recipeName(g.main.recipe)}, skill {g.from} to {g.to}</span></summary>
            <ol class="rounds">
              {#each roundsOf(g) as round, k (k)}
                <li>{#each round as x, j (j)}{j ? ', then ' : ''}<span class="num">{formatFlat(x.count)}</span>&nbsp;× {recipeName(x.recipe)}{/each}. Skill {round.at(-1).to}{days ? `, day ${dayOf(round.at(-1))}` : ''}.</li>
              {/each}
            </ol>
          </details>
        {/if}
      </div>
      <div class="when">
        {#if days}
          <span class="day">Day {dayOf(g)}</span>
          {#if g.waits}<span class="wait">{WAITS[g.waits] ?? `waits for ${itemName(g.waits)}`}</span>{/if}
        {/if}
      </div>
      {#if s.mine}
        <div class="act">
          <Button size="small" variant={i === 0 ? 'secondary' : 'ghost'} onclick={() => ondone(i + 1)}>{i === 0 ? `Done: I am at ${g.to}` : 'Done to here'}<span class="visually-hidden">{`${i === 0 ? '' : `, skill ${g.to}`}, after ${formatFlat(g.main.count)} ${recipeName(g.main.recipe)}`}</span></Button>
        </div>
      {/if}
    </li>
  {/each}
</ol>

<style>
  .stages { margin: 0; padding: 0; list-style: none; }
  .stage { display: grid; grid-template: 'skill body when' auto 'skill body act' 1fr / 6.5rem minmax(0, 1fr) minmax(8rem, auto); gap: var(--sp-1) var(--sp-4); padding: var(--sp-3) 0; border-top: 1px solid var(--line-hairline); }
  .stage:first-child { border-top: 0; }
  .skill { grid-area: skill; font-size: var(--fs-16); color: var(--text-muted); white-space: nowrap; }
  .skill b { color: var(--text-ink); font-weight: 600; }
  .to { margin: 0 var(--sp-1); color: var(--brass-400); }
  .body { grid-area: body; display: grid; gap: 2px; align-content: start; }
  .body p { margin: 0; max-width: 80ch; }
  .craft { font-size: var(--fs-16); line-height: 1.35; }
  .prep { color: var(--text-soft); }
  .soft { color: var(--text-muted); font-size: var(--fs-13); }
  .meta { display: flex; flex-wrap: wrap; gap: 0 var(--sp-4); font-size: var(--fs-13); color: var(--text-muted); }
  .opens { font-size: var(--fs-13); color: var(--brass-400); }
  details { font-size: var(--fs-13); }
  summary { width: fit-content; cursor: pointer; color: var(--text-soft); }
  @media (pointer: coarse), (max-width: 700px) { summary { min-height: var(--hit); align-content: center; } }
  .rounds { display: grid; gap: var(--sp-1); margin: var(--sp-1) 0 0; padding-left: var(--sp-5); color: var(--text-soft); }
  .act { grid-area: act; justify-self: end; }
  .when { grid-area: when; display: grid; align-content: start; justify-items: end; gap: 2px; text-align: right; }
  .day { font-weight: var(--fw-bold); font-variant-numeric: lining-nums tabular-nums; }
  .wait { font-size: var(--fs-12); color: var(--text-muted); }
  @media (max-width: 700px) {
    .stage { grid-template: 'skill when' auto 'body body' auto 'act act' auto / minmax(0, 1fr) auto; }
    .act { justify-self: start; margin-top: var(--sp-1); }
  }
</style>
