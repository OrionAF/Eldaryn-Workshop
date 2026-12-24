<script>
  /**
   * StoneCheck.svelte - the stone check (features/stoneCheck.js, simulation.md §Stone check) on the Enchant stones tab of
   * the base realm: pick the fights, run, read which stones to level and which to grind, and save a fight's best nine as
   * a stone set. The marks on the stone tiles come from the same result (the page passes both).
   * The run is a job (jobs.svelte.js); the result is read off the job, never copied.
   *
   * Props: character, run (the character's latest 'stone-check' job or null), done (its latest finished one or null),
   * marks (stoneMarks of `done`), onselect(stoneId) (show that stone).
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { startJob, cancelJob, isStale } from '../../lib/jobs.svelte.js';
  import { stoneCheckFights, stoneCheckRequest, checkedStones, levelOrder, STONE_CHECK_PRECISION, BUILT_LEVEL, BEATEN_AT } from '../../lib/features/stoneCheck.js';
  import { stoneCheckSignature } from '../../lib/ui/jobSignatures.js';
  import { STONE_SET_MAX } from '../../lib/model/stoneSets.js';
  import { stoneName, fightValue, gainList, stepCost } from './stoneCheckView.js';
  import Panel from '../ui/Panel.svelte';
  import Banner from '../ui/Banner.svelte';
  import Button from '../ui/Button.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import Select from '../ui/Select.svelte';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import RunProgress from '../ui/RunProgress.svelte';
  import RunPulse from '../ui/RunPulse.svelte';

  let { character, run = null, done = null, marks = new Map(), onselect = () => {} } = $props();

  const EFFORT = { quick: 'Quick', standard: 'Standard', thorough: 'Thorough' };
  const SHORT_LIST = 5;
  /** Below this many opponents, a class says little about which stones it needs (an app convention). */
  const FEW_OPPONENTS = 5;
  let precision = $state('standard');
  let presetId = $state(null);
  let off = $state([]); // fight ids left out
  let all = $state(false);

  const fights = $derived(stoneCheckFights(character));
  const picked = $derived(fights.filter((f) => !off.includes(f.id)).map((f) => f.id));
  const preset = $derived(character.presets.find((p) => p.id === (presetId ?? character.activePresetId)) ?? character.presets[0]);
  const stones = $derived(new Map(character.enchantStones.map((s) => [s.id, s])));
  const judged = $derived(checkedStones(character).length);
  const running = $derived(run?.status === 'running' || run?.status === 'queued');
  const stale = $derived(!!done && !running && isStale(done));
  const result = $derived(done?.result ?? null);
  const order = $derived(levelOrder(marks));
  const count = (mark) => [...marks.values()].filter((m) => m.mark === mark).length;
  const grind = $derived([...marks].filter(([, m]) => m.mark === 'grind').map(([id, m]) => ({ stone: stones.get(id), dust: m.dust })));
  const grindDust = $derived(grind.reduce((s, g) => s + g.dust, 0));
  const fresh = $derived(result ? checkedStones(character).filter((s) => !result.stones[s.id]).length : 0);
  /** Kinds of fight the result knows nothing of. */
  const missed = $derived(result ? fights.filter((f) => !result.fights.some((r) => r.id === f.id)).map((f) => f.label) : []);
  const few = $derived((result?.fights ?? []).filter((f) => f.kind === 'pvp' && f.now && f.against < FEW_OPPONENTS));
  const reason = $derived(!judged ? 'Add your stones first' : !picked.length ? 'Pick at least one kind of fight' : '');

  const key = (ids) => [...ids].sort().join();
  /** The named stone set with exactly these stones, or null. */
  const setWith = (ids) => character.stoneSets.sets.find((s) => key(s.stoneIds) === key(ids)) ?? null;
  const full = $derived(character.stoneSets.sets.length >= STONE_SET_MAX);
  const toggle = (id, on) => (off = on ? off.filter((x) => x !== id) : [...off, id]);

  function start() {
    if (running || reason) return;
    const chId = character.id;
    const meta = { presetId: preset.id, fights: picked, precision };
    startJob({
      tool: 'stone-check',
      title: 'Stone check',
      context: `${preset.name} · ${fights.filter((f) => picked.includes(f.id)).map((f) => f.label).join(', ')}`,
      request: { ...stoneCheckRequest(character, preset.id, meta), characterId: chId },
      meta,
      signature: stoneCheckSignature(character, meta),
      currentSignature: () => stoneCheckSignature(rosterStore.roster?.characters?.find((c) => c.id === chId), meta) ?? '',
      openRoute: 'character/gear/stones',
      notice: 'Stone check started',
      summarize: (r) => [{ tone: 'up', text: `${Object.keys(r.stones).length} stones checked: see Keep, Level and Grind on the Enchant stones tab` }],
    });
  }
</script>

{#snippet levelList(rows)}
  <ol>
    {#each all ? rows : rows.slice(0, SHORT_LIST) as r (r.id)}
      {@const stone = stones.get(r.id)}
      <li>
        <button type="button" class="link" onclick={() => onselect(r.id)}>{stoneName(stone)}</button>
        <span class="muted">{stepCost(r.step)}</span>
        <span class="gains">{#each gainList(r.step, result.fights) as g (g.id)}<span>{g.label} <b class="num">{g.text}</b></span>{/each}</span>
      </li>
    {/each}
  </ol>
{/snippet}

<Panel title="Stone check" {stale}>
  <p class="note">
    Got new stones? This tries every stone in the fights you swap them for, and marks each one Keep, Level or Grind. Celestial Trial and dungeons are not part of it.
  </p>
  <fieldset>
    <legend>Fights</legend>
    {#each fights as f (f.id)}
      <div class="fight"><Checkbox label={f.label} checked={!off.includes(f.id)} onchange={(on) => toggle(f.id, on)} /><span class="muted">{f.note}</span></div>
    {/each}
  </fieldset>
  {#if !fights.some((f) => f.kind === 'pvp')}
    <p class="note">Save opponents on <a href="#/tools/opponents">Opponents</a> to check your stones for PVP too.</p>
  {/if}
  <div class="setup">
    <Select label="Preset" options={character.presets.map((p) => ({ value: p.id, label: p.name }))} value={preset.id} onchange={(v) => (presetId = v)} />
    <SegmentedControl label="Effort" bind:value={precision} options={Object.keys(STONE_CHECK_PRECISION).map((value) => ({ value, label: EFFORT[value] }))} />
    <Button variant="primary" disabled={!!reason} {reason} loading={running} busyLabel="Checking…" onclick={start} data-testid="stone-check-run">Check my stones</Button>
    {#if running}<Button variant="ghost" onclick={() => cancelJob(run.id)}>Cancel</Button>{/if}
  </div>
  {#if running}
    <div data-testid="stone-check-progress">
      {#if run.progress?.phases}<RunProgress segments={run.progress.phases.map((p) => ({ ...p, state: p.state === 'pending' ? 'queued' : p.state, text: p.state === 'current' ? `${p.done}%` : undefined }))} />{/if}
      <RunPulse job={run} count={run.progress?.fights ?? null} />
    </div>
    <p class="note">It takes a few minutes with many opponents. You can use the rest of the app meanwhile.</p>
  {/if}

  {#if run?.status === 'failed'}<Banner variant="error" lead="Check failed">{run.error}</Banner>{/if}
  {#if run?.status === 'cancelled'}<Banner variant="info" lead="Cancelled.">{result ? 'These are the marks of the check before it.' : 'Nothing was marked.'}</Banner>{/if}

  {#if result}
    {#if stale}<Banner variant="warn" lead="Out of date.">{fresh ? `${fresh} new stone${fresh === 1 ? ' has' : 's have'} no mark yet. ` : ''}Your stones, build or opponents changed since this check, so run it again before you grind anything.</Banner>{/if}
    <div class="tally" data-testid="stone-check-tally">
      <span><b class="num">{count('keep')}</b> Keep</span><span><b class="num">{count('level')}</b> Level</span><span><b class="num">{count('grind')}</b> Grind</span>
      <span class="muted">The marks stay on the stones below until you reload the app.</span>
    </div>

    <section data-testid="stone-check-grind">
      <h3 class="micro-label">Grind</h3>
      {#if grind.length}
        <p class="note">No fight you checked needs {grind.length === 1 ? 'this stone' : 'these stones'}, now or later. Grinding {grind.length === 1 ? 'it' : 'them'} gives <b class="num">{grindDust}</b> Stone Dust.</p>
        {#if few.length}<p class="note warn">Judged on few opponents: {few.map((f) => `${f.label} (${f.against})`).join(', ')}. Grinding cannot be undone, so save more of them and check again first.</p>{/if}
        {#if missed.length}<p class="note warn">Not checked: {missed.join(', ')}. A stone you need only there can be in this list.</p>{/if}
        <ul class="names">{#each grind as g (g.stone.id)}<li><button type="button" class="link" onclick={() => onselect(g.stone.id)}>{stoneName(g.stone)}</button></li>{/each}</ul>
      {:else}
        <p class="note">No stone is clearly useless in every fight you checked.</p>
      {/if}
    </section>

    {#if order.dust.length || order.essence.length}
      <section data-testid="stone-check-level">
        <h3 class="micro-label">Level, best first</h3>
        <div class="levels">
          {#if order.dust.length}<div><p class="note"><b>Stone Dust alone</b>, to +{BUILT_LEVEL}. Most gain per Dust first.</p>{@render levelList(order.dust)}</div>{/if}
          {#if order.essence.length}<div><p class="note"><b>Needs Attunement Essence</b> to reach Q100. Most gain once built first.</p>{@render levelList(order.essence)}</div>{/if}
        </div>
        {#if Math.max(order.dust.length, order.essence.length) > SHORT_LIST}<div><Button variant="ghost" size="small" aria-expanded={all} onclick={() => (all = !all)}>{all ? 'Show fewer' : 'Show all'}</Button></div>{/if}
        <p class="note">Each gain is for raising that stone alone. Once you have built one, run the check again: the order behind it can change.</p>
      </section>
    {/if}

    <section data-testid="stone-check-fights">
      <h3 class="micro-label">Best nine stones per fight</h3>
      <ul class="fights">
        {#each result.fights as f (f.id)}
          <li>
            <span class="who"><strong>{f.label}</strong>
              {#if f.kind === 'pvp'}<span class="muted"><span class="num">{f.against}</span> opponent{f.against === 1 ? '' : 's'}{#if f.beaten.length}, <span class="num">{f.beaten.length}</span> left out: already beaten {BEATEN_AT * 100}% of the time{/if}</span>{/if}
            </span>
            {#if f.now}
              {@const same = setWith(f.now.ids)}
              <span class="fig"><span class="muted">Now</span> <b class="num">{fightValue(f, f.now.value)}</b>{#if f.start && f.kind === 'pvp' && f.now.value - f.start.value >= 0.05}&nbsp;<span class="muted">(your best set: <span class="num">{f.start.value.toFixed(1)}%</span>)</span>{/if}</span>
              <span class="fig"><span class="muted">All built</span> <b class="num">{fightValue(f, f.built.value)}</b></span>
              <span class="act">
                {#if same}<span class="muted">Your set {same.name}</span>
                {:else}<Button size="small" disabled={full} reason={`At most ${STONE_SET_MAX} stone sets`} onclick={() => rosterStore.addStoneSet(f.label, f.now.ids)}>Save as a stone set</Button>{/if}
              </span>
            {:else}
              <span class="muted">You already beat all of them, so no stone has anything to win here.</span>
            {/if}
          </li>
        {/each}
      </ul>
      <p class="note">Simulated with {character.presets.find((p) => p.id === result.presetId)?.name ?? 'a preset'}, not a game value. PVP is the share of duels won when you attack; 100% damage is what your own best set does now.</p>
    </section>
  {/if}
</Panel>

<style>
  .note, .muted { color: var(--text-muted); font-size: var(--fs-13); }
  .note { margin: 0; max-width: 75ch; }
  .note.warn { color: var(--status-warn); }
  .note b { font-weight: var(--fw-medium); color: var(--text-ink); }
  fieldset { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr)); gap: var(--sp-2) var(--sp-4); margin: 0; padding: 0; border: 0; min-width: 0; }
  legend { padding: 0 0 var(--sp-1); font-size: var(--fs-13); color: var(--text-soft); }
  .fight { display: grid; align-content: start; min-width: 0; }
  .fight .muted { padding-left: calc(18px + var(--sp-2)); }
  .setup { display: flex; flex-wrap: wrap; gap: var(--sp-3) var(--sp-4); align-items: flex-end; }
  .tally { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-2) var(--sp-5); padding-top: var(--sp-3); border-top: 1px solid var(--line-hairline); color: var(--text-soft); font-size: var(--fs-14); }
  .tally b { font-size: var(--fs-20); font-weight: var(--fw-medium); color: var(--text-ink); }
  section { display: grid; gap: var(--sp-2); min-width: 0; }
  h3 { margin: 0; }
  ul, ol { margin: 0; padding: 0; }
  .names { list-style: none; display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-4); }
  .levels { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(22rem, 100%), 1fr)); gap: var(--sp-4); }
  .levels > div { display: grid; gap: var(--sp-2); align-content: start; min-width: 0; }
  ol { display: grid; gap: var(--sp-1); padding-left: var(--sp-5); font-size: var(--fs-13); color: var(--text-muted); font-variant-numeric: tabular-nums; }
  ol li { padding: var(--sp-1) 0; }
  ol .muted { margin-left: var(--sp-2); }
  .gains { display: flex; flex-wrap: wrap; gap: 0 var(--sp-3); font-size: var(--fs-13); color: var(--text-soft); }
  .gains b { font-weight: var(--fw-medium); color: var(--verdict-up); }
  .link { padding: 0; border: 0; background: none; color: var(--text-ink); font: inherit; font-size: var(--fs-14); text-align: left; vertical-align: top; cursor: pointer; overflow-wrap: anywhere; }
  .link:hover { color: var(--accent-200); text-decoration: underline; }
  .fights { list-style: none; display: grid; gap: var(--sp-1); }
  .fights li { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 0.8fr) 11rem; align-items: center; gap: var(--sp-1) var(--sp-4); padding: var(--sp-2) var(--sp-3); border-radius: var(--r-2); background: var(--surface-3); }
  .who { display: grid; min-width: 0; }
  strong, .fig b { font-weight: var(--fw-medium); color: var(--text-ink); }
  .act { justify-self: end; text-align: right; }
  @media (max-width: 900px) {
    .fights li { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    .who, .act { grid-column: 1 / -1; justify-self: start; text-align: left; }
  }
</style>
