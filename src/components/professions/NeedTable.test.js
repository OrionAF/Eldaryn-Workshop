import { afterEach, expect, it } from 'vitest';
import NeedTable from './NeedTable.svelte';
import { setup } from '../ui/testkit.js';

let view;
afterEach(() => view.done());

it('names its region, its rows and its columns', () => {
  view = setup(NeedTable, {
    label: 'Materials', testid: 't',
    rows: [{ id: 'a', label: 'Iron Ore', n: 4 }, { id: 'b', label: 'Rift Matrix', note: 'from Artificing', n: 1 }],
    columns: [{ label: 'Needed', cell: (r) => String(r.n) }, { label: 'Held', cell: () => '0', wide: true }],
  });
  expect(view.q('[role="region"]').getAttribute('aria-label')).toBe('Materials');
  expect(view.qa('thead th').map((x) => x.textContent)).toEqual(['Item', 'Needed', 'Held']);
  expect(view.qa('.wide').map((x) => x.textContent)).toEqual(['Held', '0', '0']); // hidden on a phone
  expect(view.qa('tbody tr').map((x) => x.textContent.trim())).toEqual(['Iron Ore40', 'Rift Matrix from Artificing10']);
});
