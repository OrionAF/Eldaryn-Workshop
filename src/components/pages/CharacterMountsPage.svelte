<script>
  /**
   * CharacterMountsPage.svelte (C7) - owned mounts and the character-wide glyph inventory (rebuild-plan §3 mounts/glyphs, B4).
   *
   * Mounts are owned instances (species, rolled base HP/ATK, level 1-5) with six glyph sockets each (3 minor,
   * 2 major, 1 mythic). Only the ridden mount counts; which one a preset rides is per-preset and is set here through each
   * card's "Ridden in" menu (every preset named) and in the Loadout page. Glyphs are inventory instances: sealed ones cannot be socketed, and major glyphs are limited
   * to the character's class and spec. Game facts: Game/mounts-glyphs.md.
   *
   * Minor glyphs are graded (features/glyphScore.js) on the same leaderboard stat priorities and spec
   * choice as gear and Pet Cores (uiState.js coreScoreSpec); "Best grade" sorts by it. Glyphs no build can use
   * are marked Surplus (features/glyphVerdict.js) and have their own Show filter. Each usable glyph also says in how
   * many saved Optimiser results the best build used it (glyphUsage over character.runs).
   */
  import { untrack } from 'svelte';
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { MOUNT_SPECIES } from '../../lib/game/mountsGlyphs.js';
  import { characterSpecs, glyphTier, glyphTypeInfo, FREE_GLYPH_RARITIES } from '../../lib/model/glyphs.js';
  import { TIER_LABELS } from '../mounts/mountsView.js';
  import MountCard from '../mounts/MountCard.svelte';
  import GlyphCard from '../mounts/GlyphCard.svelte';
  import GlyphPickerModal from '../mounts/GlyphPickerModal.svelte';
  import AddGlyphForm from '../mounts/AddGlyphForm.svelte';
  import Panel from '../ui/Panel.svelte';
  import Tabs from '../ui/Tabs.svelte';
  import Select from '../ui/Select.svelte';
  import Button from '../ui/Button.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Banner from '../ui/Banner.svelte';
  import { inertGlyphPresets } from '../../lib/build/usage.js';
  import { mountsUnlocked, UNLOCK_LEVELS } from '../../lib/model/legality.js';
  import { coreScoreBasis } from '../../lib/features/coreScore.js';
  import { glyphScore } from '../../lib/features/glyphScore.js';
  import { glyphVerdicts, glyphUsage } from '../../lib/features/glyphVerdict.js';
  import { loadUi, saveUi } from '../../lib/uiState.js';

  let { setStatus = () => {}, onNavigate = () => {}, tab = null } = $props();

  // The hash tab picks the view on arrival and when it changes; the Tabs control owns it after that.
  let view = $state(untrack(() => (tab === 'glyphs' ? 'glyphs' : 'mounts')));
  $effect(() => {
    if (tab === 'glyphs' || tab === 'mounts') view = tab;
  });
  let show = $state('all');
  let sortBy = $state('rarity');

  let priorityData = $state.raw(null);
  import('../../data/statPriority.json').then(
    (m) => (priorityData = m.default),
    () => {}, // no data: minor glyphs show the roll only
  );
  let scoreSpec = $state(loadUi().coreScoreSpec);
  const basis = $derived(priorityData && rosterStore.current ? coreScoreBasis(priorityData, rosterStore.current.class, rosterStore.current.level, scoreSpec) : null);
  const specOptions = $derived(basis ? basis.specs.map((s) => ({ value: s.spec, label: s.specName })) : []);
  function pickSpec(v) {
    scoreSpec = v;
    saveUi({ coreScoreSpec: v });
  }

  const character = $derived(rosterStore.current);
  const mounts = $derived(character?.mounts ?? []);
  const glyphs = $derived(character?.glyphs ?? []);
  const specs = $derived(characterSpecs(character));
  const inert = $derived(inertGlyphPresets(character));
  const mountName = (id) => MOUNT_SPECIES.find((s) => s.species === mounts.find((m) => m.id === id)?.species)?.name ?? null;

  let newSpecies = $state(MOUNT_SPECIES[0].species);
  let picker = $state({ open: false, mountId: null, tier: 'minor', index: 0 });
  const pickerMount = $derived(mounts.find((m) => m.id === picker.mountId) ?? null);

  /** Every mount a glyph is socketed on. */
  const mountsOfGlyph = (glyphId) => mounts.filter((m) => Object.values(m.glyphs).some((row) => row.includes(glyphId)));
  /** 'Night Wolf, Scorpion Hound' or null when empty. */
  const mountList = (list) => (list.length ? list.map((m) => mountName(m.id)).join(', ') : null);

  const verdicts = $derived(glyphVerdicts(glyphs, mounts));
  const usage = $derived(glyphUsage(character?.runs));
  const ZERO = { all: 0, pvp: 0, pve: 0 };
  /** {picked, results} for a glyph the results could have picked (unsealed, its tier searched at least once), else null. */
  const usageOf = (g) => {
    const results = usage.results[glyphTier(g.glyphType)];
    if (g.sealed || !results || results.all === 0 || (glyphTier(g.glyphType) === 'minor' && !g.secondary)) return null;
    return { picked: usage.picked.get(g.id) ?? ZERO, results };
  };
  const FILTERS = {
    all: () => true,
    usable: (g) => !g.sealed,
    sealed: (g) => g.sealed,
    unsocketed: (g) => mountsOfGlyph(g.id).length === 0,
    inert: (g) => (inert.get(g.id) ?? []).length > 0,
    surplus: (g) => verdicts.has(g.id),
    unpicked: (g) => usageOf(g)?.picked.all === 0,
  };
  const SHOW = $derived(
    [
      ['all', 'All glyphs'],
      ['usable', 'Usable (not sealed)'],
      ['sealed', 'Sealed'],
      ['unsocketed', 'Not socketed'],
      ['inert', 'Inert in a preset'],
      ['surplus', 'Surplus (never used)'],
      ['unpicked', 'Never picked by the Optimiser'],
    ].map(([value, label]) => ({ value, label: `${label} (${glyphs.filter(FILTERS[value]).length})` })),
  );

  const scores = $derived(new Map(glyphs.map((g) => [g.id, glyphScore(g, basis?.weights ?? null)])));
  const scoreValue = (g) => scores.get(g.id)?.score ?? scores.get(g.id)?.roll ?? -1;
  const pickedValue = (g) => usageOf(g)?.picked.all ?? -1;
  const byRarity = (a, b) => FREE_GLYPH_RARITIES.indexOf(b.rarity) - FREE_GLYPH_RARITIES.indexOf(a.rarity);
  const groups = $derived(
    ['minor', 'major', 'mythic']
      .map((tier) => ({
        tier,
        items: glyphs
          .filter((g) => glyphTier(g.glyphType) === tier)
          .filter(FILTERS[show] ?? FILTERS.all)
          .toSorted((a, b) =>
            sortBy === 'picked'
              ? pickedValue(b) - pickedValue(a) || byRarity(a, b)
              : tier === 'minor' && sortBy === 'grade'
                ? scoreValue(b) - scoreValue(a) || byRarity(a, b)
                : byRarity(a, b),
          ),
      }))
      .filter((g) => g.items.length > 0),
  );

  function ride(mountId, presetId) {
    const p = character.presets.find((x) => x.id === presetId);
    if (p) rosterStore.setPresetMount(p.id, p.mountId === mountId ? null : mountId);
  }
  function addMount() {
    rosterStore.addMount({ species: newSpecies });
    setStatus(`Added ${MOUNT_SPECIES.find((s) => s.species === newSpecies).name}`);
  }
  function onPick(glyphId) {
    const res = rosterStore.setMountSocket(picker.mountId, picker.tier, picker.index, glyphId);
    if (res && !res.ok) setStatus(`Cannot socket: ${res.reason}`);
  }
</script>

{#if !character}
  <p class="hint">No character selected.</p>
{:else}
  <div class="page">
  <Panel title="Collection" scope="character">
    {#snippet meta()}<span class="sub">unlock at level {UNLOCK_LEVELS.MOUNTS} · sockets: 3 minor, 2 major, 1 mythic · only the ridden mount counts</span>{/snippet}
    {#if !mountsUnlocked(character.level)}
      <Banner variant="info">Mounts unlock at level {UNLOCK_LEVELS.MOUNTS}; this character is level {character.level}, so no mount counts yet.</Banner>
    {/if}
    <Tabs
      label="Mounts and glyphs"
      idPrefix="mg"
      bind:value={view}
      items={[{ id: 'mounts', label: 'Mounts', count: mounts.length }, { id: 'glyphs', label: 'Glyph inventory', count: glyphs.length }]}
    />

    {#if view === 'mounts'}
      <div role="tabpanel" id="mg-panel-mounts" aria-labelledby="mg-tab-mounts">
        <section class="add-mount field-row" aria-label="Add a mount">
          <div class="species"><Select label="Mount species" options={MOUNT_SPECIES.map((s) => ({ value: s.species, label: `${s.name} (${s.rarity})` }))} bind:value={newSpecies} /></div>
          <div class="control-align"><Button variant="primary" onclick={addMount}>+ Add mount</Button></div>
          <span class="hint control-align add-hint">Each mount you own is its own roll: add the same species twice for two mounts.</span>
        </section>

        {#if mounts.length === 0}
          <EmptyState title="No mounts yet" text="Add the ones you own, then set their rolls and glyphs." />
        {/if}
        <section class="mount-grid" aria-label="Owned mounts">
          {#each mounts as mount (mount.id)}
            <MountCard
              {mount}
              {glyphs}
              presets={character.presets}
              onPatch={(patch) => rosterStore.updateMount(mount.id, patch)}
              onRide={(presetId) => ride(mount.id, presetId)}
              onSocket={(tier, index) => (picker = { open: true, mountId: mount.id, tier, index })}
              onRemove={() => rosterStore.removeMount(mount.id)}
            />
          {/each}
        </section>
      </div>
    {:else}
      <div role="tabpanel" id="mg-panel-glyphs" aria-labelledby="mg-tab-glyphs">
        <AddGlyphForm playerClass={character.class} {specs} onAdd={(fields) => rosterStore.addGlyph(fields)} />

        {#if glyphs.length === 0}
          <EmptyState title="No glyphs yet" text="Add one above, then socket it on a mount." />
        {:else}
          <div class="filters">
            <div class="filter"><Select label="Show" options={SHOW} bind:value={show} /></div>
            <div class="filter">
              <Select label="Sort glyphs" options={[{ value: 'rarity', label: 'Rarity' }, { value: 'grade', label: 'Best grade (minor)' }, { value: 'picked', label: 'Most picked' }]} bind:value={sortBy} />
            </div>
            {#if specOptions.length}
              <div class="filter"><Select label="Score for" options={specOptions} value={basis.spec.spec} onchange={pickSpec} /></div>
            {/if}
          </div>
          {#if verdicts.size}
            <p class="hint" data-testid="surplus-hint">
              <span class="mono">{verdicts.size}</span> {verdicts.size === 1 ? 'glyph is' : 'glyphs are'} surplus: no build can use {verdicts.size === 1 ? 'it' : 'them'}, so {verdicts.size === 1 ? 'it is' : 'they are'} free to ascend or reforge away.
            </p>
          {/if}
          <p class="hint" data-testid="usage-hint">
            {#if usage.results.minor.all + usage.results.major.all === 0}
              No saved Optimiser result has searched glyphs yet. Once one has, each glyph says how often the best build picked it.
            {:else}
              Each glyph says how often the best build of a saved Optimiser result picked it:
              <span class="mono">{usage.results.minor.all}</span> {usage.results.minor.all === 1 ? 'result' : 'results'} searched minor glyphs,
              <span class="mono">{usage.results.major.all}</span> major. It covers only the targets you have run.
            {/if}
          </p>
          {#if basis}
            <p class="hint">
              {#if basis.weights}
                Minor glyphs are graded on {basis.spec.specName} leaderboard stat priorities, levels <span class="mono">{basis.bracket.key}</span>, and where the roll sits in its rarity's band.
              {:else}
                No leaderboard stat priorities for {basis.spec.specName} yet, so minor glyphs show the roll only.
              {/if}
            </p>
          {/if}
        {/if}
        {#each groups as group (group.tier)}
          <div class="glyph-group">
            <h4 class="group-label">{TIER_LABELS[group.tier]}</h4>
            <div class="glyph-grid">
              {#each group.items as glyph (glyph.id)}
                <GlyphCard
                  playerClass={character.class}
                  {glyph}
                  mountName={mountList(mountsOfGlyph(glyph.id))}
                  inertIn={inert.get(glyph.id) ?? []}
                  score={scores.get(glyph.id)}
                  verdict={verdicts.get(glyph.id) ?? null}
                  usage={usageOf(glyph)}
                  specName={basis?.spec.specName ?? ''}
                  onUpdate={(patch) => rosterStore.updateGlyph(glyph.id, patch)}
                  onRemove={() => rosterStore.removeGlyph(glyph.id)}
                />
              {/each}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </Panel>
  </div>

  <GlyphPickerModal
    bind:open={picker.open}
    mountName={pickerMount ? mountName(pickerMount.id) : ''}
    tier={picker.tier}
    index={picker.index}
    current={pickerMount?.glyphs[picker.tier]?.[picker.index] ?? null}
    {glyphs}
    playerClass={character.class}
    {specs}
    whereIs={(id) => mountList(mountsOfGlyph(id).filter((m) => m.id !== picker.mountId))}
    {onPick}
  />
{/if}

<style>
  /* Panels size to their own width, never to the grids inside them. An auto-fill grid under a max-width is
     measured as that many columns of its minimum, which pushed the page past 1440 (the fifth mount card was
     cut off); min-width: 0 on every wrapper stops it, and the page scrolls inside itself as a last resort. */
  .page { display: grid; gap: var(--sp-4); min-width: 0; overflow-x: auto; }
  .page [role='tabpanel'] { min-width: 0; }
  .sub { color: var(--text-muted); font-size: var(--fs-12); }
  .hint { color: var(--text-muted); font-size: var(--fs-12); margin: 0; }
  .add-mount { margin: var(--sp-4) 0; }
  .add-mount .species { width: min(16rem, 100%); }
  .add-hint { display: flex; align-items: center; min-height: var(--control-h); margin-top: calc(var(--field-label-h) + var(--field-gap)); }
  .filters { display: flex; flex-wrap: wrap; gap: 0 var(--sp-3); }
  .filter { max-width: 16rem; margin: var(--sp-3) 0; }
  .mount-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(230px, 100%), 1fr)); gap: var(--sp-3); min-width: 0; }
  .glyph-group { margin: var(--sp-4) 0; min-width: 0; }
  .group-label {
    margin: 0;
    font-family: var(--font-ui);
    font-size: var(--fs-11);
    font-weight: var(--fw-bold);
    letter-spacing: var(--track-label);
    text-transform: uppercase;
    color: var(--text-soft);
  }
  .glyph-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(170px, 100%), 1fr)); gap: var(--sp-2); margin-top: var(--sp-2); min-width: 0; }
</style>
