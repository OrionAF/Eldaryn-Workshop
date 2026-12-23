import { describe, it, expect } from 'vitest';
import {
  resolveMythicGlyphProc, mythicGlyphRarityOf, createMythicRuntime, mythicTargetState, mythicCcMs, mythicCcTag, mythicSpellMods,
  mythicDebuffTickMod, mythicPartyDebuffTickMod, combineMythicDebuffMods, mythicScaleDamage, mythicDefiance, foldMythicIntoAttacker,
  rollMythicRiposte, consumeMythicRiposte, mythicMomentumCritBonus, advanceMythicMomentum, rollMythicTwinFang, rollMythicSpikedFury,
  rollMythicCrushingWeight, mythicShatter, mythicDeathPactDamage, attachMythicGlyphToMinion,
} from './mythicGlyph.js';
import { MYTHIC_GLYPH_PROPERTIES, mythicGlyphProperty } from '../../game/professions.js';

const fixed = (v) => { const f = () => v; f.lane = () => f; return f; };
const noDraw = (() => { const f = () => { throw new Error('drew a number'); }; f.lane = () => f; return f; })();
const proc = (id, ctx = {}) => resolveMythicGlyphProc(id, 'EPIC', { playerClass: 'WARRIOR', activeSpec: null, form: null, ...ctx });
const rt = (id, rng = noDraw, ctx) => createMythicRuntime({ mythicGlyph: proc(id, ctx) }, rng);
const CALM = mythicTargetState(0, 0, 0);
const FEARED = mythicTargetState(0, 500, 0);

describe('resolveMythicGlyphProc', () => {
  it('reads anything below Epic as Rare and the rest as Epic', () => {
    expect(['COMMON', 'Rare', 'EPIC', 'Divine', undefined].map(mythicGlyphRarityOf)).toEqual(['RARE', 'RARE', 'EPIC', 'EPIC', 'EPIC']);
  });
  it('needs the gate of its own class only', () => {
    const gated = MYTHIC_GLYPH_PROPERTIES.filter((p) => p.gate);
    expect(gated.length).toBeGreaterThan(0);
    expect(resolveMythicGlyphProc('death_pact', 'EPIC', { playerClass: 'NECROMANCER', activeSpec: 'NECROMANCER_DOOMWEAVER' })).toBeNull();
    expect(resolveMythicGlyphProc('death_pact', 'EPIC', { playerClass: 'NECROMANCER', activeSpec: 'NECROMANCER_DEATHLORD' })).toMatchObject({ id: 'death_pact', value: 25, capPct: 15 });
    expect(resolveMythicGlyphProc('momentum', 'EPIC', { playerClass: 'SENTINEL' })).not.toBeNull();
  });
  it('Defiance gives swings or spells by class', () => {
    const stat = (playerClass, activeSpec) => resolveMythicGlyphProc('defiance', 'RARE', { playerClass, activeSpec }).defianceStat;
    expect([stat('WARRIOR'), stat('SENTINEL'), stat('MYSTIC', 'MYSTIC_DRUID'), stat('MYSTIC', 'MYSTIC_MAGE'), stat('NECROMANCER')])
      .toEqual(['ATTACK_SPEED', 'ATTACK_SPEED', 'ATTACK_SPEED', 'SPELL_DAMAGE', 'SPELL_DAMAGE']);
  });
  it('gives nothing for an unknown property', () => {
    expect(resolveMythicGlyphProc('nope', 'EPIC', {})).toBeNull();
  });
});

describe('the properties', () => {
  const value = (id) => mythicGlyphProperty(id).value.EPIC;

  it('change nothing and draw nothing without a runtime', () => {
    const e = { attack: 10, attackSpeed: 1, lifesteal: 5 };
    expect(createMythicRuntime({}, noDraw)).toBeNull();
    expect(foldMythicIntoAttacker(e, null, FEARED, mythicDefiance(null, 1, 100))).toBe(e);
    expect(mythicCcMs(null, 1000)).toBe(1000);
    expect(mythicSpellMods(null, FEARED)).toBeUndefined();
    expect(mythicShatter(null, 0, 100, 0, 0, 100)).toBe(0);
    expect(rollMythicSpikedFury(null, 100, 2, 50)).toEqual({ damage: 50, crit: false });
  });

  it('Lingering Shock lengthens what the owner applies', () => {
    const r = rt('lingering_shock');
    const ms = mythicCcMs(r, 1000);
    expect(ms).toBe(Math.round(1000 * (1 + value('lingering_shock') / 100)));
    expect([mythicCcTag(r, 1000, ms), mythicCcTag(r, 1000, 1000)]).toEqual(['lingering_shock', undefined]);
  });

  it('Pack Hunt and Predator\'s Feast read the target', () => {
    const e = { attack: 1000, attackSpeed: 1, lifesteal: 10 };
    const none = mythicDefiance(null, 1, 1);
    const pack = rt('pack_hunt', noDraw, { playerClass: 'MYSTIC', activeSpec: 'MYSTIC_DRUID', form: 'WOLF' });
    expect(foldMythicIntoAttacker(e, pack, CALM, none)).toBe(e);
    expect(foldMythicIntoAttacker(e, pack, FEARED, none).attack).toBe(Math.floor(1000 * (1 + value('pack_hunt') / 100)));
    expect(foldMythicIntoAttacker(e, rt('predators_feast'), mythicTargetState(0, 0, 10), none).lifesteal).toBeCloseTo(10 * (1 + value('predators_feast') / 100));
  });

  it('Defiance acts below its HP threshold', () => {
    const r = rt('defiance');
    const at = r.proc.param;
    expect(mythicDefiance(r, at, 100)).toEqual({ attackSpeedPct: 0, spellDamage: 0 });
    expect(mythicDefiance(r, at - 1, 100)).toEqual({ attackSpeedPct: value('defiance'), spellDamage: 0 });
    expect(mythicDefiance(r, 0, 100)).toEqual({ attackSpeedPct: 0, spellDamage: 0 });
  });

  it('Riposte arms once and is spent once', () => {
    const r = rt('riposte', fixed(0));
    expect([consumeMythicRiposte(r), rollMythicRiposte(r), rollMythicRiposte(r), consumeMythicRiposte(r), consumeMythicRiposte(r)])
      .toEqual([false, true, false, true, false]);
  });

  it('Momentum stacks on crits up to its cap and resets on a plain hit', () => {
    const r = rt('momentum');
    for (let i = 0; i < 20; i++) advanceMythicMomentum(r, true);
    expect(mythicMomentumCritBonus(r)).toBeCloseTo((r.proc.param * value('momentum')) / 100);
    advanceMythicMomentum(r, false);
    expect(mythicMomentumCritBonus(r)).toBe(0);
  });

  it('Twin Fang and Spiked Fury crit with a share of the Crit Chance', () => {
    const share = value('twin_fang') / 100;
    expect(rollMythicTwinFang(rt('twin_fang', fixed((50 * share) / 100 - 0.001)), 50)).toBe(true);
    expect(rollMythicTwinFang(rt('twin_fang', fixed((50 * share) / 100 + 0.001)), 50)).toBe(false);
    expect(rollMythicSpikedFury(rt('spiked_fury', fixed(0)), 50, 2, 101)).toEqual({ damage: 202, crit: true });
  });

  it('Crushing Weight is not rolled when the first stack already stuns', () => {
    const c = { playerClass: 'MYSTIC', activeSpec: 'MYSTIC_DRUID', form: 'BEAR' };
    expect(rollMythicCrushingWeight(rt('crushing_weight', noDraw, c), 5, 5)).toBe(false);
    expect(rollMythicCrushingWeight(rt('crushing_weight', fixed(0), c), 1, 5)).toBe(true);
  });

  it('Shatter is capped by the target and waits for its cooldown', () => {
    const r = rt('shatter', noDraw, { playerClass: 'MYSTIC', activeSpec: 'MYSTIC_MAGE' });
    const { capPct, cooldownMs } = r.proc;
    expect(mythicShatter(r, 0, 1e9, 0, 0, 10000)).toBe((10000 * capPct) / 100);
    expect(mythicShatter(r, cooldownMs - 1, 1e9, 0, 0, 10000)).toBe(0);
    expect(mythicShatter(r, cooldownMs, 1000, 0, 0, 1e9)).toBe(Math.floor((1000 * value('shatter')) / 100));
  });

  it('Death Pact bursts for at most its share of the target; the minion fields follow the property', () => {
    expect(mythicDeathPactDamage(1e9, 0, 1000, 15)).toBe(150);
    expect(mythicDeathPactDamage(0, 0, 1000, 15)).toBe(0);
    const ctx = { playerClass: 'NECROMANCER', activeSpec: 'NECROMANCER_DEATHLORD' };
    const minion = {};
    attachMythicGlyphToMinion(minion, rt('undying_servant', noDraw, ctx));
    expect(minion).toEqual({ mythicUndying: { durationMs: 2500, cooldownMs: 20000, invulnMs: 0, cooldownLeftMs: 0 } });
  });
});

describe('damage over time', () => {
  it('Festering Mark boosts every tick, Dread Harvest a feared target\'s', () => {
    const f = rt('festering_mark');
    expect(mythicDebuffTickMod(f, CALM).mult({})).toBe(1 + f.proc.value / 100);
    const d = rt('dread_harvest', noDraw, { playerClass: 'NECROMANCER', activeSpec: 'NECROMANCER_DOOMWEAVER' });
    expect(mythicDebuffTickMod(d, CALM)).toBeUndefined();
    expect(mythicDebuffTickMod(d, FEARED).id).toBe('dread_harvest');
  });
  it('in a party, an instance without feeders is boosted only when the member is alone', () => {
    const f = rt('festering_mark');
    expect(mythicPartyDebuffTickMod(f, CALM, 0, false).mult({})).toBe(1);
    expect(mythicPartyDebuffTickMod(f, CALM, 0, true).mult({})).toBe(1 + f.proc.value / 100);
  });
  it('several seats: the first member that boosts the instance', () => {
    const mods = [{ id: 'a', mult: () => 1 }, undefined, { id: 'b', mult: () => 1.2 }];
    const m = combineMythicDebuffMods(mods);
    expect([m.mult({}), m.id]).toEqual([1.2, 'b']);
    expect(combineMythicDebuffMods([undefined])).toBeUndefined();
  });
  it('a boosted tick is floored and at least 1', () => {
    expect([mythicScaleDamage(1, 1.2), mythicScaleDamage(11, 1.2), mythicScaleDamage(0, 1.2), mythicScaleDamage(7, 1)]).toEqual([1, 13, 0, 7]);
  });
});
