<script>
  /**
   * LoadoutPetMount.svelte - B2 Pet and Mount pickers (ia.md §5.7). The chosen one large, beside a dense
   * grid of art cards; "None" is a choice. The ridden mount's sockets show read-only under it: they belong to the mount (per-mount scope), so they
   * are edited in Mounts & Glyphs, and a major glyph whose sigil this preset does not run is marked inert.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { mountImage } from '../../lib/assets/mounts.js';
  import { coreImage } from '../../lib/assets/pets.js';
  import { mountsUnlocked, UNLOCK_LEVELS, ancientActive, effectiveTranscendencePreset } from '../../lib/model/legality.js';
  import { mountGlyphLoadout, activeMajorGlyphs } from '../../lib/model/mounts.js';
  import { glyphTypeInfo } from '../../lib/model/glyphs.js';
  import { mythicGlyphProperty } from '../../lib/game/professions.js';
  import { statLine } from '../../lib/build/statText.js';
  import { presetSpec } from '../../lib/build/presetInputs.js';
  import Panel from '../ui/Panel.svelte';
  import PickCard from '../ui/PickCard.svelte';
  import { radioKeys } from '../../lib/ui/radioKeys.js';
  import EmptyState from '../ui/EmptyState.svelte';
  import ScopeChip from '../ui/ScopeChip.svelte';
  import { petLabel, mountLabel } from './presetLabels.js';

  let { character, preset } = $props();

  const coreLines = (core) => core.secondaries.map((s) => statLine(s.type, s.value, { points: true }));
  // Rarity as light (--r-up for the name and the art's niche); an unknown rarity leaves both unlit.
  const lit = (rarity) => (rarity ? `--r-up: var(--rarity-${rarity.toLowerCase()}-fg-on-raised)` : '');
  const pet = $derived(character.pets.cores.find((p) => p.id === preset.petId) ?? null);
  const mount = $derived(character.mounts.find((m) => m.id === preset.mountId) ?? null);
  const spec = $derived(presetSpec(character, preset));
  const sockets = $derived.by(() => {
    if (!mount) return null;
    const load = mountGlyphLoadout(character, mount, spec);
    // The species the Fighter runs: a major glyph acts only with its sigil equipped (mounts-glyphs.md §10).
    const ancient = preset.ancientSigilSpecies;
    const ancientOn = ancient && ancientActive(ancient, effectiveTranscendencePreset(character, preset)) ? ancient : null;
    const equipped = [...preset.sigilSpecies, preset.utilitySigilSpecies, ancientOn].filter((sp) => sp && character.sigils.owned[sp]);
    const { active, inert } = activeMajorGlyphs(character, mount, spec, equipped);
    const name = (g) => glyphTypeInfo(g.glyphType)?.name ?? g.glyphType;
    return {
      minors: load.minors.length,
      active: active.map(name),
      inert: inert.map(name),
      mythics: load.mythics.map((g) => [name(g), mythicGlyphProperty(g.property)?.name].filter(Boolean).join(': ')),
    };
  });
  const others = $derived(
    mount ? character.presets.filter((p) => p.id !== preset.id && p.mountId === mount.id).map((p) => p.name) : [],
  );
</script>

<Panel title="Pet" scope="preset">
  {#if !character.pets.cores.length}
    <EmptyState title="No Pet Cores owned yet" text="Add cores in Pets, then pick one here.">
      {#snippet action()}<a href="#/character/pets">Open Pets</a>{/snippet}
    </EmptyState>
  {:else}
    <div class="box">
      <div class="layout">
        <!-- a large copy of the checked card; the radio group already says which one it is -->
        <div class="chosen" class:none={!pet} aria-hidden="true" style={lit(pet?.rarity)}>
          {#if pet}
            <span class="niche"><img src={coreImage(pet.rarity)} alt="" /></span>
            <span class="big">{petLabel(character, pet.id)}</span>
            <ul class="stats num">
              {#each coreLines(pet) as line, i (i)}<li>{line}</li>{/each}
            </ul>
          {:else}
            <span class="big">No pet</span>
          {/if}
        </div>
        <div class="picks" role="radiogroup" aria-label="Pet" tabindex="-1" onkeydown={radioKeys}>
          <div class="opt"><PickCard name="None" checked={!preset.petId} onselect={() => rosterStore.setPresetPet(preset.id, null)} /></div>
          {#each character.pets.cores as core (core.id)}
            <div class="opt" style={lit(core.rarity)}>
              <PickCard
                name={petLabel(character, core.id)}
                meta={coreLines(core).join('\n')}
                art={coreImage(core.rarity)}
                checked={preset.petId === core.id}
                onselect={() => rosterStore.setPresetPet(preset.id, core.id)}
              />
            </div>
          {/each}
        </div>
      </div>
    </div>
    <a class="link" href="#/character/pets">Add cores or level the Core Altar in Pets</a>
  {/if}
</Panel>

<Panel title="Mount" scope="preset">
  {#if !mountsUnlocked(character.level)}
    <p class="hint">Mounts unlock at level {UNLOCK_LEVELS.MOUNTS}.</p>
  {:else if !character.mounts.length}
    <EmptyState title="No mounts owned yet" text="Add mounts in Mounts & Glyphs, then pick one here.">
      {#snippet action()}<a href="#/character/mounts">Open Mounts & Glyphs</a>{/snippet}
    </EmptyState>
  {:else}
    <div class="box">
      <div class="layout">
        <div class="chosen" class:none={!mount} style={lit(mount?.rarity)}>
          {#if mount}
            <span class="niche" aria-hidden="true"><img src={mountImage(mount.species)} alt="" /></span>
            <span class="big" aria-hidden="true">{mountLabel(character, mount.id)}</span>
            <span class="kind" aria-hidden="true">{mount.rarity}</span>
          {:else}
            <span class="big" aria-hidden="true">No mount</span>
          {/if}
          {#if mount && sockets}
            <section class="sockets" aria-label="Mount sockets (view only)" data-testid="mount-sockets">
              <ScopeChip scope="mount" target={mountLabel(character, mount.id)} sideEffects={others} />
              <ul>
                <li>Minor glyphs: <b class="num">{sockets.minors}</b> of 3 placed</li>
                <li>
                  Major glyphs:
                  {#if sockets.active.length}<b>{sockets.active.join(', ')}</b>{:else}none working{/if}
                  {#if sockets.inert.length}
                    <span class="inert" data-testid="inert-glyphs">Not working, its sigil is not equipped: {sockets.inert.join(', ')}</span>
                  {/if}
                </li>
                <li>Mythic glyph: {sockets.mythics.length ? sockets.mythics.join(', ') : 'none'}</li>
              </ul>
              <span class="hint">Glyphs belong to the mount. Change them in <a href="#/character/mounts">Mounts & Glyphs</a>.</span>
            </section>
          {/if}
        </div>
        <div class="picks" role="radiogroup" aria-label="Mount" tabindex="-1" onkeydown={radioKeys}>
          <div class="opt"><PickCard name="None" checked={!preset.mountId} onselect={() => rosterStore.setPresetMount(preset.id, null)} /></div>
          {#each character.mounts as m (m.id)}
            <div class="opt" style={lit(m.rarity)}>
              <PickCard
                name={mountLabel(character, m.id)}
                meta={m.rarity}
                art={mountImage(m.species)}
                checked={preset.mountId === m.id}
                onselect={() => rosterStore.setPresetMount(preset.id, m.id)}
              />
            </div>
          {/each}
        </div>
      </div>
    </div>
  {/if}
</Panel>

<style>
  .box { container-type: inline-size; }
  .layout { display: grid; grid-template-columns: 17rem minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
  .chosen {
    display: grid;
    justify-items: center;
    gap: var(--sp-1);
    padding: var(--sp-4);
    border-radius: var(--r-2);
    background: var(--surface-3);
    text-align: center;
  }
  .chosen.none .big { color: var(--text-muted); }
  .niche {
    display: grid;
    place-items: center;
    width: 100%;
    height: 112px;
    margin-bottom: var(--sp-2);
    border-radius: var(--r-1);
    background:
      radial-gradient(ellipse at 50% 85%, color-mix(in srgb, var(--r-up, transparent) 34%, transparent), transparent 70%),
      var(--surface-1);
  }
  .niche img { width: 96px; height: 96px; object-fit: contain; }
  .big { font-size: var(--fs-16); font-weight: var(--fw-bold); color: var(--r-up, var(--text-ink)); }
  .kind { font-size: var(--fs-12); color: var(--text-muted); }
  .stats { list-style: none; margin: var(--sp-1) 0 0; padding: 0; display: grid; gap: 2px; font-size: var(--fs-14); color: var(--text-ink); }
  .picks { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: var(--sp-2); }
  /* Dense cards: the ring says which is chosen (no radio dot), art in a small niche, one stat per line. */
  .opt { display: grid; }
  .opt :global(.pick) { grid-template-columns: 40px minmax(0, 1fr); gap: var(--sp-2); padding: var(--sp-2); min-height: var(--hit); }
  .opt :global(.radio-dot) { display: none; }
  .opt :global(.noart) { width: 40px; height: 40px; }
  .opt :global(img) {
    width: 40px;
    height: 40px;
    padding: 3px;
    box-sizing: border-box;
    border-radius: var(--r-1);
    background:
      radial-gradient(circle at 50% 80%, color-mix(in srgb, var(--r-up, transparent) 38%, transparent), transparent 72%),
      var(--surface-1);
  }
  /* the hovered and chosen card are a tone lighter, so their niche stays dark against them */
  .opt :global(.name) { font-size: var(--fs-13); font-weight: var(--fw-medium); color: var(--r-up, var(--text-ink)); line-height: 1.3; }
  .opt :global(.meta) { white-space: pre-line; font-variant-numeric: tabular-nums; line-height: 1.4; }
  .link, .hint { font-size: var(--fs-13); color: var(--text-muted); }
  .link { justify-self: start; }
  .sockets {
    display: grid;
    justify-items: start;
    gap: var(--sp-2);
    width: 100%;
    margin-top: var(--sp-2);
    padding-top: var(--sp-3);
    border-top: 1px solid var(--line-hairline);
    text-align: left;
  }
  .sockets ul { margin: 0; padding: 0; list-style: none; font-size: var(--fs-13); color: var(--text-soft); display: grid; gap: var(--sp-1); }
  .inert { display: block; color: var(--status-warn); font-size: var(--fs-12); }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  @container (max-width: 640px) {
    .layout { grid-template-columns: minmax(0, 1fr); }
    .picks { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
  }
  @media (max-width: 700px) {
    .opt :global(.pick) { grid-template-columns: 30px minmax(0, 1fr); gap: 6px; }
    .opt :global(img), .opt :global(.noart) { width: 30px; height: 30px; }
  }
</style>
