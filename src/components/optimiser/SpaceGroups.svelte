<script>
  /**
   * SpaceGroups.svelte - "Allowed to change" (ia.md §3.3 step 4): the search/space.js block toggles in six
   * groups with all/none per group and "Reset to defaults". `space` is a bindable full toggle map (an
   * unticked box is an explicit false in the request). The relic cap is not a choice: it is
   * model/legality.js relicSlotCap for the character's level and purchased slots, printed beside Relics.
   * `realmBlock`: why this fight cannot try the other realm's gear ('' when it can).
   */
  import Chip from '../Chip.svelte';
  import Button from '../ui/Button.svelte';
  import { SPACE_GROUPS, setGroup, enabledCount, toggleTotal } from '../../lib/ui/optimiserView.js';
  import { SPACE_DEFAULTS } from '../../lib/search/space.js';
  import NumberField from '../ui/NumberField.svelte';
  import { MEDAL_TIERS, normaliseRelicBudget } from '../../lib/search/relicProgression.js';
  import { normaliseForgeLimit } from '../../lib/search/forgePieces.js';
  import { FORGE_RARITIES } from '../../lib/game/forge.js';
  import Select from '../ui/Select.svelte';
  import { normaliseIchorBudget } from '../../lib/search/boardAllocation.js';
  import { formatFlat } from '../../lib/format.js';

  let { space = $bindable(), relicCap = 0, relicBudget = $bindable(normaliseRelicBudget(null)), boardIchorBudget = $bindable(null), forgeLimit = $bindable(normaliseForgeLimit(null)), ichorEarned = null, realmBlock = '' } = $props();

  const titleCase = (r) => r.charAt(0) + r.slice(1).toLowerCase();
  const flip = (key) => (space = { ...space, [key]: !space[key] });
  const blocked = (key) => (key === 'realm' ? realmBlock : '');
  const groupOn = (g) => g.items.every(([k]) => space[k]);
  const groupOff = (g) => g.items.every(([k]) => !space[k]);
</script>

<div class="space" data-testid="space-picker">
  <div class="head">
    <span class="count"><span class="num">{enabledCount(realmBlock ? { ...space, realm: false } : space)}</span> of <span class="num">{toggleTotal}</span> parts may change</span>
    <Button variant="ghost" size="small" onclick={() => (space = { ...SPACE_DEFAULTS })}>Reset to defaults</Button>
    <Button variant="ghost" size="small" onclick={() => (space = setGroup(space, null, true))}>All</Button>
    <Button variant="ghost" size="small" onclick={() => (space = setGroup(space, null, false))}>None</Button>
  </div>
  {#each SPACE_GROUPS as g (g.id)}
    <div class="group" data-group={g.id}>
      <span class="cap-label">{g.label}</span>
      <div class="chips">
        {#each g.items as [key, label] (key)}
          <Chip {label} selected={space[key] && !blocked(key)} disabled={!!blocked(key)} reason={blocked(key)} onClick={() => flip(key)} />
        {/each}
        {#if g.items.length > 1}
          <span class="links">
            <button type="button" class="link" disabled={groupOn(g)} onclick={() => (space = setGroup(space, g.id, true))}>all</button>
            <button type="button" class="link" disabled={groupOff(g)} onclick={() => (space = setGroup(space, g.id, false))}>none</button>
          </span>
        {/if}
      </div>
      {#if g.id === 'gear'}
        {#if space.realm && !realmBlock}
        <p class="note" data-testid="realm-note">Fights with your base gear and your Oblivion gear, and says which does better. Only gear, stones and gems differ between the realms; everything else on the build is shared. {space.stones ? 'Each realm first gets its own stones re-slotted for this fight' : "Turn on Re-slot owned stones to also try each realm's own stones in other sockets"}{space.stones && space.forge ? ', and its own gems, seals and kits' : ''}. Takes up to about twice as long.</p>
        {/if}
        {#if space.forge}
        <div class="group" data-testid="forge-limit">
          <span class="cap-label">Gems, seals and kits you could get</span>
          <div class="budgets">
            <Select label="Best rarity" options={FORGE_RARITIES.map((r) => ({ value: r, label: titleCase(r) }))} value={forgeLimit.rarity}
              onchange={(rarity) => (forgeLimit = normaliseForgeLimit({ ...forgeLimit, rarity }))} />
            <Select label="Seals, kits and new sockets" options={[{ value: 'item', label: 'Temporary' }, { value: 'slot', label: 'Permanent' }]} value={forgeLimit.permanent ? 'slot' : 'item'}
              onchange={(v) => (forgeLimit = normaliseForgeLimit({ ...forgeLimit, permanent: v === 'slot' }))} />
          </div>
          <p class="note">Suggests pieces you do not have to own yet, at most 3 gems and seals with one stat. A new seal or kit must be rarer than the one it replaces. A gem needs a socket opened by a chisel of at least its rarity.{#if forgeLimit.permanent && ['COMMON', 'UNCOMMON'].includes(forgeLimit.rarity)} Permanent seals and kits start at Rare, so only gems are searched.{/if}</p>
        </div>
        {/if}
        <p class="note">Stone assignment uses only owned stones in the selected realm. Other presets sharing that gear set are affected. Gear items, stone rolls/levels and pet/mount rolls stay fixed.</p>
      {/if}
      {#if g.id === 'relics'}
        <span class="note" data-testid="relic-cap">
          {relicCap > 0 ? `Fills up to ${relicCap} relic slots, the most this character has open.` : 'No relic slots are open at this level.'}
        </span>
        {#if space.relicUpgrades || space.relicPurchases}
        <div class="group" data-testid="relic-budget">
          <span class="cap-label">Medal spending limits</span>
          <div class="budgets">
            {#each MEDAL_TIERS as tier (tier)}
              <NumberField label={`${tier[0].toUpperCase() + tier.slice(1)} medal budget`} value={relicBudget[tier]} min={0} max={Number.MAX_SAFE_INTEGER} flat
                onchange={(value) => (relicBudget = normaliseRelicBudget({ ...relicBudget, [tier]: Math.floor(value) }))} />
            {/each}
          </div>
          <p class="note">Costs are catalogue estimates; check prices in-game. Purchases assume level 1. No medal exchanges or extra slots are included. Apply updates your local build only.</p>
        </div>
        {/if}
      {/if}
      {#if g.id === 'transcendence'}
        {#if space.boardAllocation}
        <div class="group" data-testid="board-budget">
          <NumberField label="Total Ichor capacity per board" value={boardIchorBudget} placeholder={ichorEarned} min={0} max={Number.MAX_SAFE_INTEGER} flat nullable
            onchange={(value) => (boardIchorBudget = normaliseIchorBudget(value == null ? null : Math.floor(value)))} />
          <p class="note" data-testid="board-budget-note">{#if ichorEarned != null}Blank uses the <span class="num">{formatFlat(ichorEarned)}</span> Ichor your last game profile says you have earned. Enter another total to override it.{:else}Leave blank to reuse each saved board's current Ichor allocation. Enter your total earned capacity to allow more.{/if} Boards share capacity, not spending. Equipped Ancient nodes stay allocated. No new board is purchased; any live reset charge is unknown.</p>
        </div>
        {/if}
        {#if space.boardGlyphs}
        <p class="note" data-testid="board-glyphs-note">Board glyphs: only the glyphs already on the board, moved to another socket or set to other stats. Both are free in the game. No glyph is added and no rarity is raised.</p>
        {/if}
      {/if}
      {#if g.id === 'awakening'}
        {#if space.awakening}
        <p class="note" data-testid="awakening-cost-warning">Path changes affect every preset. The gem price for a path reset is unknown; check in-game. Levels use earned Awakening points, including the initial path level. Apply changes your local character only.</p>
        {/if}
      {/if}
    </div>
  {/each}
</div>

<style>
  .space { display: grid; gap: var(--sp-4); }
  .head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
  .count { flex-basis: 100%; font-size: var(--fs-13); color: var(--text-soft); }
  .num { font-family: var(--font-data); font-variant-numeric: tabular-nums; color: var(--text-ink); }
  .group { display: grid; gap: var(--sp-2); min-width: 0; }
  /* number fields sized to a number: the board budget alone, the medal budgets two to a row */
  .group > :global(.field:has(.input.num)) { width: min(12rem, 100%); }
  .budgets { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--sp-2) var(--sp-3); }
  .cap-label { font-size: var(--fs-13); font-weight: var(--fw-medium); color: var(--text-muted); }
  /* most parts start ticked, so here the tick alone is lit; sixteen lit pills would outshine the run button */
  .chips :global(.chip.selected) { border-color: transparent; background: var(--surface-4); }
  .chips { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
  .links { display: inline-flex; gap: var(--sp-2); } /* the pair wraps together */
  .link {
    background: none; border: 0; padding: 0 2px; min-height: 24px; cursor: pointer;
    color: var(--brass-400); font-size: var(--fs-12); text-decoration: underline; text-underline-offset: 3px;
  }
  .link:disabled { color: var(--text-muted); cursor: default; text-decoration: none; }
  @media (pointer: coarse), (max-width: 700px) {
    .link { min-height: var(--hit); min-width: var(--hit); }
  }
  .note { margin: 0; color: var(--text-muted); font-size: var(--fs-13); max-width: 75ch; }
</style>
