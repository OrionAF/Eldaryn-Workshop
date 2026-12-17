<script>
  /**
   * TopBar.svelte - the global chrome (ia.md §2.1, design-system §4.1): brand, G1 character switcher,
   * G2 preset + realm, the Jobs pill slot (filled by the job store slice), save state, G5 activity
   * bell and G6 settings (import lives in Settings, Advanced). Sticky, one row; collapses by CSS only. It turns
   * violet while the character is in the Oblivion realm, so the realm stays visible once RealmStrip scrolls away.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import { notifications } from '../../lib/notify.svelte.js';
  import CharacterSwitcher from './CharacterSwitcher.svelte';
  import ContextControls from './ContextControls.svelte';
  import SaveState from './SaveState.svelte';
  import ActivityDrawer from './ActivityDrawer.svelte';

  let { jobs } = $props();

  let activityOpen = $state(false);
  const unread = $derived(notifications.unread);
  const brandHref = $derived(rosterStore.current.presets.length > 0 ? '#/builds/presets' : '#/character/overview');
</script>

<header class="topbar" class:rift={activeRealmOf(rosterStore.current) === 'oblivion'}>
  <a class="brand" href={brandHref}>
    <span class="mark" aria-hidden="true">◆</span>
    <span class="word">Eldaryn Workshop</span>
  </a>
  <div class="who"><CharacterSwitcher /></div>
  <div class="ctx"><ContextControls /></div>
  <span class="spacer"></span>
  <div class="jobs-slot" data-slot="jobs">{@render jobs?.()}</div>
  <SaveState />
  <button
    type="button"
    class="icon-btn"
    aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
    aria-expanded={activityOpen}
    onclick={() => (activityOpen = !activityOpen)}
  >
    <span aria-hidden="true">◉</span>
    {#if unread > 0}<span class="unread" aria-hidden="true"></span>{/if}
  </button>
  <a class="icon-btn" href="#/settings" aria-label="Data and settings"><span aria-hidden="true">⚙</span></a>
</header>

<ActivityDrawer bind:open={activityOpen} />

<style>
  .topbar {
    position: sticky;
    top: 0;
    z-index: var(--z-topbar);
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    height: var(--topbar-h);
    padding: 0 var(--sp-4);
    background: var(--surface-1);
    border-bottom: 1px solid var(--brass-700);
  }
  .topbar.rift { background: var(--rarity-oblivion-bg); border-bottom: 2px solid var(--frame-oblivion); }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-family: var(--font-display);
    font-weight: 700;
    font-size: var(--fs-16);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--brass-200);
    text-decoration: none;
    white-space: nowrap;
  }
  .mark { color: var(--ember-500); }
  .spacer { flex: 1; }
  .who { min-width: 0; }
  .ctx { min-width: 0; display: contents; }
  @media (max-width: 700px) { .ctx { display: block; } }
  .jobs-slot:empty { display: none; }
  .icon-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--control-h);
    height: var(--control-h);
    padding: 0;
    background: none;
    border: 1px solid transparent;
    border-radius: var(--r-1);
    color: var(--text-soft);
    text-decoration: none;
    cursor: pointer;
  }
  .icon-btn:hover { background: var(--surface-3); border-color: var(--line-control-hover); color: var(--text-ink); }
  .unread { position: absolute; top: 4px; right: 4px; width: 8px; height: 8px; border-radius: 50%; background: var(--ember-500); }

  @media (max-width: 1100px) {
    .topbar { gap: var(--sp-3); }
  }
  @media (max-width: 1023px) {
    .word { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  }
  @media (max-width: 700px) {
    /* two rows: [character . jobs bell settings] over [preset + realm], all reachable at 390 */
    .topbar {
      /* not pinned on a phone: it scrolls away so the page keeps the height (the area strip stays) */
      position: relative;
      height: var(--topbar-h-phone);
      flex-wrap: wrap;
      align-content: center;
      padding: var(--sp-1) var(--sp-3);
      gap: var(--sp-1) var(--sp-2);
    }
    .brand { display: none; }
    .spacer { display: none; }
    .who { order: 1; flex: 1 1 0; min-width: 0; }
    .jobs-slot { order: 2; }
    .icon-btn { order: 3; }
    .ctx { order: 4; flex: 1 1 100%; min-width: 0; }
    .topbar :global(.save:not(.bad)) { display: none; }
  }
</style>
