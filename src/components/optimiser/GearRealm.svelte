<script>
  /**
   * GearRealm.svelte - which gear the run uses, under the preset picker of the Optimiser and the Duel: the base set the preset
   * wears or the Oblivion set, and why when that is not simply the realm the character is in (Game/pve-content.md
   * §9). Warns when the Oblivion set is empty.
   */
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import { EQUIP_SETS } from '../../lib/model/equipment.js';
  import { equipSetKey } from '../../lib/build/presetInputs.js';
  import { go } from '../../lib/router.svelte.js';
  import Banner from '../ui/Banner.svelte';
  import Button from '../ui/Button.svelte';

  /** `realm`: the realm the fight uses (ui/optimiserSetup.js fightRealm); `targetKind`: the fight's kind; `verb`: what the tool does with the gear; `both`: the run also tries the other realm's gear. */
  let { character, preset, realm, targetKind = null, verb = 'Optimises', both = false } = $props();

  const rift = $derived(realm === 'oblivion');
  const standsIn = $derived(activeRealmOf(character));
  const setKey = $derived(equipSetKey(preset, realm));
  const setLabel = $derived(EQUIP_SETS.find((s) => s.key === setKey)?.label ?? '');
  const empty = $derived(!Object.values(character.equipment?.[setKey]?.items ?? {}).some(Boolean));
  const why = $derived(
    targetKind === 'oblivion' ? 'Oblivion floors always use it.'
      : rift ? 'You are in the Oblivion realm, so this fight uses it.'
        : standsIn === 'oblivion' ? 'You are in the Oblivion realm, but Celestial Normal and Hard can only be started from the base realm.'
          : '',
  );
</script>

<p class="gear" class:rift data-testid="gear-realm" data-realm={realm}>
  {#if rift}<span aria-hidden="true">◆</span>{/if}
  <span>{verb} your <b>{rift ? 'Oblivion gear' : `base gear (${setLabel})`}</b>. {why}{both ? ` It also tries your ${rift ? 'base gear' : 'Oblivion gear'} and compares the two.` : ''}</span>
</p>
{#if rift && empty}
  <Banner variant="warn" lead="No Oblivion gear here.">
    The Oblivion set is empty, so the run would fight without gear.
    {#snippet action()}<Button variant="ghost" size="small" onclick={() => go('#/character/gear/oblivion')}>Open Gear</Button>{/snippet}
  </Banner>
{/if}

<style>
  .gear { display: flex; gap: var(--sp-2); margin: 0; color: var(--text-soft); font-size: var(--fs-12); }
  .gear b { color: var(--text-ink); }
  .gear.rift {
    padding: var(--sp-2) var(--sp-3);
    background: var(--rarity-oblivion-bg);
    border: 1px solid var(--frame-oblivion);
    border-radius: var(--r-1);
    color: var(--text-ink);
    font-size: var(--fs-13);
  }
  .gear.rift b, .gear.rift span[aria-hidden] { color: var(--scope-oblivion); }
</style>
