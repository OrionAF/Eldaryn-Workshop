<script>
  /**
   * SetupPanel.svelte - what the planner needs to know: skill, where materials come from, the Forge skills and what
   * is already in the stash. Everything here edits the crafting record (professionState), so it is the character's.
   */
  import { tick } from 'svelte';
  import Panel from '../ui/Panel.svelte';
  import Select from '../ui/Select.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import Button from '../ui/Button.svelte';
  import ConfirmButton from '../ConfirmButton.svelte';
  import { CRAFT_PATHS, FORGE_SKILLS, MATERIALS, PROGRESS_BANDS, RAIDS, RAID_DAILY_STEPS, SKILL_CAP, craftItem, itemName, normalChapters, recipesOf } from '../../lib/game/crafting.js';
  import { xpForSkill } from '../../lib/engine/crafting/xp.js';
  import { MAX_RAID_STEPS } from '../../lib/model/crafting.js';
  import { formatFlat } from '../../lib/format.js';

  let { s } = $props();

  const bandOptions = [{ value: '', label: 'Not running Progress' }, ...PROGRESS_BANDS.map((b) => ({ value: b.id, label: normalChapters(b) ? `Chapters ${normalChapters(b)}` : 'Hard chapters' }))];
  const raidOptions = [{ value: '', label: 'No raids' }, ...RAIDS.map((r) => ({ value: r.id, label: r.name }))];
  // in the order the game lists them; the unit each effect is in
  const EFFECT = { hearth: (v) => `${v} ${v === 1 ? 'hearth' : 'hearths'}`, bellows: (v) => `${v}% less time`, masterTouch: (v) => `${v}% upgrade chance`, smelting: (v) => `${v}% extra part`, longWatch: (v) => `${v} h window`, tradeLicense: (v) => `${v}% fee` };
  const levelOptions = (k) => k.effects.map((e, i) => ({ value: i + 1, label: `Level ${i + 1}: ${EFFECT[k.id](e)}` }));

  const parts = $derived([...new Set(recipesOf(s.path.profession, s.path.specialization).map((r) => r.output.defId))].filter((id) => craftItem(id).kind === 'part'));
  const held = $derived(Object.entries(s.me.stash).filter(([, n]) => n > 0).length);
  const guest = $derived(s.guestDraft && CRAFT_PATHS.find((p) => p.profession === s.guestDraft.profession && p.specialization === s.guestDraft.specialization));
  let fields = $state();
  // the button that did it is gone: go on to the skill it set
  const thenSkill = (act) => async () => { act(); await tick(); fields?.querySelector('input')?.focus(); };
  const raiseable = $derived(s.start.skill < SKILL_CAP);
</script>

<Panel title="Your setup" scope={s.hasCharacter ? 'character' : null}>
  {#if !s.mine}
    <div class="other" data-testid="other-path">
      <p>
        {s.hasCharacter ? 'This character is' : 'You are'} set as {s.myPath.name}, skill {s.me.skill}. This guide starts from skill 1, because changing profession or specialization in the game resets it.
      </p>
      <ConfirmButton label="Switch to {s.path.name}" confirmLabel="Set to {s.path.name}, skill 1" variant="secondary" onConfirm={thenSkill(s.takeUpPath)} />
    </div>
  {/if}
  {#if guest}
    <div class="other" data-testid="guest-draft">
      <p>Before this character existed you entered {guest.name}, skill {s.guestDraft.skill}, on this device.</p>
      <Button onclick={thenSkill(s.useGuestDraft)}>Use it for this character</Button>
    </div>
  {/if}
  <div class="fields" bind:this={fields}>
    {#if s.mine}
      <NumberField label="Your skill" flat min={1} max={SKILL_CAP} value={s.me.skill} onchange={(v) => v !== null && s.setSkill(v)} />
      {#if raiseable}
        <NumberField label="XP into it (of {xpForSkill(s.me.skill)})" flat min={0} max={xpForSkill(s.me.skill) - 1} value={s.start.xp} onchange={(v) => s.setXp(v ?? 0)} />
      {/if}
    {/if}
    <NumberField label="Plan up to skill" flat min={2} max={SKILL_CAP} value={s.setup.target} onchange={(v) => v !== null && s.saveSetup({ target: v })} />
    <Select label="Highest chapter" options={bandOptions} value={s.me.band ?? ''} onchange={(v) => s.edit({ band: v || null })} />
    <Select label="Raid you farm" options={raidOptions} value={s.me.raid ?? ''} onchange={(v) => s.edit({ raid: v || null })} />
    {#if s.me.raid}
      <NumberField label="Raid steps a day" flat min={0} max={MAX_RAID_STEPS} value={s.me.raidSteps} onchange={(v) => v !== null && s.edit({ raidSteps: v })} />
    {/if}
  </div>
  <div class="under">
    {#if s.me.raid}
      <Checkbox checked={s.me.villageCamp} label="Camped at a village: 10% more raid Gold" onchange={(v) => s.edit({ villageCamp: v })} />
    {/if}
    <p class="note">Materials drop from Progress and from your first <span class="num">{RAID_DAILY_STEPS}</span> raid steps a day. Progress is counted as running all day, so collect before its window is full.</p>
  </div>

  <details>
    <summary>Forge skills</summary>
    <div class="fields wide">
      {#each FORGE_SKILLS as k (k.id)}
        <Select label={k.name} options={levelOptions(k)} value={s.me.forge[k.id]} onchange={(v) => s.edit({ forge: { [k.id]: Number(v) } })} />
      {/each}
    </div>
    <p class="note">Extra Hearth, Bellows and Efficient Smelting change the plan. Master's Touch and Trade License change the calculator. Long Watch only gives you longer between collections.</p>
  </details>

  <details>
    <summary>Your stash{#if held}<span class="sum">{formatFlat(held)} {held === 1 ? 'kind' : 'kinds'} entered</span>{/if}</summary>
    <p class="note">What you enter here is used first. Leave it empty to plan from nothing.</p>
    <div class="fields">
      {#each [...MATERIALS.map((m) => m.id), ...parts] as id (id)}
        <NumberField label={itemName(id)} flat nullable min={0} max={1000000} value={s.me.stash[id] ?? null} placeholder={0} onchange={(v) => s.setStash(id, v)} />
      {/each}
      <NumberField label="Gold" flat nullable min={0} value={s.me.stash.gold ?? null} placeholder={0} onchange={(v) => s.setStash('gold', v)} />
    </div>
    {#if held}<div class="empty"><ConfirmButton label="Empty the stash here" confirmLabel="Clear {held} {held === 1 ? 'entry' : 'entries'}" variant="ghost" onConfirm={() => s.edit({ stash: {} })} /></div>{/if}
  </details>
</Panel>

<style>
  .other { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-3); background: var(--surface-3); border-radius: var(--r-2); }
  .other p { margin: 0; flex: 1 1 20rem; max-width: 72ch; font-size: var(--fs-13); color: var(--text-soft); }
  .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr)); gap: var(--sp-3) var(--sp-4); }
  .fields.wide { grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr)); }
  .under { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-6); }
  .under .note { flex: 1 1 24rem; margin: 0; }
  .empty { margin-top: var(--sp-3); }
  .note { margin: var(--sp-3) 0 0; max-width: 75ch; font-size: var(--fs-13); color: var(--text-muted); }
  details { margin-top: calc(-1 * var(--sp-2)); border-top: 1px solid var(--line-hairline); }
  details[open] { padding-bottom: var(--sp-2); }
  details > .fields { margin-top: var(--sp-3); }
  summary { display: flex; align-items: baseline; gap: var(--sp-2); padding-top: var(--sp-3); cursor: pointer; font-weight: var(--fw-medium); color: var(--text-soft); }
  summary:hover { color: var(--text-ink); }
  summary::before { content: '▸'; color: var(--text-muted); }
  details[open] > summary::before { content: '▾'; }
  .sum { font-weight: var(--fw-regular); font-size: var(--fs-12); color: var(--text-muted); }
  @media (pointer: coarse), (max-width: 700px) { summary { min-height: var(--hit); align-items: center; padding-top: 0; } }
</style>
