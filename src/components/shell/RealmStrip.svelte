<script>
  /**
   * RealmStrip.svelte - a full-width notice under the top bar while the character is in the Oblivion realm, on
   * every page, with the way back. The Oblivion hero is the weaker one for a long time, so being in there by
   * accident is the usual case: the strip has no dismiss.
   */
  import { tick } from 'svelte';
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import { notify } from '../../lib/notify.svelte.js';
  import Button from '../ui/Button.svelte';

  const shown = $derived(activeRealmOf(rosterStore.current) === 'oblivion');

  async function leave() {
    if (!rosterStore.setActiveRealm('base')) return;
    notify('Switched to the base realm', { kind: 'success' });
    await tick();
    // the strip (and the button that had focus) is gone: hand focus to the realm control
    document.querySelector('#context-realm [data-value="base"]')?.focus();
  }
</script>

{#if shown}
  <section class="strip" aria-label="Oblivion realm" data-testid="realm-strip">
    <p><b>You are in the Oblivion realm.</b> The Optimiser, Duel, Stat Sheet and Combat Power use your Oblivion gear, not your base gear.</p>
    <Button variant="secondary" size="small" onclick={leave}>Switch to base realm</Button>
  </section>
{/if}

<style>
  .strip {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    min-height: 44px;
    padding: var(--sp-1) var(--sp-4) var(--sp-1) var(--sp-5);
    background: color-mix(in srgb, var(--accent-500) 13%, var(--surface-1));
    font-size: var(--fs-13);
    color: var(--text-soft);
  }
  b { color: var(--accent-200); font-weight: var(--fw-medium); }
  p { margin: 0; min-width: 0; }
  .strip :global(button) { flex: none; margin-left: auto; } /* the sentence wraps, the button keeps its label on one line */
  @media (max-width: 700px) {
    .strip { padding: var(--sp-2) var(--sp-3); }
  }
</style>
