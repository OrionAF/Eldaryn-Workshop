// Saved gems, seals and kits: validation, the stack count and the profile import. Shape: model/forge.js.
import { describe, it, expect } from 'vitest';
import { normaliseForge, normaliseSlotForge, forgeOfState, forgeStackExcess } from './forge.js';
import { gameProfileToCharacter } from './gameProfile.js';
import { describeProfileUpdate } from './merge.js';
import { normaliseCharacter } from './index.js';
import warrior73 from '../__fixtures__/real/profile-warrior-l73.json';

describe('normaliseForge', () => {
  it('keeps valid pieces, and is null without any', () => {
    const forge = { gem: { rarity: 'EPIC', stats: ['ATTACK_PERCENT', 'LIFESTEAL'] }, seal: { rarity: 'COMMON', stat: 'CRIT_CHANCE' }, kits: { p0: 'RARE', p2: 'EPIC' } };
    expect(normaliseForge(forge, { cls: 'WARRIOR' })).toEqual(forge);
    expect(normaliseForge({ ...forge, kits: { p0: 'x', p7: 'EPIC' } }).kits).toBeUndefined();
    for (const bad of [null, 5, {}, { gem: null, seal: null, kits: null }]) expect(normaliseForge(bad)).toBeNull();
  });
  it('an Epic gem needs two different stats, the others have one', () => {
    const g = (rarity, ...stats) => normaliseForge({ gem: { rarity, stats } })?.gem ?? null;
    expect(g('EPIC', 'LIFESTEAL')).toBeNull();
    expect(g('EPIC', 'LIFESTEAL', 'LIFESTEAL')).toBeNull();
    expect(g('RARE', 'LIFESTEAL', 'CRIT_CHANCE')).toEqual({ rarity: 'RARE', stats: ['LIFESTEAL'] });
    expect(g('RARE', 'OBLIVION_POWER')).toBeNull();
  });
  it('drops a stat the class cannot have, and a permanent seal or kit below Rare', () => {
    const minion = { gem: { rarity: 'RARE', stats: ['MINION_ATTACK'] } };
    expect(normaliseForge(minion, { cls: 'WARRIOR' })).toBeNull();
    expect(normaliseForge(minion, { cls: 'NECROMANCER' })).toEqual(minion);
    const low = { gem: { rarity: 'COMMON', stats: ['LIFESTEAL'] }, seal: { rarity: 'UNCOMMON', stat: 'LIFESTEAL' }, kits: { p0: 'COMMON' } };
    expect(normaliseSlotForge({ HEAD: low, NOPE: low }, ['HEAD'])).toEqual({ HEAD: { gem: low.gem } });
  });
});

it('counts a stat over the whole set, seals that do not work included', () => {
  const seal = { rarity: 'RARE', stat: 'ATTACK_PERCENT' };
  const gem = { rarity: 'EPIC', stats: ['CRIT_CHANCE', 'ATTACK_PERCENT'] };
  const equip = { items: { HEAD: { forge: { gem, seal } }, CHEST: { forge: {} }, RING: null }, forge: { HEAD: { seal } } };
  expect(forgeStackExcess(equip)).toEqual([]);
  equip.items.CHEST.forge.gem = gem;
  expect(forgeStackExcess(equip)).toEqual([{ stat: 'ATTACK_PERCENT', count: 4 }]);
});

describe('the game profile', () => {
  it('reads stash keys', () => {
    expect(forgeOfState({ socket: { maxRarity: 'EPIC', gem: 'gem_ruby:EPIC:ATTACK_PERCENT-CRIT_CHANCE' }, seal: 'seal_war_perm:RARE:PENETRATION:WEAPON', kits: { p1: 'enhancement_kit_perm:EPIC:x:WEAPON' } }))
      .toEqual({ gem: { rarity: 'EPIC', stats: ['ATTACK_PERCENT', 'CRIT_CHANCE'] }, seal: { rarity: 'RARE', stat: 'PENETRATION' }, kits: { p0: null, p1: 'EPIC', p2: null } });
    expect(normaliseForge(forgeOfState({ socket: { gem: 'godstone_weapon:RARE:flurry' }, seal: 7 }))).toBeNull();
  });
  it("reads the Rift Core's second stone place, open only on a true flag (riftSocketOf 3.0.9 L990271)", () => {
    const load = (riftSocket) => {
      const profile = JSON.parse(JSON.stringify(warrior73));
      profile.forge = { base1: null, base2: null, rift: { RIFT_CORE: { riftSocket } } };
      return gameProfileToCharacter(profile, { now: '2026-12-24T00:00:00Z' }).equipment.oblivion.riftSocket;
    };
    expect(load({ open: true, stone: 'es-1' })).toEqual({ stone: 'es-1' });
    expect(load({ open: true, stone: '' })).toEqual({ stone: null });
    expect(load({ open: 1, stone: 'es-1' })).toBeUndefined();
    expect(load(undefined)).toBeUndefined();
  });
  it('puts each piece on the item or the slot it is bound to, and a permanent socket silences the item\'s', () => {
    const load = (p) => normaliseCharacter(gameProfileToCharacter(p, { now: '2026-12-16T00:00:00Z' }));
    const plain = load(warrior73);
    expect(JSON.stringify(plain.equipment)).not.toContain('"forge"');
    const profile = JSON.parse(JSON.stringify(warrior73));
    profile.equipment.WEAPON.forge = { socket: { maxRarity: 'RARE', gem: 'gem_opal:RARE:ATTACK_SPEED' }, kits: { p0: 'enhancement_kit_temp:COMMON:x:WEAPON' } };
    const own = load(profile);
    expect(own.equipment.set1.items.WEAPON.forge).toEqual({ gem: { rarity: 'RARE', stats: ['ATTACK_SPEED'] }, kits: { p0: 'COMMON' } });
    profile.forge = { base1: { WEAPON: { socket: { maxRarity: 'EPIC' }, seal: 'seal_vital_perm:EPIC:LIFESTEAL:WEAPON' } }, base2: null, rift: null };
    const eq = load(profile);
    expect(eq.equipment.set1.items.WEAPON.forge).toEqual({ kits: { p0: 'COMMON' } });
    expect(eq.equipment.set1.forge).toEqual({ WEAPON: { seal: { rarity: 'EPIC', stat: 'LIFESTEAL' } } });
    expect(eq.equipment.set2).not.toHaveProperty('forge');
    expect(normaliseCharacter(JSON.parse(JSON.stringify(eq))).equipment).toEqual(eq.equipment);
    // an update that only changes what is on the slot is not "unchanged"
    const same = { ...eq, equipment: { ...eq.equipment, set1: { ...eq.equipment.set1, forge: undefined } } };
    expect(describeProfileUpdate(same, eq).lines.join()).toContain('gear changed in Set 1: 1 slot');
  });
});
