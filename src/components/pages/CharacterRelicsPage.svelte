<script>
  /**
   * CharacterRelicsPage.svelte (C8) - the class's relics by tier. Levels and the purchased slot count
   * are character-wide; which presets equip a relic is chosen here through "Equipped in" (each preset
   * named, capped at the slots the level and purchases allow) and primarily in the Loadout page.
   * Lowering the slot count trims every preset's relics through reconcile, so the page names what
   * would be dropped and asks first.
   * One panel per tier holding a grid of equal cards (art and name, effects, level, Used in), so the parts
   * line up across a row; a relic at level 0 is quieter and shows its level 1 effect.
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { relicsForClass, relicById, RELIC_BASE_SLOTS, RELIC_MAX_EXTRA_SLOTS } from '../../lib/game/relics.js';
  import { relicImage } from '../../lib/assets/relics.js';
  import { relicStatAt, relicStatLabel, formatRelicStat } from '../../lib/model/relics.js';
  import { relicSlotCap } from '../../lib/model/legality.js';
  import { classLabel } from '../../lib/game/classes.js';
  import Panel from '../ui/Panel.svelte';
  import Select from '../ui/Select.svelte';
  import Button from '../ui/Button.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Banner from '../ui/Banner.svelte';
  import Stepper from '../ui/Stepper.svelte';
  import Modal from '../Modal.svelte';
  import PresetMenu from '../character/PresetMenu.svelte';

  // eslint-disable-next-line no-unused-vars
  let { setStatus = () => {}, onNavigate = () => {}, tab = null } = $props();

  const TIERS = [
    ['bronze', 'Bronze'],
    ['silver', 'Silver'],
    ['gold', 'Gold'],
  ];
  const SLOT_OPTIONS = Array.from({ length: RELIC_MAX_EXTRA_SLOTS + 1 }, (_, i) => ({
    value: RELIC_BASE_SLOTS + i,
    label: `${RELIC_BASE_SLOTS + i} slots`,
  }));

  const character = $derived(rosterStore.current);
  const defs = $derived(character?.class ? relicsForClass(character.class) : []);
  const cap = $derived(relicSlotCap(character?.level, character?.extraRelicSlots));
  const slotChoice = $derived(RELIC_BASE_SLOTS + (character?.extraRelicSlots ?? 0));
  let slotKey = $state(0); // remounts the select to show the stored count again after a cancel
  let pendingSlots = $state(null); // { count, trims: [{ preset, relics }] } while the dialog is open
  let trimOpen = $state(false);

  /** What a slot count of `count` would drop: every preset's relics past the new cap (reconcile keeps the first ones). */
  function trimsFor(count) {
    const newCap = relicSlotCap(character.level, count - RELIC_BASE_SLOTS);
    return character.presets
      .filter((p) => p.relicIds.length > newCap)
      .map((p) => ({ preset: p.name, relics: p.relicIds.slice(newCap).map((id) => relicById(id)?.name ?? id) }));
  }
  function onSlots(value) {
    const count = Number(value);
    const trims = trimsFor(count);
    if (trims.length === 0) return rosterStore.setExtraRelicSlots(count - RELIC_BASE_SLOTS);
    pendingSlots = { count, trims };
    trimOpen = true;
  }
  function confirmSlots() {
    rosterStore.setExtraRelicSlots(pendingSlots.count - RELIC_BASE_SLOTS);
    cancelSlots();
  }
  function cancelSlots() {
    trimOpen = false;
    pendingSlots = null;
    slotKey += 1;
  }

  const levelOf = (id) => character.relics[id] ?? 0;

  function menuItems(def) {
    const owned = levelOf(def.id) > 0;
    return character.presets.map((p) => {
      const on = p.relicIds.includes(def.id);
      const full = !on && p.relicIds.length >= cap;
      return {
        id: p.id,
        label: p.name,
        checked: on,
        disabled: !on && (!owned || full),
        meta: on ? `${p.relicIds.length}/${cap}` : !owned ? 'not owned' : full ? `full ${p.relicIds.length}/${cap}` : `${p.relicIds.length}/${cap}`,
      };
    });
  }
</script>

{#if !character?.class}
  <EmptyState title="Choose a class first" text="Relics depend on the character's class.">
    {#snippet action()}<Button onclick={() => onNavigate('character/overview')}>Go to Overview</Button>{/snippet}
  </EmptyState>
{:else}
  <div class="relics">
  <Panel title="Relic levels" scope="character">
    {#snippet meta()}<span class="sub">{classLabel(character.class)} · levels are character-wide</span>{/snippet}
    <div class="field-row slots-row">
      <div class="slots-field">
        {#key slotKey}
          <Select label="Relic slots" options={SLOT_OPTIONS} value={slotChoice} onchange={onSlots} />
        {/key}
      </div>
      <div class="control-align readout">
        <span class="cap num" data-testid="relic-cap">Cap {cap}</span>
        <ul class="presets" aria-label="Relics equipped per preset">
          {#each character.presets as p (p.id)}
            <li class:over={p.relicIds.length > cap}><span class="p-name">{p.name}</span> <span class="num">{p.relicIds.length}/{cap}</span></li>
          {/each}
        </ul>
      </div>
      <p class="hint">Slots bought in the game: {RELIC_BASE_SLOTS} base + up to {RELIC_MAX_EXTRA_SLOTS}; every preset may equip that many. A relic at level 0 shows its level 1 effect, faded.</p>
    </div>
    {#if cap === 0}
      <Banner variant="info">Relics unlock at level 22; none can be equipped before then.</Banner>
    {/if}
  </Panel>

  {#each TIERS as [tier, label] (tier)}
    <Panel title={label}>
      <div class="relic-grid">
        {#each defs.filter((d) => d.tier === tier) as def (def.id)}
          {@const level = levelOf(def.id)}
          <div class="relic-card tier-{def.tier}" class:unowned={level === 0} data-relic={def.id}>
            <div class="relic-title">
              <span class="niche">
                {#if relicImage(def.tier)}<img class="relic-icon" src={relicImage(def.tier)} alt="" loading="lazy" />{:else}<span class="relic-icon placeholder" aria-hidden="true">{def.name.charAt(0)}</span>{/if}
              </span>
              <span class="relic-heading">
                <span class="relic-name">{def.name}</span>
                <span class="relic-level-badge num">max {def.maxLevel}</span>
              </span>
            </div>
            <div class="relic-stats" class:preview={level === 0} title={level === 0 ? 'Not owned: the effect at level 1' : undefined}>
              {#each def.bonuses as b (b.stat)}
                <span class="relic-stat"><span class="l">{relicStatLabel(b.stat)}</span> <span class="v num">{formatRelicStat(b.stat, relicStatAt(b, Math.max(level, 1), def.maxLevel))}</span></span>
              {/each}
              {#if level === 0}<span class="visually-hidden">shown at level 1</span>{/if}
            </div>
            <div class="level-controls">
              <Stepper label={def.name} value={level} min={0} max={def.maxLevel} onchange={(n) => rosterStore.setRelicLevel(def.id, n)} />
              <Button variant="ghost" size="small" aria-label="Max {def.name}" disabled={level >= def.maxLevel} onclick={() => rosterStore.setRelicLevel(def.id, def.maxLevel)}>Max</Button>
            </div>
            <div class="equip">
              <PresetMenu label="Used in" items={menuItems(def)} onselect={(id) => rosterStore.togglePresetRelic(id, def.id)} />
            </div>
          </div>
        {/each}
      </div>
    </Panel>
  {/each}

  </div>

  <Modal bind:open={trimOpen} title="Lower relic slots to {pendingSlots?.count ?? ''}?" onclose={cancelSlots}>
    {#snippet children()}
      {#if pendingSlots}
        <p>Every preset can equip only {pendingSlots.count} relics at this count. Lowering it unequips:</p>
        <ul class="trims" aria-label="Relics that would be unequipped">
          {#each pendingSlots.trims as t (t.preset)}<li><strong>{t.preset}</strong>: {t.relics.join(', ')}</li>{/each}
        </ul>
        <p class="hint">Relic levels are kept; only the equipped choices are dropped.</p>
      {/if}
    {/snippet}
    {#snippet footer()}
      <Button variant="ghost" onclick={cancelSlots}>Keep {slotChoice} slots</Button>
      <Button variant="danger" onclick={confirmSlots}>Lower slots and unequip</Button>
    {/snippet}
  </Modal>
{/if}

<style>
  .relics { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gutter); }
  .sub { color: var(--text-muted); font-size: var(--fs-12); }
  .hint { color: var(--text-muted); font-size: var(--fs-13); margin-block: 0; margin-inline: 0; max-width: 75ch; }
  .trims { margin: 0 0 var(--sp-3); padding-left: var(--sp-5); display: grid; gap: var(--sp-1); }
  .slots-row { column-gap: var(--sp-5); }
  .slots-row .hint { flex: 1 0 100%; max-width: none; }
  /* on a phone the readout wraps under the field, so it has no label to line up with */
  @media (max-width: 700px) { .slots-row .readout { margin-top: 0; min-height: 0; } }
  .slots-field { width: 10rem; }
  .readout { display: flex; align-items: center; gap: var(--sp-4); min-height: var(--control-h); flex-wrap: wrap; }
  .cap { color: var(--text-ink); font-weight: var(--fw-bold); }
  .presets { display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-4); list-style: none; margin: 0; padding: 0; font-size: var(--fs-13); color: var(--text-soft); }
  .presets .over { color: var(--status-warn, var(--text-ink)); }
  .p-name { margin-right: var(--sp-1); }
  .relic-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(15.5rem, 100%), 1fr)); gap: var(--sp-3); }
  .relic-card {
    --tier: var(--tier-bronze);
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-width: 0;
    padding: var(--sp-3);
    background: var(--surface-3);
    border-radius: var(--r-2);
  }
  .tier-silver { --tier: var(--tier-silver); }
  .tier-gold { --tier: var(--tier-gold); }
  .relic-card.unowned { background: color-mix(in srgb, var(--surface-3) 45%, transparent); }
  .relic-title { display: flex; align-items: center; gap: var(--sp-3); min-width: 0; }
  .niche {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--r-1);
    background: radial-gradient(circle at 50% 100%, color-mix(in srgb, var(--tier) 34%, transparent), transparent 75%), var(--surface-1);
  }
  .relic-icon { width: 32px; height: 32px; object-fit: contain; }
  .relic-icon.placeholder { display: grid; place-items: center; border: 1px dashed var(--line-control); border-radius: var(--r-2); color: var(--text-muted); font-size: var(--fs-12); }
  .unowned .relic-icon { opacity: 0.55; }
  .relic-heading { display: grid; min-width: 0; }
  .relic-name { font-size: var(--fs-14); font-weight: var(--fw-medium); color: var(--text-ink); }
  .unowned .relic-name { color: var(--text-soft); }
  .relic-level-badge { color: var(--text-muted); font-size: var(--fs-12); }
  /* stat name | value, as on every stat list; two lines kept so the steppers line up */
  .relic-stats { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-content: start; gap: 2px var(--sp-2); min-height: calc(2 * var(--lh-body) * var(--fs-13) + 2px); font-size: var(--fs-13); line-height: var(--lh-body); }
  .relic-stat { display: contents; }
  .relic-stat .v { text-align: right; font-weight: var(--fw-medium); color: var(--text-ink); }
  .relic-stat .l { font-family: var(--font-ui); color: var(--text-soft); }
  .relic-stats.preview .v, .relic-stats.preview .l { color: var(--text-muted); font-weight: var(--fw-regular); }
  .level-controls { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-top: auto; }
  .equip { min-width: 0; }
  .equip :global(.preset-menu) { display: block; max-width: 100%; }
  .equip :global(.preset-menu > button) { width: 100%; max-width: 100%; justify-content: flex-start; padding-inline: var(--sp-2); background: transparent; color: var(--text-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .equip :global(.preset-menu > button:hover) { background: color-mix(in srgb, var(--text-ink) 9%, transparent); color: var(--text-ink); }
  .equip { margin: 0 calc(-1 * var(--sp-1)) calc(-1 * var(--sp-1)); }
  /* a phone card is short: name beside its effects, then the level and Used in on one line */
  @media (max-width: 700px) {
    .relic-card { flex-direction: row; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
    .relic-title { flex: 1 1 9rem; }
    .relic-stats { flex: 0 1 auto; grid-template-columns: auto auto; min-height: 0; }
    .level-controls { flex: none; margin: 0; }
    /* a long "Used in" takes its own line rather than being cut */
    .equip { flex: 1 0 auto; max-width: 100%; }
    .equip :global(.preset-menu > button) { padding-inline: var(--sp-2); }
  }
</style>
