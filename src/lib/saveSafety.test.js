// @vitest-environment jsdom
// Saved data that must not be lost: two tabs, an unreadable value, an undo over later work, a re-imported profile.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import profile from './__fixtures__/real/profile-warrior-l72.json';
import { rosterStore, STALE_MESSAGE } from './rosterStore.svelte.js';
import { importFlow, loadImportText, confirmImport, setImportMode, undoLastUpdate, resetImportFlow } from './importFlow.svelte.js';
import { KEY, REV_KEY, UNREADABLE_KEY, loadRoster, saveRoster, loadProblem, unreadableData, exportRoster, importRoster, clearAllData } from './storage.js';
import { importedCharacterName } from './model/gameProfile.js';
import { notifications, resetNotifications } from './notify.svelte.js';

const text = (v) => JSON.stringify(v);
const stored = () => JSON.parse(localStorage.getItem(KEY));
const names = () => rosterStore.roster.characters.map((c) => c.name);

/** Write what another tab would: the edited roster and a newer revision; `event` also delivers it. */
function otherTab(edit, { event = false } = {}) {
  const r = stored();
  edit(r);
  localStorage.setItem(REV_KEY, '999:other');
  localStorage.setItem(KEY, text(r));
  if (event) window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: text(r) }));
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  resetImportFlow();
  resetNotifications();
  rosterStore.roster.characters.splice(0);
  rosterStore.addCharacter('Aria', 'WARRIOR');
});

describe('SAVE-1: two tabs', () => {
  it("loads the other tab's data, stays on this tab's character and drops the undo slots", () => {
    const aria = rosterStore.current.id;
    const bo = rosterStore.addCharacter('Bo');
    rosterStore.addCharacter('Cy');
    rosterStore.deleteCharacter(bo);
    rosterStore.selectCharacter(aria);
    otherTab((r) => {
      r.characters.push({ ...r.characters[0], id: 'new', name: 'Dee' });
      r.currentId = 'new';
    }, { event: true });
    expect(names()).toEqual(['Aria', 'Cy', 'Dee']);
    expect(rosterStore.current.id).toBe(aria);
    expect(rosterStore.restoreDeletedCharacter(bo)).toBeNull();
  });

  it('shows the empty roster after Reset all elsewhere, and ignores a cleared storage event', () => {
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(names()).toEqual(['Aria']);
    clearAllData();
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: null }));
    expect(names()).toEqual([]);
    rosterStore.addCharacter('Fresh');
    expect(stored().characters.map((c) => c.name)).toEqual(['Fresh']);
  });

  it('does not write over a save it never saw: it reloads and says so', () => {
    otherTab((r) => r.characters.push({ ...r.characters[0], id: 'new', name: 'Dee' }));
    rosterStore.renameCharacter(rosterStore.current.id, 'Stale edit');
    expect(stored().characters.map((c) => c.name)).toEqual(['Aria', 'Dee']);
    expect(names()).toEqual(['Aria', 'Dee']);
    expect(notifications.toasts.map((t) => t.message)).toContain(STALE_MESSAGE);
    rosterStore.renameCharacter(rosterStore.current.id, 'Again'); // the next one saves
    expect(stored().characters[0].name).toBe('Again');
  });

  it('counts a missing revision as unchanged', () => {
    localStorage.removeItem(REV_KEY);
    rosterStore.renameCharacter(rosterStore.current.id, 'Old save');
    expect(stored().characters[0].name).toBe('Old save');
    expect(localStorage.getItem(REV_KEY)).not.toBeNull();
  });
});

describe('SAVE-3: an unreadable value', () => {
  it('is copied aside before the first save', () => {
    localStorage.setItem(KEY, '{"characters":[');
    expect(loadRoster().characters).toEqual([]);
    expect(localStorage.getItem(UNREADABLE_KEY)).toBe('{"characters":[');
    expect(saveRoster({ schemaVersion: 2, characters: [], currentId: null }).ok).toBe(true);
    expect(unreadableData()).toBe('{"characters":[');
  });

  it('is never saved over when the copy cannot be written', () => {
    localStorage.setItem(KEY, 'broken');
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) {
      if (k.startsWith(UNREADABLE_KEY)) throw new Error('quota');
      return set.call(this, k, v);
    });
    loadRoster();
    expect(loadProblem().copied).toBe(false);
    const res = saveRoster({ schemaVersion: 2, characters: [], currentId: null });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/not saved over/);
    expect(localStorage.getItem(KEY)).toBe('broken');
    expect(unreadableData()).toBe('broken');
  });

  it('is reported at start with a download', async () => {
    localStorage.setItem(KEY, 'broken');
    vi.resetModules();
    await import('./rosterStore.svelte.js');
    const fresh = await import('./notify.svelte.js');
    const toast = fresh.notifications.toasts.find((t) => /could not be read/.test(t.message));
    expect(toast?.action?.label).toBe('Download');
  });
});

describe('SAVE-4: a profile imported again', () => {
  it("matches the character made from it, not a hand-made one with the same name", () => {
    const player = profile.player.name;
    rosterStore.renameCharacter(rosterStore.current.id, player);
    loadImportText(text(profile));
    setImportMode('create');
    confirmImport();
    const imported = rosterStore.roster.characters[1];
    expect(imported.name).toBe(`${player} (imported)`);
    const back = importRoster(exportRoster(rosterStore.roster));
    expect(back.characters[1].importedName).toBe(player);
    loadImportText(text(profile));
    expect(importFlow.plan.match.id).toBe(imported.id);
  });

  it('numbers the suffix until the name is free', () => {
    expect(importedCharacterName('Bob', ['bob', 'Bob (imported)'])).toBe('Bob (imported 2)');
    expect(importedCharacterName('Bob', ['Bob', 'Bob (imported)', 'Bob (imported 2)'])).toBe('Bob (imported 3)');
  });
});

describe('SAVE-2: undoing an update', () => {
  function update() {
    rosterStore.renameCharacter(rosterStore.current.id, profile.player.name);
    loadImportText(text(profile));
    confirmImport();
  }

  it('asks first when the character changed since, naming the loss', () => {
    update();
    rosterStore.addPreset('Later');
    const presets = rosterStore.current.presets.length;
    expect(undoLastUpdate()).toBe(false);
    expect(rosterStore.current.presets).toHaveLength(presets);
    expect(importFlow.undoConfirm.loss).toBe('1 preset, every other change');
    expect(undoLastUpdate({ confirmed: true })).toBe(true);
    expect(rosterStore.current.presets.some((p) => p.name === 'Later')).toBe(false);
    expect(importFlow.undoConfirm).toBeNull();
  });

  it('is gone after a backup is restored', () => {
    update();
    loadImportText(exportRoster(rosterStore.roster));
    vi.spyOn(rosterStore, 'exportDownload').mockImplementation(() => {});
    confirmImport();
    expect(importFlow.undo).toBeNull();
  });

  it("is gone once another tab's data is in place", () => {
    update();
    otherTab(() => {}, { event: true });
    expect(importFlow.undo).toBeNull();
  });
});
