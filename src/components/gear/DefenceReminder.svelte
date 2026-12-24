<script>
  /**
   * DefenceReminder.svelte - says when the stones chosen for Arena defence are not in the defence preset's gear set
   * (model/stoneSets.js defenceGap), e.g. after a round of PVE. Draws nothing otherwise.
   *
   * Props: character, action (snippet given the gap: what the page offers to put them back).
   */
  import { defenceGap } from '../../lib/model/stoneSets.js';
  import Banner from '../ui/Banner.svelte';

  let { character, action: fix } = $props();
  const gap = $derived(defenceGap(character));
  const label = $derived(gap?.setKey === 'set2' ? 'Set 2' : 'Set 1');
</script>

{#if gap}
  <div data-testid="defence-reminder">
    <Banner variant="warn" lead="Your Arena defence stones are out.">
      {label} lacks {gap.count} of {gap.set.name}. {gap.preset.name} defends with whatever is in {label}.
      {#snippet action()}{@render fix?.(gap)}{/snippet}
    </Banner>
  </div>
{/if}
