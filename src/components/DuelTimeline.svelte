<script>
  /**
   * DuelTimeline.svelte - a compact SVG event strip for one traced PVP duel: the `DuelEvent` rows of
   * engine/pvp/events.js. Two lanes (the arena attacker on top, the defender below); damage is a
   * vertical bar scaled by the square root of the hit, everything else a small mark with a shape and a colour per kind. Which lane a
   * row belongs to, and what it looks like, is features/duel.js classifyDuelEvent. Hover a mark for
   * the numbers. No chart libraries - hand-rolled SVG by policy.
   */
  import { formatFlat } from '../lib/format.js';
  import { classifyDuelEvent } from '../lib/features/duel.js';
  import { parseEventType } from '../lib/engine/pvp/events.js';
  import { fightEffectNames } from '../lib/game/professions.js';

  /** @type {{events?: import('../lib/engine/pvp/events.js').DuelEvent[], attackerName?: string, defenderName?: string, durationMs?: number}} */
  let { events = [], attackerName = 'You', defenderName = 'Opponent', durationMs = 0 } = $props();

  let strip = $state(null);
  let width = $state(0);
  $effect(() => {
    if (!strip || typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(() => (width = strip?.clientWidth ?? 0));
    ro.observe(strip);
    return () => ro.disconnect();
  });
  const W = $derived(width || 600); // drawn at its real width, so the marks keep their shapes
  const H = 96;
  const LANE_Y = { attacker: 34, defender: 82 }; // lane baselines
  const MAX_BAR = 26;

  const marks = $derived(events.map((ev) => ({ ev, ...classifyDuelEvent(ev) })));
  const span = $derived(Math.max(Number(durationMs) || 0, ...events.map((e) => e.timestamp || 0), 1000));
  const maxAmount = $derived(Math.max(1, ...marks.filter((m) => m.mark === 'damage').map((m) => m.amount)));

  const x = (t) => 4 + (t / span) * (W - 8);
  const barH = (amount) => 3 + Math.sqrt((amount || 0) / maxAmount) * (MAX_BAR - 3);

  const COLORS = {
    damage: 'var(--ember-500)',
    heal: 'var(--verdict-up)',
    spell: 'var(--scope-oblivion)',
    avoid: 'var(--status-info)',
    status: 'var(--status-warn)',
    lost: 'var(--text-muted)',
    minion: 'var(--scope-mount)',
    death: 'var(--verdict-down)',
    other: 'var(--text-muted)',
  };
  // One shape per kind, about 6 px across, around (0, 0): colour is never the only difference.
  const DOT = 'M-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0Z';
  const SHAPES = {
    damage: 'M-1.5-5h3v9h-3Z',
    heal: 'M-1-3.2h2v2.2h2.2v2h-2.2v2.2h-2v-2.2h-2.2v-2h2.2Z',
    spell: 'M0-3.6 3.6 0 0 3.6-3.6 0Z',
    avoid: `M-3.4 0a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0-6.8 0ZM-1.9 0a1.9 1.9 0 1 1 3.8 0a1.9 1.9 0 1 1-3.8 0Z`,
    status: 'M0-3.4 3.4 2.8h-6.8Z',
    lost: 'M-3.4-1h6.8v2h-6.8Z',
    minion: 'M-2.7-2.7h5.4v5.4h-5.4Z',
    death: 'M-3.6-2.4-2.4-3.6 0-1.2 2.4-3.6 3.6-2.4 1.2 0 3.6 2.4 2.4 3.6 0 1.2-2.4 3.6-3.6 2.4-1.2 0Z',
  };
  const LEGEND = [
    ['damage', 'Damage'], ['heal', 'Heal'], ['spell', 'Spell'], ['avoid', 'Avoided'], ['status', 'Status'],
    ['lost', 'Swing lost'], ['minion', 'Minion'], ['death', 'Death'],
  ];

  const nameOf = (lane) => (lane === 'attacker' ? attackerName : lane === 'defender' ? defenderName : '');
  const secs = (t) => (t / 1000).toFixed(2);

  function title(m) {
    const { ev, lane, mark, amount } = m;
    const at = `${secs(ev.timestamp)}s`;
    if (mark === 'end') return `${at} - time up`;
    const who = nameOf(lane);
    const { kind } = parseEventType(ev.type);
    const what = (ev.stunSource === 'SHIELD_BASH' ? 'Shield Bash ' : '') + (ev.spell?.name ? `${ev.spell.name} ` : '') + kind.replace(/_/g, ' ');
    if (mark === 'death') return `${at} - ${who} died`;
    const num = amount > 0 ? ` ${formatFlat(Math.round(amount))}` : '';
    const flags = `${ev.isCrit ? ' CRIT' : ''}${ev.doubleHit ? ' double hit' : ''}${fightEffectNames(ev).map((n) => ` ${n}`).join('')}`;
    return `${at} - ${who}: ${what}${num}${flags}${ev.dazeMs ? ` (${secs(ev.dazeMs)}s)` : ev.paralyzeMs ? ` (${secs(ev.paralyzeMs)}s)` : ''}`;
  }
</script>

<div class="duel-timeline" data-testid="duel-timeline" bind:this={strip}>
  <div class="lane-labels">
    <span class="cap-label">Top: {attackerName}</span>
    <span class="cap-label">Bottom: {defenderName}</span>
  </div>
  <svg viewBox="0 0 {W} {H}" role="img" aria-label="Duel timeline">
    <line x1="0" y1={LANE_Y.attacker} x2={W} y2={LANE_Y.attacker} stroke="var(--line-hairline)" stroke-width="1" />
    <line x1="0" y1={LANE_Y.defender} x2={W} y2={LANE_Y.defender} stroke="var(--line-hairline)" stroke-width="1" />
    {#each marks as m, i (i)}
      {#if m.mark === 'end'}
        <line x1={x(m.ev.timestamp)} y1="0" x2={x(m.ev.timestamp)} y2={H} stroke="var(--line-control)" stroke-dasharray="3 3">
          <title>{title(m)}</title>
        </line>
      {:else}
        {@const laneY = LANE_Y[m.lane] ?? LANE_Y.attacker}
        {#if m.mark === 'damage'}
          <rect
            x={x(m.ev.timestamp) - 1}
            y={laneY - barH(m.amount)}
            width="2"
            height={barH(m.amount)}
            fill={COLORS.damage}
            opacity={m.ev.isCrit ? 1 : 0.7}
          >
            <title>{title(m)}</title>
          </rect>
        {:else}
          <path data-mark={m.mark} d={SHAPES[m.mark] ?? DOT} transform="translate({x(m.ev.timestamp)} {laneY - (m.mark === 'death' ? 6 : 4)})" fill={COLORS[m.mark] ?? COLORS.other}>
            <title>{title(m)}</title>
          </path>
        {/if}
      {/if}
    {/each}
  </svg>
  <div class="axis mono">
    <span>0s</span>
    <span>{(span / 1000).toFixed(0)}s</span>
  </div>
  <p class="legend">
    {#each LEGEND as [key, text] (key)}
      <span class="key"><svg viewBox="-6 -6 12 12" aria-hidden="true"><path d={SHAPES[key]} fill={COLORS[key]} /></svg>{text}</span>
    {/each}
  </p>
</div>

<style>
  .cap-label { font-size: var(--fs-12); font-weight: var(--fw-medium); color: var(--text-muted); }
  .duel-timeline {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    min-width: 0;
  }
  .duel-timeline > svg {
    width: 100%;
    height: 96px;
    display: block;
  }
  .lane-labels {
    display: flex;
    justify-content: space-between;
  }
  .key { display: inline-flex; align-items: center; gap: var(--sp-1); }
  .key svg { width: 12px; height: 12px; }
  .axis {
    display: flex;
    justify-content: space-between;
    font-size: var(--fs-11);
    color: var(--text-muted);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-3);
    font-size: var(--fs-12);
    margin: 0;
    color: var(--text-muted);
  }
</style>
