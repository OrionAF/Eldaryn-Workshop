<script>
  /**
   * GlyphSocketEditor.svelte - the body of the Glyph Socket drawer: which glyph sits in one socket of a
   * Transcendence board, its rarity and the stats it empowers. Every change is reported at once through
   * `onChange(glyph | null)`; the page writes it to the store, so the board behind shows the result.
   * Rules: docs/Reference/Game/transcendence.md §8. `socket` is one entry of boardGlyphView.
   */
  import { orderStats } from '../../lib/ui/statOrder.js';
  import {
    TRANSCENDENCE_GLYPH_FAMILIES, TRANSCENDENCE_GLYPH_RARITIES, TRANSCENDENCE_GLYPH_STRENGTH_PCT, transcendenceGlyphFamily,
  } from '../../lib/game/transcendence.js';
  import { GLYPH_RANGE, SOCKET_STATE_TEXT, glyphRarityName, isSleeping, socketStatPreview } from '../../lib/build/transcendenceGlyphs.js';
  import { statLabel, formatNodeStat } from './statLabels.js';
  import SegmentedControl from '../ui/SegmentedControl.svelte';

  let { socket, board, allocatedIds = [], playerClass = null, onChange = () => {} } = $props();

  const glyph = $derived(socket.glyph);
  const family = $derived(glyph ? transcendenceGlyphFamily(glyph.family) : null);
  const rarity = $derived(glyph?.rarity ?? TRANSCENDENCE_GLYPH_RARITIES[0]);
  const strength = $derived((TRANSCENDENCE_GLYPH_STRENGTH_PCT[rarity] ?? 0) / 100);
  const picks = $derived(glyph?.stats ?? []);
  const eligible = $derived(orderStats(socket.eligible, playerClass));
  const preview = $derived(socketStatPreview(board, socket.socketId, allocatedIds, strength));
  const gain = $derived(orderStats(Object.entries(socket.gain), playerClass, ([key]) => key));
  const missing = $derived(family ? family.picks - picks.filter((s) => socket.eligible.includes(s)).length : 0);

  const PICK_TEXT = { 0: 'every stat', 1: '1 stat', 2: '2 stats' };
  const familyOptions = [
    { value: 'none', label: 'None' },
    ...TRANSCENDENCE_GLYPH_FAMILIES.map((f) => ({ value: f.family, label: f.name.replace(' Glyph', ''), sub: PICK_TEXT[f.picks] })),
  ];
  const rarityOptions = TRANSCENDENCE_GLYPH_RARITIES.map((r) => ({ value: r, label: glyphRarityName(r), sub: `+${TRANSCENDENCE_GLYPH_STRENGTH_PCT[r]}%` }));

  function setFamily(value) {
    if (value === 'none') return onChange(null);
    const next = transcendenceGlyphFamily(value);
    onChange({ family: value, rarity, stats: picks.filter((s) => socket.eligible.includes(s)).slice(0, next.picks) });
  }

  function setRarity(value) {
    if (glyph) onChange({ ...glyph, rarity: value, stats: [...picks] });
  }

  // A pick beyond the family's count replaces the oldest one, so Focus is a plain "choose one".
  function toggleStat(stat) {
    if (!family || family.picks === 0) return;
    const kept = picks.filter((s) => socket.eligible.includes(s));
    const next = kept.includes(stat) ? kept.filter((s) => s !== stat) : [...kept, stat].slice(-family.picks);
    onChange({ family: family.family, rarity, stats: next });
  }
</script>

<div class="editor">
  <p class="state" class:sleeping={isSleeping(socket.state)} class:awake={socket.state === 'awake'} data-testid="socket-state">
    {SOCKET_STATE_TEXT[socket.state]}
  </p>
  <p class="hint">
    Reaches {socket.reach.length} nodes within {GLYPH_RANGE} links, <span class="num">{socket.allocatedInReach}</span> allocated.
    A glyph makes the stats it empowers on those nodes stronger; where two glyphs reach the same node, only the stronger one counts.
  </p>

  <div class="field">
    <span class="micro-label">Glyph</span>
    <SegmentedControl options={familyOptions} value={glyph?.family ?? 'none'} label="Glyph" onchange={setFamily} />
  </div>

  {#if glyph}
    <div class="field">
      <span class="micro-label">Rarity</span>
      <SegmentedControl options={rarityOptions} value={rarity} label="Rarity" onchange={setRarity} />
    </div>

    <div class="field">
      <span class="micro-label">
        {family?.picks ? `Empowers · pick ${family.picks}` : 'Empowers'}
      </span>
      {#if !family}
        <p class="hint">This glyph is not known to the app.</p>
      {:else if family.picks === 0}
        <p class="hint">Nexus empowers every stat in range.</p>
      {:else if eligible.length === 0}
        <p class="hint">No stats in range of this socket on this board.</p>
      {:else}
        <div class="picks" role="group" aria-label="Stats to empower">
          {#each eligible as stat (stat)}
            <button type="button" class="pick" class:on={picks.includes(stat)} aria-pressed={picks.includes(stat)} onclick={() => toggleStat(stat)}>
              <span>{statLabel(stat)}</span>
              <span class="num amount">{preview[stat] > 0 ? formatNodeStat(stat, preview[stat]) : 'none allocated'}</span>
            </button>
          {/each}
        </div>
        <p class="hint">
          The amount is what the stat would add from the allocated nodes in range.
          {#if missing > 0}Pick {missing} more: until then the glyph does nothing.{/if}
        </p>
      {/if}
    </div>

    <div class="field">
      <span class="micro-label">Bonus from this glyph</span>
      {#if socket.state !== 'awake'}
        <p class="hint">None while it sleeps.</p>
      {:else if gain.length === 0}
        <p class="hint">{socket.covered > 0 ? 'None: a stronger glyph covers every node it reaches.' : 'None yet: none of the allocated nodes in range has a stat it empowers.'}</p>
      {:else}
        <ul class="gain" aria-label="Bonus from this glyph">
          {#each gain as [stat, value] (stat)}
            <li><span>{statLabel(stat)}</span> <strong class="num">{formatNodeStat(stat, value)}</strong></li>
          {/each}
        </ul>
        <p class="hint">
          Empowers <span class="num">{socket.won}</span> of <span class="num">{socket.allocatedInReach}</span> allocated nodes in range{#if socket.covered > 0}; <span class="num">{socket.covered}</span> covered by a stronger glyph{/if}.
        </p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .editor { display: grid; gap: var(--sp-4); }
  .field { display: grid; gap: var(--sp-2); min-width: 0; }
  /* every option stacks its name over its sub-label, so a short name ("Epic") reads like the others */
  .field :global(.seg button) { flex-direction: column; justify-content: center; }
  .hint { font-size: var(--fs-13); color: var(--text-muted); margin: 0; }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  .state { margin: 0; font-size: var(--fs-13); color: var(--text-soft); }
  .state.awake { color: var(--text-ink); }
  .state.sleeping { color: var(--status-warn); }
  .picks { display: grid; gap: var(--sp-1); }
  .pick {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--sp-3);
    padding: var(--sp-2) var(--sp-3);
    min-height: var(--control-h);
    background: var(--surface-3);
    border: 1px solid transparent;
    border-radius: var(--r-1);
    color: var(--text-soft);
    font: inherit;
    font-size: var(--fs-13);
    text-align: left;
    cursor: pointer;
  }
  .pick:hover { background: var(--surface-4); color: var(--text-ink); }
  .pick.on { background: var(--accent-tint); border-color: var(--accent-500); color: var(--accent-200); }
  .amount { font-size: var(--fs-12); color: var(--text-muted); }
  .pick.on .amount { color: inherit; }
  .gain { list-style: none; padding: 0; margin: 0; display: grid; gap: var(--sp-1); }
  .gain li { display: flex; justify-content: space-between; gap: var(--sp-3); color: var(--text-soft); font-size: var(--fs-14); }
  .gain strong { color: var(--text-ink); }
</style>
