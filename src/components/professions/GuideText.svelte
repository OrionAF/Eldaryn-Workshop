<script>
  /** GuideText.svelte - the written half of a path's guide: what it makes, who it trades with, what to do at 200. */
  import Panel from '../ui/Panel.svelte';
  import Button from '../ui/Button.svelte';
  import { guideOf, partsToBuy, partsToSell } from '../../lib/features/crafting/guides.js';
  import { itemName, recipeDef, recipeName } from '../../lib/game/crafting.js';
  import { breakdown } from '../../lib/features/crafting/breakdown.js';
  import { formatCount, formatMinutes, joinNames, makerName, recipeNames } from '../../lib/ui/craftingFormat.js';

  let { s, onopen } = $props();

  const g = $derived(guideOf(s.path.id));
  const buys = $derived(partsToBuy(s.path.profession, s.path.specialization));
  const sells = $derived(partsToSell(s.path.profession, s.path.specialization));
  const after = $derived(g.after.map((id) => ({ r: recipeDef(id), b: breakdown(recipeDef(id), 1, s.craftOptions) })));
  const skillsOf = (ids) => [...new Set(ids.map((id) => recipeDef(id).skill))];
</script>

<Panel title="What {makerName(s.path)} makes">
  <div class="cols">
    <ul class="list">
      {#each g.makes as m (m.recipes[0])}
        <li>{m.text} <span class="soft">Skill {joinNames(skillsOf(m.recipes).map(String))}.</span></li>
      {/each}
    </ul>
    <div>
      <h3>Pick it if</h3>
      <ul class="list">{#each g.pick as x (x)}<li>{x}</li>{/each}</ul>
      <h3>Tips</h3>
      <ul class="list">{#each g.tips as x (x)}<li>{x}</li>{/each}</ul>
    </div>
  </div>
</Panel>

<Panel title="Trading parts with other professions">
  <div class="cols">
    <div>
      <h3>You will need from others</h3>
      <ul class="list">
        {#each buys as p (p.id)}<li><b>{p.name}</b> from {p.from}, for {joinNames(recipeNames(p.recipes))}.</li>{/each}
      </ul>
      <p class="note">None of these is needed to reach 200.</p>
    </div>
    <div>
      <h3>Others will need from you</h3>
      <ul class="list">
        {#each sells as p (p.id)}<li><b>{p.name}</b> for {joinNames(p.to)}, from skill {p.skill}.</li>{/each}
      </ul>
    </div>
  </div>
</Panel>

<Panel title="At skill 200">
  <p class="lede">The crafts worth setting up for, and what one of each takes. Open one in the calculator for the full breakdown.</p>
  <ul class="after">
    {#each after as { r, b } (r.id)}
      <li>
        <div>
          <b>{recipeName(r)}</b> <span class="soft">skill {r.skill}, {formatMinutes(b.minutes)} with its parts</span>
          <p>{#each b.rows as x, i (x.id)}{i ? ', ' : ''}<span class="num">{formatCount(x.qty)}</span> {itemName(x.id)}{/each}</p>
        </div>
        <Button size="small" onclick={() => onopen(r.id)}>Calculate</Button>
      </li>
    {/each}
  </ul>
</Panel>

<style>
  .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: var(--sp-4) var(--sp-8); }
  .list { display: grid; align-content: start; gap: var(--sp-2); margin: 0; padding-left: var(--sp-5); max-width: 68ch; }
  .list li::marker { color: var(--text-muted); }
  h3 { margin: 0 0 var(--sp-2); font-size: var(--fs-14); }
  h3:not(:first-child) { margin-top: var(--sp-5); }
  .soft { font-size: var(--fs-13); color: var(--text-muted); font-variant-numeric: lining-nums tabular-nums; }
  .note { margin: var(--sp-3) 0 0; font-size: var(--fs-13); color: var(--text-muted); }
  .lede { margin: 0; max-width: 75ch; font-size: var(--fs-13); color: var(--text-muted); }
  .after { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 28rem), 1fr)); column-gap: var(--sp-8); margin: 0; padding: 0; list-style: none; }
  .after li { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-4); padding: var(--sp-3) 0; border-top: 1px solid var(--line-hairline); }
  .after p { margin: 2px 0 0; font-size: var(--fs-13); color: var(--text-soft); }
</style>
