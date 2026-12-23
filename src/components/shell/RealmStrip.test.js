import { it, expect, beforeEach, afterEach } from 'vitest';
import { flushSync, tick } from 'svelte';
import { setup, click } from '../ui/testkit.js';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import RealmStrip from './RealmStrip.svelte';
import TopBar from './TopBar.svelte';

let ui;
beforeEach(() => {
  localStorage.clear();
  rosterStore.setOblivionUnlocked(true);
  rosterStore.setActiveRealm('base');
});
afterEach(() => {
  ui?.done();
  rosterStore.setOblivionUnlocked(false);
});

it('shows only in the Oblivion realm, says which gear is in use, and goes back to the base realm', async () => {
  ui = setup(RealmStrip, {});
  expect(ui.q('[data-testid="realm-strip"]')).toBeNull();
  rosterStore.setActiveRealm('oblivion');
  flushSync();
  const strip = ui.q('[data-testid="realm-strip"]');
  expect(strip.textContent).toMatch(/You are in the Oblivion realm\..*Duel.*use your Oblivion gear/);
  click(strip.querySelector('button'));
  await tick();
  flushSync();
  expect(rosterStore.current.oblivion.activeRealm).toBe('base');
  expect(ui.q('[data-testid="realm-strip"]')).toBeNull();
});

it('the top bar and the realm control are marked while in the Oblivion realm', () => {
  ui = setup(TopBar, {});
  expect(ui.q('.topbar').classList.contains('rift')).toBe(false);
  rosterStore.setActiveRealm('oblivion');
  flushSync();
  expect(ui.q('.topbar').classList.contains('rift')).toBe(true);
  expect(ui.q('#context-realm').classList.contains('rift')).toBe(true);
});
