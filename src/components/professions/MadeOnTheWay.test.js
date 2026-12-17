import { afterEach, expect, it } from 'vitest';
import MadeOnTheWay from './MadeOnTheWay.svelte';
import { fakeState } from './testState.js';
import { setup } from '../ui/testkit.js';

let view;
afterEach(() => view.done());

const open = (o) => { view = setup(MadeOnTheWay, { s: fakeState(o) }); };
const worth = () => view.q('[data-testid="made-worth"]').textContent.replace(/\s+/g, ' ').trim();
const prices = Object.fromEntries(['seal_war_temp', 'enhancement_kit_temp', 'fading_runic_chisel'].flatMap((id) => ['COMMON', 'UNCOMMON'].map((q) => [`${id}:${q}`, 100])));

it('lists the products, not the parts, and asks for prices', () => {
  open();
  expect(view.q('.made').textContent).toMatch(/Temporary Enhancement Kit/);
  expect(view.q('.made').textContent).not.toMatch(/Ingot|Frame/);
  expect(worth()).toBe('Enter their prices in the calculator to see here what they sell for.');
});

it('says what they sell for once every price is in', () => {
  open({ setup: { prices } });
  expect(worth()).toMatch(/^Together they sell for about [\d.]+ Gold after the fee, at the prices you entered\.$/);
});

it('names what is still without a price, the rarities of a product together', () => {
  open({ setup: { prices: { 'enhancement_kit_temp:COMMON': 5, 'enhancement_kit_temp:UNCOMMON': 9 } } });
  expect(worth()).toMatch(/Still without a price: .*Temporary \w+ Seal \(Common, Uncommon\)/);
});

it('shows nothing when the route makes no product', () => {
  open({ route: null });
  expect(view.target.textContent.trim()).toBe('');
});
