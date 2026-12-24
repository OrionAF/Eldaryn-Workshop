<script>
  import { formatRate } from '../../lib/format.js';
  /**
   * WinRateTable.svelte - win rate per seat with its 95% Wilson interval on ONE shared axis
   * (design-system §4.15, ia.md §3.4). The mark is the win rate minus 50 points, so the zero line is
   * "even". Colour comes from the verdict, never from the sign of the estimate.
   *
   * rows: [{id, label, summary: {p, lo, hi, n}}]; the first row is the headline row.
   */
  import { forestDomain } from '../../lib/ui/forestScale.js';
  import { fmtCount } from '../../lib/ui/statsFormat.js';
  import { winRateVerdict } from '../../lib/features/duel.js';
  import CIForest from '../ui/CIForest.svelte';
  import ForestAxis from '../ui/ForestAxis.svelte';
  import VerdictChip from '../ui/VerdictChip.svelte';

  let { rows, partial = false } = $props();

  const pts = (x) => (x - 0.5) * 100;
  const pct = (x) => formatRate(x, 1, true);
  const signed = (v) => (v > 0 ? `+${v.toFixed(1)}` : v < 0 ? `−${Math.abs(v).toFixed(1)}` : '0.0');
  const items = $derived(
    rows.map((r) => ({ ...r, v: winRateVerdict(r.summary), est: pts(r.summary.p), lo: pts(r.summary.lo), hi: pts(r.summary.hi) })),
  );
  const domain = $derived(forestDomain(items));
  const tone = (v) => (v?.verdict === 'better' ? 'up' : v?.verdict === 'worse' ? 'down' : 'side');
  const sentence = (r) =>
    `${r.label}: win rate ${pct(r.summary.p)}, likely between ${pct(r.summary.lo)} and ${pct(r.summary.hi)}, from ${fmtCount(r.summary.n)} fights.`;
  const word = (v) => (v?.verdict === 'better' ? 'Likely to win' : v?.verdict === 'worse' ? 'Likely to lose' : 'Too close to call');
  // The total is the result and stands large above the seats; a partial run has no total, so no seat is promoted.
  const hero = $derived(items[0]?.id === 'total' && !partial ? items[0] : null);
  const seats = $derived(hero ? items.slice(1) : items);
  const axisLabel = (t) => (t > 0 ? `+${t}` : t < 0 ? `−${Math.abs(t)}` : '0');
</script>

<div class="ci-table" role="table" aria-label="Win rate by seat, with its likely range" data-testid="win-rate-table">
  {#if hero}
    <div class="hero" role="row" data-testid="win-row-{hero.id}">
      <div class="hero-main">
        <span class="micro" role="cell">{hero.label} · win rate</span>
        <div class="hero-figure" role="cell">
          <span class="big num" data-testid="win-rate">{pct(hero.summary.p)}</span>
          <span class="range num" data-testid="win-ci">likely {pct(hero.summary.lo)} to {pct(hero.summary.hi)} · {fmtCount(hero.summary.n)} fights</span>
        </div>
      </div>
      <div class="hero-verdict" role="cell">
        <VerdictChip verdict={hero.v?.verdict ?? 'unresolved'} label={word(hero.v)} />
        <span class="num points">{signed(hero.est)} points against 50%</span>
      </div>
      <div class="hero-forest" role="cell">
        <ForestAxis {domain} title="Points above or below 50%" format={axisLabel} />
        <CIForest {domain} est={hero.est} lo={hero.lo} hi={hero.hi} tone={tone(hero.v)} label={sentence(hero)} />
      </div>
    </div>
  {/if}
  {#if seats.length}
    <div class="ci-row head" role="row">
      <span class="micro" role="columnheader">Seat</span>
      <span class="micro" role="columnheader">Win rate · likely range</span>
      <div class="axis-cell" role="columnheader"><ForestAxis {domain} format={axisLabel} /></div>
      <span class="micro r" role="columnheader">Against 50%</span>
      <span class="micro" role="columnheader">Verdict</span>
    </div>
  {/if}
  {#each seats as r (r.id)}
    <div class="ci-row" role="row" data-testid="win-row-{r.id}">
      <span class="seat" role="cell">{r.label}</span>
      <div class="value" role="cell">
        <span class="v num" data-testid={r.id === items[0].id ? 'win-rate' : undefined}>{pct(r.summary.p)}</span>
        <span class="ci num" data-testid={r.id === items[0].id ? 'win-ci' : undefined}>likely {pct(r.summary.lo)} to {pct(r.summary.hi)} · {fmtCount(r.summary.n)} fights</span>
      </div>
      <div class="forest-cell" role="cell"><CIForest {domain} est={r.est} lo={r.lo} hi={r.hi} tone={tone(r.v)} label={sentence(r)} /></div>
      <span class="r num" role="cell">{signed(r.est)} points</span>
      <span role="cell">
        {#if partial}
          <VerdictChip verdict="unresolved" label="Not finished" />
        {:else}
          <VerdictChip verdict={r.v?.verdict ?? 'unresolved'} label={word(r.v)} />
        {/if}
      </span>
    </div>
  {/each}
</div>

<style>
  .ci-table { display: grid; gap: var(--sp-1); container-type: inline-size; }
  .hero {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--sp-3) var(--sp-4);
    align-items: center;
    padding: var(--sp-4) var(--sp-5);
    background: var(--surface-3);
    border-radius: var(--r-2);
    margin-bottom: var(--sp-2);
  }
  .hero-main { display: grid; gap: var(--sp-1); min-width: 0; }
  .hero-figure { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--sp-4); }
  .big { font-size: calc(var(--fs-34) * 1.4); line-height: 1.1; font-weight: var(--fw-bold); color: var(--text-ink); }
  .range { font-size: var(--fs-14); color: var(--text-soft); }
  .hero-verdict { display: grid; justify-items: end; gap: var(--sp-2); }
  .points { font-size: var(--fs-13); color: var(--text-muted); }
  .hero-forest { grid-column: 1 / -1; display: grid; gap: var(--sp-2); padding: 0 var(--sp-3) var(--sp-2); }
  .ci-row {
    display: grid;
    grid-template-columns: 76px minmax(140px, 1.3fr) minmax(90px, 1.4fr) 76px minmax(118px, auto);
    gap: var(--sp-3);
    align-items: center;
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--line-hairline);
  }
  .ci-row:last-child { border-bottom: 0; }
  .ci-row.head { align-items: end; padding: 0 0 var(--sp-1); border-bottom: 1px solid var(--line-hairline); }
  .axis-cell, .forest-cell { padding: 0 var(--sp-3); }
  .micro { font-size: var(--fs-12); color: var(--text-muted); }
  .r { text-align: right; font-size: var(--fs-13); color: var(--text-soft); }
  .seat { color: var(--text-soft); font-size: var(--fs-13); }
  .value { display: grid; }
  .v { font-size: var(--fs-16); font-weight: var(--fw-bold); color: var(--text-ink); }
  .ci { font-size: var(--fs-12); color: var(--text-muted); }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  @container (max-width: 600px) {
    .hero { grid-template-columns: minmax(0, 1fr); padding: var(--sp-3); }
    .hero-verdict { justify-items: start; }
    .ci-row { grid-template-columns: minmax(0, 1fr) auto; gap: var(--sp-1) var(--sp-3); }
    .ci-row.head, .forest-cell, .ci-row .r { display: none; }
  }
</style>
