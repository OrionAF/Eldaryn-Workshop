<script>
  /**
   * ToolsProfessionsPage.svelte - Tools › Professions: a levelling guide for every profession and specialization, a
   * crafting calculator and the recipe list. Works without a character (routes.js noCharacter): the setup is then kept
   * on this device (uiState.js `crafting`). Method: docs/Reference/crafting-planner.md.
   */
  import Panel from '../ui/Panel.svelte';
  import Tabs from '../ui/Tabs.svelte';
  import PathPicker from '../professions/PathPicker.svelte';
  import SetupPanel from '../professions/SetupPanel.svelte';
  import RoutePanel from '../professions/RoutePanel.svelte';
  import GuideText from '../professions/GuideText.svelte';
  import CalculatorTab from '../professions/CalculatorTab.svelte';
  import RecipesTab from '../professions/RecipesTab.svelte';
  import { createProfessionState } from '../professions/professionState.svelte.js';
  import { CRAFT_UNLOCK_LEVEL, recipeDef } from '../../lib/game/crafting.js';
  import { guideOf } from '../../lib/features/crafting/guides.js';
  import { formatHash } from '../../lib/routes.js';
  import { go } from '../../lib/router.svelte.js';

  let { tab = null } = $props();

  const ID = 'tools/professions';
  const TABS = [
    { id: 'guide', label: 'Guide' },
    { id: 'calculator', label: 'Calculator' },
    { id: 'recipes', label: 'Recipes' },
  ];
  const s = createProfessionState();
  let view = $state('guide');
  $effect.pre(() => { view = TABS.some((t) => t.id === tab) ? tab : 'guide'; });

  const show = (id) => {
    view = id;
    go(formatHash(ID, id === 'guide' ? null : id), { replace: true });
  };
  // the calculator opens on the last recipe used, else the best craft of the path on screen
  const recipeId = $derived(s.setup.recipe && recipeDef(s.setup.recipe) ? s.setup.recipe : guideOf(s.path.id).after[0]);
  function openRecipe(id) {
    s.saveSetup({ recipe: id });
    show('calculator');
    document.getElementById('prof-tab-calculator')?.scrollIntoView?.({ block: 'start' });
  }
</script>

<div class="professions">
  <Tabs items={TABS} bind:value={view} label="Professions" idPrefix="prof" onchange={show} />
  <div role="tabpanel" id="prof-panel-{view}" aria-labelledby="prof-tab-{view}" class="stack">
    {#if view === 'guide'}
      <Panel title="Choose a profession">
        <p class="lede">
          Professions open at level {CRAFT_UNLOCK_LEVEL}. A character has one at a time, and changing it, or a Blacksmith's specialization, puts the skill back to 1.
          Times are for your setup below. The three Blacksmiths level the same way; what they make fits different slots.
        </p>
        <PathPicker {s} />
      </Panel>
      <SetupPanel {s} />
      <RoutePanel {s} />
      <GuideText {s} onopen={openRecipe} />
      <details class="method">
        <summary>How this is worked out</summary>
        <div class="method-body">
          <p><b>XP.</b> A craft gives 20, 35 or 60 XP. It gives all of it up to 14 skill above the recipe, half from 15, a quarter from 30 and nothing from 45. That is the game's own rule, and it is why the route keeps moving to newer recipes.</p>
          <p><b>The route.</b> The planner weighs every recipe at every skill, with the parts each one needs, what drops for you a day and your hearths, then rounds to whole crafts and plays the result back with the game's rule. A full route usually ends within 2% of the best that is possible. With the Market on it can be further off.</p>
          <p><b>Days are averages.</b> Drops are chances, so a real week can be better or worse. Recipes that need parts from another profession, Binding Essence or Astral Shards are left out of levelling.</p>
          <p><b>What the app cannot know.</b> Market prices, and whether the server changes a rate. Enter prices where you want them used.</p>
        </div>
      </details>
    {:else if view === 'calculator'}
      <CalculatorTab {s} {recipeId} onpick={(id) => s.saveSetup({ recipe: id })} />
    {:else}
      <RecipesTab {s} onopen={openRecipe} />
    {/if}
  </div>
</div>

<style>
  .professions, .stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gutter); }
  .lede { margin: 0; max-width: 75ch; font-size: var(--fs-13); color: var(--text-muted); }
  .method summary { width: fit-content; cursor: pointer; font-weight: var(--fw-medium); color: var(--text-soft); }
  @media (pointer: coarse), (max-width: 700px) { .method summary { min-height: var(--hit); align-content: center; } }
  .method-body { max-width: 72ch; font-size: var(--fs-13); color: var(--text-soft); }
  .method-body b { color: var(--text-ink); }
</style>
