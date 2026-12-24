<script>
  /**
   * LoadoutSigils.svelte - B2 sigil tray (ia.md §5.7, §5.11): generic slots by unlock level, the utility
   * slot (Stance / Summon / Shield / Form by spec, none for Sentinel) and the Ancient slot. Activation
   * conditions are CHARACTER-wide (sigils.md §7): changing one reaches every preset that equips the
   * sigil, and the ScopeChip names those presets.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { sigilBySpecies, utilitySlotSpellType } from '../../lib/game/sigils.js';
  import { formatFlat } from '../../lib/format.js';
  import Num from '../ui/Num.svelte';
  import {
    slotUnlockLevel,
    genericSigils,
    utilitySigils,
    ancientSigils,
    sigilConditionOptions,
    SIGIL_CONDITIONS_LEVEL,
  } from '../../lib/model/sigils.js';
  import { sigilSlotCap, ancientActive, effectiveTranscendencePreset } from '../../lib/model/legality.js';
  import { getSigilBonusAttack, getSigilBonusHp } from '../../lib/engine/sources/sigilScale.js';
  import { presetSpec } from '../../lib/build/presetInputs.js';
  import { sigilImage } from '../../lib/assets.js';
  import Panel from '../ui/Panel.svelte';
  import ScopeChip from '../ui/ScopeChip.svelte';
  import Select from '../ui/Select.svelte';
  import { conditionLabel } from '../sigils/sigilView.js';

  let { character, preset } = $props();

  const cls = $derived(character.class);
  const spec = $derived(presetSpec(character, preset));
  const owned = $derived(character.sigils.owned);
  const tier = $derived(character.sigils.altarTier);
  const slots = $derived(sigilSlotCap(character.level, cls));
  // an equipped Ancient takes one of the sigil slots (sigils.md §2)
  const genericCap = $derived(Math.max(0, slots - (preset.ancientSigilSpecies ? 1 : 0)));
  const utilityType = $derived(utilitySlotSpellType(cls, spec));
  const conditionsOpen = $derived(character.level >= SIGIL_CONDITIONS_LEVEL);

  const ownedOf = (list) => list.filter((s) => owned[s.species]);
  const genericOptions = $derived(ownedOf(genericSigils(cls, spec)));
  const utilityOptions = $derived(ownedOf(utilitySigils(cls, spec)));
  const ancientOptions = $derived(ownedOf(ancientSigils(cls)));
  const picks = $derived(preset.sigilSpecies);
  const equipped = $derived([...picks, preset.utilitySigilSpecies, preset.ancientSigilSpecies].filter(Boolean));
  const ancientOn = $derived(
    !preset.ancientSigilSpecies || ancientActive(preset.ancientSigilSpecies, effectiveTranscendencePreset(character, preset)),
  );

  const totals = $derived(
    equipped.reduce(
      (t, sp) => {
        if (sp === preset.ancientSigilSpecies && !ancientOn) return t;
        const def = sigilBySpecies(sp);
        const level = owned[sp]?.level ?? 1;
        t.attack += getSigilBonusAttack(def, level, tier);
        t.hp += getSigilBonusHp(def, level, tier);
        return t;
      },
      { attack: 0, hp: 0 },
    ),
  );

  // Rarity as light: the name's colour and the glow behind the art.
  const lit = (def) => (def ? `--r-up: var(--rarity-${def.rarity.toLowerCase()}-fg-on-raised)` : '');

  const label = (s) => `${s.name} (${s.rarity}, L${owned[s.species]?.level ?? 1})`;
  const typeName = $derived(utilityType ? utilityType.charAt(0) + utilityType.slice(1).toLowerCase() : '');
  const alsoEquippedIn = (sp) =>
    character.presets
      .filter((p) => p.id !== preset.id && [...p.sigilSpecies, p.utilitySigilSpecies, p.ancientSigilSpecies].includes(sp))
      .map((p) => p.name);

  function setGeneric(index, species) {
    const next = [...picks];
    if (species) {
      if (index < next.length) next[index] = species;
      else next.push(species);
    } else next.splice(index, 1);
    rosterStore.setPresetSigils(preset.id, { species: next });
  }
</script>

<Panel title="Sigils" scope="preset">
  {#snippet meta()}<span class="note">Altar tier <span class="num">{tier}</span> (same for all presets)</span>{/snippet}
  <!-- what a slot holds, large; the picker under it names it for assistive tech -->
  {#snippet head(species)}
    {@const def = species ? sigilBySpecies(species) : null}
    <div class="held" aria-hidden="true" style={lit(def)}>
      <span class="niche">{#if def}<img src={sigilImage(def.class, def.id)} alt="" />{/if}</span>
      <span class="what">
        <span class="big">{def?.name ?? 'Empty'}</span>
        {#if def}<span class="kind">{def.rarity} · L{owned[species]?.level ?? 1}</span>{/if}
      </span>
    </div>
  {/snippet}
  {#snippet locked(name, why)}
    <div class="slot locked">
      <span class="lbl">{name}</span>
      <span class="lock">{why}</span>
    </div>
  {/snippet}

  <div class="sigil-slots">
    {#each [0, 1, 2] as i (i)}
      {#if i < genericCap}
        {@const current = picks[i] ?? ''}
        <div class="slot">
          {@render head(current)}
          <Select
            label="Sigil {i + 1}"
            value={current}
            options={[{ value: '', label: 'Empty' }, ...genericOptions.map((s) => ({ value: s.species, label: label(s), disabled: picks.includes(s.species) && current !== s.species }))]}
            onchange={(v) => setGeneric(i, v)}
          />
        </div>
      {:else if i < slots}
        {@render locked(`Sigil ${i + 1}`, `Used by ${sigilBySpecies(preset.ancientSigilSpecies)?.name ?? 'the Ancient'}`)}
      {:else}
        {@render locked(`Sigil ${i + 1}`, `Unlocks at level ${slotUnlockLevel(i + 1, cls)}`)}
      {/if}
    {/each}

    {#if utilityType}
      {#if slots > 0}
        <div class="slot">
          {@render head(preset.utilitySigilSpecies)}
          <Select
            label="{typeName} slot"
            value={preset.utilitySigilSpecies ?? ''}
            options={[{ value: '', label: 'Empty' }, ...utilityOptions.map((s) => ({ value: s.species, label: label(s) }))]}
            onchange={(v) => rosterStore.setPresetSigils(preset.id, { utility: v || null })}
          />
        </div>
      {:else}
        {@render locked(`${typeName} slot`, `Unlocks at level ${slotUnlockLevel(1, cls)}`)}
      {/if}
    {/if}

    {#if slots > 0}
      <div class="slot">
        {@render head(preset.ancientSigilSpecies)}
        <Select
          label="Ancient"
          value={preset.ancientSigilSpecies ?? ''}
          options={[{ value: '', label: 'Empty' }, ...ancientOptions.map((s) => ({ value: s.species, label: s.name }))]}
          onchange={(v) => rosterStore.setPresetSigils(preset.id, { ancient: v || null })}
        />
        {#if ancientOptions.length === 0}<span class="hint">Unlock an Ancient in <a href="#/character/sigils">Sigils</a> first</span>
        {:else}<span class="hint">Takes one of your {slots} sigil slots{!preset.ancientSigilSpecies && picks.length >= slots ? `; equipping it removes ${sigilBySpecies(picks.at(-1))?.name}` : ''}</span>{/if}
      </div>
    {:else}
      {@render locked('Ancient', `Unlocks at level ${slotUnlockLevel(1, cls)}`)}
    {/if}
  </div>

  <p class="totals">
    Bonus from equipped sigils: Attack <span class="num" data-testid="equip-atk"><Num value={totals.attack} format={formatFlat} flash="verdict" /></span>
    · Health <span class="num" data-testid="equip-hp"><Num value={totals.hp} format={formatFlat} flash="verdict" /></span>
  </p>

  <section class="conditions" aria-label="Activation conditions">
    <h3>Activation conditions <span class="scope-note">one per sigil, shared by every preset that equips it</span></h3>
    {#if !conditionsOpen}
      <p class="hint">Unlock at character level {SIGIL_CONDITIONS_LEVEL}. Until then every sigil fires as soon as it is ready.</p>
    {:else if equipped.length === 0}
      <p class="hint">Equip a sigil to choose when it fires.</p>
    {:else}
      <div class="conds">
      {#each equipped as sp (sp)}
        {@const options = sigilConditionOptions(sp, spec)}
        {#if options.length > 1}
          <!-- sigil, its condition, and who else it reaches: one card each -->
          <div class="cond-row">
            <span class="cond-name" aria-hidden="true">{sigilBySpecies(sp).name}</span>
            <Select
              label="{sigilBySpecies(sp).name} activation condition"
              hideLabel
              value={owned[sp]?.condition ?? 'ON_COOLDOWN'}
              options={options.map((id) => ({ value: id, label: conditionLabel(id, sp) }))}
              onchange={(v) => rosterStore.setSigilCondition(sp, v === 'ON_COOLDOWN' ? null : v)}
            />
            <ScopeChip scope="character" target={sigilBySpecies(sp).name} sideEffects={alsoEquippedIn(sp)} />
          </div>
        {/if}
      {/each}
      </div>
      <p class="hint">Damage and debuff conditions only work in PvP; in PvE those sigils fire as soon as they are ready. Buff and heal conditions work everywhere.</p>
    {/if}
  </section>
</Panel>

<style>
  .sigil-slots { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: var(--sp-2); }
  .slot { display: grid; gap: var(--sp-2); align-content: start; padding: var(--sp-3); border-radius: var(--r-2); background: var(--surface-3); }
  .held { display: grid; justify-items: center; gap: var(--sp-2); text-align: center; }
  .niche {
    display: grid;
    place-items: center;
    width: 100%;
    height: 80px;
    border-radius: var(--r-1);
    background:
      radial-gradient(ellipse at 50% 85%, color-mix(in srgb, var(--r-up, transparent) 34%, transparent), transparent 70%),
      var(--surface-1);
  }
  .niche img { width: 64px; height: 64px; object-fit: contain; }
  /* two lines whether filled or not, so the pickers line up across the cards */
  .what { display: grid; align-content: start; min-height: 2.7rem; }
  .big { font-size: var(--fs-14); font-weight: var(--fw-medium); color: var(--r-up, var(--text-muted)); line-height: 1.3; }
  .kind { font-size: var(--fs-12); color: var(--text-muted); }
  .slot.locked { align-content: center; justify-items: center; background: transparent; border: 1px dashed var(--line-control); text-align: center; }
  .lbl { font-size: var(--fs-13); font-weight: var(--fw-medium); color: var(--text-soft); }
  .lock, .hint, .note { font-size: var(--fs-12); color: var(--text-muted); }
  p.hint { margin: 0; max-width: 75ch; font-size: var(--fs-13); }
  .totals { margin: 0; font-size: var(--fs-14); color: var(--text-soft); }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; }
  .conditions { display: grid; gap: var(--sp-2); border-top: 1px solid var(--line-hairline); padding-top: var(--sp-3); }
  h3 { margin: 0; font-size: var(--fs-14); font-weight: var(--fw-bold); color: var(--text-ink); }
  .scope-note { margin-left: var(--sp-2); font-weight: var(--fw-regular); color: var(--text-muted); font-size: var(--fs-12); }
  .conds { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr)); gap: var(--sp-2); }
  .cond-row { display: grid; gap: var(--sp-2); align-content: start; padding: var(--sp-3); border-radius: var(--r-2); background: var(--surface-3); }
  .cond-name { font-size: var(--fs-14); font-weight: var(--fw-medium); color: var(--text-ink); }
  .cond-row :global(.scope-chip) { justify-self: start; }
  @media (max-width: 700px) {
    /* art beside the name, so a full tray is not five screens of niches */
    .held { grid-template-columns: 56px minmax(0, 1fr); justify-items: start; align-items: center; text-align: left; }
    .niche { height: 56px; }
    .niche img { width: 44px; height: 44px; }
    .what { min-height: 0; }
  }
</style>
