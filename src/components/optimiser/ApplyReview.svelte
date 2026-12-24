<script>
  /**
   * ApplyReview.svelte - the scoped review before an optimiser row is written (plan A.11, ia.md §5.17).
   * One checkbox per write group (`row.writes`): the preset's own choices, a talent set's allocation, the
   * sigil conditions, a mount's sockets. Each names the changes it holds and every other preset it also
   * changes, so a character-wide write is never silent. Excluded groups are left as they are.
   * `onconfirm({cand, include})` hands the plan to the caller (the store mutator); `error` shows what it refused.
   */
  import Modal from '../Modal.svelte';
  import Button from '../ui/Button.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import ScopeChip from '../ui/ScopeChip.svelte';
  import FromTo from '../ui/FromTo.svelte';
  import Banner from '../ui/Banner.svelte';
  import { applyPlan, changesOfGroup, freesNodesText, sideEffectsOf } from '../../lib/ui/optimiserView.js';
  import { medalCostText } from '../../lib/search/relicProgression.js';

  let { open = $bindable(false), row = null, presetName = '', error = '', onconfirm = () => {} } = $props();

  let off = $state([]); // indexes of switched-off groups
  $effect(() => {
    if (open) off = [];
  });

  const on = (i) => !off.includes(i);
  const flip = (i) => (off = on(i) ? [...off, i] : off.filter((x) => x !== i));
  const plan = $derived(row ? applyPlan(row, off) : null);
  const effects = $derived(row ? sideEffectsOf(row, off) : []);
  // one preset can be touched by several groups: name it once
  const others = $derived([...new Map(effects.map((e) => [e.presetId, e.name])).values()]);
  const title = $derived(row ? `Apply rank ${row.rank} to ${presetName}` : 'Apply');
</script>

<Modal bind:open {title}>
  {#snippet children()}
    {#if row}
      <div class="review" data-testid="apply-review">
        <p class="lead">Choose what to change. A group you switch off stays as it is.</p>
        {#each row.writes as g, i (g.title + i)}
          <div class="group" class:off={!on(i)} data-testid="write-group">
            <Checkbox checked={on(i)} label={g.title} onchange={() => flip(i)} />
            <ScopeChip scope={g.scope} target={g.title} sideEffects={g.sideEffects.map((s) => s.name)} />
            <ul class="changes">
              {#each changesOfGroup(row, g) as c (c.id)}
                <li>{#if c.toStones}{c.label}:{#each c.toStones as s, si (si)}<span class="stone-line"><b>{s.slot}</b>: {s.head}</span>{#each s.lines as line, li (li)}<span class="stone-line">{line}</span>{/each}{/each}{:else if c.toLines}{c.label}:{#each c.toLines as line, li (li)}<span class="stone-line">{line}</span>{/each}{:else if c.moved}{c.label}: {c.moved}{:else}<FromTo {c} />{/if}
                  {#if c.medalCost}<p class="note num">{medalCostText(c.medalCost)}</p>{/if}
                  {#if c.costNote}<p class="note num">{c.costNote}</p>{/if}
                </li>
              {/each}
              {#if freesNodesText(g)}<li data-testid="frees-nodes">{freesNodesText(g)}</li>{/if}
            </ul>
            {#each g.sideEffects as s (s.presetId + s.reason)}
              <p class="side" data-testid="side-effect">Also changes <b>{s.name}</b>: {s.reason}</p>
            {/each}
          </div>
        {/each}
        {#if effects.length}
          <Banner variant="warn" lead="Other presets change too.">
            {others.join(', ')} use{others.length === 1 ? 's' : ''} what these groups change. Run the Optimiser again to check {others.length === 1 ? 'it' : 'them'}.
          </Banner>
        {/if}
        {#if error}<Banner variant="error" lead="Not applied.">{error}</Banner>{/if}
        {#if plan?.blockReason}<Banner variant="warn">{plan.blockReason}</Banner>{/if}
        {#if row.changes.some((c) => c.medalCost)}<p class="note">Medal costs are estimates. Apply changes your local character only; purchase or upgrade in-game separately.</p>{/if}
        <p class="note">After you apply, this preset's in-game stats are checked against the new build. Run the Optimiser again to see the result.</p>
      </div>
    {/if}
  {/snippet}
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
    <Button
      variant="primary"
      disabled={!plan || plan.writesCount === 0 || !!plan.blockReason}
      reason={plan?.blockReason || (plan && plan.writesCount === 0 ? 'Switch at least one group on.' : '')}
      onclick={() => plan && !plan.blockReason && onconfirm({ cand: plan.cand, include: plan.include })}
    >
      Apply {plan ? plan.writesCount : 0} group{plan?.writesCount === 1 ? '' : 's'}
    </Button>
  {/snippet}
</Modal>

<style>
  /* a stone change lists its stones one per line, with no "from" */
  .stone-line { display: block; }
  .review, .group { grid-template-columns: minmax(0, 1fr); } /* a long scope chip shortens instead of widening the dialog */
  .review { display: grid; gap: var(--sp-3); }
  .lead, .note { margin: 0; color: var(--text-soft); font-size: var(--fs-13); }
  .note { color: var(--text-muted); font-size: var(--fs-13); }
  .group { display: grid; gap: var(--sp-2); padding: var(--sp-3); border-radius: var(--r-2); background: var(--surface-3); }
  .group.off { opacity: 0.6; }
  .changes { margin: 0; padding-left: var(--sp-5); font-size: var(--fs-14); color: var(--text-soft); }
  .changes b { color: var(--text-ink); font-weight: var(--fw-medium); }
  .side { margin: 0; font-size: var(--fs-13); color: var(--status-warn); }
</style>
