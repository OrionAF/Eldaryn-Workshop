import { it, expect, describe, beforeEach, afterEach, vi } from 'vitest';
import { flushSync } from 'svelte';
import ToolsProfessionsPage from './ToolsProfessionsPage.svelte';
import { loadUi, saveUi } from '../../lib/uiState.js';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { fixtureCharacter } from '../../lib/build/fixtures.js';
import { CRAFT_PATHS, RECIPES } from '../../lib/game/crafting.js';
import { setup, click } from '../ui/testkit.js';

let view;
const open = (props = {}) => { view?.done(); view = setup(ToolsProfessionsPage, props); };
const clear = () => { rosterStore.roster.characters.splice(0, rosterStore.roster.characters.length); rosterStore.roster.currentId = null; };
beforeEach(() => {
  localStorage.clear();
  clear();
  vi.useFakeTimers();
  open();
});
afterEach(() => {
  view.done();
  view = null;
  vi.useRealTimers();
  clear();
});

const field = (label, root = view.target) => {
  const l = [...root.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith(label));
  return view.target.querySelector(`[id="${l.getAttribute('for')}"]`);
};
function enter(label, text) {
  const input = field(label);
  input.focus();
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
  flushSync();
}
function choose(label, value) {
  const el = field(label);
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}
const button = (text) => view.qa('button').find((b) => b.textContent.trim().startsWith(text));
const stages = () => view.qa('[data-testid="stage"]');
const settle = async () => { await vi.advanceTimersByTimeAsync(5000); flushSync(); };

describe('the guide', () => {
  it('has a step-by-step route to 200 for every profession and specialization', () => {
    for (const p of CRAFT_PATHS) {
      click(view.qa('.path').find((b) => b.textContent.includes(p.name)));
      expect(view.q('.panel.primary h2').textContent).toContain(`${p.name}: skill 1 to 200`);
      expect(stages().length).toBeGreaterThan(8);
      expect(stages().at(-1).querySelector('.skill').textContent).toContain('200');
      expect(view.target.textContent).toMatch(new RegExp(`What (an? )?${p.name} makes`));
    }
    expect(view.qa('.panel.primary').length).toBe(1);
    expect(loadUi().crafting.path).toBe(CRAFT_PATHS.at(-1).id);
  });

  it('keeps a visitor\'s setup on the device', () => {
    enter('Your skill', '87');
    expect(view.q('.panel.primary h2').textContent).toContain('skill 87 to 200');
    expect(loadUi().crafting.draft).toMatchObject({ profession: 'BLACKSMITHING', specialization: 'WEAPONSMITHING', skill: 87 });
    open();
    expect(field('Your skill').value).toBe('87');
  });

  it('records a step, starts from there, and can take it back', () => {
    const first = stages()[0].querySelector('.skill b').textContent;
    click(button('Done: I am at'));
    expect(field('Your skill').value).toBe(first);
    expect(stages()[0].querySelector('.skill').textContent).toContain(first);
    const { stash } = loadUi().crafting.draft;
    expect(stash.iron_ingot).toBeGreaterThan(0);
    click(button('Undo'));
    expect(field('Your skill').value).toBe('1');
    expect(loadUi().crafting.draft.stash).toEqual({});
  });

  it("drops that Undo once another tab's data is in place", () => {
    rosterStore.addCharacter('Smith', 'WARRIOR');
    open();
    click(button('Done: I am at'));
    expect(button('Undo')).toBeDefined();
    const key = 'eldaryn_optimiser_state_v2';
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }));
    flushSync();
    expect(button('Undo')).toBeUndefined();
  });

  it('records several steps at once, and keeps the keyboard on the next button', async () => {
    const third = stages()[2];
    const to = third.querySelector('.skill b').textContent;
    document.body.append(view.target); // focus needs a page
    click([...third.querySelectorAll('button')].at(-1));
    await vi.advanceTimersByTimeAsync(0);
    expect(field('Your skill').value).toBe(to);
    expect(document.activeElement.textContent).toContain('Done: I am at');
    click(button('Undo'));
    await vi.advanceTimersByTimeAsync(0);
    expect(field('Your skill').value).toBe('1');
    expect(document.activeElement.textContent).toContain('Done: I am at');
  });

  it('can record the crafts without the average drops', async () => {
    click(stages()[3].querySelector('.act button'));
    const withDrops = { ...loadUi().crafting.draft.stash };
    expect(withDrops.cobalt_ore).toBeGreaterThan(0);
    click(button('Leave out drops'));
    const { stash } = loadUi().crafting.draft;
    expect(stash.cobalt_ore).toBeUndefined();
    expect(stash.iron_ingot).toBe(withDrops.iron_ingot);
    click(button('Undo'));
    expect(loadUi().crafting.draft.stash).toEqual({});
  });

  it('ends where the whole route ends when every step is done one by one', () => {
    enter('Plan up to skill', '100');
    for (let i = 0; i < 40 && button('Done: I am at'); i++) click(button('Done: I am at'));
    expect(Number(field('Your skill').value)).toBeGreaterThanOrEqual(100);
    expect(view.target.textContent).toContain('Already there');
  });

  it('says what is missing when the sources cannot reach the target, and shows the route so far', () => {
    choose('Highest chapter', 'A');
    choose('Raid you farm', 'raid_1');
    const banner = view.q('.panel.primary [role="status"], .panel.primary .banner');
    expect(banner.textContent).toContain('This stops at skill 120');
    expect(banner.textContent).toContain('Cobalt Ore does not drop for you');
    expect(stages().length).toBeGreaterThan(2);
  });

  it('asks for prices before the cheapest route, then gives its cost', () => {
    click(button('Cheapest'));
    expect(view.target.textContent).toContain('No route yet');
    expect(view.target.textContent).toContain('Still without a price: Iron Ore, Cobalt Ore, Runic Ore, Arcane Dust and Binding Resin.');
    expect(view.q('.prices').querySelectorAll('input').length).toBe(5);
    for (const m of ['Iron Ore', 'Cobalt Ore', 'Runic Ore', 'Arcane Dust', 'Binding Resin']) {
      const input = field(m, view.q('.prices'));
      input.value = '100';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
      flushSync();
    }
    expect(view.q('[data-testid="route-totals"]').textContent).toMatch(/Cost\s*[\d.]+ Gold/);
  });

  it('works out what each profession takes and what would speed it up', async () => {
    expect(view.target.textContent).toContain('Working out the time…');
    await settle();
    expect(view.qa('.path .time').every((t) => /^1 to 200: [\d.]+ days$/.test(t.textContent))).toBe(true);
    expect(view.q('[data-testid="savings"]').textContent).toMatch(/saves [\d.]+ days/);
    const before = view.q('.path .time').textContent;
    choose('Raid you farm', 'raid_5');
    expect(view.q('.path .time').textContent).toBe(before); // until the new time is in
    await settle();
    expect(view.q('.path .time').textContent).not.toBe(before);
  }, 20_000); // about 2 s alone, past the default 5 s when the full suite loads every core
});

describe('with a character', () => {
  const me = () => rosterStore.current.crafting;
  beforeEach(() => {
    const c = fixtureCharacter('WARRIOR');
    rosterStore.roster.characters.push(c);
    rosterStore.roster.currentId = c.id;
    rosterStore.setCrafting({ profession: 'JEWELCRAFTING', skill: 60 });
    open();
  });

  it('opens on the character\'s profession and saves to the character', () => {
    expect(view.q('.path[aria-pressed="true"]').textContent).toContain('Jewelcrafting');
    expect(view.q('.path[aria-pressed="true"] .tag').textContent).toBe('Yours');
    enter('Your skill', '75');
    expect(me()).toMatchObject({ profession: 'JEWELCRAFTING', skill: 75, xp: 0 });
    expect(loadUi().crafting).toBeNull();
  });

  it('shows each character its own profession, whatever guide was open before', () => {
    click(view.qa('.path').find((b) => b.textContent.includes('Artificing')));
    const other = { ...fixtureCharacter('SENTINEL'), id: 'second' };
    rosterStore.roster.characters.push(other);
    rosterStore.roster.currentId = 'second';
    rosterStore.setCrafting({ profession: 'BLACKSMITHING', specialization: 'ARMORSMITHING', skill: 9 });
    flushSync();
    expect(view.q('.path[aria-pressed="true"]').textContent).toContain('Armorsmith');
  });

  it('never offers to undo one character\'s step on another', () => {
    const first = rosterStore.roster.currentId;
    click(button('Done: I am at'));
    expect(button('Undo')).toBeDefined();
    const reached = me().skill;
    rosterStore.roster.characters.push({ ...fixtureCharacter('SENTINEL'), id: 'second' });
    rosterStore.roster.currentId = 'second';
    flushSync();
    expect(button('Undo')).toBeUndefined();
    rosterStore.roster.currentId = first;
    flushSync();
    click(button('Undo')); // back on the first one it is still theirs
    expect(reached).toBeGreaterThan(60);
    expect(me().skill).toBe(60);
  });

  it('offers what was typed before the character existed', () => {
    rosterStore.setCrafting({ profession: null, specialization: null, skill: 1 });
    saveUi({ crafting: { draft: { profession: 'ARTIFICING', skill: 42, stash: { iron_ore: 7 } } } });
    open();
    expect(view.q('[data-testid="guest-draft"]').textContent).toContain('Artificing, skill 42');
    click(button('Use it for this character'));
    expect(me()).toMatchObject({ profession: 'ARTIFICING', skill: 42, stash: { iron_ore: 7 } });
    expect(view.q('[data-testid="guest-draft"]')).toBeNull();
  });

  it('another guide starts from 1, changes nothing, and switching needs a second press', () => {
    click(view.qa('.path').find((b) => b.textContent.includes('Artificing')));
    expect(view.q('.panel.primary h2').textContent).toContain('Artificing: skill 1 to 200');
    expect(view.q('[data-testid="other-path"]').textContent).toContain('Jewelcrafting, skill 60');
    expect(button('Done: I am at')).toBeUndefined();
    expect(me().profession).toBe('JEWELCRAFTING');
    click(button('Switch to Artificing'));
    expect(me().profession).toBe('JEWELCRAFTING');
    click(button('Set to Artificing'));
    expect(me()).toMatchObject({ profession: 'ARTIFICING', skill: 1 });
  });
});

describe('the calculator', () => {
  beforeEach(() => {
    saveUi({ crafting: { recipe: 'bs_seal_war_temp_c' } });
    open({ tab: 'calculator' });
  });
  const cells = () => Object.fromEntries(view.qa('[data-testid="calc-materials"] tbody tr').map((r) => [r.querySelector('th').textContent, r.querySelector('td').textContent]));

  it('breaks an order down to raw materials in crafting order', () => {
    expect(cells()).toEqual({ 'Iron Ore': '10', 'Arcane Dust': '2', 'Binding Resin': '1' });
    enter('How many', '10');
    expect(cells()).toEqual({ 'Iron Ore': '80', 'Arcane Dust': '20', 'Binding Resin': '10' });
    expect(view.qa('[data-testid="calc-order"] li').map((l) => l.querySelector('b').textContent)).toEqual(['40', '5', '10', '10']);
  });

  it('gives profit once every price is in', () => {
    for (const [label, v] of [['Iron Ore', '10'], ['Arcane Dust', '5'], ['Binding Resin', '20'], ['Common Temporary War Seal', '300'], ['Uncommon Temporary War Seal', '500']]) enter(label, v);
    // cost 100 + 10 + 20; sale (75% × 300 + 25% × 500) less 5%
    expect(view.target.textContent).toMatch(/Profit\s*203 Gold/);
    expect(loadUi().crafting.prices['seal_war_temp:UNCOMMON']).toBe(500);
  });

  it('switches recipe by profession', () => {
    choose('Profession', 'JEWELCRAFTING');
    expect(view.q('.panel.primary h2').textContent).toContain('Crystal Powder');
  });
});

describe('the recipe list', () => {
  beforeEach(() => open({ tab: 'recipes' }));
  const rows = () => view.qa('[data-testid="recipes"] tbody tr');

  it('lists a profession\'s recipes, filters them and opens one in the calculator', () => {
    expect(rows()).toHaveLength(RECIPES.filter((r) => r.profession === 'BLACKSMITHING').length);
    const search = view.q('input[type="search"]');
    search.value = 'resin';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(rows().length).toBeGreaterThan(0);
    expect(rows().every((r) => r.textContent.includes('Binding Resin'))).toBe(true);
    click(rows()[0].querySelector('button'));
    expect(view.q('[data-testid="calc-totals"]')).not.toBeNull();
  });

  it('points to matches in the other professions', () => {
    const search = view.q('input[type="search"]');
    search.value = 'uncut crystal';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(rows()).toHaveLength(0);
    click(view.qa('.count button').find((b) => b.textContent.includes('in Jewelcrafting')));
    expect(rows().length).toBeGreaterThan(0);
  });

  it('offers a way back from a search with no result', () => {
    const search = view.q('input[type="search"]');
    search.value = 'zzz';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(view.target.textContent).toContain('No recipe matches');
    click(button('Show all'));
    expect(rows().length).toBeGreaterThan(5);
  });
});
