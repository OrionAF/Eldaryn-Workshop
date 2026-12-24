<script>
  /**
   * Panel.svelte - the container (design-system §2.11, §4.3).
   *
   * `level` 'primary' is lit from the top in the accent and takes the display face; 'secondary' is
   * plain. A view has at most two primary panels (the screenshot lint counts `.panel.primary`).
   * `scope` renders the ONE scope badge (a dot in the scope's hue and its name); `scope="oblivion"`
   * also tints the panel in that realm's light. A panel whose scope is the page's own (the context
   * header already carries that badge) drops the badge, so a badge on a panel always marks an exception.
   * Loading keeps the header and skeletons the body; error puts a Banner on top.
   */
  import { getContext } from 'svelte';
  import Banner from './Banner.svelte';
  import Skeleton from './Skeleton.svelte';

  const SCOPES = {
    character: 'Character',
    preset: 'Preset',
    mount: 'Mount',
    oblivion: 'Oblivion',
    tool: 'Tool',
    global: 'Global',
  };

  let {
    title,
    level = 'secondary',
    scope = null,
    scopeLabel = null,
    stale = false,
    loading = false,
    error = null,
    flush = false,
    meta,
    footer,
    children,
  } = $props();

  const id = $props.id();
  // Set by the shell (App.svelte); absent in isolation, where every scoped panel shows its badge.
  const pageScope = getContext('page-scope');
  const badge = $derived(scopeLabel ?? (scope && scope !== pageScope?.scope ? SCOPES[scope] : null));
</script>

<section
  class="panel"
  class:primary={level === 'primary'}
  class:realm-oblivion={scope === 'oblivion'}
  class:is-stale={stale}
  aria-labelledby="{id}-title"
  aria-busy={loading ? 'true' : undefined}
>
  <header class="panel-head">
    <h2 id="{id}-title" class:display={level === 'primary'}>{title}</h2>
    {#if badge}<span class="scope-badge" style="--scope-c: var(--scope-{scope ?? 'tool'})">{badge}</span>{/if}
    {#if stale}<span class="stale-tag">Stale</span>{/if}
    <span class="spacer"></span>
    {@render meta?.()}
  </header>
  <div class="panel-body" class:flush>
    {#if error}<div class="err"><Banner variant="error">{error}</Banner></div>{/if}
    {#if loading}
      <Skeleton lines={3} />
    {:else}
      {@render children?.()}
    {/if}
  </div>
  {#if footer}<footer class="panel-foot">{@render footer()}</footer>{/if}
</section>

<style>
  .panel {
    position: relative;
    min-width: 0;
    background: var(--surface-2);
    border: 1px solid var(--line-rule);
    border-radius: var(--r-3);
    box-shadow: var(--elev-1);
  }
  .panel-head {
    display: flex;
    align-items: center;
    gap: var(--sp-2) var(--sp-3);
    flex-wrap: wrap;
    min-height: calc(var(--control-h) + var(--sp-3));
    padding: var(--sp-3) var(--sp-5) 0;
  }
  .spacer { flex: 1; }
  h2 {
    margin: 0;
    font-size: var(--fs-16);
    line-height: 1.3;
    color: var(--text-ink);
  }
  h2.display { font-family: var(--font-display); font-size: var(--fs-22); line-height: var(--lh-tight); }
  .panel-body { padding: var(--sp-3) var(--sp-5) var(--sp-5); display: grid; gap: var(--sp-4); }
  /* rows run to the panel's edge; the last one keeps clear of the rounded corners */
  .panel-body.flush { padding: var(--sp-2) 0; gap: 0; }
  .panel-foot {
    padding: var(--sp-3) var(--sp-5);
    border-top: 1px solid var(--line-hairline);
    display: flex;
    gap: var(--sp-2);
    align-items: center;
    flex-wrap: wrap;
  }
  .err { padding: 0; }
  .flush .err { padding: 0 var(--sp-5) var(--sp-3); }

  /* The scope badge: a dot in the scope's hue and its name. */
  .scope-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-muted);
    font-size: var(--fs-12);
  }
  .scope-badge::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--scope-c); }
  .stale-tag {
    padding: 0 var(--sp-2);
    border-radius: var(--r-pill);
    background: var(--surface-3);
    color: var(--status-warn);
    font-size: var(--fs-12);
    font-weight: var(--fw-medium);
    line-height: 20px;
  }

  /* A primary panel stands nearest the light: its top edge is lit and the light falls a little way in. */
  .panel.primary { background: var(--glow-panel), var(--surface-2); border-top-color: var(--accent-edge); }
  /* A panel about the Oblivion realm takes that realm's light, whichever realm the app is in. */
  .panel.realm-oblivion {
    background: linear-gradient(180deg, var(--oblivion-tint), transparent 160px), var(--surface-2);
    border-color: color-mix(in srgb, var(--frame-oblivion) 45%, transparent);
  }
  @media (max-width: 700px) {
    .panel-head { padding-inline: var(--sp-4); }
    .panel-body { padding: var(--sp-3) var(--sp-4) var(--sp-4); }
    .panel-body.flush { padding-inline: 0; }
    .panel-foot { padding-inline: var(--sp-4); }
  }
</style>
