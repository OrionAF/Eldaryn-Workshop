import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import ToolsDropPage from './ToolsDropPage.svelte';
import { rosterStore } from '../../lib/rosterStore.svelte.js';
import { jobsStore, startJob, __resetJobs, summaryOf } from '../../lib/jobs.svelte.js';
import { loadImportText, confirmImport, resetImportFlow, importFlow } from '../../lib/importFlow.svelte.js';
import { prefs, setPrefs, applyPrefs } from '../../lib/prefs.svelte.js';
import { APP_VERSION as ESTIMATE_VERSION } from '../../lib/calibration.js';
import { field, setField } from '../gear/fieldKit.js';
import lootBag from '../../lib/__fixtures__/real/drop-batch.json';

const gear = (attack) => ({
  rarity: 'ETERNAL', itemLevel: 200, quality: 80, primaryStats: { attack, hp: 0 },
  secondaryStats: [{ type: 'CRIT_CHANCE', value: 4 }], conduit: null,
});

/** A finished comparison; `verdict` and the interval decide the signal verdictFor reads. */
const metric = (verdict, n = 1024) => ({
  before: { mean: 1000, lo: 990, hi: 1010, n },
  after: { mean: verdict === 'better' ? 1100 : 1001, lo: 1, hi: 2, n },
  delta: {
    delta: verdict === 'better' ? 100 : 1, lo: verdict === 'better' ? 60 : -40, hi: verdict === 'better' ? 140 : 42,
    n, verdict, zone: 5, p: 0.001, nLooks: 1, maxN: 32768, nNeeded: verdict === 'unresolved' ? 90000 : null,
    significant: verdict === 'better', holmReject: verdict === 'better',
  },
});

/** A runSwapMetrics item result: `m` (a metric) for every goal the item meets, shaped as swap.js reports a goal. */
function goalRes(request, it, m) {
  return request.goals
    .filter((g) => !it.goalIds || it.goalIds.includes(g.id))
    .map((g) => {
      const rate = g.objective.kind !== 'dps';
      return {
        goalId: g.id, label: rate ? 'PVP: win rate' : 'Training dummy: DPS', objectiveKind: g.objective.kind,
        unit: rate ? 'p' : 'dps', deltaKind: rate ? 'absolute' : 'relative', higherIsBetter: true, damageOnly: !rate,
        ...m, delta: { pct: m.delta.delta / Math.abs(m.before.mean), ...m.delta, higherIsBetter: true },
      };
    });
}

let calls;
let verdict;
let dummyId;
function runner(request) {
  calls.push(request);
  const results = request.items.map((it) => ({ presetId: it.presetId, goals: goalRes(request, it, metric(verdict)) }));
  return { promise: Promise.resolve({ results, aborted: false }), cancel() {} };
}

let target;
let app;
beforeEach(() => {
  localStorage.clear();
  applyPrefs();
  calls = [];
  verdict = 'better';
  resetImportFlow();
  __resetJobs({ run: runner });
  rosterStore.addCharacter('Drop Page', 'WARRIOR');
  rosterStore.setEquipmentItem('set1', 'WEAPON', gear(1000));
  rosterStore.setEquipmentItem('set2', 'WEAPON', gear(1000));
  dummyId = rosterStore.addDropGoal({ target: { kind: 'dummy', seconds: 60 }, objective: { kind: 'dps' } });
  target = document.createElement('div');
  document.body.appendChild(target);
  app = null;
});
afterEach(() => {
  if (app) unmount(app);
  target.remove();
  __resetJobs();
});

function open(props = {}) {
  app = mount(ToolsDropPage, { target, props: { setStatus: () => {}, ...props } });
  flushSync();
}
const q = (label) => field(target, label);
const btn = (text) => [...target.querySelectorAll('button')].find((b) => b.textContent.includes(text));
const change = setField;
const settle = () => vi.waitFor(() => { flushSync(); expect(jobsStore.running).toBe(0); expect(jobsStore.list.length).toBeGreaterThan(0); });
const card = (setKey) => target.querySelector(`[data-set="${setKey}"]`);

it('before any run it shows only an ESTIMATE and a neutral "Not simulated" chip, never a verdict', () => {
  open();
  change(q('Attack'), '9.000');
  expect(card('set1').dataset.verdict).toBe('unresolved');
  expect(card('set1').textContent).toContain('Not simulated');
  expect(card('set1').querySelector('.prov.estimate')).not.toBeNull();
  expect(card('set1').querySelector('.vchip.up, .vchip.down')).toBeNull();
  expect(card('set1').querySelector('.est').className).not.toMatch(/up|down/);
  expect(jobsStore.list).toHaveLength(0);
});

it('Check drop runs a job with the chosen effort; the card shows the Holm verdict and what it covered', async () => {
  open();
  change(q('Attack'), '9.000');
  btn('Check drop').click();
  flushSync();
  expect(jobsStore.list[0]).toMatchObject({ tool: 'drop' });
  await settle();
  expect(calls[0]).toMatchObject({ mode: 'dropCheck', precision: 'standard', goals: [{ id: dummyId, target: { kind: 'dummy' }, objective: { kind: 'dps' } }] });
  expect(calls[0].character.id).toBe(rosterStore.current.id);
  expect(card('set1').dataset.verdict).toBe('better');
  expect(card('set1').textContent).toContain('Upgrade');
  expect(card('set1').textContent).toContain('Damage only: defence not measured');
  expect(card('set1').querySelector('.vchip.up')).not.toBeNull();
  // the estimate stays under the simulated figures, uncoloured
  expect(card('set1').querySelector('.estimate .est').className).not.toMatch(/up|down/);
});

it('an unresolved comparison is "Too close to call" (neutral) and Run more raises the precision', async () => {
  verdict = 'unresolved';
  open();
  change(q('Attack'), '9.000');
  btn('Check drop').click();
  flushSync();
  await settle();
  expect(card('set1').textContent).toContain('Too close to call');
  expect(card('set1').querySelector('.vchip.up, .vchip.down')).toBeNull();
  expect(card('set1').textContent).toContain('fights needed');
  btn('Run more').click();
  flushSync();
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1].precision).toBe('thorough');
  expect(jobsStore.list).toHaveLength(2);
});

it('editing the drop after a run marks the result stale instead of showing it as current', async () => {
  open();
  change(q('Attack'), '9.000');
  btn('Check drop').click();
  flushSync();
  await settle();
  expect(target.textContent).not.toContain('Out of date.');
  change(q('Attack'), '20.000');
  expect(target.textContent).toContain('Out of date.');
});

it('Apply names its scope first and writes only after the confirm', async () => {
  const setStatus = vi.fn();
  open({ setStatus });
  change(q('Attack'), '9.000');
  btn('Check drop').click();
  flushSync();
  await settle();
  btn('Apply to Set 2…').click();
  flushSync();
  expect(rosterStore.current.equipment.set2.items.WEAPON.primaryStats.attack).toBe(1000);
  expect(card('set2').textContent).toContain('This puts the item in Set 2');
  btn('Confirm apply').click();
  flushSync();
  expect(rosterStore.current.equipment.set2.items.WEAPON.primaryStats.attack).toBe(9000);
  expect(rosterStore.current.equipment.set1.items.WEAPON.primaryStats.attack).toBe(1000);
  expect(setStatus).toHaveBeenCalledWith(expect.stringContaining('Applied to Set 2'));
});

// A loot bag arrives through Settings > Import (the shared flow), never through a box on this page.
const paste = (json) => {
  loadImportText(JSON.stringify(json));
  confirmImport();
  flushSync();
};

it('with game-data import hidden (the default) there is no Loot bag tab, and its route shows Single drop', () => {
  open({ tab: 'bag' });
  expect([...target.querySelectorAll('[role="tab"]')].map((t) => t.textContent.trim())).toEqual(['Single drop']);
  expect(target.querySelector('#dc-panel-bag')).toBeNull();
  expect(target.querySelector('[data-testid="import-pointer"]')).toBeNull();
});

it('Loot bag: no drop zone or paste box, only a pointer to Settings > Advanced that asks for focus', () => {
  setPrefs({ showImport: true });
  open({ tab: 'bag' });
  expect(target.querySelector('#dc-panel-bag input[type="file"]')).toBeNull();
  expect(target.querySelector('#dc-panel-bag textarea')).toBeNull();
  const link = target.querySelector('[data-testid="import-pointer"] a');
  expect(link.getAttribute('href')).toBe('#/settings');
  expect(link.textContent).toContain('Import a loot bag in Settings');
  const before = importFlow.focusSeq;
  link.click();
  expect(importFlow.focusSeq).toBe(before + 1);
  applyPrefs();
});

it('Loot bag: the batch is a job, rows rank in one DPS table, and a gear edit marks it stale', async () => {
  open({ tab: 'bag' });
  paste(lootBag);
  expect(jobsStore.list[0]).toMatchObject({ tool: 'drop-bag' });
  await settle();
  const rows = [...target.querySelectorAll('.trow.rank')];
  expect(rows).toHaveLength(4);
  expect(target.querySelectorAll('.tbl .axis')).toHaveLength(1);
  expect(target.querySelector('.summary').textContent).toContain('upgrade');
  expect(target.textContent).not.toContain('Out of date.');
  rosterStore.setEquipmentItem('set1', 'WEAPON', gear(5000));
  flushSync();
  expect(target.textContent).toContain('Out of date.');
  // rows expand to one card per gear set
  rows[0].querySelector('.toggle').click();
  flushSync();
  expect(target.querySelectorAll('.expand [data-set]').length).toBeGreaterThan(0);
});

it("Loot bag: the same bag read again with a drop gone hides that row and keeps the check", async () => {
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  expect(target.querySelectorAll('.trow.rank')).toHaveLength(4);
  const gone = lootBag.pendingItems[1];
  paste({ pendingItems: lootBag.pendingItems.filter((it) => it !== gone) });
  flushSync();
  expect(jobsStore.list).toHaveLength(1);
  expect(calls).toHaveLength(1);
  const names = [...target.querySelectorAll('.trow.rank .name')].map((n) => n.textContent);
  expect(names).toHaveLength(3);
  expect(names).not.toContain(gone.name);
  expect(target.querySelector('[data-testid="bag-discarded"]').textContent).toContain('1 drop left the bag');
  expect(target.querySelector('[data-testid="bag-applied"]')).toBeNull();
  // a drop the list does not hold is a new bag: it runs
  paste({ pendingItems: [...lootBag.pendingItems.slice(2), { ...gone, name: 'Fresh Drop' }] });
  await settle();
  expect(calls).toHaveLength(2);
  expect(target.querySelector('[data-testid="bag-discarded"]')).toBeNull();
});

// Regression: the expanded cards of a ranked row once came from the entry at the row's RANK position, not the
// row's own entry, so a row's headline matched neither of its set cards whenever ranking reordered the bag.
it('Loot bag: a ranked row expands to its own item\'s set cards, whose figure matches the row headline', async () => {
  __resetJobs({
    run: (request) => {
      calls.push(request);
      // later items do better, so the ranking reverses the import order
      const results = request.items.map((it, k) => {
        const m = metric('better');
        const d = 20 + 10 * k;
        return { presetId: it.presetId, goals: goalRes(request, it, { ...m, after: { ...m.after, mean: 1000 + d }, delta: { ...m.delta, delta: d, lo: d - 5, hi: d + 5 } }) };
      });
      return { promise: Promise.resolve({ results, aborted: false }), cancel() {} };
    },
  });
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  const rows = [...target.querySelectorAll('.trow.rank')];
  expect(rows[0].querySelector('.name').textContent).toBe(lootBag.pendingItems.at(-1).name);
  for (const row of rows) {
    const headline = parseFloat(row.querySelector('.delta .v').textContent);
    const setLabel = row.querySelector('.vd').textContent.split('·')[1].trim();
    row.querySelector('.toggle').click();
    flushSync();
    const cardEl = [...target.querySelectorAll('.expand [data-set]')].find((c) => c.querySelector('h3').textContent === setLabel);
    const figures = [...cardEl.querySelectorAll('.met .d')].map((d) => parseFloat(d.textContent));
    expect(figures.some((f) => Math.abs(f - headline) < 0.06)).toBe(true);
    row.querySelector('.toggle').click();
    flushSync();
  }
});

const pickSets = (label) => [...target.querySelectorAll('[role="group"][aria-label="Compare against"] button')]
  .find((b) => b.textContent.includes(label));

it('Compare against: Set 1 only simulates and shows only Set 1, and the choice is remembered', async () => {
  open();
  change(q('Attack'), '9.000');
  expect(card('set2')).not.toBeNull();
  pickSets('Set 1 only').click();
  flushSync();
  expect(prefs.dropSets).toBe('set1');
  expect(card('set2')).toBeNull();
  btn('Check drop').click();
  flushSync();
  await settle();
  expect(calls[0].items.map((i) => i.presetId)).toEqual(rosterStore.current.presets.filter((p) => p.equipmentSet !== 2).map((p) => p.id));
  expect(card('set1').dataset.verdict).toBe('better');
  expect(card('set2')).toBeNull();
  // remembered: a new page starts in Set 1 only
  unmount(app);
  open();
  expect(card('set2')).toBeNull();
  // back to both sets: the Set-1-only run is stale, and the next check covers Set 2 again
  pickSets('Both sets').click();
  flushSync();
  expect(target.textContent).toContain('Out of date.');
  btn('Check drop').click();
  flushSync();
  await settle();
  expect(calls.at(-1).items).toHaveLength(rosterStore.current.presets.length);
  expect(card('set2').dataset.verdict).toBe('better');
});

it('Compare against on the Loot bag: Set 1 only marks the bag stale and Check again runs Set 1 alone', async () => {
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  const all = calls[0].items.length;
  pickSets('Set 1 only').click();
  flushSync();
  expect(target.textContent).toContain('Out of date.');
  btn('Check again').click();
  flushSync();
  await settle();
  expect(calls[1].items.length).toBeLessThan(all);
  expect(target.textContent).not.toContain('Out of date.');
  target.querySelector('.trow.rank .toggle').click();
  flushSync();
  expect(target.querySelector('.expand [data-set="set2"]')).toBeNull();
  expect(target.querySelector('.expand [data-set="set1"]')).not.toBeNull();
  for (const r of target.querySelectorAll('.trow.rank .vd')) expect(r.textContent).not.toContain('Set 2');
});

it('Loot bag: two skipped items with the same name and reason both show (the page used to fail to open)', async () => {
  const other = { ...lootBag.pendingItems[1], class: 'MYSTIC', name: 'Twin Staff' };
  open({ tab: 'bag' });
  paste({ pendingItems: [lootBag.pendingItems[1], { ...other, id: 'x' }, { ...other, id: 'y' }] });
  await settle();
  expect(target.textContent.match(/Twin StaffSkipped: Item for another class/g).length).toBeGreaterThanOrEqual(2);
});

it('Loot bag: an expanded row lists its Attack, Health and every secondary stat, or says it has none', async () => {
  const bag = {
    pendingItems: [
      { ...lootBag.pendingItems[1], name: 'Plain Leggings', secondaryStats: [] },
      lootBag.pendingItems[1],
    ],
  };
  open({ tab: 'bag' });
  paste(bag);
  await settle();
  const statsOf = (name) => {
    const row = [...target.querySelectorAll('.trow.rank')].find((r) => r.querySelector('.name').textContent === name);
    row.querySelector('.toggle').click();
    flushSync();
    const box = target.querySelector('.expand [data-testid="drop-stats"]');
    const text = box.textContent.replace(/\s+/g, ' ');
    row.querySelector('.toggle').click();
    flushSync();
    return { box, text };
  };
  const full = statsOf(lootBag.pendingItems[1].name);
  expect(full.text).toContain('Attack');
  expect(full.text).toContain('Health');
  expect(full.box.querySelectorAll('.stat-value').length).toBe(2 + lootBag.pendingItems[1].secondaryStats.length);
  expect(full.text).toMatch(/\+\d+(\.\d+)?%/);
  expect(full.text).not.toMatch(/total[A-Z]|_/);
  const plain = statsOf('Plain Leggings');
  expect(plain.text).toContain('No secondary stats');
});

it('Loot bag: an item applied to a set leaves the list, and Check again judges only the rest', async () => {
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  const names = () => [...target.querySelectorAll('.trow.rank .name')].map((n) => n.textContent);
  expect(names()).toHaveLength(4);
  const first = names()[0];
  const entry = lootBag.pendingItems.find((i) => i.name === first);
  target.querySelector('.trow.rank .toggle').click();
  flushSync();
  btn('Apply to Set 1…').click();
  flushSync();
  btn('Confirm apply').click();
  flushSync();
  expect(rosterStore.current.equipment.set1.items[entry.slot]).not.toBeNull();
  expect(names()).toHaveLength(3);
  expect(names()).not.toContain(first);
  expect(target.querySelector('[data-testid="bag-applied"]').textContent).toContain('1 applied item removed');
  expect(target.querySelector('.tabs-row').textContent).toContain('3');
  btn('Check again').click();
  flushSync();
  await settle();
  // the three drops left, each also at Quality 100
  expect(calls.at(-1).entries.filter((e) => !e.key.includes('@q100'))).toHaveLength(3);
  expect(calls.at(-1).items).toHaveLength(calls.at(-1).entries.length * rosterStore.current.presets.length);
  expect(names()).toHaveLength(3);
  expect(names()).not.toContain(first);
});

it('Loot bag: Run more at Thorough raises maxN, and the next step raises it again', async () => {
  verdict = 'unresolved';
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  target.querySelector('.trow.rank .toggle').click();
  flushSync();
  btn('Run more').click(); // standard -> thorough
  flushSync();
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1].precision).toBe('thorough');
  await settle();
  btn('Run more').click(); // thorough -> 4x maxN
  flushSync();
  await vi.waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[2].precision).toBe('thorough');
  expect(calls[2].maxN).toBeGreaterThan(calls[1].maxN ?? 0);
  await settle();
  btn('Run more').click();
  flushSync();
  await vi.waitFor(() => expect(calls).toHaveLength(4));
  expect(calls[3].maxN).toBeGreaterThan(calls[2].maxN);
});

it('Loot bag: before the job finishes a row is Queued/Simulating, not a verdict', async () => {
  __resetJobs({ run: () => ({ promise: new Promise(() => {}), cancel() {} }) });
  open({ tab: 'bag' });
  paste(lootBag);
  const chips = [...target.querySelectorAll('.trow.rank .vchip')].map((c) => c.textContent.trim());
  expect(chips).toHaveLength(4);
  expect(chips.every((c) => /Simulating|Queued/.test(c))).toBe(true);
  expect(target.querySelector('.trow.rank .vchip.up, .trow.rank .vchip.down')).toBeNull();
});

it('Import dialog handoff: a loot bag confirmed before the page opens lands on Loot bag and runs', async () => {
  expect(loadImportText(JSON.stringify(lootBag))).toBe(true);
  expect(confirmImport()).toBe(true);
  open();
  await settle();
  expect(jobsStore.list[0]).toMatchObject({ tool: 'drop-bag' });
  expect(target.querySelector('#dc-panel-bag')).not.toBeNull();
  expect(target.querySelectorAll('.trow.rank')).toHaveLength(4);
});

it('Import dialog handoff: a page that is already open reacts to a new loot bag', async () => {
  open();
  expect(target.querySelector('#dc-panel-single')).not.toBeNull();
  loadImportText(JSON.stringify(lootBag));
  confirmImport();
  flushSync();
  await settle();
  expect(target.querySelector('#dc-panel-bag')).not.toBeNull();
  expect(target.querySelectorAll('.trow.rank')).toHaveLength(4);
  expect(jobsStore.list.filter((j) => j.tool === 'drop-bag')).toHaveLength(1);
});

it('a PVP goal and the dummy goal each get their own table on their own axis, with Set 2 in each', async () => {
  const oppId = rosterStore.addOpponent('WARRIOR_TANK', 'Rival');
  rosterStore.setOpponentSheet(oppId, { totalHp: 800, totalAttack: 30, totalAttackSpeed: 1, totalCritChance: 5, totalCritDamage: 150 });
  const pvpId = rosterStore.addDropGoal({ target: { kind: 'pvp', opponentIds: [oppId], seats: 'attacker' }, objective: { kind: 'pvp-winrate' } });
  open();
  change(q('Attack'), '9.000');
  btn('Check drop').click();
  flushSync();
  await settle();
  expect(calls[0].goals.map((g) => g.id)).toEqual([dummyId, pvpId]);
  const tables = [...target.querySelectorAll('[data-metric-table]')].map((t) => t.dataset.metricTable);
  expect(tables).toEqual([`${dummyId}|pct`, `${pvpId}|pts`]);
  const pvp = target.querySelector(`[data-metric-table="${pvpId}|pts"]`);
  expect(pvp.textContent).toContain('Set 2');
  expect(pvp.querySelectorAll('.axis')).toHaveLength(1);
});

it('the preference default effort is the effort the page starts with', async () => {
  setPrefs({ defaultEffort: 'thorough' });
  try {
    open();
    change(q('Attack'), '9.000');
    btn('Check drop').click();
    flushSync();
    await settle();
    expect(calls[0].precision).toBe('thorough');
  } finally {
    localStorage.clear();
    applyPrefs();
  }
});

it('Loot bag: the too-close-to-call count in the summary takes the neutral verdict colour', async () => {
  verdict = 'unresolved';
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  const count = target.querySelector('.summary [data-count="inconclusive"]');
  expect(count).not.toBeNull();
  expect(count.classList.contains('side')).toBe(true);
});

// ---- S2 run-time estimates -----------------------------------------------------------------------
const CAL = () => ({ profile: 'balanced', workers: 4, fightsPerSec: { dummy: 1, dungeon: 1, duel: 1 }, measuredAt: Date.now(), version: ESTIMATE_VERSION });
const estimate = () => target.querySelector('[data-testid="run-estimate"]');
const pickEffort = (name) => [...target.querySelectorAll('button[aria-pressed]')].find((b) => b.textContent.trim().startsWith(name));

it('S2: single drop shows an upper-bound estimate that follows the effort, or a link to calibrate', () => {
  applyPrefs();
  open();
  change(q('Attack'), '9.000');
  expect(estimate().querySelector('a').getAttribute('href')).toBe('#/settings');
  setPrefs({ calibration: CAL() });
  flushSync();
  expect(estimate().textContent).toMatch(/Up to .* on this device \(estimate\)/);
  const before = estimate().textContent;
  pickEffort('Thorough').click();
  flushSync();
  expect(estimate().textContent).not.toBe(before);
  localStorage.clear();
  applyPrefs();
});

it('S2: Loot bag shows a neutral note before the import, then an upper-bound estimate from the batch', () => {
  applyPrefs();
  setPrefs({ calibration: CAL(), showImport: true });
  open({ tab: 'bag' });
  expect(target.querySelector('[data-testid="run-estimate-bag"]')).not.toBeNull();
  paste(lootBag);
  expect(target.querySelector('[data-testid="run-estimate-bag"]')).toBeNull();
  expect(estimate().textContent).toMatch(/Up to .* on this device \(estimate\)/);
  const before = estimate().textContent;
  pickEffort('Thorough').click();
  flushSync();
  expect(estimate().textContent).not.toBe(before);
  localStorage.clear();
  applyPrefs();
});

it('S2: Loot bag without a calibration links to Settings once a bag is imported', () => {
  applyPrefs();
  open({ tab: 'bag' });
  paste(lootBag);
  expect(estimate().querySelector('a').getAttribute('href')).toBe('#/settings');
});

it('Copy into drop: copies the equipped item (a deep copy) into the drop; an empty slot is disabled', () => {
  let status = '';
  open({ setStatus: (m) => { status = m; } });
  const copies = () => [...target.querySelectorAll('.equipped button')];
  expect(copies().length).toBeGreaterThan(1);
  rosterStore.setEquipmentItem('set1', 'WEAPON', gear(4321));
  flushSync();
  const equipped = rosterStore.current.equipment.set1.items.WEAPON;
  copies()[0].click();
  flushSync();
  const item = rosterStore.current.drop.item;
  // quality is not compared: it is derived at the item level, which the drop caps at the character's Ascension step
  expect(item).toMatchObject({ rarity: equipped.rarity, primaryStats: equipped.primaryStats, secondaryStats: equipped.secondaryStats });
  expect(item).not.toBe(equipped);
  expect(item.primaryStats).not.toBe(equipped.primaryStats);
  expect(status).toContain('Copied');
  // a slot with nothing equipped in a set leaves its button disabled with the reason
  rosterStore.setEquipmentItem('set2', 'WEAPON', null);
  flushSync();
  const empty = copies()[1];
  expect(empty.getAttribute('aria-disabled')).toBe('true');
  expect(empty.title).toBe('Nothing equipped in this slot');
  const before = JSON.stringify(rosterStore.current.drop);
  empty.click();
  flushSync();
  expect(JSON.stringify(rosterStore.current.drop)).toBe(before);
});

it('Copy into drop: Oblivion realm copies from the Oblivion set', () => {
  rosterStore.setOblivionUnlocked(true);
  rosterStore.setDropRealm('oblivion');
  rosterStore.setEquipmentItem('oblivion', 'WEAPON', gear(777));
  flushSync();
  open();
  const slot = rosterStore.current.drop.slot;
  const item = rosterStore.current.equipment.oblivion.items[slot];
  const b = target.querySelector('.equipped button');
  expect(target.querySelectorAll('.equipped li')).toHaveLength(1);
  if (!item) { expect(b.getAttribute('aria-disabled')).toBe('true'); return; }
  b.click();
  flushSync();
  expect(rosterStore.current.drop.realm).toBe('oblivion');
  expect(rosterStore.current.drop.item.primaryStats).toEqual(item.primaryStats);
});

const pickEffortBtn = (name) => [...target.querySelectorAll('[role="group"][aria-label="Effort"] button')].find((b) => b.textContent.trim().startsWith(name));
const goalRows = () => [...target.querySelectorAll('[data-testid="drop-goals"] li')];

it('without a goal Check drop is off with the reason, and the goal list explains goals', () => {
  rosterStore.setDropGoals([]);
  open();
  change(q('Attack'), '9.000');
  expect(target.querySelector('[data-testid="drop-goals"]').textContent).toContain('No goals yet');
  expect(btn('Check drop').getAttribute('aria-disabled')).toBe('true');
  expect(btn('Check drop').title).toBe('Add a goal to measure');
});

it('+ Add goal opens the editor and saves a goal on the character; Remove asks first', () => {
  rosterStore.setDropGoals([]);
  open();
  btn('+ Add goal').click();
  flushSync();
  expect(target.querySelector('[aria-label="New goal"]')).not.toBeNull();
  [...target.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add goal').click();
  flushSync();
  expect(rosterStore.current.dropCheck.profiles[0].goals).toHaveLength(1);
  expect(goalRows()).toHaveLength(1);
  btn('Remove').click();
  flushSync();
  expect(goalRows()).toHaveLength(1);
  btn('Confirm remove').click();
  flushSync();
  expect(goalRows()).toHaveLength(0);
});

it('an Oblivion goal does not judge a base-realm drop, and says so', () => {
  rosterStore.setOblivionUnlocked(true);
  rosterStore.setDropGoals([{ target: { kind: 'oblivion', floor: 10 }, objective: { kind: 'win-chance' } }]);
  open();
  change(q('Attack'), '9.000');
  expect(goalRows()[0].textContent).toContain('Judges Oblivion drops only');
  expect(btn('Check drop').title).toBe('No goal judges base-realm drops');
});

it('the old metric toggles become goals once, into an empty list, and are not imported again', () => {
  rosterStore.setDropGoals([]);
  const oppId = rosterStore.addOpponent('WARRIOR_TANK', 'Rival');
  const id = rosterStore.current.id;
  localStorage.setItem('eldaryn_ui_v1', JSON.stringify({ dropSetups: { [id]: { simOn: true, pvpOn: true, pvpIds: null, precision: 'quick' } } }));
  open();
  const goals = rosterStore.current.dropCheck.profiles[0].goals;
  expect(goals.map((g) => g.objective.kind)).toEqual(['dps', 'pvp-winrate']);
  expect(goals[1].target.opponentIds).toEqual([oppId]);
  expect(JSON.parse(localStorage.getItem('eldaryn_ui_v1')).dropSetups[id].goalsImported).toBe(true);
  unmount(app);
  rosterStore.setDropGoals([]);
  open();
  expect(rosterStore.current.dropCheck.profiles[0].goals).toHaveLength(0);
});

it('the effort is remembered per character: remount keeps it, another character gets the default', () => {
  const a = rosterStore.current.id;
  open();
  pickEffortBtn('Quick').click();
  flushSync();
  unmount(app);
  open();
  expect(pickEffortBtn('Quick').getAttribute('aria-pressed')).toBe('true');
  rosterStore.addCharacter('Other', 'MAGE');
  flushSync();
  expect(pickEffortBtn('Standard').getAttribute('aria-pressed')).toBe('true');
  rosterStore.selectCharacter(a);
  flushSync();
  expect(pickEffortBtn('Quick').getAttribute('aria-pressed')).toBe('true');
  expect(JSON.parse(localStorage.getItem('eldaryn_ui_v1')).dropSetups[a]).toMatchObject({ precision: 'quick', goalsImported: true });
});

it('a broken saved setup falls back to the defaults', async () => {
  localStorage.setItem('eldaryn_ui_v1', JSON.stringify({ dropSetups: { [rosterStore.current.id]: { survivalOn: 'yes', enemySpec: { kind: 'x' }, precision: 'huge', pvpIds: 4 } } }));
  open();
  change(q('Attack'), '9.000');
  btn('Check drop').click();
  flushSync();
  await settle();
  expect(calls[0].precision).toBe('standard');
});

it('merely opening the page stores nothing, so a later default-effort change still applies', () => {
  open();
  flushSync();
  expect(JSON.parse(localStorage.getItem('eldaryn_ui_v1') ?? '{}').dropSetups ?? {}).toEqual({});
});

// Hide downgrades and Copy summary act on the rows only; the counts strip always covers the whole bag.
function mixedBagRunner() {
  __resetJobs({
    run: (request) => {
      // rows come entry by entry (4 entries), so every other entry is a downgrade on all its rows
      const per = request.items.length / 4;
      const results = request.items.map((it, k) => {
        const m = metric('better');
        if (Math.floor(k / per) % 2) return { presetId: it.presetId, goals: goalRes(request, it, m) };
        const d = { ...m.delta, delta: -100, lo: -140, hi: -60, verdict: 'worse', significant: true, holmReject: true };
        return { presetId: it.presetId, goals: goalRes(request, it, { ...m, after: { ...m.after, mean: 900 }, delta: d }) };
      });
      return { promise: Promise.resolve({ results, aborted: false }), cancel() {} };
    },
  });
}
const countOf = (k) => Number(target.querySelector('.summary .v.' + k + ' .num').textContent);
const checkbox = (label) => [...target.querySelectorAll('.check')].find((l) => l.textContent.includes(label)).querySelector('input');

it('Loot bag: Hide downgrades drops only downgraded rows and leaves the counts alone', async () => {
  mixedBagRunner();
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  const all = target.querySelectorAll('.trow.rank').length;
  const down = countOf('down');
  const up = countOf('up');
  expect(down).toBeGreaterThan(0);
  expect(up).toBeGreaterThan(0);
  checkbox('Hide downgrades').click();
  flushSync();
  const rows = [...target.querySelectorAll('.trow.rank')];
  expect(rows).toHaveLength(all - down);
  expect(rows.every((r) => !r.querySelector('.vchip')?.textContent.includes('Downgrade'))).toBe(true);
  expect(countOf('down')).toBe(down);
  expect(countOf('up')).toBe(up);
  checkbox('Hide downgrades').click();
  flushSync();
  expect(target.querySelectorAll('.trow.rank')).toHaveLength(all);
});

it('Loot bag: before the job finishes nothing is hidden, and an all-downgrade bag says so', async () => {
  verdict = 'worse';
  __resetJobs({
    run: (request) => ({
      promise: Promise.resolve({
        results: request.items.map((it) => ({ presetId: it.presetId, goals: goalRes(request, it, { ...metric('better'), delta: { ...metric('better').delta, delta: -100, lo: -140, hi: -60, verdict: 'worse', significant: true, holmReject: true } }) })),
        aborted: false,
      }),
      cancel() {},
    }),
  });
  open({ tab: 'bag' });
  paste(lootBag);
  checkbox('Hide downgrades').click();
  flushSync();
  expect(target.querySelectorAll('.trow.rank').length).toBe(4);
  await settle();
  expect(target.querySelectorAll('.trow.rank')).toHaveLength(0);
  expect(target.querySelector('[data-testid="bag-all-hidden"]')).not.toBeNull();
  expect(btn('Copy summary').disabled).toBe(true);
});

it('Loot bag: Copy summary writes the visible rows, and a blocked clipboard is reported', async () => {
  mixedBagRunner();
  const setStatus = vi.fn();
  const writeText = vi.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  open({ tab: 'bag', setStatus });
  paste(lootBag);
  await settle();
  checkbox('Hide downgrades').click();
  flushSync();
  const shownCount = target.querySelectorAll('.trow.rank').length;
  btn('Copy summary').click();
  await vi.waitFor(() => expect(setStatus).toHaveBeenCalledWith(`Copied ${shownCount} drop${shownCount === 1 ? '' : 's'} as text.`));
  const lines = writeText.mock.calls[0][0].split('\n');
  expect(lines).toHaveLength(shownCount);
  expect(lines.every((l) => l.split(' | ').length === 4 && !l.includes('Downgrade'))).toBe(true);
  writeText.mockRejectedValue(new Error('blocked'));
  btn('Copy summary').click();
  await vi.waitFor(() => expect(setStatus).toHaveBeenCalledWith('Copying was blocked by the browser.'));
  delete navigator.clipboard;
});

// --- slice 2: goal profiles, guards, preset scope, the loot-bag screen (drop-check-goals.md §4) ---------------

it('goal profiles: New starts an empty list, switching back shows the first list, Delete asks first', () => {
  open();
  const profile = () => target.querySelector('[data-testid="goal-profile"]');
  const pbtn = (text) => [...profile().querySelectorAll('button')].find((x) => x.textContent.trim() === text);
  pbtn('New').click();
  flushSync();
  expect(rosterStore.current.dropCheck.profiles).toHaveLength(2);
  expect(goalRows()).toHaveLength(0);
  const first = rosterStore.current.dropCheck.profiles[0].id;
  rosterStore.selectDropProfile(first);
  flushSync();
  expect(goalRows()).toHaveLength(1);
  pbtn('Copy').click();
  flushSync();
  expect(goalRows()).toHaveLength(1);
  expect(rosterStore.current.dropCheck.profiles).toHaveLength(3);
  pbtn('Delete').click();
  flushSync();
  expect(rosterStore.current.dropCheck.profiles).toHaveLength(3);
  [...profile().querySelectorAll('button')].find((x) => x.textContent.trim() === 'Confirm delete').click();
  flushSync();
  expect(rosterStore.current.dropCheck.profiles).toHaveLength(2);
});

it('a guard goal: the editor offers only rates, and saves the line to keep', () => {
  rosterStore.setDropGoals([]);
  open();
  btn('+ Add goal').click();
  flushSync();
  [...target.querySelectorAll('[role="group"][aria-label="Role"] button')].find((b) => b.textContent.trim() === 'Guard').click();
  flushSync();
  // the default dummy target has no rate to keep
  expect([...target.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add goal').getAttribute('aria-disabled')).toBe('true');
  expect(target.querySelector('[aria-label="New goal"]').textContent).toContain('A guard needs a fight with a clear rate');
});

it('a guard that the drop breaks makes the card a downgrade and names the line', async () => {
  rosterStore.addDropGoal({ target: { kind: 'chapter', chapter: 1, level: 2 }, objective: { kind: 'win-chance' }, role: 'guard', guard: { target: 0.95 } });
  __resetJobs({
    run(request) {
      calls.push(request);
      const results = request.items.map((it) => ({
        presetId: it.presetId,
        goals: [
          ...goalRes({ goals: request.goals.filter((g) => g.role !== 'guard') }, it, metric('better')),
          ...request.goals.filter((g) => g.role === 'guard').map((g) => ({
            goalId: g.id, label: 'Chapter 1: chance', targetLabel: 'Chapter 1-2', role: 'guard', unit: 'p',
            guard: { status: 'fail', target: 0.95, after: { est: 0.88, lo: 0.85, hi: 0.9, n: 400 }, before: { est: 0.99, lo: 0.97, hi: 1, n: 400 } },
          })),
        ],
      }));
      return { promise: Promise.resolve({ results, aborted: false }), cancel() {} };
    },
  });
  open();
  change(q('Attack'), '9.000');
  btn('Check drop').click();
  flushSync();
  await settle();
  expect(calls[0].goals.find((g) => g.role === 'guard')).toMatchObject({ guard: { target: 0.95 } });
  expect(card('set1').dataset.verdict).toBe('worse');
  expect(card('set1').textContent).toContain('Fails a guard');
  expect(card('set1').querySelector('[data-guard]').textContent).toContain('Chapter 1-2 drops to 88% (guard 95%)');
});

it('a goal limited to one preset judges only that preset; one limited to none blocks with the reason', async () => {
  const [p1] = rosterStore.current.presets.map((p) => p.id);
  rosterStore.updateDropGoal(dummyId, { target: { kind: 'dummy', seconds: 60 }, objective: { kind: 'dps' }, presetIds: [p1] });
  open();
  change(q('Attack'), '9.000');
  btn('Check drop').click();
  flushSync();
  await settle();
  expect(calls[0].items.map((it) => it.goalIds)).toEqual(calls[0].items.map((it) => (it.presetId === p1 ? [dummyId] : [])));
  expect(goalRows()[0].textContent).toContain(`Only ${rosterStore.current.presets[0].name}`);
});

it('Loot bag: the screen simulates the best few drops of a slot, says how many it left out, and Check all runs them', async () => {
  const base = lootBag.pendingItems[0];
  const many = Array.from({ length: 8 }, (_, i) => ({ ...base, id: `x${i}`, name: `Helm ${i}`, primaryStats: { attack: 1000 + i * 4000, hp: 0 }, secondaryStats: [] }));
  open({ tab: 'bag' });
  paste({ pendingItems: many });
  await settle();
  const simulated = (req) => new Set(req.items.filter((it) => it.goalIds.length).map((it) => it.after.stats.totalAttack)).size;
  expect(simulated(calls[0])).toBe(5);
  expect(target.querySelector('[data-testid="bag-screened"]').textContent).toContain('3 drops scored well below');
  btn('Check all').click();
  flushSync();
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(simulated(calls[1])).toBe(8);
});

// The best combination (features/dropCombo.js): the loot bag job also says which drops to equip together.
function comboRunner(build) {
  __resetJobs({
    run: (request) => {
      calls.push(request);
      const results = request.items.map((it) => ({ presetId: it.presetId, goals: goalRes(request, it, metric('better')) }));
      return { promise: Promise.resolve({ results, combo: build?.(request) ?? null, aborted: false }), cancel() {} };
    },
  });
}
/** A finished combination for Set 1: the first two entries picked (the second only pays off with the first), the third left out. */
function comboOf(request) {
  const [a, b, c] = request.entries;
  const wearers = [...new Set(request.items.filter((it) => it.setKey === 'set1').map((it) => it.presetId))];
  const total = wearers.map((presetId) => ({ presetId, goals: goalRes(request, { goalIds: null }, metric('better')) }));
  return {
    schema: 'drop-combo/1', seed: { search: 1, confirm: 2 }, rounds: 3, shared: [],
    sets: [{
      setKey: 'set1', realm: 'base', status: 'done',
      picks: [{ entry: a.key, slot: a.slot, alone: 'upgrade' }, { entry: b.key, slot: b.slot, alone: 'downgrade' }],
      steps: [{ round: 1, move: 'equip', entry: a.key, slot: a.slot, replaces: null, score: 9 }, { round: 2, move: 'equip', entry: b.key, slot: b.slot, replaces: null, score: 3 }],
      alone: { [a.key]: 'upgrade', [b.key]: 'downgrade', [c.key]: 'upgrade' },
      onTop: { [c.key]: 'downgrade' },
      total: {
        rows: wearers.map((presetId) => ({ presetId, name: `Preset ${presetId}`, setKey: 'set1', method: 'recomputed', approx: false, closed: { pct: 12 }, rawDelta: {} })),
        results: total, confirmed: true, verdict: 'upgrade', score: 10,
      },
    }],
  };
}

it('Loot bag: the run also asks for the best combination and shows what to equip together', async () => {
  comboRunner(comboOf);
  open({ tab: 'bag' });
  paste(lootBag);
  expect(target.querySelector('[data-testid="combo-cost"]')).not.toBeNull();
  await settle();
  expect(calls[0].mode).toBe('dropCombo');
  expect(calls[0].entries.filter((e) => !e.key.includes('@q100')).map((e) => e.name)).toEqual(lootBag.pendingItems.map((i) => i.name));
  const block = target.querySelector('[data-combo="set1"]');
  const picks = [...block.querySelectorAll('[data-testid="combo-picks"] li')];
  expect(picks.map((li) => li.querySelector('.name').textContent)).toEqual(lootBag.pendingItems.slice(0, 2).map((i) => i.name));
  expect(picks[0].textContent).not.toContain('pays off');
  expect(picks[1].textContent).toContain('Alone it is a downgrade: it pays off with the others on');
  const left = block.querySelector('[data-testid="combo-left-out"]');
  expect(left.textContent).toContain(lootBag.pendingItems[2].name);
  expect(left.textContent).toContain('on top of the picks it is a downgrade');
  expect(block.querySelector('[data-testid="combo-basis"]').textContent).toContain('all 2 drops together');
  expect(block.querySelector('[data-set="set1"]').dataset.verdict).toBe('better');
  expect(summaryOf(jobsStore.list[0]).map((c) => c.text)).toContain('Best combination: 2 drops');
});

// Drops of one kind share a name, so a pick must carry what its list row carries.
it('Loot bag: a pick shows the same details as its list row, and Show in list opens that row', async () => {
  comboRunner(comboOf);
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  const [a, , c] = lootBag.pendingItems;
  const rowMeta = (name) => [...target.querySelectorAll('.trow.rank')].find((r) => r.querySelector('.name').textContent === name).querySelector('.meta').textContent;
  const block = target.querySelector('[data-combo="set1"]');
  const pick = block.querySelector('[data-testid="combo-picks"] li');
  expect(pick.querySelector('.pick-id .meta').textContent).toBe(rowMeta(a.name));
  expect(pick.querySelector('.pick-id .meta').textContent).toContain(`${a.rarity} · ilvl ${a.itemLevel}`);
  expect(pick.querySelector('.pick-alone').textContent).toMatch(/Alone: \+10\.0% \[\+6\.0%, \+14\.0%\]/);
  expect(pick.querySelector('.pick-alone .vchip').textContent).toContain('Upgrade');
  const left = block.querySelector('[data-testid="combo-left-out"] li');
  expect(left.querySelector('.pick-id .meta').textContent).toBe(rowMeta(c.name));
  expect(left.textContent).toContain('Left out: on top of the picks it is a downgrade');
  expect(target.querySelector('.trow.rank.open')).toBeNull();
  [...pick.querySelectorAll('button')].find((b) => b.textContent.includes('Show in list')).click();
  await vi.waitFor(() => { flushSync(); expect(target.querySelector('.trow.rank.open')).not.toBeNull(); });
  expect(target.querySelector('.trow.rank.open .name').textContent).toBe(a.name);
  expect(target.querySelector('.expand')).not.toBeNull();
});

it('Loot bag: Apply all writes every pick of the combination to its set and takes them off the list', async () => {
  comboRunner(comboOf);
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  const [a, b] = lootBag.pendingItems;
  const single = JSON.stringify(rosterStore.current.drop);
  btn('Apply all to Set 1').click();
  flushSync();
  expect(target.textContent).toContain('This puts these 2 items in Set 1');
  expect(rosterStore.current.equipment.set1.items[a.slot]?.primaryStats.attack ?? null).not.toBe(a.primaryStats.attack);
  btn('Confirm apply').click();
  flushSync();
  const items = rosterStore.current.equipment.set1.items;
  expect(items[a.slot].primaryStats).toEqual(a.primaryStats);
  expect(items[b.slot].primaryStats).toEqual(b.primaryStats);
  expect(JSON.stringify(rosterStore.current.drop)).toBe(single); // the Single drop is another item: untouched
  expect(target.querySelectorAll('.trow.rank')).toHaveLength(2);
  expect(target.querySelector('[data-testid="bag-applied"]').textContent).toContain('2 applied items removed');
  expect(target.querySelector('[data-testid="combo-none"]').textContent).toContain('Nothing left to combine');
});

it('Loot bag: no clear upgrade means nothing to combine, and a run that stopped early says so', async () => {
  comboRunner((request) => ({ schema: 'drop-combo/1', seed: { search: 1, confirm: 2 }, rounds: 1, shared: [], sets: [{ setKey: 'set1', realm: 'base', status: 'none', picks: [], steps: [], alone: Object.fromEntries(request.entries.map((e) => [e.key, 'downgrade'])), onTop: {}, total: null }] }));
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  expect(target.querySelector('[data-testid="combo-none"]').textContent).toContain('nothing to combine');
  comboRunner(() => null);
  btn('Check again').click();
  await settle();
  flushSync();
  expect(target.querySelector('[data-testid="combo-pending"]').textContent).toContain('stopped before the combination');
});

it('Loot bag: with the combination turned off the run is the plain check and the panel is gone', async () => {
  setPrefs({ dropCombine: false });
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  expect(calls[0].mode).toBe('dropCheck');
  expect(calls[0].entries).toBeUndefined();
  expect(target.querySelector('[data-testid="combo-pending"]')).toBeNull();
  expect(target.querySelector('[data-testid="combo-cost"]')).toBeNull();
  expect(target.textContent).not.toContain('Best combination');
  checkbox('Also find the best combination').click();
  flushSync();
  expect(prefs.dropCombine).toBe(true);
  expect(target.querySelector('[data-testid="combo-cost"]')).not.toBeNull();
});

// Quality 100 (features/dropBatch.js withQualityVariants): each drop is also judged with every secondary at its ceiling.
/** Drops are downgrades as dropped and upgrades at Quality 100. */
function qualityRunner() {
  __resetJobs({
    run: (request) => {
      calls.push(request);
      const down = { ...metric('better').delta, delta: -50, lo: -70, hi: -30, verdict: 'worse', significant: true, holmReject: true };
      const results = request.items.map((it) => {
        const m = metric('better');
        const q100 = String(it.entry ?? '').endsWith('@q100');
        return { presetId: it.presetId, goals: goalRes(request, it, q100 ? m : { ...m, after: { ...m.after, mean: 950 }, delta: down }) };
      });
      return { promise: Promise.resolve({ results, combo: null, aborted: false }), cancel() {} };
    },
  });
}
const segment = (text) => [...target.querySelectorAll('#dc-panel-bag button, #dc-panel-bag [role="radio"]')].find((b) => b.textContent.trim() === text);

it('Loot bag: every drop is also checked at Quality 100, and the list switches between the two', async () => {
  qualityRunner();
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  const req = calls[0];
  // each drop below Quality 100 is in the request twice; the variant's secondaries are higher, the rest is kept
  const drops = req.entries.filter((e) => !e.key.endsWith('@q100'));
  const variants = req.entries.filter((e) => e.key.endsWith('@q100'));
  expect(drops).toHaveLength(4);
  expect(variants).toHaveLength(4);
  const helm = drops[0];
  const helm100 = variants.find((e) => e.key === `${helm.key}@q100`);
  expect(helm100.item.primaryStats).toEqual(helm.item.primaryStats);
  expect(helm100.item.quality).toBe(100);
  helm100.item.secondaryStats.forEach((s, i) => expect(s.value).toBeGreaterThan(helm.item.secondaryStats[i].value));
  expect(req.pools.map((p) => [p.id, p.entries.length])).toEqual([['dropped', 4], ['q100', 4]]);

  // as dropped: four rows, all downgrades, each naming its Quality and its Quality 100 result
  const rows = () => [...target.querySelectorAll('.trow.rank')];
  expect(rows()).toHaveLength(4);
  expect(countOf('down')).toBe(4);
  expect(rows()[0].querySelector('.meta').textContent).toMatch(/ · Q\d+$/);
  expect(rows().every((r) => /At Q100: \+10\.0% · Upgrade/.test(r.querySelector('[data-testid="other-quality"]').textContent))).toBe(true);
  expect(target.querySelector('[data-testid="bag-q100-note"]')).toBeNull();

  // at Quality 100: the same four drops, now upgrades, each naming what it dropped at and its result as dropped
  segment('At Quality 100').click();
  flushSync();
  expect(rows()).toHaveLength(4);
  expect(countOf('up')).toBe(4);
  expect(countOf('down')).toBe(0);
  expect(rows()[0].querySelector('.meta').textContent).toMatch(/ · Q100 \(dropped Q\d+\)$/);
  expect(rows().every((r) => /As dropped: -5\.0% · Downgrade/.test(r.querySelector('[data-testid="other-quality"]').textContent))).toBe(true);
  expect(target.querySelector('[data-testid="bag-q100-note"]')).not.toBeNull();
  expect(target.querySelector('.tabs-row').textContent).toContain('4');
});

it('Loot bag: at Quality 100 a row expands to the Quality 100 stats, and Apply writes them and takes the drop off both views', async () => {
  qualityRunner();
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  segment('At Quality 100').click();
  flushSync();
  const row = target.querySelector('.trow.rank');
  const name = row.querySelector('.name').textContent;
  const variant = calls[0].entries.find((e) => e.name === name && e.key.endsWith('@q100'));
  row.querySelector('.toggle').click();
  flushSync();
  expect(target.querySelector('[data-testid="q100-basis"]').textContent).toContain(`maximum for item level ${variant.item.itemLevel}`);
  const single = JSON.stringify(rosterStore.current.drop);
  btn('Apply to Set 1…').click();
  flushSync();
  btn('Confirm apply').click();
  flushSync();
  expect(JSON.stringify(rosterStore.current.drop)).toBe(single); // the Single drop is another item: untouched
  expect(rosterStore.current.equipment.set1.items[variant.slot].secondaryStats).toEqual(variant.item.secondaryStats);
  const names = () => [...target.querySelectorAll('.trow.rank .name')].map((n) => n.textContent);
  expect(names()).toHaveLength(3);
  expect(names()).not.toContain(name);
  segment('As dropped').click();
  flushSync();
  expect(names()).toHaveLength(3);
  expect(names()).not.toContain(name);
});

it('Loot bag: with the Quality 100 check turned off each drop is simulated once and there is no switch', async () => {
  setPrefs({ dropQuality100: false });
  open({ tab: 'bag' });
  paste(lootBag);
  await settle();
  expect(calls[0].entries).toHaveLength(4);
  expect(calls[0].pools).toBeUndefined();
  expect(segment('At Quality 100')).toBeUndefined();
  expect(target.querySelector('[data-testid="other-quality"]')).toBeNull();
  checkbox('Also check each drop at Quality 100').click();
  flushSync();
  expect(prefs.dropQuality100).toBe(true);
});

const applyBtn = (setKey) => [...card(setKey).querySelectorAll('button')].find((b) => /Apply to|Confirm apply/.test(b.textContent));
const press = (el) => { el.click(); flushSync(); };
async function checked() {
  open();
  change(q('Attack'), '9.000');
  press(btn('Check drop'));
  await settle();
}

it('a changed drop cannot be applied from the old check', async () => {
  await checked();
  press(applyBtn('set1'));
  change(q('Attack'), '500');
  expect(applyBtn('set1').textContent).toContain('Apply to Set 1');
  expect(applyBtn('set1').getAttribute('aria-disabled')).toBe('true');
  change(q('Attack'), '9.000');
  expect(applyBtn('set1').getAttribute('aria-disabled')).toBeNull();
});

it('the same judged drop goes into the second set after the first', async () => {
  await checked();
  press(applyBtn('set1'));
  press(applyBtn('set1'));
  expect(target.textContent).toContain('Out of date.');
  press(applyBtn('set2'));
  press(applyBtn('set2'));
  expect(rosterStore.current.equipment.set2.items.WEAPON.primaryStats.attack).toBe(9000);
});

it('a stale check whose drop is not known cannot be applied', () => {
  startJob({ tool: 'drop', title: 't', request: {}, signature: JSON.stringify([rosterStore.current.id, '', 'a']), currentSignature: () => 'b' });
  open();
  change(q('Attack'), '9.000');
  flushSync();
  expect(target.textContent).toContain('Out of date.');
  expect(applyBtn('set1')?.getAttribute('aria-disabled')).toBe('true');
});

it('a cancelled check with a goal still to run shows no verdict on a set', async () => {
  __resetJobs({
    run: (request) => ({
      promise: Promise.resolve({ results: request.items.map((it) => ({ presetId: it.presetId, goals: goalRes(request, it, metric('better')), unfinished: true })), aborted: true }),
      cancel() {},
    }),
  });
  await checked();
  expect(card('set1').textContent).toContain('Not simulated');
  expect(card('set1').querySelector('.vchip.up, .vchip.down')).toBeNull();
});
