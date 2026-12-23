import { describe, expect, it } from 'vitest';
import { context } from './program.js';
import { totals } from './schedule.js';
import { recipeDef } from '../../game/crafting.js';

const INGOT = recipeDef('bs_iron_ingot'); // 2 Iron Ore
const COBALT = recipeDef('bs_cobalt_ingot'); // 2 Cobalt Ore
const run = (...steps) => ({ steps: steps.map(([recipe, count, minutes = 0]) => ({ recipe, count, minutes })) });
const ctx = (o) => context({ profession: 'BLACKSMITHING', specialization: 'ACCESSORY', goal: 'days', ...o });

describe('without the Market', () => {
  it('waits for what drops, and for the hearths', () => {
    const t = totals(ctx({ income: { items: { iron_ore: 10 }, gold: 0 }, stash: { iron_ore: 20 } }), run([INGOT, 10, 1440], [INGOT, 20, 1440]));
    expect(t.at).toEqual([{ day: 1, waits: null }, { day: 4, waits: 'iron_ore' }]);
    expect(t).toMatchObject({ days: 4, need: { iron_ore: 60 }, minutes: 2880, buys: {}, sells: {} });
  });

  it('lists what never drops as something to buy', () => {
    expect(totals(ctx({ income: { items: {}, gold: 0 }, stash: { iron_ore: 5 } }), run([INGOT, 10])).buys).toEqual({ iron_ore: 15 });
  });
});

describe('on the Market', () => {
  const market = (o) => ctx({ market: true, fee: 0.05, prices: { iron_ore: 10, cobalt_ore: 10 }, ...o });

  it('waits until the Gold is there', () => {
    const t = totals(market({ income: { items: {}, gold: 50 }, stash: { gold: 100 } }), run([INGOT, 10]));
    expect(t.days).toBeCloseTo(2, 4); // 200 Gold of ore
    expect(t.at[0].waits).toBe('gold');
    expect(t.gold).toBeCloseTo(200, 2);
  });

  it('sells what is left over, less the fee', () => {
    const t = totals(market({ income: { items: { iron_ore: 1 }, gold: 0 }, stash: { iron_ore: 100 } }), run([COBALT, 19]), true);
    expect(t.days).toBe(0);
    expect(t.sells.iron_ore).toBeCloseTo(40, 4); // 380 Gold at 9.50 each
    expect(t.at[0].trade.buys).toEqual({ cobalt_ore: 38 });
  });

  it('does not sell what a later step needs, unless it drops again in time', () => {
    const steps = run([COBALT, 10], [INGOT, 10, 1440]);
    const held = { iron_ore: 20 };
    const slow = totals(market({ income: { items: { iron_ore: 1 }, gold: 10 }, stash: held }), steps);
    expect(slow.days).toBeGreaterThan(5);
    const fast = totals(market({ income: { items: { iron_ore: 22 }, gold: 10 }, stash: held }), steps);
    expect(fast.at[0].day).toBeLessThan(0.2);
  });

  it('never ends when something has no price and does not drop', () => {
    expect(totals(market({ income: { items: {}, gold: 50 }, prices: {} }), run([INGOT, 1])).days).toBe(Infinity);
  });
});
