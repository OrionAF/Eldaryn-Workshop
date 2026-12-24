<script>
  /**
   * StoneSets.svelte - the named stone sets of a character (model/stoneSets.js), on the Enchant stones tab of the
   * base realm. A row says whether the set's stones are in the gear set shown and how many differ, and puts them
   * there. Below: the stones the Arena defence preset should defend with (DefenceReminder warns when they are out).
   * Picking a set's stones happens in the stone grid of the page (StoneSetEditor beside it).
   *
   * Props: character, setKey ('set1' | 'set2') + setLabel (the gear set the buttons act on), editingId,
   * onedit(id | null), onput(set) (socket it in the app).
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { STONE_SET_MAX, STONE_SET_SIZE, stoneSetFit, gearKeyOf } from '../../lib/model/stoneSets.js';
  import Panel from '../ui/Panel.svelte';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';

  let { character, setKey, setLabel, editingId = null, onedit, onput } = $props();

  const sets = $derived(character.stoneSets.sets);
  const defence = $derived(character.stoneSets.defence);
  const rows = $derived(sets.map((set) => ({ set, fit: stoneSetFit(character, set, setKey) })));
  const full = $derived(sets.length >= STONE_SET_MAX);
  const FULL_REASON = `At most ${STONE_SET_MAX} stone sets`;
  const socketed = $derived(Object.values(character.equipment[setKey].enchantSlots).filter(Boolean));

  const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  function status({ fit }) {
    if (!fit.stones.length) return 'No stones picked yet';
    if (fit.worn) return `In ${setLabel}`;
    return `${plural(fit.changed.length, 'stone')} to swap`;
  }
  function add(stoneIds) {
    const id = rosterStore.addStoneSet('', stoneIds);
    if (id) onedit?.(id);
  }

  /** The preset that most likely defends: one named for it, else the active one. The user can change it. */
  const guess = () => (character.presets.find((p) => /defen/i.test(p.name)) ?? character.presets.find((p) => p.id === character.activePresetId) ?? character.presets[0]).id;
  const pickSet = (setId) => rosterStore.setStoneDefence(setId ? { setId, presetId: defence?.presetId ?? guess() } : null);
  const pickPreset = (presetId) => rosterStore.setStoneDefence({ ...defence, presetId });
  const gearLabel = (p) => (gearKeyOf(p) === 'set2' ? 'Set 2' : 'Set 1');
</script>

<Panel title="Stone sets">
  {#if rows.length}
    <ul class="sets" data-testid="stone-sets">
      {#each rows as row (row.set.id)}
        {@const { set, fit } = row}
        <li class:editing={editingId === set.id}>
          <span class="who">
            <strong>{set.name}</strong>
            {#if defence?.setId === set.id}<span class="tag">Arena defence</span>{/if}
            <span class="count">
              <span class="num">{fit.stones.length}</span> of <span class="num">{STONE_SET_SIZE}</span> stones{#if fit.missing}, <span class="warn"><span class="num">{fit.missing}</span> no longer usable</span>{/if}
            </span>
          </span>
          <span class="state" class:in={fit.worn}>{status(row)}</span>
          <span class="acts">
            <Button size="small" disabled={fit.worn || !fit.stones.length} reason={fit.worn ? `Already in ${setLabel}` : 'Pick its stones first'} onclick={() => onput?.(set)}>Put in {setLabel}</Button>
            <Button variant="ghost" size="small" aria-pressed={editingId === set.id} onclick={() => onedit?.(editingId === set.id ? null : set.id)}>{editingId === set.id ? 'Done' : 'Edit'}</Button>
          </span>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="note">Save the stones you use for each kind of fight, then swap a whole set in at once. In the game stones belong to a gear set, so every preset on {setLabel} shares them.</p>
  {/if}
  <div class="add">
    <Button variant={rows.length ? 'ghost' : 'secondary'} size="small" disabled={full || !socketed.length} reason={full ? FULL_REASON : `${setLabel} has no stones`} onclick={() => add(socketed)}>Save {setLabel}'s stones as a set</Button>
    <Button variant="ghost" size="small" disabled={full} reason={FULL_REASON} onclick={() => add([])}>New empty set</Button>
  </div>
  {#if rows.length}
    <div class="defence" data-testid="stone-defence">
      <Select label="Stones for Arena defence" options={[{ value: '', label: 'Not chosen' }, ...sets.map((s) => ({ value: s.id, label: s.name }))]} value={defence?.setId ?? ''} onchange={pickSet} />
      {#if defence}
        <Select label="Defence preset" options={character.presets.map((p) => ({ value: p.id, label: `${p.name} (${gearLabel(p)})` }))} value={defence.presetId} onchange={pickPreset} />
      {/if}
      <p class="note">Your Arena defence fights with the stones that are in its gear set at that moment. Choose a set and this page tells you when its stones are out.</p>
    </div>
  {/if}
</Panel>

<style>
  .sets { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--sp-1); }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: var(--sp-2) var(--sp-4); padding: var(--sp-2) var(--sp-3); border-radius: var(--r-2); background: var(--surface-3); }
  li.editing { box-shadow: inset 0 0 0 2px var(--accent-500); }
  .who { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-1) var(--sp-3); min-width: 0; }
  strong { font-weight: var(--fw-medium); color: var(--text-ink); overflow-wrap: anywhere; }
  .count, .state { font-size: var(--fs-13); color: var(--text-muted); }
  .state.in { color: var(--text-ink); }
  .warn { color: var(--status-warn); }
  .tag { padding: 0 var(--sp-2); border-radius: var(--r-pill); background: var(--surface-4); color: var(--text-soft); font-size: var(--fs-12); }
  .acts, .add { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  .defence { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--sp-3); padding-top: var(--sp-3); border-top: 1px solid var(--line-hairline); }
  .note { margin: 0; max-width: 65ch; font-size: var(--fs-13); color: var(--text-muted); }
  .defence .note { flex: 1 1 20rem; }
  @media (max-width: 700px) {
    li { grid-template-columns: minmax(0, 1fr) auto; }
    .acts { grid-column: 1 / -1; }
  }
</style>
