import { it, expect } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import CharacterSwitcher from './CharacterSwitcher.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import NotificationStack from './NotificationStack.svelte';
import { notifications, resetNotifications } from '../../lib/notify.svelte.js';

it('the "No class" warning in the hidden edit dialog clears once the character has a class', () => {
  localStorage.clear();
  const id = rosterStore.addCharacter('Aria', 'WARRIOR');
  rosterStore.setCharacterClass(id, null);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const app = mount(CharacterSwitcher, { target });
  flushSync();
  target.querySelector('button.current').click();
  flushSync();
  const edit = [...document.querySelectorAll('button, li, [role^="menuitem"]')].find((b) => b.textContent.trim() === 'Edit character');
  edit.click();
  flushSync();
  expect(document.body.textContent).toContain('Most pages need a class');
  // The class is chosen elsewhere (Overview); the dialog stays mounted and hidden.
  rosterStore.setCharacterClass(id, 'WARRIOR');
  flushSync();
  expect(document.body.textContent).not.toContain('Most pages need a class');
  unmount(app);
  target.remove();
});

it('deleting a character raises a toast whose Undo brings it back and re-selects it', () => {
  localStorage.clear();
  resetNotifications();
  rosterStore.addCharacter('Keeper', 'WARRIOR');
  const id = rosterStore.addCharacter('Brin', 'MYSTIC');
  const index = rosterStore.roster.characters.findIndex((c) => c.id === id);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const app = mount(CharacterSwitcher, { target });
  const stack = mount(NotificationStack, { target });
  flushSync();
  const byText = (t) => [...document.querySelectorAll('button, li, [role^="menuitem"]')].find((b) => b.textContent.trim() === t);
  target.querySelector('button.current').click();
  flushSync();
  byText('Edit character').click();
  flushSync();
  byText('Delete character').click();
  flushSync();
  byText('Confirm delete').click();
  flushSync();
  expect(rosterStore.roster.characters.some((c) => c.id === id)).toBe(false);
  const toast = [...target.querySelectorAll('.toast')].find((t) => t.textContent.includes('Deleted Brin'));
  expect(toast).toBeTruthy();
  const undo = [...toast.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Undo');
  expect(undo).toBeTruthy();
  undo.click();
  flushSync();
  expect(rosterStore.roster.characters.findIndex((c) => c.id === id)).toBe(index);
  expect(rosterStore.current.id).toBe(id);
  expect(target.textContent).toContain('Restored Brin');
  expect(target.textContent).not.toContain('Deleted Brin');
  // The Activity log keeps both messages as plain text.
  expect(notifications.log.map((e) => e.message)).toEqual(['Deleted Brin', 'Restored Brin']);
  unmount(stack);
  unmount(app);
  target.remove();
  resetNotifications();
});
it('the menu duplicates the current character, selects the copy and says so', () => {
  localStorage.clear();
  resetNotifications();
  const id = rosterStore.addCharacter('Orig', 'WARRIOR');
  const target = document.createElement('div');
  document.body.appendChild(target);
  const app = mount(CharacterSwitcher, { target });
  const stack = mount(NotificationStack, { target });
  flushSync();
  target.querySelector('button.current').click();
  flushSync();
  const dup = [...document.querySelectorAll('button, li, [role^="menuitem"]')].find((b) => b.textContent.trim() === 'Duplicate character');
  expect(dup).toBeTruthy();
  dup.click();
  flushSync();
  expect(rosterStore.current.name).toBe('Orig copy');
  expect(rosterStore.current.id).not.toBe(id);
  expect(target.textContent).toContain('Created Orig copy');
  unmount(stack);
  unmount(app);
  target.remove();
});

it('two character deletes: Undo on the first toast does not bring back the second and says why', () => {
  localStorage.clear();
  resetNotifications();
  rosterStore.addCharacter('Keeper', 'WARRIOR');
  const a = rosterStore.addCharacter('Ash', 'MYSTIC');
  const target = document.createElement('div');
  document.body.appendChild(target);
  const app = mount(CharacterSwitcher, { target });
  const stack = mount(NotificationStack, { target });
  flushSync();
  const byText = (t) => [...document.querySelectorAll('button, li, [role^="menuitem"]')].find((b) => b.textContent.trim() === t);
  const deleteCurrent = () => {
    target.querySelector('button.current').click();
    flushSync();
    byText('Edit character').click();
    flushSync();
    byText('Delete character').click();
    flushSync();
    byText('Confirm delete').click();
    flushSync();
  };
  deleteCurrent(); // Ash
  const b = rosterStore.addCharacter('Bryn', 'MYSTIC');
  flushSync();
  deleteCurrent(); // Bryn
  const toastFor = (name) => [...target.querySelectorAll('.toast')].find((t) => t.textContent.includes(`Deleted ${name}`));
  const undoIn = (toast) => [...toast.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Undo');
  undoIn(toastFor('Ash')).click();
  flushSync();
  const has = (id) => rosterStore.roster.characters.some((c) => c.id === id);
  expect(has(a)).toBe(false);
  expect(has(b)).toBe(false);
  expect(target.textContent).toContain('Can no longer undo deleting Ash.');
  undoIn(toastFor('Bryn')).click();
  flushSync();
  expect(has(b)).toBe(true);
  expect(target.textContent).toContain('Restored Bryn');
  unmount(stack);
  unmount(app);
  target.remove();
  resetNotifications();
});

it('shows the Oblivion Level in the Oblivion realm and the base level otherwise', () => {
  localStorage.clear();
  rosterStore.addCharacter('Rift', 'MYSTIC');
  rosterStore.setOblivionUnlocked(true);
  rosterStore.setOblivionLevel(2);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const app = mount(CharacterSwitcher, { target });
  flushSync();
  expect(target.querySelector('button.current').textContent).toContain('Level 100 Mystic');
  rosterStore.setActiveRealm('oblivion');
  flushSync();
  expect(target.querySelector('button.current').textContent).toContain('Oblivion level 2 Mystic');
  unmount(app);
  target.remove();
});
