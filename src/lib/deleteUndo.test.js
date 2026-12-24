// @vitest-environment jsdom
import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { rosterStore } from './rosterStore.svelte.js';
import { notifications, runAction, resetNotifications } from './notify.svelte.js';
import { MAX_PRESETS } from './model/presets.js';
import { deletePresetWithUndo, deleteOpponentWithUndo, deleteAllOpponentsWithUndo } from './deleteUndo.js';

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetNotifications();
  const id = rosterStore.addCharacter('Undoer', 'WARRIOR');
  for (const c of [...rosterStore.roster.characters]) if (c.id !== id) rosterStore.deleteCharacter(c.id);
  resetNotifications();
});
afterEach(() => {
  resetNotifications();
  vi.useRealTimers();
});

const presets = () => rosterStore.current.presets;
const lastToast = () => notifications.toasts.at(-1);

it('deleting a preset shows an Undo toast that brings it back', () => {
  rosterStore.addPreset('Arena');
  const p = presets()[2];
  expect(deletePresetWithUndo(p)).toBe(true);
  expect(presets().map((x) => x.id)).not.toContain(p.id);
  expect(lastToast()).toMatchObject({ message: 'Deleted Arena', action: { label: 'Undo' } });
  runAction(lastToast().id);
  expect(presets()[2].id).toBe(p.id);
  expect(lastToast()).toMatchObject({ message: 'Restored Arena', kind: 'success' });
});

it('a refused delete (two-preset minimum) shows no toast', () => {
  expect(deletePresetWithUndo(presets()[0])).toBe(false);
  expect(notifications.toasts).toHaveLength(0);
});

it('Undo at the 8-preset cap warns instead of restoring', () => {
  rosterStore.addPreset('Arena');
  deletePresetWithUndo(presets()[2]);
  const undo = lastToast().id;
  while (presets().length < MAX_PRESETS) rosterStore.addPreset();
  runAction(undo);
  expect(presets()).toHaveLength(MAX_PRESETS);
  expect(presets().map((x) => x.name)).not.toContain('Arena');
  expect(lastToast()).toMatchObject({ kind: 'warn', message: `At most ${MAX_PRESETS} presets. Delete one to bring back Arena.` });
});

it('deleting an opponent shows an Undo toast; Undo restores it and reports its id', () => {
  const id = rosterStore.addOpponent('WARRIOR_TANK', 'Wall');
  const onRestored = vi.fn();
  expect(deleteOpponentWithUndo(rosterStore.current.opponents[0], onRestored)).toBe(true);
  expect(rosterStore.current.opponents).toHaveLength(0);
  expect(lastToast()).toMatchObject({ message: 'Deleted Wall', action: { label: 'Undo' } });
  runAction(lastToast().id);
  expect(rosterStore.current.opponents.map((o) => o.id)).toEqual([id]);
  expect(onRestored).toHaveBeenCalledWith(id);
});

it('two preset deletes: Undo on the first toast warns and leaves the second deleted and undoable', () => {
  rosterStore.addPreset('Arena');
  rosterStore.addPreset('Raid');
  const [a, b] = [presets()[2], presets()[3]];
  deletePresetWithUndo(a);
  const first = lastToast().id;
  deletePresetWithUndo(b);
  const second = lastToast().id;
  runAction(first);
  expect(presets().map((x) => x.id)).not.toContain(a.id);
  expect(presets().map((x) => x.id)).not.toContain(b.id);
  expect(lastToast()).toMatchObject({ kind: 'warn', message: 'Can no longer undo deleting Arena.' });
  runAction(second);
  expect(presets().map((x) => x.id)).toContain(b.id);
  expect(lastToast()).toMatchObject({ kind: 'success', message: 'Restored Raid' });
});

it('two opponent deletes: Undo on the first toast warns and does not restore the second', () => {
  rosterStore.addOpponent('WARRIOR_TANK', 'Wall');
  rosterStore.addOpponent('MYSTIC_MAGE', 'Mage');
  const onRestored = vi.fn();
  const [a, b] = rosterStore.current.opponents;
  deleteOpponentWithUndo(a, onRestored);
  const first = lastToast().id;
  deleteOpponentWithUndo(b, onRestored);
  runAction(first);
  expect(rosterStore.current.opponents).toHaveLength(0);
  expect(onRestored).not.toHaveBeenCalled();
  expect(lastToast()).toMatchObject({ kind: 'warn', message: 'Can no longer undo deleting Wall.' });
});

it('removing all opponents shows one Undo toast; Undo restores them, and a second Undo says it cannot', () => {
  expect(deleteAllOpponentsWithUndo()).toBe(0); // nothing to remove, no toast
  const ids = [rosterStore.addOpponent('WARRIOR_TANK', 'Wall'), rosterStore.addOpponent('MYSTIC_MAGE', 'Mage')];
  resetNotifications();
  const onRestored = vi.fn();
  expect(deleteAllOpponentsWithUndo(onRestored)).toBe(2);
  expect(rosterStore.current.opponents).toHaveLength(0);
  const toast = lastToast();
  expect(toast).toMatchObject({ message: 'Removed 2 opponents', action: { label: 'Undo' } });
  runAction(toast.id);
  expect(rosterStore.current.opponents.map((o) => o.id)).toEqual(ids);
  expect(onRestored).toHaveBeenCalledTimes(1);
  expect(lastToast().message).toBe('Restored 2 opponents');
});

it('a delete the store refused, because another tab saved first, shows no Deleted toast', () => {
  rosterStore.addPreset('Arena');
  rosterStore.addOpponent('WARRIOR_TANK', 'Wall');
  const [p, foe] = [presets()[2], rosterStore.current.opponents[0]];
  localStorage.setItem('eldaryn_optimiser_rev_v2', '999:other');
  expect(deletePresetWithUndo(p)).toBe(false);
  localStorage.setItem('eldaryn_optimiser_rev_v2', '1000:other');
  expect(deleteOpponentWithUndo(foe)).toBe(false);
  localStorage.setItem('eldaryn_optimiser_rev_v2', '1001:other');
  expect(deleteAllOpponentsWithUndo()).toBe(0);
  expect(notifications.toasts.map((t) => t.message).filter((m) => /^(Deleted|Removed)/.test(m))).toEqual([]);
  expect(presets().map((x) => x.name)).toContain('Arena');
});
