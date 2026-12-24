import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import CharacterGearPage from '../pages/CharacterGearPage.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { jobsStore, __resetJobs } from '../../lib/jobs.svelte.js';
import { BASE_SLOTS } from '../../lib/game/gear.js';
import { markText } from './stoneCheckView.js';
import { field, setField } from './fieldKit.js';

let target;
let app;
let owned;
let requests;
let settle;
const change = (delta, clear) => ({ delta, clear });
/** A finished check: the first nine stones are the best, the ninth is worth levelling, the tenth a spare, the last useless. */
const result = (o = {}) => {
  const nine = owned.slice(0, 9);
  const stones = Object.fromEntries(owned.map((id, i) => [id, {
    now: i < 9 ? ['wrath'] : [], built: i < 9 ? ['wrath'] : [],
    loses: i < 9 ? {} : { wrath: change(i === 9 ? -0.1 : -3, i === 9 ? 0 : -1) },
    steps: i === 8 ? [{ as: 'dust', dust: 19.6, gains: { wrath: change(1.2, 1) } }, { as: 'full', dust: 19.6, essence: true, gains: { wrath: change(4.5, 1) } }] : [],
  }]));
  const fight = { id: 'wrath', label: 'Rising Wrath', kind: 'boss', beaten: [], against: 0, start: { ids: nine, value: 100 }, now: { ids: nine, value: 100 }, built: { ids: nine, value: 106.5 } };
  return { aborted: false, precision: 'standard', presetId: rosterStore.current.presets[0].id, fights: [fight], stones, ...o };
};
beforeEach(() => {
  localStorage.clear();
  requests = [];
  __resetJobs({ run: (request) => { requests.push(request); return { cancel() { settle({ aborted: true, fights: [], stones: {} }); }, promise: new Promise((r) => { settle = r; }) }; } });
  rosterStore.addCharacter('Stone Check', 'MYSTIC');
  owned = Array.from({ length: 11 }, (_, i) => rosterStore.addEnchantStone('base', { type: 'MYTHIC', quality: 50 + i, stats: [{ type: 'PVP_ATTACK', value: 20 }, { type: 'SPELL_VAMP', value: 1 }] }));
  BASE_SLOTS.forEach((slot, i) => rosterStore.socketStone('set1', slot, owned[i]));
  target = document.createElement('div');
  document.body.appendChild(target);
  app = mount(CharacterGearPage, { target, props: { tab: 'stones' } });
  flushSync();
});
afterEach(() => {
  unmount(app);
  target.remove();
  __resetJobs();
});
const $ = (id) => target.querySelector(`[data-testid="${id}"]`);
const text = (id) => $(id)?.textContent.replace(/\s+/g, ' ').trim();
const button = (label, root = target) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
const press = (el) => { el.click(); flushSync(); };
const tile = (q) => [...target.querySelectorAll('.stone-tile')].find((t) => t.textContent.includes(`Q${q}`));
const markOf = (q) => tile(q).querySelector('[data-testid="stone-mark"]')?.textContent.replace(/\s+/g, ' ').trim();
async function finish(r = result()) {
  settle(r);
  await vi.waitFor(() => expect(['finished', 'cancelled']).toContain(jobsStore.list.at(-1).status));
  flushSync();
}

it('runs the ticked fights, then marks the stones and lists what to grind and what to level', async () => {
  expect(target.textContent).toContain('Celestial Trial and dungeons are not part of it');
  press([...target.querySelectorAll('label.check')].find((l) => l.textContent.includes('Boss damage')).querySelector('input'));
  press($('stone-check-run'));
  expect(requests[0]).toMatchObject({ mode: 'stoneCheck', precision: 'standard', presetId: rosterStore.current.activePresetId });
  expect(requests[0].fights.map((f) => f.id)).toEqual(['wrath']);
  expect(markOf(50)).toBeUndefined();
  await finish();

  expect([...$('stone-check-tally').children].slice(0, 3).map((s) => s.textContent)).toEqual(['9 Keep', '1 Level', '1 Grind']);
  expect(markOf(50)).toBe('Keep for Rising Wrath');
  expect(markOf(58)).toBe('Level for Rising Wrath');
  expect(markOf(59)).toBe('Keep spare for Rising Wrath');
  expect(markOf(60)).toBe('Grind gives 3 Dust');
  expect(text('stone-check-grind')).toContain('gives 3 Stone Dust');
  expect(text('stone-check-grind')).toContain('Q60 Mythic Soulstone: Spell Vamp');
  expect(text('stone-check-grind')).toContain('Not checked: Boss damage');
  expect(text('stone-check-level')).toMatch(/Stone Dust alone.*Q58.*about 20 Dust.*\+1\.2%.*Needs Attunement Essence.*Q58.*Q100, then about 20 Dust.*\+4\.5%/);

  // the Show filter takes the marks, and a listed stone opens beside the grid
  setField(field(target, 'Show'), 'grind');
  expect(target.querySelectorAll('.stone-tile')).toHaveLength(1);
  press(button('Q60 Mythic Soulstone: Spell Vamp'));
  expect(target.querySelectorAll('.stone-tile')).toHaveLength(11);
  expect(tile(60).getAttribute('aria-pressed')).toBe('true');

  // the best nine become a stone set, once
  press(button('Save as a stone set', $('stone-check-fights')));
  expect(rosterStore.current.stoneSets.sets).toMatchObject([{ name: 'Rising Wrath', stoneIds: owned.slice(0, 9) }]);
  expect(text('stone-check-fights')).toContain('Your set Rising Wrath');
});

it('warns before grinding on the word of a few opponents', async () => {
  press($('stone-check-run'));
  const r = result();
  await finish({ ...r, fights: [...r.fights, { ...r.fights[0], id: 'mages', label: 'Mages', kind: 'pvp', against: 2 }, { ...r.fights[0], id: 'warriors', label: 'Warriors', kind: 'pvp', against: 9 }] });
  expect(text('stone-check-grind')).toContain('Judged on few opponents: Mages (2). Grinding cannot be undone');
});

it('stays valid when stones are swapped, protects a socketed one, and says when a new stone came in', async () => {
  press($('stone-check-run'));
  await finish();
  rosterStore.socketStone('set1', 'WEAPON', owned[10]);
  flushSync();
  expect(target.textContent).not.toContain('Out of date.');
  expect(markOf(60)).toBe('Keep socketed now');
  rosterStore.addEnchantStone('base', { type: 'MYTHIC', quality: 77, stats: [{ type: 'SPELL_VAMP', value: 1 }] });
  flushSync();
  expect(target.textContent).toContain('1 new stone has no mark yet.');
  expect(markOf(77)).toBeUndefined();
});

it('keeps the marks of the last check while a new one runs, and after it is cancelled', async () => {
  press($('stone-check-run'));
  await finish();
  press($('stone-check-run'));
  expect(button('Cancel')).toBeTruthy();
  expect(markOf(60)).toBe('Grind gives 3 Dust');
  press(button('Cancel'));
  await vi.waitFor(() => expect(jobsStore.list.at(-1).status).toBe('cancelled'));
  flushSync();
  expect(target.textContent).toContain('These are the marks of the check before it.');
  expect(markOf(60)).toBe('Grind gives 3 Dust');
});

it('the Oblivion realm has no stone check', () => {
  unmount(app);
  app = mount(CharacterGearPage, { target, props: { realm: 'oblivion', tab: 'stones' } });
  flushSync();
  expect(target.textContent).not.toContain('Stone check');
});

it('a mark says why', () => {
  const fights = [{ id: 'mages', label: 'Mages' }, { id: 'wrath', label: 'Rising Wrath' }];
  const m = (o) => markText({ mark: 'keep', fights: [], later: false, passed: false, spare: [], held: [], steps: [], dust: 3, ...o }, fights);
  expect(m({ fights: ['mages', 'wrath'] }).text).toBe('for Mages and Rising Wrath');
  expect(m({ fights: ['mages'], later: true }).text).toBe('for Mages, once built');
  expect(m({ fights: ['mages'], passed: true }).title).toContain('other stones overtake it');
  expect(m({ held: ['socketed', 'Tank'] })).toMatchObject({ text: 'socketed now, in your set Tank' });
  expect(m({ held: ['socketed', 'Tank'] }).title).toContain('Take it out there first');
});
