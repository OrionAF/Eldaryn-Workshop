<script>
  import { formatRate } from '../../lib/format.js';
  /**
   * GlyphCard.svelte - one glyph instance in the inventory (Game/mounts-glyphs.md §8-§11).
   *
   * - Sealed glyphs do nothing and cannot be socketed; "Unlock" mirrors the in-game unlock, after which a minor
   *   glyph's rolled secondary (stat + value, as the game shows it) is entered here.
   * - Major glyphs carry no stat. They retune one sigil, so the card says which sigil, and warns when no preset
   *   equips it (the glyph is inert unless the sigil is equipped and the glyph is on the ridden mount, §10).
   * - `score` (features/glyphScore.js, scored for `specName`) grades a minor glyph's roll and stat.
   * - `verdict` (features/glyphVerdict.js) marks a glyph no build can use: free to ascend or reforge away.
   * - `usage` ({picked, results}, each {all, pvp, pve}; glyphVerdict.js glyphUsage) says in how many saved Optimiser
   *   results the best build used this glyph. Counts only results whose search had it; null when none had.
   * - The Artificer's Glyph (§11) has a property picked here, a rarity and an optional stat of its own short list.
   * The stat and value controls carry no visible label (the select names the stat, the box shows the value); a
   * meter shows where the value sits in the stat's full range. Mark sealed and Remove are a footer pinned to the
   * card's bottom, so the cards in a row end level.
   */
  import {
    glyphTypeInfo, glyphSecondaryDef, glyphSecondaryQuality, glyphSecondaryValue, glyphQualityBand, glyphPropertiesFor, glyphRarityOptions, hasGlyphProperty,
    GLYPH_SECONDARY_STATS, PROPERTY_GLYPH_STATS,
  } from '../../lib/model/glyphs.js';
  import { propertyText } from '../../lib/build/effectText.js';
  import { glyphImage } from '../../lib/assets/glyphs.js';
  import { orderStats } from '../../lib/ui/statOrder.js';
  import ConfirmButton from '../ConfirmButton.svelte';
  import Select from '../ui/Select.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Button from '../ui/Button.svelte';
  import RangeMeter from '../ui/RangeMeter.svelte';
  import { TIER_LABELS, glyphText, majorText, rarityClass, secondaryUnit, secondaryDisplayValue, secondaryInputValue, statLabel } from './mountsView.js';

  let { glyph, playerClass = null, mountName = null, inertIn = [], score = null, verdict = null, usage = null, specName = '', onUpdate, onRemove } = $props();
  const pct = (f) => formatRate(f, 0);
  const scoreTitle = $derived(
    !score
      ? ''
      : score.grade
        ? `Scored for ${specName}. Stat ${pct(score.fit)}: its priority against the spec's best stat. Roll ${pct(score.roll)}: where it sits in the ${glyph.rarity} roll band.`
        : `Where the roll sits in the ${glyph.rarity} roll band. No stat priorities for this class, so no score.`,
  );

  const verdictText = $derived(
    !verdict
      ? ''
      : verdict.tier === 'minor'
        ? `${verdict.ahead} ${statLabel(verdict.stat)} glyphs are as strong or stronger`
        : 'A copy of the same or higher rarity is owned',
  );
  const verdictTitle = $derived(
    !verdict
      ? ''
      : verdict.tier === 'minor'
        ? 'No build can use this glyph: a mount has three minor sockets, a row uses the strongest glyphs of a stat, and one glyph can sit on every mount. It is free to ascend or reforge away.'
        : 'No build can use this glyph: only the highest rarity of a major glyph is active, and one glyph can sit on every mount. It is free to ascend or reforge away.',
  );

  const usageTitle = $derived(
    !usage
      ? ''
      : `In the best build of ${usage.picked.pvp} of ${usage.results.pvp} PVP results and ${usage.picked.pve} of ${usage.results.pve} PVE results. Counted from saved Optimiser results that searched these glyphs; it only covers the targets you have run.`,
  );

  const info = $derived(glyphTypeInfo(glyph.glyphType));
  const crafted = $derived(hasGlyphProperty(glyph.glyphType));
  const propertyOptions = $derived(crafted ? [{ value: '', label: 'None entered' }, ...glyphPropertiesFor(playerClass).map((p) => ({ value: p.id, label: p.name }))] : []);
  const rarityOptions = $derived(crafted ? glyphRarityOptions(glyph.glyphType).map((r) => ({ value: r, label: r })) : []);
  const art = $derived(glyphImage(info?.tier, glyph.rarity));
  const stat = $derived(glyph.secondary?.stat ?? '');
  const value = $derived(glyph.secondary ? glyphSecondaryValue(glyph.secondary) : '');
  const def = $derived(glyphSecondaryDef(stat));
  // Mythic and above roll past the pool's max (up to 120%, Game/updates-2.8.2.md §4)
  const rangeMax = $derived.by(() => {
    const top = glyphQualityBand(glyph.rarity)[1];
    return def && top > 1 ? glyphSecondaryValue({ stat, quality: top }) : def?.maxValue;
  });

  const statOptions = $derived([{ value: '', label: 'None entered' }, ...orderStats(crafted ? PROPERTY_GLYPH_STATS : GLYPH_SECONDARY_STATS, playerClass).map((s) => ({ value: s, label: statLabel(s) }))]);

  function setStat(next) {
    onUpdate({ secondary: next ? { stat: next, quality: glyphSecondaryQuality(next, value === '' ? 0 : value) } : null });
  }
  function setValue(n) {
    if (stat && Number.isFinite(n)) onUpdate({ secondary: { stat, quality: glyphSecondaryQuality(stat, secondaryInputValue(stat, n)) } });
  }
</script>

{#snippet secondaryFields()}
  <div class="field">
    <Select label="Secondary stat" hideLabel options={statOptions} value={stat} onchange={setStat} />
  </div>
  {#if def}
    <div class="field">
      <NumberField label="Secondary value" hideLabel unit={secondaryUnit(stat)} value={secondaryDisplayValue(stat, value)} onchange={setValue} />
      <RangeMeter
        min={secondaryDisplayValue(stat, def.minValue)}
        max={secondaryDisplayValue(stat, rangeMax)}
        value={secondaryDisplayValue(stat, value)}
        unit={secondaryUnit(stat)}
        showPct={false}
        label="{statLabel(stat)} in its range"
      />
    </div>
  {/if}
{/snippet}

<div class="glyph-card rarity-card {rarityClass(glyph.rarity)}" class:inert={info?.tier === 'major' && inertIn.length > 0} data-glyph-id={glyph.id}>
  <span class="art">{#if art}<img class="glyph-art" src={art} alt="" loading="lazy" />{/if}</span>
  <p class="glyph-name">{info?.name ?? glyph.glyphType} <span class="tier">{glyph.rarity}{info ? ` · ${TIER_LABELS[info.tier].toLowerCase()}` : ''}</span></p>

  {#if glyph.sealed}
    <p class="effect sealed">Sealed</p>
    <Button variant="ghost" size="small" onclick={() => onUpdate({ sealed: false })}>Unlock</Button>
  {:else if info?.tier === 'minor'}
    {@render secondaryFields()}
    {#if score}
      <p class="glyph-score" title={scoreTitle} data-testid="glyph-score">
        {#if score.grade}
          <span class="roll-grade grade-{score.grade}">{score.grade}</span>
          <span class="num">Score {pct(score.score)}</span>
        {/if}
        <span>{#if score.grade}Stat <span class="num">{pct(score.fit)}</span>{' · '}{/if}Roll <span class="num">{pct(score.roll)}</span></span>
      </p>
    {/if}
  {:else if info?.tier === 'major'}
    <p class="effect">{majorText(glyph.glyphType, glyph.rarity)}</p>
    {#if inertIn.length}<p class="warn" data-testid="glyph-inert">Does nothing in {inertIn.join(', ')}: its sigil is not equipped</p>{/if}
  {:else if crafted}
    <div class="field">
      <Select label="Property" hideLabel options={propertyOptions} value={glyph.property ?? ''} onchange={(v) => onUpdate({ property: v || null })} />
      <Select label="Glyph rarity" hideLabel options={rarityOptions} value={glyph.rarity} onchange={(v) => onUpdate({ rarity: v })} />
    </div>
    {#if glyph.property}<p class="effect" data-testid="glyph-property">{propertyText(glyph.property, glyph.rarity, playerClass)}</p>{/if}
    {@render secondaryFields()}
  {:else}
    <p class="effect">{glyphText(glyph)}</p>
  {/if}

  {#if verdict}
    <p class="verdict" title={verdictTitle} data-testid="glyph-verdict"><span class="verdict-tag">Surplus</span> {verdictText}</p>
  {/if}
  {#if usage}
    <p class="usage" class:never={usage.picked.all === 0} title={usageTitle} data-testid="glyph-usage">
      {#if usage.picked.all === 0}Never picked in{:else}Picked in <span class="num">{usage.picked.all}</span> of{/if}
      <span class="num">{usage.results.all}</span> {usage.results.all === 1 ? 'result' : 'results'}
    </p>
  {/if}
  {#if mountName}<p class="where">On {mountName}</p>{/if}
  <div class="card-foot">
    {#if (info?.tier === 'minor' || info?.tier === 'major' || crafted) && !glyph.sealed}
      <Button variant="ghost" size="small" onclick={() => onUpdate({ sealed: true })}>Mark sealed</Button>
    {/if}
    <ConfirmButton variant="ghost" size="small" label="Remove" confirmLabel="Confirm remove" onConfirm={onRemove} />
  </div>
</div>

<style>
  .glyph-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-1);
    padding: var(--sp-3);
    text-align: center;
    min-width: 0;
  }
  .glyph-card.inert { opacity: 0.7; }
  .art {
    align-self: stretch;
    display: grid;
    place-items: center;
    min-height: 64px;
    margin-bottom: var(--sp-1);
    border-radius: var(--r-1);
    background:
      radial-gradient(50% 80% at 50% 85%, color-mix(in srgb, var(--r-edge, transparent) 32%, transparent), transparent),
      var(--surface-1);
  }
  .glyph-art { width: 48px; height: 48px; object-fit: contain; }
  .glyph-name { margin: 0; font-size: var(--fs-14); font-weight: var(--fw-medium); color: var(--r-up, var(--text-ink)); }
  .tier { display: block; font-size: var(--fs-12); font-weight: var(--fw-regular); color: var(--text-muted); }
  .effect { margin: 0; font-size: var(--fs-13); color: var(--text-soft); }
  .sealed { color: var(--status-warn); }
  .warn { margin: 0; font-size: var(--fs-12); color: var(--status-warn); }
  .verdict { margin: 0; font-size: var(--fs-12); color: var(--text-muted); }
  .verdict-tag { color: var(--status-warn); font-weight: var(--fw-medium); margin-right: var(--sp-1); }
  .usage { margin: 0; font-size: var(--fs-12); color: var(--text-muted); }
  .usage.never { color: var(--status-warn); }
  .where { margin: 0; font-size: var(--fs-12); color: var(--text-muted); }
  .glyph-score { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; justify-content: center; gap: var(--sp-1) var(--sp-2); font-size: var(--fs-12); color: var(--text-muted); }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; color: var(--text-ink); }
  /* the meter's ends are short here ("0.6", "30%"), so it fits the narrow card */
  .field { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: var(--sp-1); width: 100%; text-align: left; --meter-lo: 4ch; --meter-hi: 5ch; }
  .card-foot {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--sp-1);
    width: 100%;
    margin-top: auto;
    padding-top: var(--sp-2);
    border-top: 1px solid var(--line-hairline);
  }
  .card-foot > :global(:last-child) { margin-left: auto; }
  /* Phone: one column of cards, so the niche stands beside the name. */
  @media (max-width: 700px) {
    .glyph-card { display: grid; grid-template-columns: 72px minmax(0, 1fr); column-gap: var(--sp-3); justify-items: center; align-content: start; }
    .glyph-card > :global(*) { grid-column: 1 / -1; }
    .glyph-card > .art { grid-column: 1; min-height: 56px; margin: 0; }
    .glyph-card > .glyph-name { grid-column: 2; justify-self: start; align-self: center; text-align: left; }
  }
</style>
