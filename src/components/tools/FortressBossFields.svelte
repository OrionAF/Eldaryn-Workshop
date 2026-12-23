<script module>
  const GROUP_LABEL = { TOP: 'Top fortress (Fortress Guardian)', BOTTOM: 'Bottom fortress (Fortress Warden)', CORE: 'Core (Core Overlord)' };
  /** The fortress group as the pickers name it. */
  export const fortressGroupLabel = (group) => GROUP_LABEL[group] ?? group;
</script>

<script>
  /**
   * FortressBossFields.svelte - the fields of a clan-war Fortress boss fight, shared by the Optimiser's Fight
   * picker (TargetPicker) and the Duel page: the fortress, its stars, the boss shield (typed off the siege
   * screen, or worked out from the alive defenders and the server's clan cap) and the defender kills.
   * `target` is a bindable fortressBoss spec (search/objectives.js resolveTarget); `fortress` is the resolved
   * spec's credit multipliers with `clanCap`, or null while a field is out of range. `note` ends the shield line.
   */
  import { clanCapForServer } from '../../lib/game/fortress.js';
  import { FORTRESS_BOSS_GROUPS, MAX_SHIELD_PERCENT } from '../../lib/engine/pve/fortressBoss.js';
  import Select from '../ui/Select.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Checkbox from '../ui/Checkbox.svelte';

  let { target = $bindable(), fortress = null, note = '' } = $props();

  const groupOptions = FORTRESS_BOSS_GROUPS.map((g) => ({ value: g, label: fortressGroupLabel(g) }));
  const patch = (p) => (target = { ...target, ...p });
  /** An emptied or invalid number field leaves the spec as it was (resolveTarget would throw on NaN). */
  const patchInt = (key, v) => { if (Number.isFinite(v)) patch({ [key]: Math.round(v) }); };

  /** The Core has no stars; going back to a starred fortress restores them. */
  function pickGroup(group) {
    const { stars, ...rest } = target;
    target = group === 'CORE' ? { ...rest, group } : { ...rest, group, stars: stars ?? 1 };
  }
</script>

<div class="fortress">
  <Select label="Fortress" options={groupOptions} value={target.group} onchange={pickGroup} />
  {#if target.group !== 'CORE'}
    <NumberField label="Stars" min={1} max={5} value={target.stars} onchange={(v) => patchInt('stars', v)} />
  {/if}
  <Checkbox
    label="Shield % (from the siege screen)"
    checked={target.shieldPercent != null}
    onchange={(on) => {
      const { shieldPercent, ...rest } = target;
      target = on ? { ...rest, shieldPercent: fortress?.shieldPercent ?? 0 } : rest;
    }}
  />
  {#if target.shieldPercent != null}
    <NumberField label="Boss shield" unit="%" min={0} max={MAX_SHIELD_PERCENT} value={target.shieldPercent} onchange={(v) => { if (Number.isFinite(v)) patch({ shieldPercent: v }); }} />
  {:else}
    <div class="two">
      <NumberField label="Alive defenders" min={0} value={target.aliveDefenders} onchange={(v) => patchInt('aliveDefenders', v)} />
      <NumberField label="Server" min={0} value={target.server ?? undefined} onchange={(v) => { if (Number.isFinite(v)) { const { maxClanSize, ...rest } = target; target = { ...rest, server: Math.round(v) }; } }} />
    </div>
    <span class="hint" data-testid="clan-cap">Clan cap {target.maxClanSize ?? clanCapForServer(target.server ?? null)}{target.maxClanSize != null ? ' (saved explicit cap)' : target.server == null ? ' (server not set: the default)' : ''}</span>
  {/if}
  <NumberField label="Defender kills" min={0} value={target.kills} onchange={(v) => patchInt('kills', v)} />
  {#if fortress}
    <span class="hint" data-testid="fortress-shield">
      Boss shield {Number(fortress.shieldPercent.toFixed(1))}%{target.shieldPercent == null ? ` (${target.aliveDefenders} alive of a ${fortress.clanCap} cap)` : ''}. Damage counted toward the shield is your raw damage x {fortress.total.toFixed(2)}.{note ? ` ${note}` : ''}
    </span>
  {/if}
</div>

<style>
  .fortress { display: grid; gap: var(--sp-3); min-width: 0; }
  /* a number field on its own line is as wide as a number, not the column */
  .fortress > :global(.field:has(.input.num)) { width: min(10rem, 100%); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); }
  .hint { margin: 0; color: var(--text-muted); font-size: var(--fs-12); }
</style>
