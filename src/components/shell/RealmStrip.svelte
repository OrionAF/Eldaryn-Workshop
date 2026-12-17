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
    <span class="mark" aria-hidden="true">◆</span>
    <p><b>You are in the Oblivion realm.</b> The Optimiser, Duel, Stat Sheet and Combat Power use your Oblivion gear, not your base gear.</p>
    <Button variant="secondary" size="small" onclick={leave}>Switch to base realm</Button>
  </section>
{/if}

<style>
  .strip {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--sp-3);
    padding: var(--sp-2) var(--sp-4);
    background: var(--rarity-oblivion-bg);
    border-bottom: 1px solid var(--frame-oblivion);
    font-size: var(--fs-14);
    color: var(--text-ink);
  }
  .mark, b { color: var(--scope-oblivion); }
  p { margin: 0; min-width: 0; }
  .strip :global(button) { flex: none; } /* the sentence wraps, the button keeps its label on one line */
  @media (max-width: 700px) {
    .strip { justify-content: space-between; padding: var(--sp-2) var(--sp-3); font-size: var(--fs-13); }
    .mark { display: none; }
  }
</style>
