<script>
  /**
   * StoneSetEditor.svelte - one stone set being edited (StoneSets.svelte): its name, the stones in it, copy and
   * delete. It stands beside the stone grid, where a click on a tile puts that stone in the set or takes it out.
   *
   * Props: character, set (of character.stoneSets.sets), onedit(id | null).
   */
  import { rosterStore } from '../../lib/rosterStore.svelte.js';
  import { STONE_SET_MAX, STONE_SET_SIZE, usableStones } from '../../lib/model/stoneSets.js';
  import { stoneBlock } from '../../lib/build/statText.js';
  import Button from '../ui/Button.svelte';
  import ConfirmButton from '../ConfirmButton.svelte';

  let { character, set, onedit } = $props();
  const uid = $props.id();

  const stones = $derived(usableStones(character, set));
  const usable = $derived(new Set(stones.map((s) => s.id)));
  const lost = $derived(set.stoneIds.filter((id) => !usable.has(id)));
  const full = $derived(character.stoneSets.sets.length >= STONE_SET_MAX);
  const dropLost = () => lost.forEach((id) => rosterStore.toggleStoneInSet(set.id, id));
  function copy() {
    const id = rosterStore.addStoneSet(`${set.name} copy`, set.stoneIds);
    if (id) onedit?.(id);
  }
  function remove() {
    rosterStore.removeStoneSet(set.id);
    onedit?.(null);
  }
</script>

<div class="editor" data-testid="stone-set-editor">
  <div class="name">
    <label for="{uid}-name">Set name</label>
    <input id="{uid}-name" type="text" maxlength={40} value={set.name} onchange={(e) => { rosterStore.renameStoneSet(set.id, e.currentTarget.value); e.currentTarget.value = set.name; }} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
  </div>
  <p class="note" role="status">
    <b><span class="num">{stones.length}</span> of <span class="num">{STONE_SET_SIZE}</span> stones.</b>
    {stones.length < STONE_SET_SIZE ? 'Click a stone to add it. Sockets the set does not fill keep the stone they have.' : 'The set is full: take a stone out to add another.'}
  </p>
  {#if lost.length}
    <p class="note warn"><span class="num">{lost.length}</span> {lost.length === 1 ? 'stone is' : 'stones are'} inactive or no longer yours. <Button variant="ghost" size="small" onclick={dropLost}>Remove from set</Button></p>
  {/if}
  {#if stones.length}
    <ul>
      {#each stones as stone (stone.id)}
        {@const b = stoneBlock(stone)}
        <li>
          <span class="stone"><span class="head">{b.head}</span>{#each b.lines as line (line)}<span class="num">{line}</span>{/each}</span>
          <button type="button" class="out" aria-label="Take {b.head} out of {set.name}" onclick={() => rosterStore.toggleStoneInSet(set.id, stone.id)}>×</button>
        </li>
      {/each}
    </ul>
  {/if}
  <div class="acts">
    <Button size="small" onclick={() => onedit?.(null)}>Done</Button>
    <Button variant="ghost" size="small" disabled={full} reason={`At most ${STONE_SET_MAX} stone sets`} onclick={copy}>Copy</Button>
    <ConfirmButton size="small" label="Delete" prompt={`Delete ${set.name}? Your stones stay.`} onConfirm={remove} />
  </div>
</div>

<style>
  .editor { display: grid; gap: var(--sp-3); }
  .name { display: grid; gap: var(--sp-1); font-size: var(--fs-13); color: var(--text-soft); }
  .name input { height: var(--control-h); padding: 0 var(--sp-3); min-width: 0; background: var(--surface-1); border: 1px solid var(--line-control); border-radius: var(--r-1); color: var(--text-ink); font: inherit; font-size: var(--fs-14); }
  .note { margin: 0; font-size: var(--fs-13); color: var(--text-muted); }
  .note b { font-weight: var(--fw-medium); color: var(--text-ink); }
  .warn { color: var(--status-warn); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--sp-1); }
  li { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); padding: var(--sp-2) var(--sp-3); border-radius: var(--r-2); background: var(--surface-3); }
  .stone { display: grid; min-width: 0; font-size: var(--fs-12); color: var(--text-soft); }
  .head { color: var(--text-ink); }
  .out { flex: none; width: var(--control-h); height: var(--control-h); border: 0; border-radius: var(--r-1); background: transparent; color: var(--text-muted); font-size: var(--fs-16); cursor: pointer; }
  .out:hover { background: var(--surface-4); color: var(--text-ink); }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
</style>
