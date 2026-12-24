<script>
  /**
   * CharacterOverviewPage.svelte - C1: who the character is (class, level) and the active preset's Combat
   * Power (build/power.js; the Power figure of design-system §4.38), one tile per part of the build with
   * what it adds to that figure and a link to its page (ui/overviewTiles.js), then the Oblivion unlock and
   * the tier-1 base stats (ia.md §5.6). Lowering the level asks first: `previewLevelChange` lists what the
   * re-normalised character loses (model/legality.js, M1), and nothing is written until confirmed.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { CLASSES, classLabel, MAX_PLAYER_LEVEL } from '../../lib/game/classes.js';
  import { sigilBySpecies } from '../../lib/game/sigils.js';
  import { RESIDUAL_KEYS, defaultBaseResidual } from '../../lib/model/character.js';
  import { presetPower } from '../../lib/build/power.js';
  import { activeRealmOf } from '../../lib/model/oblivion.js';
  import { formatFlat } from '../../lib/format.js';
  import { overviewTiles } from '../../lib/ui/overviewTiles.js';
  import { formatHash } from '../../lib/routes.js';
  import ClassPrompt from '../shell/ClassPrompt.svelte';
  import ClassCrest from '../shell/ClassCrest.svelte';
  import DefenceReminder from '../gear/DefenceReminder.svelte';
  import Panel from '../ui/Panel.svelte';
  import Select from '../ui/Select.svelte';
  import Stepper from '../ui/Stepper.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import Button from '../ui/Button.svelte';
  import Num from '../ui/Num.svelte';
  import Modal from '../Modal.svelte';

  // eslint-disable-next-line no-unused-vars
  let { setStatus = () => {}, onNavigate = () => {}, tab = null } = $props();

  const character = $derived(rosterStore.current);
  const classless = $derived(!character?.class);
  const unlocked = $derived(character?.oblivion?.unlocked === true);

  // Combat Power of the active preset in the active realm (Game/stats.md §8)
  const activePreset = $derived(character?.presets?.find((p) => p.id === character.activePresetId) ?? character?.presets?.[0] ?? null);
  const realm = $derived(activeRealmOf(character));
  const power = $derived.by(() => {
    if (!activePreset) return null;
    try {
      return presetPower(character, activePreset.id, { realm });
    } catch {
      return null;
    }
  });
  const tiles = $derived(classless ? [] : overviewTiles(character, { realm }));
  const share = (term) => (power?.power > 0 ? Math.min(100, (power.terms[term] / power.power) * 100) : 0);
  // The rarity light behind a piece of art; art without a rarity stands in a plain niche.
  const light = (rarity) => (rarity ? `--r-edge: var(--rarity-${rarity.toLowerCase()}-fg-on-raised)` : null);
  const hrefOf = (page) => {
    const [area, slug, sub] = page.split('/');
    return formatHash(`${area}/${slug}`, sub ?? null);
  };

  const classOptions = CLASSES.map((c) => ({ value: c, label: classLabel(c) }));
  const RESIDUAL = {
    attack: { label: 'Attack', statKey: 'totalAttack' },
    hp: { label: 'HP', statKey: 'totalHp' },
    attackSpeed: { label: 'Attack speed', unit: '×' },
    critChance: { label: 'Crit chance', unit: '%' },
    critDamage: { label: 'Crit damage', unit: '×' },
  };

  let classValue = $state(null);
  $effect(() => {
    classValue = character?.class ?? null;
  });
  function pickClass(cls) {
    if (cls && cls !== character.class) rosterStore.setCharacterClass(character.id, cls);
  }

  // --- Level ---
  let levelKey = $state(0); // remounts the stepper to show the stored level again after a cancel
  let pending = $state(null); // { level, preview } while the drop dialog is open
  let confirmOpen = $state(false);
  let saved = $state(false);

  function previewLines(p) {
    const lines = [];
    if (p.talentPointsLost > 0) lines.push(`${p.talentPointsLost} talent point${p.talentPointsLost === 1 ? '' : 's'} above the new cap`);
    for (const key of p.sigilsDropped) {
      const [presetId, species] = key.split(':');
      const preset = character.presets.find((x) => x.id === presetId);
      lines.push(`${sigilBySpecies(species)?.name ?? species} unequipped from ${preset?.name ?? 'a preset'}`);
    }
    if (p.relicsDropped > 0) lines.push(`${p.relicsDropped} equipped relic${p.relicsDropped === 1 ? '' : 's'} (slots unlock with level)`);
    if (p.awakeningPointsLost > 0) lines.push(`${p.awakeningPointsLost} Awakening level${p.awakeningPointsLost === 1 ? '' : 's'}`);
    // gate names come in both numbers ("Set B", "Mounts"), so the sentence after them fits either
    for (const name of p.flagged ?? []) lines.push(`${name}: kept, but presets that use it are flagged and cannot be optimised until switched back`);
    for (const name of p.inert ?? []) lines.push(`${name}: kept, but not counted below the unlock level`);
    return lines;
  }
  function applyLevel(n) {
    rosterStore.setCharacterLevel(n);
    saved = true; // the inline tick is the confirmation (ia.md §5.6), no toast
  }
  function onLevel(n) {
    const preview = rosterStore.previewLevelChange(n);
    if (preview && previewLines(preview).length > 0) {
      pending = { level: n, preview };
      confirmOpen = true;
      return;
    }
    applyLevel(n);
  }
  function confirmLevel() {
    const n = pending.level;
    confirmOpen = false;
    pending = null;
    applyLevel(n);
  }
  function cancelLevel() {
    confirmOpen = false;
    pending = null;
    levelKey += 1;
  }

  // --- Oblivion ---
  function onOblivion(checked) {
    rosterStore.setOblivionUnlocked(checked);
    rosterStore.reconcileSkillLevels();
  }

  // --- Base stats ---
  function setResidual(key, v) {
    if (Number.isFinite(v) && v >= 0) rosterStore.setBaseResidual({ [key]: v });
  }
  const isDefault = $derived.by(() => {
    const d = defaultBaseResidual();
    return RESIDUAL_KEYS.every((k) => character.baseResidual[k] === d[k]);
  });
</script>

{#if character}
  <div class="overview">
    {#if classless}
      <ClassPrompt />
    {/if}
    <DefenceReminder {character}>
      {#snippet action()}<a href={formatHash('character/gear', 'stones')}>Open stone sets</a>{/snippet}
    </DefenceReminder>

    <div class="lit" data-testid={power ? 'combat-power' : undefined}>
      <Panel title={character.name} level="primary">
        <div class="hero">
          <ClassCrest cls={character.class} size={88} />
          <div class="who">
            <Select label="Class" options={classOptions} bind:value={classValue} onchange={pickClass} />
            <div class="field">
              <span class="field-label">Level (1-{MAX_PLAYER_LEVEL})</span>
              <span class="with-tick">
                {#key levelKey}
                  <Stepper label="Level" value={character.level} min={1} max={MAX_PLAYER_LEVEL} onchange={onLevel} />
                {/key}
                <span class="tick" role="status" aria-live="polite">{saved ? 'Saved' : ''}</span>
              </span>
            </div>
            <p class="note who-note">Changing class drops what the new class cannot use.</p>
          </div>
          {#if power}
            <div class="power">
              <span class="field-label">Combat Power</span>
              <span class="figure"><Num value={power.power} format={formatFlat} flash="verdict" /></span>
              <span class="note">
                With preset <b>{activePreset.name}</b>{realm === 'oblivion' ? ' in the Oblivion realm' : ''}. Level gives <Num value={power.terms.level} format={formatFlat} flash="verdict" /> of it.
              </span>
              {#if power.gaps.length}
                <span class="note" data-testid="power-gaps">At least this much: some gear has no {power.gaps.includes('rarity') ? 'rarity' : 'item level'} recorded.</span>
              {/if}
            </div>
          {/if}
        </div>
      </Panel>

      {#if tiles.length}
        <h2 class="visually-hidden">What the preset is made of</h2>
        <div class="tiles">
          {#each tiles as t (t.id)}
            <a class="tile {t.id}" class:locked={t.locked} href={hrefOf(t.page)}>
              <span class="top">
                <h3>{t.label}</h3>
                {#if power && !t.locked}<span class="adds num" title="What {t.label} adds to Combat Power"><Num value={power.terms[t.term]} format={formatFlat} flash="verdict" /></span>{/if}
              </span>
              {#if t.locked}
                <span class="line">Opens at level <span class="num">{t.locked}</span></span>
              {:else}
                <span class="art" style="--n: {Math.max(t.art.length, 1)}" aria-hidden="true">
                  {#each t.art as a, i (i)}
                    <span class="niche" style={light(a.rarity)}>{#if a.src}<img src={a.src} alt="" loading="lazy" />{:else if t.id !== 'stones'}{a.name.charAt(0)}{:else}
                      <svg viewBox="0 0 24 24"><path d="M7 4h10l4 6-9 11L3 10Z M3 10h18 M9 10l3 11 3-11-3-6Z" /></svg>
                    {/if}</span>
                  {:else}
                    <span class="niche none">+</span>
                  {/each}
                </span>
                <span class="line" class:open={t.missing}>{t.line}</span>
                <span class="note">{t.note ?? ''}</span>
                <span class="share" aria-hidden="true"><i style="width: {share(t.term)}%"></i></span>
              {/if}
            </a>
          {/each}
        </div>
      {/if}
    </div>

    <div class="pair">
      <Panel title="Base stats">
        <p class="note">Your starting stats before any gear. They begin at the game's own values. To match them to your in-game stats, use "Add the difference to base stats" on the Stat Sheet page.</p>
        <div class="residual">
          {#each RESIDUAL_KEYS as key (key)}
            <NumberField
              label={RESIDUAL[key].label}
              statKey={RESIDUAL[key].statKey ?? null}
              unit={RESIDUAL[key].unit ?? ''}
              min={0}
              value={character.baseResidual[key]}
              onchange={(v) => setResidual(key, v)}
            />
          {/each}
        </div>
        <div class="actions">
          <Button variant="secondary" onclick={() => onNavigate('builds/sheet')}>Open Stat Sheet</Button>
          <Button variant="quiet" disabled={isDefault} onclick={() => rosterStore.setBaseResidual(defaultBaseResidual())}>Reset to game defaults</Button>
        </div>
      </Panel>

      <Panel title="Oblivion" scope="oblivion" scopeLabel="">
        <Checkbox checked={unlocked} label="Oblivion unlocked" onchange={onOblivion} />
        {#if unlocked}
          <div class="field">
            <span class="field-label">Oblivion Level (0-100)</span>
            <span><Stepper label="Oblivion Level" value={character.oblivion.level} min={0} max={100} onchange={(v) => rosterStore.setOblivionLevel(v)} /></span>
          </div>
        {/if}
        <p class="note">
          Unlocking adds the Oblivion realm (its own gear and stones, and the Oblivion floors tool) and one extra
          level on the Oblivion skills. Locking returns skills to their normal cap.
        </p>
      </Panel>
    </div>
  </div>

  <Modal bind:open={confirmOpen} title="Lower level to {pending?.level ?? ''}?" onclose={cancelLevel}>
    {#snippet children()}
      {#if pending}
        <p>This level does not unlock everything the character has set up. Changing it will drop or switch off:</p>
        <ul class="drops">
          {#each previewLines(pending.preview) as line (line)}<li>{line}</li>{/each}
        </ul>
      {/if}
    {/snippet}
    {#snippet footer()}
      <Button variant="ghost" onclick={cancelLevel}>Keep level {character.level}</Button>
      <Button variant="danger" onclick={confirmLevel}>Lower level and drop these</Button>
    {/snippet}
  </Modal>
{/if}

<style>
  .overview, .lit { display: grid; gap: var(--gutter); }

  /* Who this is, and the one figure that sums the build up. */
  .hero { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--sp-6); align-items: center; }
  .who { display: grid; grid-template-columns: minmax(160px, 220px) auto; gap: var(--sp-2) var(--sp-5); justify-content: start; align-items: end; }
  .who-note { grid-column: 1 / -1; }
  .field { display: grid; gap: var(--sp-1); justify-items: start; }
  .field-label { font-size: var(--fs-12); font-weight: var(--fw-medium); color: var(--text-muted); }
  .with-tick { display: inline-flex; align-items: center; gap: var(--sp-2); }
  .tick { min-width: 3em; font-size: var(--fs-12); color: var(--verdict-up); }
  .power { display: grid; gap: var(--sp-1); justify-items: end; text-align: right; max-width: 24rem; }
  .figure { font-variant-numeric: tabular-nums; font-size: 48px; font-weight: var(--fw-medium); line-height: 1; letter-spacing: -0.02em; color: var(--accent-200); }
  .note { margin: 0; max-width: 75ch; color: var(--text-muted); font-size: var(--fs-13); }
  .note b { color: var(--text-soft); font-weight: var(--fw-medium); }

  /* One tile per part of the build; the three that hold the most art are twice as wide. */
  .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-3); }
  .tile {
    display: grid;
    align-content: start;
    gap: var(--sp-1);
    padding: var(--sp-4);
    border: 1px solid var(--line-rule);
    border-radius: var(--r-3);
    background: var(--surface-2);
    color: inherit;
    text-decoration: none;
    transition: background-color var(--dur-1) var(--ease-out);
  }
  .tile:hover { background: var(--surface-3); }
  .gear, .stones, .transcendence { grid-column: span 2; }
  .top { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-2); }
  h3 { margin: 0; font-size: var(--fs-14); font-weight: var(--fw-bold); color: var(--text-ink); }
  .adds { font-size: var(--fs-14); font-weight: var(--fw-medium); color: var(--text-soft); }
  .art { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 44px)); gap: var(--sp-1); min-height: 44px; margin: var(--sp-2) 0; align-items: center; }
  .niche {
    aspect-ratio: 1;
    display: grid;
    place-items: center;
    border-radius: var(--r-1);
    background: radial-gradient(circle at 50% 78%, color-mix(in srgb, var(--r-edge, transparent) 38%, transparent), transparent 72%), var(--surface-1);
    color: var(--text-muted);
    font-size: var(--fs-14);
  }
  .niche img { width: 82%; height: 82%; object-fit: contain; }
  .niche svg { width: 56%; height: 56%; fill: none; stroke: var(--r-edge, var(--text-muted)); stroke-width: 1.3; stroke-linejoin: round; }
  .niche.none { background: none; border: 1px dashed var(--line-control); }
  .line { font-size: var(--fs-14); color: var(--text-soft); }
  .line.open { color: var(--accent-200); } /* something is left to fill: the line says what */
  .tile .note { font-size: var(--fs-12); min-height: 1.4em; }
  .tile.locked { background: transparent; }
  .tile.locked h3, .tile.locked .line { color: var(--text-muted); font-weight: var(--fw-medium); }
  .share { height: 3px; margin-top: var(--sp-1); border-radius: var(--r-pill); background: var(--surface-1); overflow: hidden; }
  .share i { display: block; height: 100%; background: var(--accent-500); border-radius: var(--r-pill); transition: width var(--dur-3) var(--ease-out); }

  .pair { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--gutter); align-items: start; }
  .residual { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(120px, 100%), 1fr)); gap: var(--sp-3); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  .drops { margin: 0; padding-left: var(--sp-5); display: grid; gap: var(--sp-1); }

  @media (max-width: 1100px) {
    .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .pair { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 700px) {
    .hero { grid-template-columns: auto minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
    .who { grid-template-columns: minmax(0, 1fr); }
    .power { grid-column: 1 / -1; justify-items: start; text-align: left; }
    .figure { font-size: var(--fs-34); }
    .tile { padding: var(--sp-3); }
  }
</style>
