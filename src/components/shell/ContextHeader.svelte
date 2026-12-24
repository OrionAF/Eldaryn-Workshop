<script>
  /**
   * ContextHeader.svelte - per-page header under the top bar (ia.md §2.1, design-system §4.2):
   * the title, and under it what a change here writes (scope badge) and the one-line scope sentence.
   * Character pages that depend on the active preset also carry a "Shown for <preset>" echo, which
   * focuses the preset picker in the top bar. The rail already says where the page sits.
   * The sentence is the heading's accessible description.
   */
  import { pageById } from '../../lib/routes.js';
  import ScopeChip from '../ui/ScopeChip.svelte';

  let { route, character } = $props();
  const id = $props.id();

  const page = $derived(route.kind === 'page' ? pageById(route.id) : null);
  const title = $derived(page ? page.title : 'Data & Settings');
  const presetCount = $derived(character?.presets?.length ?? 0);
  const activePreset = $derived(character?.presets?.find((p) => p.id === character.activePresetId) ?? character?.presets?.[0] ?? null);

  const scope = $derived(page?.scope ?? 'global');
  const target = $derived(
    !page ? 'This device' : page.scope === 'preset' ? (activePreset?.name ?? '') : page.scope === 'character' ? (character?.name ?? '') : '',
  );
  const sentence = $derived(
    !page
      ? 'Stored in this browser only.'
      : page.sentence.replace('{n}', String(presetCount)),
  );

  function focusPreset() {
    document.querySelector('#context-preset select')?.focus();
  }
</script>

<div class="context-header">
  <!-- .inner shares the page column's width and centring (App.svelte .page), so the title lines up
       with the panels under it on any screen width -->
  <div class="inner">
    <h1 {id} aria-describedby="{id}-scope">{title}</h1>
    <div class="row">
      <ScopeChip {scope} {target} />
      <span class="sentence" id="{id}-scope">{sentence}</span>
      {#if page?.usesPreset && activePreset}
        <button type="button" class="echo" onclick={focusPreset}>Shown for <b>{activePreset.name}</b></button>
      {/if}
    </div>
  </div>
</div>

<style>
  .context-header { padding: var(--sp-8) 0 0; }
  .inner { max-width: var(--content-max); margin: 0 auto; padding: 0 var(--page-pad); display: grid; gap: var(--sp-2); }
  .row { display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-2) var(--sp-3); }
  h1 { margin: 0; font-size: var(--fs-32); line-height: 1.1; }
  .sentence { font-size: var(--fs-14); color: var(--text-muted); }
  .echo {
    padding: 2px var(--sp-3);
    background: var(--surface-3);
    border: 0;
    border-radius: var(--r-pill);
    color: var(--text-soft);
    font-size: var(--fs-12);
    line-height: 20px;
    cursor: pointer;
  }
  .echo b { color: var(--text-ink); font-weight: var(--fw-medium); }
  .echo:hover { background: var(--surface-4); color: var(--text-ink); }
  @media (max-width: 700px) {
    .context-header { padding-top: var(--sp-5); }
    .inner { padding: 0 var(--page-pad-phone); }
    h1 { font-size: var(--fs-26); }
    /* the pill stays small; its touch area reaches past it */
    .echo { position: relative; }
    .echo::after { content: ''; position: absolute; inset: calc((24px - var(--hit)) / 2) 0; }
  }
</style>
