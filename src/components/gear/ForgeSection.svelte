<script>
  /**
   * ForgeSection.svelte - the Forge pieces of an item in the item editor: the temporary ones it carries, the permanent
   * ones of its slot (only where the page edits a slot), what they add together and which of them do not work.
   *
   * Props: item, class, slotForge (the slot's Forge | null), onitemforge(Forge | null), onslotforge (absent: no slot).
   */
  import { untrack } from 'svelte';
  import { resolveSlotForge, forgePieceStats } from '../../lib/engine/sources/forge.js';
  import { KIT_POSITIONS, isKitStat } from '../../lib/game/forge.js';
  import { statLabel, statLine } from '../../lib/build/statText.js';
  import ForgeFields from './ForgeFields.svelte';

  let { item, class: cls = null, slotForge = null, onitemforge, onslotforge = null } = $props();

  const working = $derived(resolveSlotForge(item, slotForge));
  const adds = $derived.by(() => {
    const sums = new Map();
    for (const { type, value } of forgePieceStats(working, item)) sums.set(type, (sums.get(type) ?? 0) + value);
    return [...sums].map(([type, value]) => statLine(type, value));
  });
  /** Pieces that lose to the one in the other place (forge.md §2). */
  const idle = $derived.by(() => {
    const own = item.forge;
    const out = [];
    if (own?.gem && slotForge?.gem) out.push('the temporary gem (the permanent socket is used)');
    if (own?.seal && slotForge?.seal) out.push(`the ${working.seal === own.seal ? 'permanent' : 'temporary'} seal (the rarer one works, the permanent one on a tie)`);
    KIT_POSITIONS.forEach((p, i) => {
      const type = item.secondaryStats[i]?.type;
      if (own?.kits?.[p] && slotForge?.kits?.[p] && isKitStat(type)) out.push(`the weaker kit on ${statLabel(type)}`);
    });
    return out;
  });
  const count = (f) => {
    const kits = Object.keys(f?.kits ?? {}).length;
    return [f?.gem ? 'gem' : '', f?.seal ? 'seal' : '', kits ? `${kits} ${kits === 1 ? 'kit' : 'kits'}` : ''].filter(Boolean).join(', ') || 'none';
  };
  // Open where there is something to see at first; after that the player decides.
  const openItem = untrack(() => !!item.forge);
  const openSlot = untrack(() => !!slotForge);
</script>

<div class="forge" data-testid="forge-section">
  {#if onslotforge}
    <details open={openSlot}>
      <summary>Permanent, on the slot: {count(slotForge)}</summary>
      <p class="note">Stays on the slot when you change the item.</p>
      <ForgeFields permanent value={slotForge} class={cls} secondaries={item.secondaryStats} onchange={onslotforge} />
    </details>
  {/if}
  <details open={openItem}>
    <summary>Temporary, on this item: {count(item.forge)}</summary>
    <p class="note">Lost when you replace the item, a gem in the temporary socket included. A Runic Chisel makes the socket permanent and keeps the gem.</p>
    <ForgeFields value={item.forge ?? null} class={cls} secondaries={item.secondaryStats} onchange={onitemforge} />
  </details>
  {#if adds.length}<p class="adds" data-testid="forge-adds">Adds <span class="num">{adds.join(', ')}</span></p>{/if}
  {#if idle.length}<p class="note" data-testid="forge-idle">Not working: {idle.join(', ')}.</p>{/if}
</div>

<style>
  .forge { display: grid; gap: var(--sp-1); min-width: 0; }
  summary { cursor: pointer; font-size: var(--fs-13); color: var(--text-soft); padding: var(--sp-1) 0; }
  summary:hover { color: var(--text-ink); }
  .note { margin: var(--sp-1) 0 var(--sp-2); max-width: 75ch; font-size: var(--fs-13); color: var(--text-muted); }
  .adds { margin: 0; font-size: var(--fs-13); color: var(--text-soft); }
  @media (pointer: coarse), (max-width: 700px) {
    summary { min-height: var(--hit); align-content: center; }
  }
</style>
