<script>
  /**
   * DropSetCard.svelte - the verdict of one drop in one equipment set (design-system §4.28).
   *
   * The set verdict (VerdictChip in the header) is the Holm-judged verdict of every preset wearing the
   * set. Under it the coverage line says what was measured ("DPS only: defence not measured") and which
   * changed stats nothing judged. Per-preset metric rows show value, delta, likely range and fight count. The
   * closed-form figure sits last, labelled ESTIMATE, in muted text: never a verdict, never coloured.
   * Apply is scoped: the first press names the scope and the presets it changes, the second writes.
   *
   * Props: card (features/dropView.js setCards entry), phase ('idle'|'queued'|'running'),
   * onapply(setKey), onrunmore() (null hides Run more), count (items the card applies: more than one for a
   * loot bag's combination, which changes the Apply wording), blocked (why Apply is off, '' when it is not).
   */
  import VerdictChip from '../ui/VerdictChip.svelte';
  import ScopeChip from '../ui/ScopeChip.svelte';
  import ProvenanceTag from '../ui/ProvenanceTag.svelte';
  import Button from '../ui/Button.svelte';
  import { chipFor, pctInterval, axisOf } from '../../lib/features/dropView.js';
  import { fmtContrast, fmtContrastCi, fmtCount, fmtScalar, nNeededText } from '../../lib/ui/statsFormat.js';
  import { signedPct } from './dropFormat.js';

  let { card, phase = 'idle', onapply, onrunmore = null, count = 1, blocked = '' } = $props();
  const id = $props.id();

  let confirming = $state(false);
  const chip = $derived(chipFor(card.verdict, card.basis, phase));
  const pending = $derived(card.basis !== 'sim' && phase !== 'idle');
  const names = $derived(card.presetNames);
  /** What the verdict covered, then what it did not, as sentences. */
  const coverage = $derived(
    [
      card.basis === 'sim' ? card.coverageLabel : pending ? 'Check not finished' : 'Not checked yet',
      card.notJudged.length ? `Not checked: ${card.notJudged.join(', ')}` : '',
      card.unresolved && !card.caveat?.length ? 'Still too close to call after the most fights allowed' : '',
      card.failedGuard ? 'Fails a guard' : '',
      card.unjudgedNames?.length ? `No goal judges ${card.unjudgedNames.join(', ')}` : '',
    ].filter(Boolean).join('. '),
  );

  /** Delta figure of one goal: relative goals in percent of the starting value, rates in points, else its unit. */
  function figure(m) {
    if (axisOf(m.m) === 'pct') {
      const p = pctInterval(m.m);
      return p ? { text: signedPct(p.est, 2), ci: `likely range ${signedPct(p.lo, 2)} to ${signedPct(p.hi, 2)}` } : { text: 'n/a', ci: '' };
    }
    return { text: fmtContrast(m.unit, m.m.delta), ci: fmtContrastCi(m.unit, m.m.delta) };
  }
  /**
   * A win-rate goal whose rates tied is decided on the margin: say so next to the figure. With no fight won
   * on either side the margin is how far the fights got (the share of the enemy's HP dealt).
   */
  const basisNote = (m) => (m.m.delta.basis !== 'margin' ? '' : m.m.delta.progress ? ' · no fight won: decided on how far the fights got' : ' · decided on HP left');
  /** Plain-words verdict of one metric; a close call names the fights it stopped at. */
  const verdictLine = (c) =>
    c.verdict === 'better' ? 'Clearly better' : c.verdict === 'worse' ? 'Clearly worse' : c.verdict === 'equivalent' ? 'About the same' : `Too close to call after ${fmtCount(c.n)} fights`;
  /** Unit of the before/after values: the objective's statistic (a Fastest-clear goal's clear rate is still a time goal). */
  const statUnit = (m) => (m.m.objectiveKind === 'fastest-clear' ? 'ms' : m.unit);
  const tone = (m) => (m.m.delta.verdict === 'better' ? 'up' : m.m.delta.verdict === 'worse' ? 'down' : 'side');

  function apply() {
    confirming = false;
    onapply(card.setKey);
  }
</script>

<article class="card" class:inconclusive={card.basis === 'sim' && card.verdict === 'inconclusive'} aria-labelledby="{id}-t" data-set={card.setKey} data-verdict={chip.verdict}>
  <header class="head">
    <h3 id="{id}-t">{card.setLabel}</h3>
    <span class="used">worn by {#each names as n (n)}<span class="pchip">{n}</span>{/each}</span>
    <span class="spacer"></span>
    <VerdictChip verdict={chip.verdict} label={chip.label} />
  </header>

  <p class="coverage" data-coverage={card.basis}>{coverage}</p>
  {#if card.basis === 'sim' && card.caveat?.length}
    <p class="coverage" data-caveat>Too close to call: {card.caveat.join(', ')}</p>
  {/if}

  {#if card.basis === 'sim'}
    <div class="body">
      {#each card.presets as p (p.presetId)}
        <div class="preset">
          <span class="pname">{p.name}</span>
          <span class="basis">{p.method === 'anchored' ? (p.approx ? 'based on your in-game stats, approximate' : 'based on your in-game stats') : 'calculated from your gear'}</span>
        </div>
        {#each p.metrics as m (m.id)}
          {@const f = figure(m)}
          <div class="met" data-metric={m.id}>
            <span class="lbl">{m.label}</span>
            <span class="val num">{fmtScalar(statUnit(m), m.m.before.mean)} → {fmtScalar(statUnit(m), m.m.after.mean)}</span>
            <span class="d num {tone(m)}">{f.text}</span>
            <span class="ci num">{f.ci} · {fmtCount(m.m.delta.n)} fights · {verdictLine(m.m.delta)}{basisNote(m)}</span>
          </div>
        {/each}
        {#each p.guards as g (g.id)}
          <div class="met guard" data-guard={g.id} data-status={g.status}>
            <span class="lbl">Guard: {g.label}</span>
            <span class="gtxt" class:fail={g.status === 'fail'}>{g.status === 'pass' ? 'Kept' : g.status === 'fail' ? 'Broken' : g.status === 'below' ? 'Already below' : 'Too close to call'}: {g.text}</span>
          </div>
        {/each}
      {/each}
    </div>
  {/if}

  <p class="estimate">
    <ProvenanceTag kind="estimate" />
    {#if card.estimatePct != null}
      Quick estimate (auto-attacks only): <span class="num est">{signedPct(card.estimatePct, 1)}</span> on {card.setLabel}. For reference only; the verdict comes from the simulated fights.
    {:else}
      No quick estimate for {count > 1 ? 'these items' : 'this item'}.
    {/if}
  </p>

  <footer class="foot">
    <ScopeChip scope="character" target={`Gear ${card.setLabel}`} sideEffects={names} />
    <span class="spacer"></span>
    {#if card.unresolved && card.nNeeded}<span class="hint">{nNeededText({ nNeeded: card.nNeeded })}</span>{/if}
    {#if onrunmore && card.unresolved}
      <Button variant="secondary" size="small" onclick={onrunmore}>Run more</Button>
    {/if}
    {#if !confirming || blocked}
      <Button variant={card.verdict === 'upgrade' && card.basis === 'sim' ? 'primary' : 'secondary'} size="small" disabled={!!blocked} reason={blocked} onclick={() => (confirming = true)}>
        Apply {count > 1 ? 'all ' : ''}to {card.setLabel}…
      </Button>
    {:else}
      <span class="confirm" role="group" aria-label="Confirm apply to {card.setLabel}">
        <span class="hint">This puts {count > 1 ? `these ${count} items` : 'the item'} in {card.setLabel} and changes {names.join(', ')}.{card.verdict === 'mixed' ? ' This helps some presets and hurts others.' : ''}</span>
        <Button variant="primary" size="small" confirming onclick={apply}>Confirm apply</Button>
        <Button variant="ghost" size="small" onclick={() => (confirming = false)}>Cancel</Button>
      </span>
    {/if}
  </footer>
</article>

<style>
  .card {
    container-type: inline-size;
    background: var(--surface-3);
    border-radius: var(--r-2);
    padding: var(--sp-4);
    display: grid;
    gap: var(--sp-2);
    min-width: 0;
  }
  /* The verdict is light on the card: green or red falls from the top; a close call stays neutral. */
  .card[data-verdict='better'] { background: linear-gradient(180deg, var(--verdict-up-tint), transparent 120px), var(--surface-3); }
  .card[data-verdict='worse'] { background: linear-gradient(180deg, var(--verdict-down-tint), transparent 120px), var(--surface-3); }
  .head,
  .foot,
  .preset {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .head { align-items: center; }
  /* The loudest thing on the page. */
  .head :global(.vchip) {
    order: 3;
    height: auto;
    min-height: 40px;
    padding: var(--sp-1) var(--sp-4);
    font-size: var(--fs-22);
    font-weight: var(--fw-bold);
    white-space: normal;
  }
  .foot { align-items: center; padding-top: var(--sp-3); margin-top: var(--sp-1); border-top: 1px solid var(--line-hairline); }
  .spacer { flex: 1; }
  h3 {
    margin: 0;
    font-size: var(--fs-16);
    font-weight: var(--fw-bold);
    color: var(--text-ink);
  }
  .used,
  .coverage,
  .hint,
  .basis,
  .estimate {
    font-size: var(--fs-13);
    color: var(--text-muted);
  }
  .coverage,
  .estimate { margin: 0; max-width: 75ch; }
  .coverage { color: var(--text-soft); }
  .gtxt { font-size: var(--fs-13); color: var(--text-soft); grid-column: 2 / -1; }
  .gtxt.fail { color: var(--status-warn); }
  .pchip {
    margin-left: var(--sp-1);
    padding: 0 var(--sp-2);
    background: var(--surface-4);
    border-radius: var(--r-pill);
    color: var(--text-ink);
    font-size: var(--fs-12);
  }
  .body { display: grid; gap: var(--sp-2); padding-top: var(--sp-1); }
  .pname { font-weight: var(--fw-medium); font-size: var(--fs-14); color: var(--text-ink); }
  .met {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) auto auto minmax(0, 1.6fr);
    gap: var(--sp-1) var(--sp-3);
    align-items: baseline;
    font-size: var(--fs-13);
    color: var(--text-soft);
  }
  .d { font-size: var(--fs-14); font-weight: var(--fw-bold); text-align: right; color: var(--text-ink); }
  .d.up { color: var(--verdict-up); }
  .d.down { color: var(--verdict-down); }
  .met .ci { text-align: right; font-size: var(--fs-12); color: var(--text-muted); }
  .est { color: var(--text-soft); }
  .confirm { display: inline-flex; align-items: center; flex-wrap: wrap; gap: var(--sp-2); }
  @container (max-width: 34rem) {
    .met { grid-template-columns: minmax(0, 1fr) auto; }
    .met .d { grid-column: 2; grid-row: 1; }
    .met .val,
    .met .ci { grid-column: 1 / -1; text-align: left; }
    .gtxt { grid-column: 1 / -1; }
  }
</style>
