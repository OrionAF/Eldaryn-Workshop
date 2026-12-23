<script>
  /**
   * ForgeFields.svelte - the gem, seal and enhancement kits of one place: the item (temporary) or its slot
   * (permanent). Rules: Game/forge.md §2, §3. The parent remounts it per slot.
   *
   * Props: value (model/forge.js Forge | null), permanent (seals and kits are Rare or Epic only), class (gates the
   * stats), secondaries (the item's, in order: a kit boosts one of them), onchange(Forge | null).
   */
  import {
    FORGE_RARITIES, PERMANENT_FORGE_RARITIES, FORGE_STATS, KIT_POSITIONS, gemName, sealName, gemStatCount,
    forgeStatValue, isKitStat, kitStatValue,
  } from '../../lib/game/forge.js';
  import { available } from '../../lib/game/classes.js';
  import { statLabel, statValueText } from '../../lib/build/statText.js';
  import { orderStats } from '../../lib/ui/statOrder.js';
  import Select from '../ui/Select.svelte';

  let { value = null, permanent = false, class: cls = null, secondaries = [], onchange } = $props();

  const kind = $derived(permanent ? 'Permanent' : 'Temporary');
  const titleCase = (r) => r.charAt(0) + r.slice(1).toLowerCase();
  const rarityOptions = (list) => list.map((r) => ({ value: r, label: titleCase(r) }));
  const pieceRarities = $derived(permanent ? PERMANENT_FORGE_RARITIES : FORGE_RARITIES);
  const stats = $derived(orderStats(FORGE_STATS.filter((s) => !cls || available(s, cls)), cls, (s) => s));
  const NONE = { value: '', label: 'None' };

  // An Epic gem needs its second stat before it is a gem: until then the choice waits here, not in the save.
  let draft = $state(null);
  const gem = $derived(draft ?? value?.gem ?? null);
  const gemOptions = $derived([NONE, ...stats.map((s) => ({ value: s, label: `${statLabel(s)} (${gemName(s)})` }))]);
  const secondOptions = $derived([{ value: '', label: 'Pick a stat' }, ...stats.filter((s) => s !== gem?.stats[0]).map((s) => ({ value: s, label: statLabel(s) }))]);
  const sealOptions = $derived([NONE, ...stats.map((s) => ({ value: s, label: `${statLabel(s)} (${sealName(s)})` }))]);

  const emit = (patch) => onchange?.({ ...value, ...patch });
  function setGem(rarity, main, second) {
    if (!main) {
      draft = null;
      return emit({ gem: null });
    }
    const list = [main, second].filter((s, i, a) => s && a.indexOf(s) === i).slice(0, gemStatCount(rarity));
    const next = { rarity, stats: list };
    draft = list.length < gemStatCount(rarity) ? next : null;
    if (!draft) emit({ gem: next });
  }
  const gives = (stat, rarity, second) => `${statLabel(stat).replace(/\s*%$/, '')} ${statValueText(stat, forgeStatValue(stat, rarity, second))}`;
</script>

<div class="forge-fields">
  <div class="row">
    <Select label="{kind} gem" options={gemOptions} value={gem?.stats[0] ?? ''} onchange={(v) => setGem(gem?.rarity ?? 'RARE', v, gem?.stats[1])} />
    <Select label="{kind} gem rarity" options={rarityOptions(FORGE_RARITIES)} value={gem?.rarity ?? 'RARE'} disabled={!gem} onchange={(v) => gem && setGem(v, gem.stats[0], gem.stats[1])} />
    {#if gem && gemStatCount(gem.rarity) > 1}
      <Select label="{kind} gem second stat" options={secondOptions} value={gem.stats[1] ?? ''} onchange={(v) => setGem(gem.rarity, gem.stats[0], v)} />
    {/if}
  </div>
  {#if draft}
    <p class="flag" role="status">An Epic gem has a second stat. Pick it and the gem is saved.</p>
  {:else if gem}
    <p class="text num">{gem.stats.map((s, i) => gives(s, gem.rarity, i > 0)).join(', ')}</p>
  {/if}

  <div class="row">
    <Select label="{kind} seal" options={sealOptions} value={value?.seal?.stat ?? ''} onchange={(v) => emit({ seal: v ? { stat: v, rarity: value?.seal?.rarity ?? pieceRarities.at(-1) } : null })} />
    <Select label="{kind} seal rarity" options={rarityOptions(pieceRarities)} value={value?.seal?.rarity ?? pieceRarities.at(-1)} disabled={!value?.seal} onchange={(v) => value?.seal && emit({ seal: { ...value.seal, rarity: v } })} />
  </div>
  {#if value?.seal}<p class="text num">{gives(value.seal.stat, value.seal.rarity)}</p>{/if}

  {#if secondaries.length}
    <div class="row kits">
      {#each KIT_POSITIONS.slice(0, secondaries.length) as p, i (p)}
        {@const type = secondaries[i].type}
        <Select
          label="{kind} kit on {statLabel(type)}"
          options={[
            { value: '', label: isKitStat(type) ? 'None' : 'Cannot be boosted' },
            ...pieceRarities.map((r) => ({ value: r, label: `${titleCase(r)} ${statValueText(type, kitStatValue(type, r))}` })),
          ]}
          value={isKitStat(type) ? value?.kits?.[p] ?? '' : ''}
          disabled={!isKitStat(type)}
          onchange={(v) => emit({ kits: { ...value?.kits, [p]: v || null } })}
        />
      {/each}
    </div>
  {/if}
</div>

<style>
  .forge-fields { display: grid; gap: var(--sp-2); min-width: 0; max-width: 52rem; }
  .row { display: grid; grid-template-columns: minmax(8rem, 15rem) minmax(6rem, 10rem) minmax(8rem, 15rem); gap: var(--sp-2) var(--sp-3); }
  .row.kits { grid-template-columns: repeat(auto-fit, minmax(9rem, 15rem)); }
  .text { margin: 0; font-size: var(--fs-12); color: var(--text-soft); }
  .flag { margin: 0; font-size: var(--fs-12); color: var(--status-warn); }
  @container (max-width: 32rem) {
    .row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
</style>
