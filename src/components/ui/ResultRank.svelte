<script>
  /**
   * ResultRank.svelte - one expandable optimiser result row (design-system §4.16) over an A.9 Row.
   *
   * The toggle is a button[aria-expanded] controlling the body region. Collapsed it shows the
   * rank mark, the ranked value with its CI, a change summary, the forest mark, the paired delta
   * and a VerdictChip. Expanded it lists one ablation row per change (own effect on the table's
   * shared axis, what dropping it costs, ScopeChip with side effects) and the interaction
   * remainder, which is never coloured and never a verdict. A provisional row (confirm not yet
   * finished) is neutral, never up/down. `footer` carries Apply and friends.
   *
   * Props: row, unit, domain (the table's forestDomain), presetName, expanded ($bindable),
   * onrunmore(row), footer snippet, unmeasured (per-change effects were never measured for this
   * row: a run saved before the attribution pass, or a row not yet confirmed; the cells say so).
   * `target` is the PVE win-rate goal's share (a fraction) or null: the row then carries a Meets / Below target
   * chip and, below the target, how many points short it is. `tries` adds "about N tries per clear" without a
   * target (the highest-chance goal; a target implies it). `basePower` is the current build's Combat Power:
   * the baseline row shows its Power, every other row its Power change (nothing on runs saved without Power).
   * `applied` (search/applied.js appliedChanges, by change id) strikes through each change the character already
   * has, an enchant-stone change one stone at a time.
   */
  import { triesPerClear } from '../../lib/ui/winRateFormat.js';
  import CIForest from './CIForest.svelte';
  import VerdictChip from './VerdictChip.svelte';
  import ScopeChip from './ScopeChip.svelte';
  import FromTo from './FromTo.svelte';
  import { changeSummary, bundleText, dimensionLabel, changeEffect, targetStanding, powerText, KEPT_BECAUSE_TEXT } from '../../lib/ui/optimiserView.js';
  import {
    fmtEstimate, fmtContrast, fmtContrastCi, fmtSigned, verdictText, nNeededText, verdictTone, fmtCount,
  } from '../../lib/ui/statsFormat.js';

  let {
    row,
    unit = 'dps',
    domain,
    presetName = 'this build',
    expanded = $bindable(false),
    onrunmore = null,
    unmeasured = false,
    target = null,
    tries = false,
    basePower = null,
    applied = {},
    footer,
    best = false, // the best build: the lit row
    index = 0, // place in the list, for the staggered entrance
  } = $props();
  const id = $props.id();

  const vs = $derived(row.vsBaseline);
  const pending = $derived(row.provisional && !row.isBaseline);
  const tone = $derived(row.isBaseline ? 'base' : pending ? 'side' : verdictTone(vs));
  const chipVerdict = $derived(pending ? 'pending' : (vs?.verdict ?? 'unresolved'));
  const rankText = $derived(row.isBaseline ? 'NOW' : row.tieGroup != null ? `${row.rank}=` : String(row.rank));
  const standing = $derived(targetStanding(row, target));
  const power = $derived(powerText(row, basePower));
  const summary = $derived(
    [row.isBaseline ? 'Current build' : changeSummary(row.changes), standing.gap, tries || target != null ? triesPerClear(row.aux?.winRate?.est) : ''].filter(Boolean).join(' · '),
  );

  function sentence(c, name) {
    if (!c) return name;
    const bits = [fmtContrast(unit, c), fmtContrastCi(unit, c), verdictText(c)].filter(Boolean);
    return `${name}: ${bits.join(', ')}`;
  }
  const targetOf = (c) => (c.scope === 'preset' ? `${presetName} only` : dimensionLabel(c.dimension));
</script>

<div class="rank" class:expanded class:best style="--i: {Math.min(index, 5)}">
  <div class="line">
    <button
      type="button"
      class="toggle"
      aria-expanded={expanded}
      aria-controls="{id}-body"
      onclick={() => (expanded = !expanded)}
    >
      <span class="mark" class:base={row.isBaseline}><span>{rankText}</span></span>
      <span class="value">
        <span class="v">{row.valueNote ? '' : fmtEstimate(unit, row.value)}</span>
        {#if row.valueNote}<span class="why" data-testid="value-note">{row.valueNote}</span>{/if}
        <span class="meta">{summary}</span>
        {#if power}<span class="pw" data-testid="row-power">{power}</span>{/if}
      </span>
    </button>
    <CIForest
      {domain}
      est={row.isBaseline ? 0 : (vs?.delta ?? null)}
      lo={row.isBaseline ? null : (vs?.lo ?? null)}
      hi={row.isBaseline ? null : (vs?.hi ?? null)}
      {tone}
      label={row.isBaseline ? 'Current build, reference' : sentence(vs, `Rank ${rankText}`)}
    />
    <span class="delta">
      {#if !row.isBaseline && vs}
        <span class="v {tone}">{fmtContrast(unit, vs)}</span>
        <span class="ci">{fmtContrastCi(unit, vs)}</span>
      {/if}
    </span>
    <span class="verdict">
      {#if standing.verdict && !pending}
        <span data-testid="target-chip"><VerdictChip verdict={standing.verdict} /></span>
      {/if}
      {#if !row.isBaseline}
        <VerdictChip verdict={chipVerdict} />
        {#if vs?.verdict === 'unresolved' && !pending}
          <span class="n">{verdictText(vs)}</span>
        {/if}
        {#if row.runMore && onrunmore}
          <button type="button" class="link-btn" onclick={() => onrunmore(row)}>Run more</button>
        {/if}
      {/if}
    </span>
  </div>

  {#if expanded}
    <div id="{id}-body" class="body" role="region" aria-label="Changes in rank {rankText}">
      {#if row.changes.length}
        <p class="cap">What each change does on its own, added alone to your current build and tested on the same fights. A change that only helps together with the others shows the result without it.</p>
        {#each row.changes as c (c.id)}
          {@const e = changeEffect(c, row.changes)}
          {@const eff = e.lead}
          {@const dep = e.dep}
          {@const ap = applied[c.id]}
          <div class="abl">
            <span class="chg" class:done={ap?.done} data-testid="change" data-done={ap?.done ? 'true' : undefined}>{#if ap?.done}<span class="visually-hidden">Done:{" "}</span>{/if}{#if c.toStones}{c.label}:{#each c.toStones as s, si (si)}{@const sd = !ap?.done && ap?.stones?.[si]}<span class="stone-line" class:done={sd} data-done={sd ? 'true' : undefined}>{#if sd}<span class="visually-hidden">Done:{" "}</span>{/if}<b>{s.slot}</b>: {s.head}</span>{#each s.lines as line, li (li)}<span class="stone-line" class:done={sd}>{line}</span>{/each}{/each}{:else if c.toLines}{c.label}:{#each c.toLines as line, li (li)}<span class="stone-line">{line}</span>{/each}{:else if c.moved}{c.label}: {c.moved}{:else}<FromTo {c} />{/if}</span>
            <CIForest
              {domain}
              est={eff?.delta ?? null}
              lo={eff?.lo ?? null}
              hi={eff?.hi ?? null}
              tone={eff ? verdictTone(eff) : 'est'}
              label={e.kind === 'interaction' ? `${c.label}: helps with the other changes; without it ${fmtContrast(unit, eff)}` : sentence(c.own, c.label)}
            />
            <span class="delta">
              {#if e.kind === 'interaction'}
                <span class="v {verdictTone(eff)}">{fmtContrast(unit, eff)}</span>
                <span class="ci">{dep ? `Only with: ${dep}` : `Without it, ${fmtContrastCi(unit, eff)}`}</span>
              {:else if c.own}
                <span class="v {verdictTone(c.own)}">{fmtContrast(unit, c.own)}</span>
                <span class="ci">{fmtContrastCi(unit, c.own)}</span>
              {:else}
                <span class="ci">{unmeasured ? 'not measured' : 'no effect on its own'}</span>
              {/if}
            </span>
            <span class="verdict">{#if e.chip}<VerdictChip verdict={e.chip.verdict} label={e.chip.label ?? ''} />{/if}</span>
            <span class="why">
              <ScopeChip scope={c.scope} target={targetOf(c)} sideEffects={c.sideEffects ?? []} />
              {#if e.kind === 'interaction'}
                {#if c.own && !dep}<span>Alone on the current build: {fmtContrast(unit, c.own)} {fmtContrastCi(unit, c.own)}</span>{/if}
              {:else if c.needed}
                <span>Without it: {fmtContrast(unit, c.needed)} {fmtContrastCi(unit, c.needed)}</span>
              {/if}
              {#if KEPT_BECAUSE_TEXT[c.keptBecause]}<span>{KEPT_BECAUSE_TEXT[c.keptBecause]}</span>{/if}
              {#if c.bundle?.length}<span>Comes with: {bundleText(c.bundle, row.changes)}</span>{/if}
            </span>
          </div>
        {/each}
        {#if row.remainder}
          {@const r = row.remainder}
          <div class="abl remainder">
            <span class="chg"><i>Left over from combining</i></span>
            <CIForest {domain} est={r.delta} tone="est" label="Left over from combining the changes {fmtSigned(unit, r.delta)}, no likely range" />
            <span class="delta">
              <span class="v side">{fmtSigned(unit, r.delta)}</span>
              <span class="ci">no likely range</span>
            </span>
            <span class="verdict"><VerdictChip verdict="remainder" /></span>
          </div>
        {/if}
      {/if}
      {#if vs?.verdict === 'unresolved' && nNeededText(vs)}
        <p class="cap">{nNeededText(vs)}{row.runMore ? ` · run more to reach ${fmtCount(row.runMore.targetN)} fights` : ''}</p>
      {/if}
      {@render footer?.(row)}
    </div>
  {/if}
</div>

<style>
  /* a stone change lists its stones one per line, with no "from" */
  .stone-line { display: block; }
  /* a change the character already has (search/applied.js): struck through, and said so to a screen reader */
  .abl .chg.done, .abl .chg .stone-line.done { text-decoration: line-through; color: var(--text-muted); --change-ink: var(--text-muted); }
  .abl .chg.done b, .abl .chg .stone-line.done b { color: var(--text-muted); }
  /* Results arrive in rank order (§2.13): the first rows step in, the rest come with the last step. */
  .rank { border-bottom: 1px solid var(--line-hairline); animation: rise-in var(--dur-2) var(--ease-out) backwards; animation-delay: calc(var(--i) * var(--stagger)); }
  .body { animation: rise-in var(--dur-2) var(--ease-out); }
  .line, .abl {
    display: grid;
    /* the same tracks as OptimiserResults' .head, so the axis stands over the bars */
    grid-template-columns: minmax(calc(var(--sp-10) * 3.25), 1.9fr) minmax(calc(var(--sp-10) * 3.75), 1.3fr) calc(var(--sp-10) * 5) calc(var(--sp-10) * 3.75);
    column-gap: calc(var(--sp-1) * 2.5);
    align-items: center;
    padding: var(--sp-2) var(--sp-3);
    min-height: calc(var(--sp-1) * 13);
  }
  .line { border-radius: var(--r-2); }
  .toggle {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    min-width: 0;
    background: none;
    border: 0;
    padding: 0;
    min-height: calc(var(--sp-1) * 13);
    color: inherit;
    text-align: left;
    cursor: pointer;
    font: inherit;
  }
  .line:hover, .expanded .line { background: var(--surface-3); }
  /* the best build is the lit row, with its gain the largest figure */
  .best .line { background: var(--accent-tint); }
  .mark {
    flex: none;
    width: var(--sp-6);
    height: var(--sp-6);
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--surface-4);
    font-family: var(--font-data);
    font-size: var(--fs-12);
    color: var(--text-ink);
  }
  .best .mark { background: var(--accent-500); color: var(--on-accent); font-weight: var(--fw-bold); }
  .mark.base {
    width: auto;
    height: var(--sp-5);
    padding: 0 var(--sp-2);
    border-radius: var(--r-pill);
    color: var(--text-soft);
    font-family: var(--font-ui);
    font-size: var(--fs-11);
    font-weight: var(--fw-medium);
  }
  .value { display: grid; min-width: 0; line-height: 1.2; }
  .v { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  .value .why { font-size: var(--fs-12); color: var(--text-soft); }
  .value .v { font-size: var(--fs-14); font-weight: var(--fw-medium); color: var(--text-ink); }
  .best .value .v { font-size: var(--fs-16); }
  .meta { font-size: var(--fs-12); color: var(--text-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pw { font-family: var(--font-data); font-variant-numeric: tabular-nums; font-size: var(--fs-12); color: var(--text-soft); }
  .delta { display: grid; justify-items: end; line-height: 1.2; }
  .delta .v { font-size: var(--fs-14); font-weight: var(--fw-medium); color: var(--text-ink); }
  .line .delta .v { font-size: var(--fs-16); }
  .best .line .delta .v { font-size: var(--fs-26); font-weight: var(--fw-bold); line-height: var(--lh-tight); }
  .delta .v.up { color: var(--verdict-up); }
  .delta .v.down { color: var(--verdict-down); }
  .ci { font-size: var(--fs-12); color: var(--text-soft); font-family: var(--font-data); font-variant-numeric: tabular-nums; text-align: right; }
  .verdict { display: grid; justify-items: start; gap: calc(var(--sp-1) * 0.75); }
  .n { font-size: var(--fs-12); color: var(--text-soft); }
  .link-btn {
    background: none; border: 0; padding: 0 calc(var(--sp-1) * 0.5); min-height: var(--sp-6); cursor: pointer;
    color: var(--accent-400); font-size: var(--fs-12); font-weight: var(--fw-medium);
    text-decoration: underline; text-underline-offset: calc(var(--sp-1) * 0.75);
  }
  .link-btn:hover { color: var(--brass-200); }
  .body { background: var(--surface-1); }
  .cap { margin: 0; padding: var(--sp-2) var(--sp-4) calc(var(--sp-1) * 1.5) var(--sp-8); font-size: var(--fs-12); color: var(--text-muted); }
  .abl { min-height: 0; row-gap: var(--sp-1); border-bottom: 1px solid var(--line-hairline); }
  .abl .chg { padding-left: var(--sp-8); font-size: var(--fs-14); color: var(--text-soft); min-width: 0; }
  .abl .chg b { color: var(--text-ink); font-weight: var(--fw-medium); }
  .why {
    grid-column: 1 / -1;
    padding-left: var(--sp-8);
    font-size: var(--fs-12);
    color: var(--text-soft);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-1) var(--sp-2);
  }
  .remainder .chg { font-style: italic; }
  /* The table around the rows is the container. Too narrow for four columns, the range bar takes a line of its own. */
  @container (max-width: 1000px) {
    .line, .abl { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'main delta' 'main vd' 'forest forest'; row-gap: var(--sp-1); }
    .line > .toggle, .abl > .chg { grid-area: main; padding-left: 0; align-self: center; }
    .line > :global(:nth-child(2)), .abl > :global(:nth-child(2)) { grid-area: forest; }
    .line > .delta, .abl > .delta { grid-area: delta; }
    .line > .verdict, .abl > .verdict { grid-area: vd; justify-items: end; }
    .why, .cap { padding-left: var(--sp-3); }
  }
  @container (max-width: 520px) {
    .line, .abl { grid-template-areas: 'main main' 'delta vd' 'forest forest'; }
    .line > .delta, .abl > .delta { justify-items: start; }
    .delta .ci { text-align: left; }
    .line > .verdict, .abl > .verdict { align-self: start; }
  }
</style>
