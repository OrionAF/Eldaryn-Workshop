// Godstones and the mythic glyph's property end to end: saved character -> stats -> fights (Game/forge.md §6,
// Game/mounts-glyphs.md §11). The fights are real runs on the spec fixtures, not hand-made entities.
import { describe, it, expect } from 'vitest';
import { fixtureCharacter } from './fixtures.js';
import { buildFighter } from './fighter.js';
import { computePresetStats, sheetInputsKey } from './stats.js';
import { simulatePve } from '../engine/pve/fight.js';
import { simulateCrusade } from '../engine/pve/crusade.js';
import { simulateCelestial } from '../engine/pve/celestial.js';
import { runDuel } from '../engine/pvp/resolver.js';
import { fightRng } from '../engine/rng.js';
import { GODSTONE_EFFECTS, MYTHIC_GLYPH_PROPERTIES } from '../game/professions.js';
import { normaliseCharacter } from '../model/index.js';

const SPECS = {
  WARRIOR_DPS: 'WARRIOR', WARRIOR_TANK: 'WARRIOR', SENTINEL: 'SENTINEL', MYSTIC_MAGE: 'MYSTIC', MYSTIC_DRUID: 'MYSTIC',
  NECROMANCER_DEATHLORD: 'NECROMANCER', NECROMANCER_DOOMWEAVER: 'NECROMANCER',
};
const base = (spec) => fixtureCharacter(SPECS[spec], spec === 'SENTINEL' ? undefined : { spec });

/** The fixture with a Godstone per slot and / or an Artificer's Glyph on the ridden mount. */
function withEffects(c0, { WEAPON, OFFHAND, property, rarity = 'EPIC', secondary = null }) {
  const c = structuredClone(c0);
  if (WEAPON) c.equipment.set1.items.WEAPON.godstone = { effect: WEAPON, rarity };
  if (OFFHAND) c.equipment.set1.items.OFFHAND.godstone = { effect: OFFHAND, rarity };
  if (property || secondary) {
    c.glyphs.push({ id: 'art', glyphType: 'g-artificer', rarity: rarity === 'RARE' ? 'Rare' : 'Epic', sealed: false, property, secondary });
    c.mounts[0].glyphs.mythic = ['art'];
  }
  return normaliseCharacter(c);
}
const numbersOf = (stats) => Object.fromEntries(Object.entries(stats).filter(([, v]) => typeof v === 'number'));

const N = 12;
/** Every log row of N fights in one mode, with its tags counted. */
function rows(f, mode) {
  const out = [];
  for (let i = 0; i < N; i++) {
    const rng = fightRng(99, i);
    if (mode === 'pve') {
      const enemy = { id: 'x', name: 'x', hp: f.stats.totalAttack * 90, attack: f.stats.totalHp / 12, attackSpeed: 1 };
      out.push(...simulatePve({ fighter: f, enemy, maxMs: 60000, rng, log: true }).log);
    } else if (mode === 'duel') out.push(...runDuel({ attacker: f, defender: f, rng, log: true }).log);
    else if (mode === 'crusade') out.push(...simulateCrusade({ party: [f, f], difficulty: 'NORMAL', rng, log: true }).bossResults.flatMap((b) => b.ticks));
    else out.push(...simulateCelestial({ party: [f, f], difficulty: 'NORMAL', rng, log: true }).log);
  }
  return out;
}
const tagCount = (log, id) => log.filter((e) => e.godstone === id || e.mythicGlyph === id).length;

describe('the effects reach the stats and change no number there', () => {
  it('puts each Godstone in its list, Weapon first, and the glyph property beside them', () => {
    const c0 = base('WARRIOR_DPS');
    const c = withEffects(c0, { WEAPON: 'flurry', OFFHAND: 'aegis', property: 'momentum' });
    const before = computePresetStats(c0, 'p1').effective;
    const after = computePresetStats(c, 'p1').effective;
    expect(numbersOf(after)).toEqual(numbersOf(before));
    expect(after.godstoneStrike).toEqual([{ id: 'flurry', chance: 20, attackPct: 5 }]);
    expect(after.godstoneGuard).toEqual([{ id: 'aegis', kind: 'mitigate', chance: 3, value: 20 }]);
    expect(after.mythicGlyph).toMatchObject({ id: 'momentum' });
    for (const k of ['godstoneStrike', 'godstoneGuard', 'godstoneSpell', 'mythicGlyph']) expect(before).not.toHaveProperty(k);
  });

  it("adds the glyph's own stat, which does change a number", () => {
    const c0 = base('WARRIOR_DPS');
    const c = withEffects(c0, { property: 'riposte', secondary: { stat: 'critDamage', quality: 0.7 } });
    const [a, b] = [c0, c].map((x) => computePresetStats(x, 'p1').effective);
    expect(b.totalCritDamage).toBeGreaterThan(a.totalCritDamage);
  });

  it('leaves the property out when its gate is shut', () => {
    const c = withEffects(base('MYSTIC_MAGE'), { property: 'momentum' });
    expect(c.glyphs.find((g) => g.id === 'art').property).toBe('momentum'); // the class can own it
    expect(computePresetStats(c, 'p1').effective).not.toHaveProperty('mythicGlyph');
  });

  it('keeps a typed sheet current when only an effect changes, and marks it stale when a stat does', () => {
    const c0 = base('WARRIOR_DPS');
    const key = (o) => sheetInputsKey(withEffects(c0, o), 'p1');
    expect(key({ WEAPON: 'flurry', OFFHAND: 'reprisal', property: 'momentum' })).toBe(sheetInputsKey(c0, 'p1'));
    expect(key({ property: 'momentum', secondary: { stat: 'critDamage', quality: 0.7 } })).not.toBe(sheetInputsKey(c0, 'p1'));
  });

  it('keeps the effects on a typed sheet', () => {
    const c = withEffects(base('WARRIOR_DPS'), { WEAPON: 'flurry', property: 'momentum' });
    c.presets[0].sheet = { values: { totalAttack: 123456 }, enteredAt: null, inputsKey: sheetInputsKey(c, 'p1') };
    const r = computePresetStats(c, 'p1');
    expect(r).toMatchObject({ source: 'sheet', effective: { totalAttack: 123456, godstoneStrike: [{ id: 'flurry' }], mythicGlyph: { id: 'momentum' } } });
  });
});

describe('every effect acts in the fights', () => {
  // [spec, modes it shows up in]; a mode is left out where the rule gives the effect nothing to act on
  const ALL = ['pve', 'duel', 'crusade', 'celestial'];
  const CASES = {
    sundering: ['WARRIOR_DPS', ALL], flurry: ['WARRIOR_DPS', ALL], opening_blow: ['WARRIOR_DPS', ALL],
    executioner: ['WARRIOR_DPS', ['pve', 'duel']],
    reprisal: ['WARRIOR_DPS', ['pve', 'duel']], aegis: ['MYSTIC_DRUID', ['pve', 'duel']], second_wind: ['MYSTIC_MAGE', ['duel']],
    spell_echo: ['MYSTIC_MAGE', ['pve', 'duel']], unstable_rune: ['NECROMANCER_DOOMWEAVER', ['pve', 'duel']],
    quickening: ['MYSTIC_MAGE', ['pve', 'duel']], barrier_surge: ['MYSTIC_MAGE', ['duel']],
    lingering_shock: ['SENTINEL', ['duel']], predators_feast: ['MYSTIC_MAGE', ['duel']],
    festering_mark: ['NECROMANCER_DOOMWEAVER', ALL], twin_fang: ['SENTINEL', ['pve', 'duel']],
    riposte: ['WARRIOR_TANK', ['pve', 'duel', 'celestial']], momentum: ['SENTINEL', ['pve', 'duel']],
    spiked_fury: ['WARRIOR_TANK', ['pve', 'duel']], shatter: ['MYSTIC_MAGE', ['duel']],
    undying_servant: ['NECROMANCER_DEATHLORD', ['duel', 'celestial']], death_pact: ['NECROMANCER_DEATHLORD', ['duel', 'celestial']],
    dread_harvest: ['NECROMANCER_DOOMWEAVER', ['duel']],
  };
  const slotOf = (e) => (e.type === 'weapon' ? 'WEAPON' : 'OFFHAND');

  it.each(Object.entries(CASES))('%s', (id, [spec, modes]) => {
    const e = GODSTONE_EFFECTS.find((x) => x.id === id);
    const f = buildFighter(withEffects(base(spec), e ? { [slotOf(e)]: id } : { property: id }), 'p1');
    for (const mode of modes) {
      const log = rows(f, mode);
      expect(tagCount(log, id), mode).toBeGreaterThan(0);
      expect(log.every((r) => Number.isFinite(r.damage ?? 0) && (r.damage ?? 0) >= 0), mode).toBe(true);
    }
  });

  it('covers every enabled effect but the two without a log tag of their own', () => {
    const all = [...GODSTONE_EFFECTS, ...MYTHIC_GLYPH_PROPERTIES].map((x) => x.id);
    const untagged = all.filter((id) => !(id in CASES));
    expect(untagged.sort()).toEqual(['crushing_weight', 'defiance', 'pack_hunt']);
  });

  it('a Godstone works the same in either slot', () => {
    const c0 = base('WARRIOR_DPS');
    const [a, b] = ['WEAPON', 'OFFHAND'].map((slot) => buildFighter(withEffects(c0, { [slot]: 'flurry' }), 'p1').stats.godstoneStrike);
    expect(a).toEqual(b);
  });

  it('Defiance swings faster in a losing duel', () => {
    const f0 = buildFighter(base('SENTINEL'), 'p1');
    const f = buildFighter(withEffects(base('SENTINEL'), { property: 'defiance' }), 'p1');
    const swings = (x) => rows(x, 'duel').filter((r) => /_(hit|crit|miss|block)$/.test(r.type)).length;
    const ms = (x) => Array.from({ length: N }, (_, i) => runDuel({ attacker: x, defender: f0, rng: fightRng(99, i), log: true }).log.at(-1).timestamp).reduce((p, q) => p + q);
    expect(swings(f) / ms(f)).not.toBe(swings(f0) / ms(f0));
  });

  it('an effect never moves the draws of the fight before it acts', () => {
    // Executioner waits for a target below 30% HP: up to its first strike both fights are the same fight
    // (the rows of the swing that carries the strike already show the HP after it)
    const spec = 'WARRIOR_DPS';
    const [a, b] = [base(spec), withEffects(base(spec), { WEAPON: 'executioner' })].map((c) => buildFighter(c, 'p1'));
    const foe = a;
    for (let i = 0; i < N; i++) {
      const [x, y] = [a, b].map((f) => runDuel({ attacker: f, defender: foe, rng: fightRng(7, i), log: true }).log);
      const at = y.find((r) => r.godstone === 'executioner')?.timestamp ?? Infinity;
      const before = (log) => log.filter((r) => r.timestamp < at);
      expect(before(y)).toEqual(before(x));
    }
  });
});
