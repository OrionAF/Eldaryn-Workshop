import { afterEach, expect, it, vi } from 'vitest';
import RoutePanel from './RoutePanel.svelte';
import { button, fakeState } from './testState.js';
import { click, setup } from '../ui/testkit.js';

let view;
afterEach(() => view.done());

const open = (o) => { const s = fakeState(o); view = setup(RoutePanel, { s }); return s; };
const text = () => view.target.textContent;

it('shows the time, the steps and the materials of the route', () => {
  open();
  expect(view.q('h2').textContent).toMatch(/^Weaponsmith: skill 1 to 10\d$/);
  expect(view.q('[data-testid="route-totals"]').textContent).toMatch(/Time to skill 10\d[\d.]+ days/);
  expect(view.qa('[data-testid="stage"]').length).toBeGreaterThan(3);
  expect(view.qa('tbody th').map((x) => x.textContent)).toContain('Iron Ore');
});

it('explains the steps in full at skill 1, and keeps that folded later', () => {
  open();
  expect(view.q('.reading').open).toBe(true);
  view.done();
  open({ me: { skill: 30 } });
  expect(view.q('.reading').open).toBe(false);
});

it('names Gold when Gold is what is short, and the material with its source otherwise', () => {
  open({ plan: { ok: false, reason: 'blocked', reach: 1, missing: [], gold: true }, route: null, stages: [] });
  expect(text()).toContain('The Gold you hold and earn cannot pay for the rest');
  view.done();
  open({ me: { band: 'A', raid: 'raid_1' }, setup: { target: 200 } });
  expect(text()).toMatch(/This stops at skill \d+\..*Cobalt Ore does not drop for you: it comes from Progress from chapter/s);
});

it('after a step is saved offers to undo it or to leave the average drops out', () => {
  const s = open({ undo: { day: 4 } });
  click(button(view, 'Leave out drops'));
  click(button(view, 'Undo'));
  expect(s.leaveOutDrops).toHaveBeenCalledTimes(1);
  expect(s.undoStage).toHaveBeenCalledTimes(1);
  view.done();
  open({ undo: { day: null } });
  expect(button(view, 'Leave out drops')).toBeUndefined();
});

it('lists what would speed it up, and says so when nothing would', () => {
  open({ savings: [{ id: 'x', label: 'Extra Hearth level 2', saved: 12, gems: 500 }] });
  expect(view.q('[data-testid="savings"]').textContent).toContain('Extra Hearth level 2saves 12 days500 Gems');
  view.done();
  open();
  expect(text()).toContain('No Forge skill, chapter or raid step saves as much as half a day');
  view.done();
  open({ savings: undefined });
  expect(text()).toContain('This could not be worked out');
});

it('shows the daily skill limit while the route goes past it', () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-20T06:00Z'), toFake: ['Date'] });
  open();
  expect(view.q('[data-testid="skill-limit"]').textContent).toContain('limits your skill to 68 today and 72 after the daily reset');
  view.done();
  vi.setSystemTime(Date.parse('2027-03-01'));
  open();
  expect(view.q('[data-testid="skill-limit"]')).toBeNull();
  vi.useRealTimers();
});
