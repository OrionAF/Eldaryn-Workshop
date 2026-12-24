import { describe, it, expect } from 'vitest';
import { overviewTiles } from './overviewTiles.js';
import { POWER_TERMS } from '../engine/power.js';
import { normaliseCharacter } from '../model/index.js';
import { pageById } from '../routes.js';

const make = (patch = {}) => normaliseCharacter({ id: 'c', name: 'A', class: 'WARRIOR', level: 60, ...patch });
const byId = (c, opts) => Object.fromEntries(overviewTiles(c, opts).map((t) => [t.id, t]));

describe('overviewTiles', () => {
  it('has one tile per Combat Power term except the level, each on a page that exists', () => {
    const tiles = overviewTiles(make());
    expect(tiles.map((t) => t.term).sort()).toEqual(POWER_TERMS.filter((t) => t !== 'level').sort());
    for (const t of tiles) expect(pageById(t.page.split('/').slice(0, 2).join('/'))).not.toBeNull();
  });

  it('marks what the preset leaves free', () => {
    const t = byId(make());
    for (const id of ['gear', 'stones', 'talents', 'sigils', 'pet', 'mount', 'relics', 'awakening', 'transcendence']) expect(t[id].missing, id).toBe(true);
    expect(t.gear.line).toBe('Gear Set 1, 0 of 9 slots');
    expect(t.pet.line).toBe('None equipped');
  });

  it('says at which level a locked system opens, and nothing else', () => {
    const t = byId(make({ level: 10 }));
    expect(t.talents).toMatchObject({ locked: 15, line: '', note: null, art: [], missing: false });
    expect(t.mount.locked).toBe(40);
    expect(t.awakening.locked).toBe(45);
    expect(t.transcendence.locked).toBe(55);
    expect(t.gear.locked).toBeNull();
  });

  it('reads the gear set the preset uses, and the Oblivion set in that realm', () => {
    const item = { rarity: 'EPIC', itemLevel: 50, primaryStats: { attack: 1, hp: 1 }, secondaryStats: [] };
    const c = make({ equipment: { set1: { items: { HEAD: item, CHEST: { ...item, itemLevel: 60 } } } }, oblivion: { unlocked: true, level: 1 } });
    const t = byId(c);
    expect(t.gear.line).toBe('Gear Set 1, 2 of 9 slots');
    expect(t.gear.note).toBe('Average item level 55');
    expect(t.gear.art.map((a) => a.rarity)).toEqual(['Epic', 'Epic']);
    const rift = byId(c, { realm: 'oblivion' });
    expect(rift.gear.line).toBe('Oblivion set, 0 of 12 slots');
    expect(rift.stones.note).toContain('Rift stones');
  });
});
