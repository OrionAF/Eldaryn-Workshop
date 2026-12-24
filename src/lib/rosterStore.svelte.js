/**
 * rosterStore.svelte.js - the single reactive store (Svelte 5 runes), as a FACADE over the
 * per-domain store files in ./store/ (rebuild-plan §2.1 L6, §7.3 M1).
 *
 * The `$state` roster lives here and nowhere else; each store file is a plain-JS factory
 * `createXStore(ctx)` returning its mutators, and this file spreads them all into one object
 * (mergeStores throws on a duplicate mutator name). Every mutator ends with an explicit
 * persist() rather than a background $effect, so save timing is deterministic around character
 * switches and downloads. Persisted shape and normalisation: ./model/index.js.
 */
import { KEY, loadRoster, saveRoster, syncRevision, loadProblem, downloadUnreadableData } from './storage.js';
import { emptyRoster, getCurrent } from './model/index.js';
import { notify } from './notify.svelte.js';
import { createContext, mergeStores } from './store/context.js';
import { createCharactersStore } from './store/characters.js';
import { createPresetsStore } from './store/presets.js';
import { createSheetsStore } from './store/sheets.js';
import { createGearStore } from './store/gear.js';
import { createStonesStore } from './store/stones.js';
import { createTalentsStore } from './store/talents.js';
import { createPetsStore } from './store/pets.js';
import { createMountsStore } from './store/mounts.js';
import { createSigilsStore } from './store/sigils.js';
import { createRelicsStore } from './store/relics.js';
import { createAwakeningStore } from './store/awakening.js';
import { createTranscendenceStore } from './store/transcendence.js';
import { createCharacterExtrasStore } from './store/character-extras.js';
import { createDropStore } from './store/drop.js';
import { createPvpStore } from './store/pvp.js';
import { createOblivionStore } from './store/oblivion.js';
import { createRunsStore } from './store/runs.js';
import { createCraftingStore } from './store/crafting.js';
import { createStoneSetsStore } from './store/stoneSets.js';
import { createApplyStore } from './store/apply.js';

export const STALE_MESSAGE = 'Another tab changed the data. This tab has been refreshed: make your last change again.';

/** Say that stored data could not be read, with the download on the toast (Settings > Data offers it too). */
function reportLoadProblem() {
  const problem = loadProblem();
  if (!problem) return;
  notify(
    problem.copied
      ? 'Your saved data could not be read. A copy is kept: download it here or in Settings.'
      : 'Your saved data could not be read or copied. Nothing is saved over it: download it here or in Settings.',
    { kind: 'error', action: { label: 'Download', run: downloadUnreadableData } },
  );
}

function createRosterStore() {
  let roster = $state(loadRoster());
  const current = $derived(getCurrent(roster));
  let saveState = $state({ ok: true, error: null, at: null, trimmed: 0, dropped: 0 });
  reportLoadProblem();

  // Another tab's data replaced this one's: the session undo snapshots no longer apply.
  let externalSeq = 0;
  const externalListeners = new Set();
  let store = null;
  function replaceFromOutside(next) {
    roster = next;
    externalSeq += 1;
    store.forgetDeletedCharacter();
    store.forgetDeletedPreset();
    store.forgetRemovedOpponents();
    for (const fn of externalListeners) fn();
  }
  /** Read what is stored, staying on this tab's character when it still exists. */
  function reload() {
    const keep = roster.currentId;
    const next = loadRoster();
    if (next.characters.some((c) => c.id === keep)) next.currentId = keep;
    replaceFromOutside(next);
    reportLoadProblem();
  }
  globalThis.window?.addEventListener('storage', (e) => {
    if (e.key !== KEY) return; // includes a null key (storage.clear())
    if (e.newValue !== null) return reload();
    syncRevision(); // Reset all data in another tab
    replaceFromOutside(emptyRoster());
  });

  const ctx = createContext({
    getRoster: () => roster,
    setRoster: (r) => {
      roster = r;
    },
    persist: () => {
      const res = saveRoster(roster);
      if (res.stale) {
        reload();
        notify(STALE_MESSAGE, { kind: 'warn' });
        return;
      }
      saveState = { ok: res.ok, error: res.error, at: res.ok ? new Date().toISOString() : saveState.at, trimmed: res.trimmed, dropped: res.dropped };
    },
  });

  store = mergeStores(
    {
      /** Outcome of the last save: {ok, error, at (last good save), trimmed/dropped run history}. */
      get saveState() {
        return saveState;
      },
      get roster() {
        return roster;
      },
      get current() {
        return current;
      },
      /** Counts the times the roster was replaced by what another tab stored. */
      get externalSeq() {
        return externalSeq;
      },
      /** @returns {() => void} unsubscribe */
      onExternalChange(fn) {
        externalListeners.add(fn);
        return () => externalListeners.delete(fn);
      },
    },
    createCharactersStore(ctx),
    createPresetsStore(ctx),
    createSheetsStore(ctx),
    createGearStore(ctx),
    createStonesStore(ctx),
    createTalentsStore(ctx),
    createPetsStore(ctx),
    createMountsStore(ctx),
    createSigilsStore(ctx),
    createRelicsStore(ctx),
    createAwakeningStore(ctx),
    createTranscendenceStore(ctx),
    createCharacterExtrasStore(ctx),
    createDropStore(ctx),
    createPvpStore(ctx),
    createOblivionStore(ctx),
    createRunsStore(ctx),
    createCraftingStore(ctx),
    createStoneSetsStore(ctx),
    createApplyStore(ctx),
  );
  return store;
}

export const rosterStore = createRosterStore();
