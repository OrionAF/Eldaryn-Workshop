import { it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import TranscendenceScreen from './CharacterTranscendencePage.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { inspector } from '../../lib/inspector.svelte.js';
import InspectorOutlet from '../InspectorOutlet.svelte';
import { setup } from '../ui/testkit.js';

let target, app, statuses;

function render() {
  target = document.createElement('div');
  document.body.appendChild(target);
  statuses = [];
  app = mount(TranscendenceScreen, { target, props: { setStatus: (m) => statuses.push(m) } });
  flushSync();
}

beforeEach(() => {
  localStorage.clear();
  rosterStore.addCharacter('Tr', 'WARRIOR');
});
afterEach(() => {
  unmount(app);
  target.remove();
});

const node = (label) => target.querySelector(`button[aria-label*="${label}"]`);

it('renders the whole board and starts empty', () => {
  render();
  expect(target.querySelectorAll('button.tnode')).toHaveLength(279);
  expect(target.querySelectorAll('button.tnode.minor img.emblem')).toHaveLength(255);
  expect(target.querySelectorAll('button.tnode.notable img.emblem')).toHaveLength(14);
  expect(target.querySelector('button.tnode.socket img.emblem')).toBeNull();
  expect(target.querySelector('button.tnode.start img.emblem')).toBeNull();
  expect(target.querySelector('button.tnode.sigil img.emblem')).toBeNull();
});

it('the totals live in the inspector, not the page body', () => {
  render();
  const outlet = setup(InspectorOutlet);
  expect(target.textContent).not.toContain('Ichor in use');
  expect(outlet.target.textContent).toContain('Ichor in use');
  expect(outlet.target.textContent).toContain('only shown for information');
  expect(outlet.target.textContent).toContain('No nodes allocated');
  node('at 0,-1').click();
  flushSync();
  expect(outlet.target.querySelector('.bonus-list')).not.toBeNull();
  outlet.done();
});

it('clears the inspector when the page unmounts', () => {
  render();
  expect(inspector.current).not.toBeNull();
  unmount(app);
  expect(inspector.current).toBeNull();
  render(); // afterEach unmounts this one
});

it('click allocates a reachable node and toasts on an unreachable one', () => {
  render();
  node('at 0,-1').click();
  flushSync();
  expect(rosterStore.current.transcendence.presets[0].allocatedNodeIds).toEqual(['n_0,-1']);
  node('at 4,-7').click();
  flushSync();
  expect(statuses).toContain('Allocate an adjacent node first');
  node('at 0,-1').click();
  flushSync();
  expect(rosterStore.current.transcendence.presets[0].allocatedNodeIds).toEqual([]);
});

it('adds and switches presets', () => {
  render();
  [...target.querySelectorAll('button')].find((b) => b.textContent.includes("+ Board")).click();
  flushSync();
  expect(target.querySelectorAll('[role="tab"]')).toHaveLength(2);
  expect(rosterStore.current.transcendence.activePresetId).not.toBe('default');
});

it('Duplicate copies the board into a new active tab and is disabled at the cap', () => {
  render();
  node('at 0,-1').click();
  flushSync();
  const dup = () => [...target.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Duplicate');
  dup().click();
  flushSync();
  const t = rosterStore.current.transcendence;
  expect(target.querySelectorAll('[role="tab"]')).toHaveLength(2);
  expect(t.presets[1].allocatedNodeIds).toEqual(['n_0,-1']);
  expect(t.activePresetId).toBe(t.presets[1].id);
  dup().click();
  dup().click();
  flushSync();
  expect(t.presets).toHaveLength(4);
  expect(dup().disabled).toBe(true);
});

it('Used by names linked presets and the presets that follow the active board', () => {
  const [p0, p1] = rosterStore.current.presets;
  const b = rosterStore.addTranscendencePreset('Second');
  rosterStore.setPresetTranscendence(p0.id, 'default');
  rosterStore.setActiveTranscendencePreset(b);
  render();
  const used = target.querySelector('[data-testid="board-used-by"]').textContent;
  expect(used).toContain(p1.name);
  expect(used).toMatch(/follow/i);
  expect(used).not.toContain(p0.name);
  const tabs = [...target.querySelectorAll('[role="tab"]')];
  tabs.find((t) => t.textContent.includes('Default')).click();
  flushSync();
  const used0 = target.querySelector('[data-testid="board-used-by"]').textContent;
  expect(used0).toContain(p0.name);
});

it('has zoom and reset-view controls', () => {
  render();
  for (const l of ['Zoom in', 'Zoom out', 'Reset view']) expect(target.querySelector(`button[aria-label="${l}"]`)).not.toBeNull();
});

// A legal path on the Warrior board from the core to n_0,-13, the node under the centre socket.
const TO_CENTRE = [
  'n_0,-1', 'n_0,-2', 'not_0,-3', 'n_0,-4', 'n_0,-5', 'n_-1,-5', 'n_-2,-5', 'n_-2,-6', 'n_-3,-6', 'n_-3,-7', 'not_-4,-7',
  'n_-4,-8', 'n_-4,-9', 'n_-4,-10', 'n_-4,-11', 'n_-4,-12', 'n_-4,-13', 'n_-3,-13', 'n_-2,-13', 'n_-1,-13', 'n_0,-13',
];
const pressed = (label) => [...target.querySelectorAll('.drawer button[aria-pressed="true"]')].some((b) => b.textContent.includes(label));
const press = (label) => {
  [...target.querySelectorAll('.drawer button')].find((b) => b.textContent.includes(label)).click();
  flushSync();
};
const activeBoard = () => rosterStore.current.transcendence.presets[0];

it('a click on a glyph socket opens its editor; the choices save at once and show on the board', () => {
  for (const id of TO_CENTRE) rosterStore.allocateTranscendenceNode(id);
  render();
  const outlet = setup(InspectorOutlet);
  const socket = node('Glyph Socket at 0,-14');
  expect(socket.disabled).toBe(false);
  expect(socket.getAttribute('aria-label')).toMatch(/Empty socket$/);
  expect(target.querySelector('.drawer')).toBeNull();
  socket.click();
  flushSync();
  const drawer = target.querySelector('.drawer');
  expect(drawer.textContent).toContain('Glyph Socket 4'); // sockets are numbered from the core outwards, left to right
  expect(drawer.querySelector('[data-testid="socket-state"]').textContent.trim()).toBe('Empty socket');
  expect(pressed('None')).toBe(true);

  press('Focus');
  expect(activeBoard().glyphs).toEqual({ 'soc_0,-14': { family: 'focus', rarity: 'COMMON', stats: [] } });
  expect(drawer.querySelector('[data-testid="socket-state"]').textContent).toContain('pick the stats');
  expect(drawer.textContent).toContain('Pick 1 more');

  press('HP Regen'); // n_0,-13 gives HP Regen 0.6
  press('Epic');
  expect(activeBoard().glyphs['soc_0,-14']).toEqual({ family: 'focus', rarity: 'EPIC', stats: ['hpRegenFlat'] });
  expect(drawer.querySelector('[data-testid="socket-state"]').textContent.trim()).toBe('Active');
  expect(drawer.querySelector('.gain').textContent).toContain('+0.15%');
  // the board: the socket holds an Epic Focus glyph, n_0,-13 is empowered, the reach is ringed while the editor is open
  expect(node('Glyph Socket at 0,-14').className).toContain('rarity-epic');
  expect(target.querySelectorAll('.tnode .boost')).toHaveLength(1);
  expect(target.querySelectorAll('.tnode.in-reach').length).toBe(10);
  // the inspector: boosted total and the glyph row
  expect(outlet.target.querySelector('.bonus-list').textContent).toContain('+0.75%');
  expect(outlet.target.querySelector('.glyph-list').textContent).toContain('Socket 4: Focus Glyph (Epic, +25%)');

  press('Max HP'); // Focus takes one stat: the new pick replaces the old
  expect(activeBoard().glyphs['soc_0,-14'].stats).toEqual(['hpPercent']);

  press('Remove glyph');
  expect(activeBoard().glyphs).toEqual({});
  expect(target.querySelectorAll('.tnode .boost')).toHaveLength(0);
  press('Done');
  expect(target.querySelector('.drawer')).toBeNull();
  outlet.done();
});

it('a glyph in a socket with no allocated neighbour is shown asleep', () => {
  rosterStore.setTranscendenceGlyph('soc_0,-14', { family: 'nexus', rarity: 'RARE', stats: [] });
  render();
  const socket = node('Glyph Socket at 0,-14');
  expect(socket.className).toContain('sleeping');
  expect(socket.getAttribute('aria-label')).toMatch(/Nexus Glyph \(Rare, \+20%\), Sleeping: allocate a node next to this socket to wake it$/);
  expect(target.querySelector('.ranges')).not.toBeNull(); // "Glyph ranges" appears once a glyph is socketed
});

it('switching board during a rename ends it instead of renaming the other board', () => {
  render();
  const button = (text) => [...target.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
  button('+ Board').click();
  flushSync();
  const names = () => rosterStore.current.transcendence.presets.map((p) => p.name);
  const before = names();
  button('Rename').click();
  flushSync();
  target.querySelectorAll('.board-tabs [role="tab"]')[0].click();
  flushSync();
  expect(target.querySelector('.name-input')).toBeNull();
  expect(names()).toEqual(before);
});
