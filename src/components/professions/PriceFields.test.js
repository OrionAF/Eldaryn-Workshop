import { afterEach, expect, it } from 'vitest';
import PriceFields from './PriceFields.svelte';
import { fakeState, field } from './testState.js';
import { setup, type } from '../ui/testkit.js';

let view;
afterEach(() => view.done());

it('shows the prices already given and passes on what is typed', () => {
  const s = fakeState({ setup: { prices: { iron_ore: 12 } } });
  view = setup(PriceFields, { s, items: [{ key: 'iron_ore', label: 'Iron Ore' }, { key: 'cobalt_ore', label: 'Cobalt Ore' }] });
  expect(field(view, 'Iron Ore').value).toBe('12');
  expect(field(view, 'Cobalt Ore').value).toBe('');
  type(field(view, 'Cobalt Ore'), '40');
  field(view, 'Cobalt Ore').dispatchEvent(new FocusEvent('blur', { bubbles: true }));
  expect(s.setPrice).toHaveBeenLastCalledWith('cobalt_ore', 40);
});
