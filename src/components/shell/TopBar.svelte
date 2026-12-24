<script>
  /**
   * TopBar.svelte - the global chrome (ia.md §2.1, design-system §4.1): brand, G1 character switcher,
   * G2 preset + realm, the Jobs pill slot (filled by the job store slice), save state, G5 activity
   * bell and G6 settings (import lives in Settings, Advanced). Sticky, one row; collapses by CSS only. Its lamp
   * and edge turn violet while the character is in the Oblivion realm, so the realm stays visible once RealmStrip
   * scrolls away.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import { notifications } from '../../lib/notify.svelte.js';
  import CharacterSwitcher from './CharacterSwitcher.svelte';
  import ContextControls from './ContextControls.svelte';
  import NavIcon from './NavIcon.svelte';
  import Lantern from './Lantern.svelte';
  import SaveState from './SaveState.svelte';
  import ActivityDrawer from './ActivityDrawer.svelte';

  let { jobs } = $props();

  let activityOpen = $state(false);
  const unread = $derived(notifications.unread);
  const brandHref = $derived(rosterStore.current.presets.length > 0 ? '#/builds/presets' : '#/character/overview');
</script>

<header class="topbar" class:rift={activeRealmOf(rosterStore.current) === 'oblivion'}>
  <a class="brand" href={brandHref}>
    <Lantern />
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
    <NavIcon name="bell" size={20} />
    {#if unread > 0}<span class="unread" aria-hidden="true"></span>{/if}
  </button>
  <a class="icon-btn" href="#/settings" aria-label="Data and settings"><NavIcon name="settings" size={20} /></a>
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
    padding: 0 var(--sp-4) 0 var(--sp-5);
    background: var(--surface-1);
  }
  .topbar.rift { background: linear-gradient(90deg, color-mix(in srgb, var(--accent-500) 13%, transparent), transparent 70%), var(--surface-1); }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-family: var(--font-display);
    font-weight: 700;
    font-size: var(--fs-20);
    line-height: 1;
    color: var(--text-ink);
    text-decoration: none;
    white-space: nowrap;
  }
  .brand:hover { color: var(--accent-200); }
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
    border: 0;
    border-radius: var(--r-1);
    color: var(--text-soft);
    text-decoration: none;
    cursor: pointer;
  }
  .icon-btn:hover { background: var(--surface-3); color: var(--text-ink); }
  .unread { position: absolute; top: 4px; right: 4px; width: 8px; height: 8px; border-radius: 50%; background: var(--accent-500); box-shadow: 0 0 0 2px var(--surface-1); }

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
