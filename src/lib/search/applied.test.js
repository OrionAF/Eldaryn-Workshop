// Which of a result row's changes the character already has (search/applied.js).
import { describe, it, expect } from 'vitest';
import { appliedChanges } from './applied.js';
import { changesOf } from './effect.js';
import { createBuildSpace } from './space.js';
import { applyCandidate } from './patch.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { normaliseCharacter } from '../model/index.js';
import { slotDisplayName } from '../game/gear.js';

const fixture = (edit = () => {}) => {
  const raw = JSON.parse(JSON.stringify(fixtureCharacter('WARRIOR')));
  edit(raw);
  return normaliseCharacter(raw);
};
const rowOf = (space, X) => ({ candidate: X, changes: changesOf(space, space.start, X) });
const doneIds = (a) => Object.keys(a).filter((id) => a[id].done).sort();

describe('appliedChanges', () => {
  const c = fixture((r) => {
    r.pets.cores.push({ ...r.pets.cores[0], id: 'pet-b' });
    r.presets[0].sigilSpecies = ['WARBORN_FURY'];
  });
  const space = createBuildSpace(c, 'p1');
  const g = c.mounts[0].glyphs;
  const alloc = { ...c.talentSets[space.start.talentSet].allocation };
  delete alloc[Object.keys(alloc).find((id) => alloc[id] > 0)];
  const slots = { ...c.equipment.set1.enchantSlots, WEAPON: c.equipment.set1.enchantSlots.HEAD, HEAD: c.equipment.set1.enchantSlots.WEAPON };
  const X = {
    ...space.start, petId: 'pet-b', talentAllocation: alloc, sigilConditions: { WARBORN_FURY: 'MY_HP_BELOW_40' },
    mountGlyphs: { ...g, minor: [g.minor[0], null, null] }, stoneAssignment: { setKey: 'set1', slots },
  };
  const row = rowOf(space, X);
  const ids = row.changes.map((ch) => ch.id).sort();

  it('lists every change, none done on the build the run started from', () => {
    expect(ids).toEqual(expect.arrayContaining(['pet', 'stones:set1', `talents:${space.start.talentSet}`, 'condition:WARBORN_FURY']));
    expect(ids.some((id) => id.startsWith('glyph:'))).toBe(true);
    const a = appliedChanges(c, 'p1', row);
    expect(Object.keys(a).sort()).toEqual(ids);
    expect(doneIds(a)).toEqual([]);
    expect(a['stones:set1'].stones).toEqual([false, false]);
  });

  it('every change is done once the candidate is written, scope by scope', () => {
    const preset = normaliseCharacter(applyCandidate(c, 'p1', X, { include: ['preset'] }));
    expect(doneIds(appliedChanges(preset, 'p1', row))).toEqual(['pet']);
    const mount = normaliseCharacter(applyCandidate(preset, 'p1', X, { include: ['mount'] }));
    expect(doneIds(appliedChanges(mount, 'p1', row))).toEqual(ids.filter((id) => id === 'pet' || id.startsWith('glyph:')));
    const all = normaliseCharacter(applyCandidate(c, 'p1', X));
    expect(doneIds(appliedChanges(all, 'p1', row))).toEqual(ids);
    expect(appliedChanges(all, 'p1', row)['stones:set1'].stones).toEqual([true, true]);
  });

  it('enchant stones are done one stone at a time', () => {
    const one = structuredClone(c);
    one.equipment.set1.enchantSlots.WEAPON = slots.WEAPON;
    const a = appliedChanges(one, 'p1', row)['stones:set1'];
    expect(a.done).toBe(false);
    expect(a.stones.filter(Boolean)).toHaveLength(1);
    // the flags follow the listed stones: the weapon's is the one done
    const listed = row.changes.find((ch) => ch.id === 'stones:set1').toStones.map((s) => s.slot);
    expect(a.stones[listed.indexOf(slotDisplayName('WEAPON'))]).toBe(true);
  });

  it('a change made and then undone is not done; a relic levelled past the suggestion is', () => {
    const all = normaliseCharacter(applyCandidate(c, 'p1', X));
    const back = structuredClone(all);
    back.presets.find((p) => p.id === 'p1').petId = c.presets.find((p) => p.id === 'p1').petId;
    expect(appliedChanges(back, 'p1', row).pet.done).toBe(false);
    const relicId = Object.keys(c.relics ?? {})[0];
    if (relicId) {
      const want = { candidate: { ...space.start, relicLevels: { [relicId]: c.relics[relicId] + 1 } }, changes: [{ id: `relicLevel:${relicId}` }] };
      const more = structuredClone(c);
      more.relics[relicId] = c.relics[relicId] + 2;
      expect(appliedChanges(c, 'p1', want)[`relicLevel:${relicId}`].done).toBe(false);
      expect(appliedChanges(more, 'p1', want)[`relicLevel:${relicId}`].done).toBe(true);
    }
  });

  it('nothing to compare gives nothing: no character, no candidate, a deleted preset, the current build', () => {
    expect(appliedChanges(null, 'p1', row)).toEqual({});
    expect(appliedChanges(c, 'p1', { changes: row.changes })).toEqual({});
    expect(appliedChanges(c, 'gone', row)).toEqual({});
    expect(appliedChanges(c, 'p1', { candidate: space.start, changes: [] })).toEqual({});
  });
});
