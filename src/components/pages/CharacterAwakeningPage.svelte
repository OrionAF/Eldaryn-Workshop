<script>
  /**
   * CharacterAwakeningPage.svelte (C9) - character-wide path and actual bonus level.
   * The level starts at one; player level caps it at15. Upgrades spent is a secondary readout.
   * Which bundle applies (spec override > class override > path default,
   * awakening.json calc.precedence) follows the active preset's talent spec.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { AWAKENING_PATHS, AWAKENING_CONSTANTS } from '../../lib/game/awakening.js';
  import { awakeningBundle, awakeningBonuses } from '../../lib/model/awakening.js';
  import { awakeningPointsForLevel } from '../../lib/model/legality.js';
  import { classLabel } from '../../lib/game/classes.js';
  import { talentSpec } from '../../lib/game/talents.js';
  import ConfirmButton from '../ConfirmButton.svelte';
  import Panel from '../ui/Panel.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Banner from '../ui/Banner.svelte';
  import Button from '../ui/Button.svelte';
  import Modal from '../Modal.svelte';

  // eslint-disable-next-line no-unused-vars
  let { setStatus = () => {}, onNavigate = () => {}, tab = null } = $props();

  const LABELS = {
    attackPercent: 'Attack %', hpPercent: 'HP %', attackSpeedFlat: 'Attack Speed', critChanceFlat: 'Crit Chance',
    critDamageFlat: 'Crit Damage', hpRegenFlat: 'HP Regen', lifestealFlat: 'Lifesteal', damageReductionFlat: 'Damage Reduction',
    blockChanceFlat: 'Block Chance', penetrationFlat: 'Penetration', missChanceFlat: 'Evasion', blindChanceFlat: 'Blind Chance',
    paralyzeChanceFlat: 'Paralyze Chance', spellResistFlat: 'Spell Resist', spellDamageFlat: 'Spell Damage',
    spellCritChanceFlat: 'Spell Crit', spellVampFlat: 'Spell Vamp', minionHealthPercent: 'Minion Health', soulLinkFlat: 'Soul Link',
    minionPenetrationFlat: 'Minion Penetration',
  };

  const character = $derived(rosterStore.current);
  const awakening = $derived(character.awakening);
  const cap = $derived(Math.min(AWAKENING_CONSTANTS.maxPoints, awakeningPointsForLevel(character.level)));
  const upgrades = $derived(Math.max(0, awakening.level - 1));
  const preset = $derived(character.presets.find((p) => p.id === character.activePresetId) ?? character.presets[0]);
  const spec = $derived(character.talentSets?.[preset?.talentSet === 1 ? 1 : 0]?.spec ?? null);
  const info = $derived(awakening.path ? awakeningBundle(awakening.path, character.class, spec) : null);
  const other = $derived(awakening.path ? (awakening.path === 'SHADOW' ? 'RADIANT' : 'SHADOW') : null);
  const otherInfo = $derived(other ? awakeningBundle(other, character.class, spec) : null);
  const totals = $derived(awakening.path ? awakeningBonuses(awakening.path, awakening.level, character.class, spec) : {});
  const otherTotals = $derived(other ? awakeningBonuses(other, awakening.level, character.class, spec) : {});
  const sourceText = $derived(
    info?.source === 'spec' ? `Bonuses set by your specialization (${talentSpec(spec)?.name ?? spec})` : info?.source === 'class' ? `Bonuses set by your class (${classLabel(character.class)})` : 'Standard bonuses for this path',
  );
  const keys = $derived(
    [...new Set([...Object.keys(info?.bundle ?? {}), ...Object.keys(otherInfo?.bundle ?? {})])].filter((k) => info?.bundle[k] || otherInfo?.bundle[k]),
  );

  // Switching path resets the level to 1, so with points invested it asks first and shows the change.
  let switchTo = $state(null);
  let switchOpen = $state(false);
  const switchTotals = $derived(switchTo ? awakeningBonuses(switchTo, 1, character.class, spec) : {});
  const switchKeys = $derived(
    switchTo ? [...new Set([...Object.keys(totals), ...Object.keys(switchTotals)])].filter((k) => totals[k] || switchTotals[k]) : [],
  );
  function pickPath(key) {
    if (awakening.path && awakening.path !== key && awakening.level > 1) {
      switchTo = key;
      switchOpen = true;
    } else rosterStore.setAwakeningPath(key);
  }
  function confirmSwitch() {
    rosterStore.setAwakeningPath(switchTo);
    switchOpen = false;
  }
</script>

<Panel title="Path and level" scope="character">
  {#snippet meta()}<span class="sub">one path, shared by all presets · bonuses follow the specialization of {preset.name}</span>{/snippet}
  <!-- the choice and its level on the left, what they give on the right (stacked on narrow screens) -->
  <div class="awk-layout">
    <div class="controls">
      <div class="path-selector" role="group" aria-label="Awakening path">
        {#each Object.entries(AWAKENING_PATHS) as [key, path] (key)}
          <button type="button" class="path-card" class:active={awakening.path === key} aria-pressed={awakening.path === key} onclick={() => pickPath(key)}>
            <span class="path-name">{path.name}</span>
            <span class="path-desc">{path.highlights.join(', ')}</span>
          </button>
        {/each}
      </div>

      {#if cap === 0}
        <Banner variant="info">Awakening points unlock at level {AWAKENING_CONSTANTS.unlockLevel}; this character is level {character.level}.</Banner>
      {/if}

      {#if !awakening.path}
        <p class="note">Choose a path above to begin allocating Awakening points.</p>
      {:else}
        <div class="field-row points-row">
          <div class="points-field">
            <NumberField
              label="Awakening level"
              value={awakening.level}
              min={cap > 0 ? 1 : 0}
              max={cap}
              disabled={cap === 0}
              onchange={(v) => rosterStore.setAwakeningLevel(v)}
            />
          </div>
          <!-- the cap sits beside the field, not inside it: a unit drawn in the input overlapped the value -->
          <span class="control-align of num" data-testid="points-cap">/ {cap} levels</span>
          <div class="control-align"><Button variant="ghost" disabled={awakening.level >= cap} onclick={() => rosterStore.setAwakeningLevel(cap)}>Max</Button></div>
        </div>

        <p class="hint" data-testid="awakening-level"><span class="num">{upgrades}</span> upgrades spent. Choosing a path grants level 1; each upgrade adds one level.</p>
        <p class="hint source" data-testid="override-source">{sourceText}: {info.highlights.join(', ')}</p>
        <div class="reset">
          <ConfirmButton
            variant="danger"
            size="small"
            label="Reset path and points"
            confirmLabel="Confirm reset"
            prompt="Reset your path choice and all invested points?"
            onConfirm={() => rosterStore.resetAwakening()}
          />
        </div>
      {/if}
    </div>

    {#if awakening.path}
      <table class="bonus-table" data-testid="other-path">
        <caption class="sr-only">Bonuses at Awakening level {awakening.level}</caption>
        <thead>
          <tr>
            <th scope="col">Stat</th>
            <th scope="col" class="r picked">{AWAKENING_PATHS[awakening.path].name}</th>
            <th scope="col" class="r">Per level</th>
            <th scope="col" class="r">{AWAKENING_PATHS[other].name} at the same level</th>
          </tr>
        </thead>
        <tbody>
          {#each keys as key (key)}
            <tr>
              <th scope="row">{LABELS[key] ?? key}</th>
              <td class="r num picked" class:dim={!totals[key]}>+{totals[key] ?? 0}</td>
              <td class="r num dim">+{info.bundle[key] ?? 0}</td>
              <td class="r num" class:dim={!otherTotals[key]}>+{otherTotals[key] ?? 0}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
</Panel>

{#if switchTo}
  <Modal bind:open={switchOpen} title="Switch to {AWAKENING_PATHS[switchTo].name}?">
    {#snippet children()}
      <p class="lead">Switching path resets your Awakening level from <b class="num">{awakening.level}</b> to <b class="num">1</b>. You can raise it again afterwards.</p>
      <table class="bonus-table" data-testid="switch-preview">
        <thead>
          <tr>
            <th scope="col">Stat</th>
            <th scope="col" class="r">Now</th>
            <th scope="col" class="r">After</th>
          </tr>
        </thead>
        <tbody>
          {#each switchKeys as key (key)}
            <tr>
              <th scope="row">{LABELS[key] ?? key}</th>
              <td class="r num">+{totals[key] ?? 0}</td>
              <td class="r num">+{switchTotals[key] ?? 0}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/snippet}
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (switchOpen = false)}>Keep path</Button>
      <Button variant="primary" onclick={confirmSwitch}>Switch</Button>
    {/snippet}
  </Modal>
{/if}

<style>
  .lead { margin: 0 0 var(--sp-3); font-size: var(--fs-13); color: var(--text-soft); }
  .sub { color: var(--text-muted); font-size: var(--fs-12); }
  .hint { font-size: var(--fs-13); color: var(--text-muted); margin: 0 0 var(--sp-2); max-width: 75ch; }
  .awk-layout { display: grid; grid-template-columns: minmax(0, 23rem) minmax(0, 1fr); gap: var(--sp-4) var(--sp-8); align-items: start; }
  @media (max-width: 900px) { .awk-layout { grid-template-columns: minmax(0, 1fr); } }
  .controls { display: grid; gap: var(--sp-4); min-width: 0; }
  .controls .hint { margin: 0; }
  .path-selector { display: grid; gap: var(--sp-2); }
  /* two big choices: the picked one is lit and its marker filled, the other stays slate */
  .path-card {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--sp-1) var(--sp-3);
    align-items: center;
    padding: var(--sp-4);
    text-align: left;
    border: 1px solid transparent;
    border-radius: var(--r-2);
    background: var(--surface-3);
    color: var(--text-soft);
  }
  .path-card::before { content: ''; grid-row: span 2; width: 10px; height: 10px; border-radius: 50%; border: 2px solid var(--line-control); }
  .path-card:hover { background: var(--surface-4); }
  .path-name { font-size: var(--fs-16); font-weight: var(--fw-bold); color: var(--text-soft); }
  .path-desc { font-size: var(--fs-13); color: var(--text-muted); }
  .path-card.active { background: linear-gradient(var(--accent-tint), var(--accent-tint)), var(--surface-3); border-color: var(--accent-500); }
  .path-card.active::before { border-color: var(--accent-500); background: var(--accent-500); box-shadow: 0 0 10px var(--accent-edge); }
  .path-card.active .path-name { color: var(--accent-200); }
  .path-card.active .path-desc { color: var(--text-soft); }
  .note { color: var(--text-muted); margin: 0; }
  .points-row { gap: var(--sp-2) var(--sp-3); }
  .points-field { width: 8rem; }
  .of { display: flex; align-items: center; min-height: var(--control-h); font-size: var(--fs-13); color: var(--text-soft); white-space: nowrap; }
  .reset { display: flex; justify-content: flex-start; padding-top: var(--sp-3); border-top: 1px solid var(--line-hairline); }
  .bonus-table { border-collapse: collapse; width: 100%; font-size: var(--fs-14); }
  .bonus-table th, .bonus-table td { padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--line-hairline); text-align: left; font-weight: var(--fw-regular); }
  /* row headers are stat names, not the global th micro label */
  .bonus-table tbody th { font-family: var(--font-ui); font-size: var(--fs-14); color: var(--text-soft); }
  .bonus-table thead th { color: var(--text-muted); font-size: var(--fs-12); font-weight: var(--fw-medium); vertical-align: bottom; }
  .r { text-align: right !important; }
  .bonus-table .picked { background: var(--accent-tint); }
  .bonus-table thead .picked { color: var(--accent-200); }
  .bonus-table td.picked { font-weight: var(--fw-bold); }
  .bonus-table .dim { color: var(--text-muted); font-weight: var(--fw-regular); }
  @media (max-width: 700px) { .bonus-table th, .bonus-table td { padding-inline: var(--sp-2); } }
  .sr-only { position: absolute; top: 0; left: 0; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
