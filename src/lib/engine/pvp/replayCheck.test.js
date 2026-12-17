import { describe, it, expect } from 'vitest';
import { replayCheck, RULES, MAX_PER_RULE } from './replayCheck.js';
import { runDuel } from './resolver.js';
import { LEGACY_PVP_BALANCE } from './balance.js';
import { fightRng, mulberry32 } from '../rng.js';
import sample from '../__fixtures__/arena-fight.sample.json';
import { plainA, plainD } from './replayCheck.fixtures.js';
import warrior73 from '../../__fixtures__/real/profile-warrior-l73.json';
import mystic50 from '../../__fixtures__/real/profile-mystic-l50.json';
import { godstoneTotals } from '../core/godstones.js';
import { resolveMythicGlyphProc } from '../core/mythicGlyph.js';
import { gameProfileToCharacter } from '../../model/gameProfile.js';
import { normaliseCharacter } from '../../model/index.js';
import { fixtureCharacter } from '../../build/fixtures.js';
import { cloneAsOpponent, opponentFighter, presetDuelFighter } from '../../features/duel.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const status = (rep, rule) => rep.rules.find((r) => r.rule === rule)?.status;
const failing = (rep) => rep.rules.filter((r) => r.status === 'fail').map((r) => r.rule);

// Fighters exercising spells, minions, shields and stacks (as in resolver.test.js).
const fighter = (cls, spec, sigils, o = {}, extra = {}) => ({
  class: cls,
  spec,
  sigils: sigils.map((species) => ({ species, level: 5 })),
  stats: {
    totalHp: 20000, totalAttack: 900, totalAttackSpeed: 1.6, totalDoubleHit: 12, totalCritChance: 25,
    totalCritDamage: 1.8, totalLifesteal: 6, totalHpRegen: 4, totalDamageReduction: 15, totalBlockChance: 8,
    totalMissChance: 0, totalBlindChance: 6, totalParalyzeChance: 4, totalPenetration: 20, totalPvpAttack: 60,
    totalPvpDefense: 80, totalDisruptionChance: 5, totalSpellDamage: 20, totalSpellCritChance: 15,
    totalSpellVamp: 5, totalSpellResist: 10, totalMinionAttack: 10, totalMinionHealth: 10, totalMinionCritChance: 10,
    totalMinionLifesteal: 5, totalSoulLink: 10, totalMinionAttackSpeed: 0, ...o,
  },
  ...extra,
});
const warrior = fighter('WARRIOR', 'WARRIOR_TANK', ['BLADE_OF_JUDGMENT', 'IRON_BASTION', 'HEMORRHAGE', 'BULWARK_OF_THORNS']);
const mystic = fighter('MYSTIC', 'MYSTIC_MAGE', ['ARCANE_SHARD', 'WITHERING_BRAND', 'ARCANE_SURGE'], {},
  { utility: { species: 'ARCANE_BARRIER', level: 5 } });
const necro = fighter('NECROMANCER', 'NECROMANCER_DEATHLORD', ['SOUL_SPIKE', 'GRAVEBORN_VIGOR', 'GRAVE_ROT'], {},
  { utility: { species: 'BONE_SERVANT', level: 5 } });

describe('replayCheck: the synthetic sample', () => {
  it('passes with the fighters; every rule runs', () => {
    const rep = replayCheck(sample, { attacker: plainA, defender: plainD });
    expect(rep.mismatches).toEqual([]);
    expect(rep.ok).toBe(true);
    expect(rep.rules.map((r) => r.rule)).toEqual(RULES);
    for (const r of ['shape', 'terminal', 'max-hp', 'swing-times', 'regen', 'hit-sizes', 'hp-chain']) {
      expect(status(rep, r), r).toBe('pass');
    }
    expect(rep.rules.find((r) => r.rule === 'hit-sizes').checked).toBeGreaterThan(50);
  });

  it('passes without fighters, inferring the swing interval and the hit sizes', () => {
    const rep = replayCheck(sample);
    expect(rep.mismatches).toEqual([]);
    expect(status(rep, 'swing-times')).toBe('pass');
    expect(status(rep, 'hit-sizes')).toBe('pass');
    expect(status(rep, 'spell-casts')).toBe('skipped');
  });

  it('takes the bare result as well as the response body', () => {
    expect(replayCheck(sample.result, { attacker: plainA, defender: plainD }).ok).toBe(true);
  });
});

describe('replayCheck: engine logs are consistent with themselves', () => {
  const pairs = [['mystic-v-warrior', mystic, warrior], ['necro-v-mystic', necro, mystic], ['necro-mirror', necro, necro]];
  for (const [name, a, d] of pairs) {
    it(`${name}: no mismatch over several seeds`, () => {
      for (const seed of [1, 2, 3, 4]) {
        const r = runDuel({ attacker: a, defender: d, rng: mulberry32(seed), log: true });
        const rep = replayCheck({ result: r.result }, { attacker: a, defender: d });
        expect(rep.mismatches, `${name} seed ${seed}`).toEqual([]);
        expect(status(rep, 'spell-casts')).toBe('pass');
      }
    });
  }

  it('opening: the necromancer minion is checked against the sheet', () => {
    const r = runDuel({ attacker: necro, defender: warrior, rng: mulberry32(5), log: true });
    const rep = replayCheck(r.result, { attacker: necro, defender: warrior });
    expect(status(rep, 'opening')).toBe('pass');
    const bad = clone(r.result);
    bad.ticks.find((e) => e.type === 'attacker_minion_summoned').summonReadyMs += 10;
    expect(failing(replayCheck(bad, { attacker: necro, defender: warrior }))).toContain('opening');
  });

  it('plain fighters of random seeds pass, including mutual kills and quick deaths', () => {
    const glass = { ...plainA, stats: { ...plainA.stats, totalHp: 40, totalAttack: 90, totalDamageReduction: 0, totalPvpDefense: 0 } };
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = runDuel({ attacker: glass, defender: glass, rng: mulberry32(seed), log: true });
      expect(replayCheck(r.result, { attacker: glass, defender: glass }).mismatches, `seed ${seed}`).toEqual([]);
    }
  });
});

describe('replayCheck: each rule reports its own mismatch', () => {
  const fit = { attacker: plainA, defender: plainD };
  const tamper = (fn) => { const x = clone(sample); fn(x.result); return replayCheck(x, fit); };
  const swing = (res, type) => res.ticks.findIndex((e) => e.type === type);

  it('shape: malformed response', () => {
    expect(failing(replayCheck({ result: { ticks: 'no' } }))).toEqual(['shape']);
    expect(replayCheck({}).rules.filter((r) => r.status === 'skipped')).toHaveLength(RULES.length - 1);
  });

  it('shape: timestamps going backwards', () => {
    expect(failing(tamper((r) => { r.ticks[10].timestamp = 0; }))).toContain('shape');
  });

  it('max-hp: the x8 pool', () => {
    const rep = tamper((r) => { r.attackerMaxHp = 1000; });
    expect(failing(rep)).toContain('max-hp');
    expect(rep.mismatches.find((m) => m.rule === 'max-hp')).toMatchObject({ expected: 8000, actual: 1000 });
  });

  it('terminal: wrong winner, wrong timeout length', () => {
    expect(failing(tamper((r) => { r.attackerWon = !r.attackerWon; }))).toContain('terminal');
    expect(failing(tamper((r) => { r.ticks.splice(r.ticks.findIndex((e) => e.type === 'time_up'), 1); }))).toContain('terminal');
    expect(failing(tamper((r) => { r.totalDuration += 10; }))).toContain('terminal');
  });

  it('swing-times: a swing moved by one tick', () => {
    const rep = tamper((r) => { r.ticks[swing(r, 'attacker_hit')].timestamp += 10; });
    expect(failing(rep)).toContain('swing-times');
    // and without the fighters: no constant interval fits any more
    const x = clone(sample);
    x.result.ticks[swing(x.result, 'attacker_hit')].timestamp += 10;
    expect(failing(replayCheck(x))).toContain('swing-times');
  });

  it('swing-times: a swing row off the 10 ms grid', () => {
    expect(failing(tamper((r) => { r.ticks[swing(r, 'defender_hit')].timestamp += 3; }))).toContain('swing-times');
  });

  it('regen: pulse off the 100 ms grid, pulse of the wrong size', () => {
    expect(failing(tamper((r) => { r.ticks.find((e) => e.type === 'attacker_regen').timestamp += 10; }))).toContain('regen');
    const rep = tamper((r) => { r.ticks.find((e) => e.type === 'defender_regen').damage += 1; });
    expect(rep.mismatches.find((m) => m.rule === 'regen')).toBeTruthy();
  });

  it('hit-sizes: a hit one point off, a crit that is not a crit', () => {
    expect(failing(tamper((r) => { r.ticks[swing(r, 'attacker_hit')].damage += 1; }))).toContain('hit-sizes');
    const rep = tamper((r) => { r.ticks[swing(r, 'defender_crit')].damage -= 1; });
    expect(rep.mismatches.find((m) => m.rule === 'hit-sizes')).toMatchObject({ message: expect.stringContaining('crit') });
    // without fighters the sizes must still be constant per kind
    const x = clone(sample);
    x.result.ticks[swing(x.result, 'attacker_hit')].damage += 1;
    expect(failing(replayCheck(x))).toContain('hit-sizes');
  });

  it('hp-chain: a hit that heals its target, a final HP that is not the result', () => {
    expect(failing(tamper((r) => { const i = swing(r, 'attacker_hit') + r.ticks.slice(swing(r, 'attacker_hit') + 1).findIndex((e) => e.type === 'attacker_hit') + 1; r.ticks[i].defenderHpAfter = r.defenderMaxHp; }))).toContain('hp-chain');
    expect(failing(tamper((r) => { r.defenderHpRemaining += 8; }))).toContain('hp-chain');
  });

  it('spell-casts: a cast inside the cooldown, a spell the fighter does not carry', () => {
    const r = runDuel({ attacker: mystic, defender: warrior, rng: mulberry32(2), log: true });
    const fits = { attacker: mystic, defender: warrior };
    const x = clone(r.result);
    const casts = x.ticks.filter((e) => e.type === 'attacker_spell_cast');
    expect(casts.length).toBeGreaterThan(1);
    x.ticks.splice(x.ticks.indexOf(casts[0]) + 1, 0, clone(casts[0])); // the same spell again in the same tick
    expect(failing(replayCheck(x, fits))).toContain('spell-casts');
    const y = clone(r.result);
    y.ticks.find((e) => e.type === 'attacker_spell_cast').spell.name = 'Nothing';
    expect(failing(replayCheck(y, fits))).toContain('spell-casts');
  });

  it('caps the listed mismatches per rule, but counts them all', () => {
    const rep = tamper((r) => { for (const e of r.ticks) if (e.type === 'attacker_hit') e.damage += 5; });
    expect(rep.mismatches.filter((m) => m.rule === 'hit-sizes')).toHaveLength(MAX_PER_RULE);
    expect(rep.totalMismatches).toBeGreaterThan(MAX_PER_RULE);
  });
});

describe('replayCheck: a pass means the schedule was compared', () => {
  it('takes one side\'s sheet: that side is held to it, the other only to the log', () => {
    const rep = replayCheck(sample, { attacker: plainA });
    expect(rep.mismatches).toEqual([]);
    expect(status(rep, 'swing-times')).toBe('pass');
    expect(status(rep, 'regen')).toBe('pass');
    const bad = clone(sample);
    for (const e of bad.result.ticks) if (e.type.startsWith('attacker_') && e.timestamp > 0) e.timestamp += 10;
    bad.result.ticks.sort((x, y) => x.timestamp - y.timestamp);
    expect(status(replayCheck(bad, { attacker: plainA }), 'swing-times')).toBe('fail');
    expect(status(replayCheck(sample, { attacker: { ...plainA, stats: { ...plainA.stats, totalHpRegen: 1 } } }), 'regen')).toBe('fail');
  });

  it('reports swing-times and regen as skipped, not pass, when only the grid could be checked', () => {
    const { log } = runDuel({ attacker: mystic, defender: warrior, rng: mulberry32(11), log: true });
    const rep = replayCheck({ result: runDuel({ attacker: mystic, defender: warrior, rng: mulberry32(11), log: true }).result });
    expect(log.length).toBeGreaterThan(0);
    expect(status(rep, 'swing-times')).toBe('skipped');
    expect(status(rep, 'regen')).toBe('skipped');
    expect(rep.rules.find((r) => r.rule === 'swing-times').note).toMatch(/grid only/);
  });

  it('a skip never hides a mismatch found before it', () => {
    const { result } = runDuel({ attacker: mystic, defender: warrior, rng: mulberry32(11), log: true });
    const bad = clone(result);
    const i = bad.ticks.findIndex((e, k) => e.timestamp > 0 && e.type.endsWith('_hit') && bad.ticks[k + 1].timestamp > e.timestamp + 3);
    const swing = bad.ticks[i];
    swing.timestamp += 3; // off the 10 ms grid
    const rep = replayCheck(bad);
    expect(status(rep, 'swing-times')).toBe('fail');
  });
});

describe('replayCheck: regen under a raised HP cap', () => {
  const regenBad = (result, fits) => replayCheck(result, fits).mismatches.filter((m) => m.rule === 'regen');
  const fight = (fits, seed) => runDuel({ ...fits, rng: mulberry32(seed), log: true }).result;
  // pulses that top a side up to a cap above its max HP
  const raisedTopUps = (r, side) => {
    const full = Math.max(...r.ticks.filter((e) => e.type === `${side}_regen`).map((e) => e.damage));
    return r.ticks.filter((e) => e.type === `${side}_regen` && e.damage > 0 && e.damage < full && e[`${side}HpAfter`] > r[`${side}MaxHp`]);
  };

  // an imported level 73 tank whose Iron Bastion raises its max HP from the first second
  const w = gameProfileToCharacter(warrior73);
  const buffed = {
    attacker: presetDuelFighter(normaliseCharacter(fixtureCharacter('WARRIOR')), 'p1', { realm: 'base' }),
    defender: opponentFighter(cloneAsOpponent(w, w.presets[0].id, 'WARRIOR_TANK', 'T')),
  };

  it('a pulse may top up to the cap of a running HP buff', () => {
    const r = fight(buffed, 3);
    expect(raisedTopUps(r, 'defender').map((e) => e.timestamp)).toEqual(expect.arrayContaining([800, 1200]));
    expect(replayCheck({ result: r, won: true }, buffed).mismatches).toEqual([]);
  });

  it('still reports a short pulse that stops anywhere else', () => {
    const r = clone(fight(buffed, 3));
    const e = r.ticks.find((x) => x.timestamp === 800 && x.type === 'defender_regen');
    e.damage -= 1;
    e.defenderHpAfter -= 1; // one short of the cap
    expect(regenBad(r, buffed)).toMatchObject([{ timestamp: 800, actual: e.damage }]);
    e.defenderHpAfter = r.defenderMaxHp; // the unbuffed cap, while the buff runs
    expect(regenBad(r, buffed)).toHaveLength(1);
  });

  it('counts the buff only between its start and end rows', () => {
    const unstarted = clone(fight(buffed, 3));
    unstarted.ticks = unstarted.ticks.filter((e) => e.type !== 'defender_spell_buff_start');
    expect(regenBad(unstarted, buffed).map((m) => m.timestamp)).toEqual([800, 1200]);
    const ended = clone(fight(buffed, 3));
    const start = ended.ticks.findIndex((e) => e.type === 'defender_spell_buff_start' && e.spell.species === 'IRON_BASTION');
    const at = ended.ticks.findIndex((e) => e.timestamp === 1200);
    ended.ticks.splice(at, 0, { ...clone(ended.ticks[start]), timestamp: 1200, type: 'defender_spell_end' });
    expect(regenBad(ended, buffed).map((m) => m.timestamp)).toEqual([1200]);
  });

  it('a pulse may top up to the cap of the Bulwark stacks held before its tick', () => {
    const tank = fighter('WARRIOR', 'WARRIOR_TANK', ['BULWARK_OF_THORNS'], { totalBlockChance: 60, totalHpRegen: 60 });
    const foe = { ...plainA, stats: { ...plainA.stats, totalAttack: 900 } };
    const fits = { attacker: foe, defender: tank };
    let seen = 0;
    for (const seed of [1, 2, 3, 4]) {
      const r = fight(fits, seed);
      const tops = raisedTopUps(r, 'defender');
      seen += tops.length;
      expect(regenBad(r, fits), `seed ${seed}`).toEqual([]);
      if (!tops.length) continue;
      const bad = clone(r);
      for (const e of bad.ticks) e.defenderBulwarkStacks = 0; // the log no longer shows the stacks
      expect(regenBad(bad, fits).length, `seed ${seed}`).toBeGreaterThan(0);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('a Godstone row is not a pulse, but a damage row with the tag is', () => {
    const stones = godstoneTotals([null, { effect: 'second_wind', rarity: 'EPIC' }]);
    const fits = {
      attacker: { ...plainA, stats: { ...plainA.stats, totalAttack: 900 } },
      defender: { ...plainD, stats: { ...plainD.stats, ...stones } },
    };
    for (const seed of [1, 2, 3]) {
      const r = clone(fight(fits, seed));
      const rows = r.ticks.filter((e) => e.type === 'defender_regen' && e.godstone === 'second_wind');
      expect(rows, `seed ${seed}`).toHaveLength(1);
      expect(regenBad(r, fits), `seed ${seed}`).toEqual([]);
      rows[0].damage = 1;
      expect(regenBad(r, fits).length, `seed ${seed}`).toBeGreaterThan(0);
    }
  });
});

const failsOf = (rule) => (result, fits) => replayCheck(result, fits).mismatches.filter((m) => m.rule === rule);

describe('replayCheck: hit sizes through the fight', () => {
  const sizesBad = failsOf('hit-sizes');
  const fight = (fits, rng, o) => runDuel({ ...fits, rng, log: true, ...o }).result;
  const landed = (r, type, pred = () => true) => r.ticks.filter((e) => e.type === type && pred(e));
  // a long plain duel with every swing landing, the attacker carrying `extra`
  const long = (a = {}, d = {}) => ({
    attacker: { ...plainA, stats: { ...plainA.stats, totalAttack: 200, totalCritChance: 50, ...a } },
    defender: { ...plainD, stats: { ...plainD.stats, totalHp: 50000, totalMissChance: 0, ...d } },
  });
  // both directions of one point must be reported, and nothing else
  const heldTo = (r, fits, e) => {
    for (const by of [1, -1]) {
      e.damage += by;
      expect(sizesBad(r, fits)).toMatchObject([{ timestamp: e.timestamp, actual: e.damage, expected: e.damage - by }]);
      e.damage -= by;
    }
  };

  it('a hit after 40 s deals double: the level 50 Mystic against itself', () => {
    const c = normaliseCharacter(gameProfileToCharacter(mystic50));
    const me = presetDuelFighter(c, c.presets.find((p) => p.name === 'Preset 2').id, { realm: 'base' });
    const fits = { attacker: me, defender: me };
    const r = fight(fits, fightRng(1, 0));
    expect(landed(r, 'attacker_hit', (e) => e.timestamp === 40790)).toMatchObject([{ damage: 24 }]);
    expect(replayCheck(r, fits).mismatches).toEqual([]);
    expect(replayCheck(r).mismatches).toEqual([]); // the log alone
    const late = landed(r, 'attacker_hit', (e) => e.timestamp === 40790)[0];
    late.damage = 12; // the size before 40 s
    expect(sizesBad(r, fits)).toMatchObject([{ timestamp: 40790, expected: 24, actual: 12 }]);
    expect(sizesBad(r)).toHaveLength(1);
    late.damage = 24;
    landed(r, 'attacker_hit')[0].damage = 24; // doubled too early
    expect(sizesBad(r, fits)).toMatchObject([{ expected: 12, actual: 24 }]);
    expect(sizesBad(r).length).toBeGreaterThan(0);
  });

  it('a fight on the flat x8 pool has no late-fight damage', () => {
    const fits = long();
    const r = fight(fits, mulberry32(3), { balance: LEGACY_PVP_BALANCE });
    const late = landed(r, 'attacker_hit', (e) => e.timestamp > 40000);
    expect(late.length).toBeGreaterThan(0);
    expect(sizesBad(r, fits)).toEqual([]);
    expect(sizesBad(r)).toEqual([]);
    late[0].damage *= 2;
    expect(sizesBad(r, fits)).toHaveLength(1);
    expect(sizesBad(r).length).toBeGreaterThan(0);
  });

  it('Godstones: a strike has its own size, Aegis cuts the hit it tags', () => {
    const fits = long(
      godstoneTotals([{ effect: 'flurry', rarity: 'EPIC' }, { effect: 'opening_blow', rarity: 'RARE' }]),
      godstoneTotals([null, { effect: 'aegis', rarity: 'EPIC' }]),
    );
    const seen = new Set();
    for (const seed of [1, 2, 3, 4]) {
      const r = fight(fits, mulberry32(seed));
      expect(sizesBad(r, fits), `seed ${seed}`).toEqual([]);
      expect(sizesBad(r), `seed ${seed}`).toEqual([]);
      for (const id of ['flurry', 'opening_blow', 'aegis']) {
        const e = r.ticks.find((x) => x.type === 'attacker_hit' && x.godstone === id);
        if (!e) continue;
        seen.add(id);
        heldTo(r, fits, e);
        delete e.godstone; // a size only the stone explains
        expect(sizesBad(r, fits), id).toHaveLength(1);
        e.godstone = id;
      }
    }
    expect([...seen].sort()).toEqual(['aegis', 'flurry', 'opening_blow']);
    // a stone the sheets do not carry
    const r = fight(long(), mulberry32(1));
    landed(r, 'attacker_hit')[0].godstone = 'aegis';
    expect(sizesBad(r, long())).toHaveLength(1);
  });

  it('mythic glyphs: Momentum grows a run of crits, Twin Fang crits the double hit', () => {
    const glyph = (id) => ({ mythicGlyph: resolveMythicGlyphProc(id, 'EPIC', { playerClass: 'WARRIOR', activeSpec: 'WARRIOR_TANK' }) });
    const momentum = long(glyph('momentum'));
    const r = fight(momentum, mulberry32(1));
    const crits = landed(r, 'attacker_crit', (e) => e.mythicGlyph === 'momentum');
    expect(new Set(crits.map((e) => e.damage)).size).toBeGreaterThan(2);
    expect(sizesBad(r, momentum)).toEqual([]);
    expect(sizesBad(r)).toEqual([]);
    heldTo(r, momentum, crits[0]);

    const twin = long({ ...glyph('twin_fang'), totalDoubleHit: 60 });
    const q = fight(twin, mulberry32(1));
    const fangs = landed(q, 'attacker_crit', (e) => e.doubleHit);
    expect(fangs.length).toBeGreaterThan(0);
    expect(sizesBad(q, twin)).toEqual([]);
    expect(sizesBad(q)).toEqual([]);
    heldTo(q, twin, fangs[0]);
  });

  it('Pack Hunt: hits are bigger only while the target is feared', () => {
    const wolf = {
      ...plainA, class: 'MYSTIC', spec: 'MYSTIC_DRUID', form: 'WOLF',
      stats: {
        ...plainA.stats, totalAttack: 200, totalDisruptionChance: 30,
        mythicGlyph: resolveMythicGlyphProc('pack_hunt', 'EPIC', { playerClass: 'MYSTIC', activeSpec: 'MYSTIC_DRUID', form: 'WOLF' }),
      },
    };
    const fits = { attacker: wolf, defender: long().defender };
    const r = fight(fits, mulberry32(2));
    expect(landed(r, 'defender_feared').length).toBeGreaterThan(0);
    expect(new Set(landed(r, 'attacker_hit', (e) => e.timestamp <= 40000).map((e) => e.damage)).size).toBe(2);
    expect(sizesBad(r, fits)).toEqual([]);
    expect(sizesBad(r)).toEqual([]);
    const calm = clone(r);
    calm.ticks = calm.ticks.filter((e) => e.type !== 'defender_feared');
    expect(sizesBad(calm, fits).length).toBeGreaterThan(0);
  });
});

describe('replayCheck: a cooldown cut by Quickening', () => {
  const castsBad = failsOf('spell-casts');
  const stones = godstoneTotals([{ effect: 'quickening', rarity: 'EPIC' }]);
  const quick = { ...mystic, stats: { ...mystic.stats, totalHp: 200000, ...stones } };
  const fits = { attacker: quick, defender: { ...warrior, stats: { ...warrior.stats, totalHp: 200000 } } };
  // the first quickened cast that the same spell follows sooner than its full cooldown allows
  const early = () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { result } = runDuel({ ...fits, rng: mulberry32(seed), log: true });
      const casts = result.ticks.filter((e) => e.type === 'attacker_spell_cast');
      for (const cast of casts.filter((e) => e.godstone === 'quickening')) {
        const next = casts.find((e) => e.spell.name === cast.spell.name && e.timestamp > cast.timestamp);
        if (next && next.timestamp - cast.timestamp < cast.godstoneValue * 1.5) return { result, cast, next };
      }
    }
    throw new Error('no quickened recast in 20 seeds');
  };

  it('the next cast may come after the cut cooldown, not before', () => {
    const { result, cast, next } = early();
    expect(castsBad(result, fits)).toEqual([]);
    const at = next.timestamp;
    const moved = clone(result);
    const row = moved.ticks.splice(result.ticks.indexOf(next), 1)[0];
    row.timestamp = cast.timestamp + cast.godstoneValue - 10; // one tick inside the cut cooldown
    moved.ticks.splice(moved.ticks.findIndex((e) => e.timestamp > row.timestamp), 0, row);
    expect(row.timestamp).toBeLessThan(at);
    expect(castsBad(moved, fits)[0]).toMatchObject({ timestamp: row.timestamp, expected: `>= ${cast.timestamp + cast.godstoneValue}` });
  });

  it('reports an early cast without the tag, a wrong cooldown on the tag, and a stone the sheet lacks', () => {
    const { result, cast, next } = early();
    const i = result.ticks.indexOf(cast);
    const untagged = clone(result);
    delete untagged.ticks[i].godstone;
    delete untagged.ticks[i].godstoneValue;
    expect(castsBad(untagged, fits)).toMatchObject([{ timestamp: next.timestamp, message: expect.stringContaining('too early') }]);
    const wrong = clone(result);
    wrong.ticks[i].godstoneValue -= 10;
    expect(castsBad(wrong, fits)).toMatchObject([{ timestamp: cast.timestamp, expected: cast.godstoneValue, actual: cast.godstoneValue - 10 }]);
    const bare = { ...quick, stats: { ...quick.stats, godstoneSpell: undefined } };
    expect(castsBad(result, { ...fits, attacker: bare }).map((m) => m.timestamp)).toContain(cast.timestamp);
  });
});

describe('replayCheck: the swing clock under Defiance and a killing spell', () => {
  const swingsBad = failsOf('swing-times');
  const isSwing = (e) => ['defender_hit', 'defender_crit', 'attacker_block'].includes(e.type) && !e.doubleHit;

  // the defender's HP goes below 30% during the fight
  const defiance = resolveMythicGlyphProc('defiance', 'EPIC', { playerClass: 'SENTINEL', activeSpec: 'SENTINEL_DISRUPTION' });
  const slow = {
    attacker: { ...plainA, stats: { ...plainA.stats, totalHp: 50000, totalAttack: 200 } },
    defender: { ...plainD, stats: { ...plainD.stats, totalAttackSpeed: 2, totalHpRegen: 0, mythicGlyph: defiance } },
  };

  it('Defiance shortens the interval while HP is low', () => {
    for (const seed of [1, 2, 3, 4]) {
      const r = runDuel({ ...slow, rng: mulberry32(seed), log: true }).result;
      const at = r.ticks.filter(isSwing).map((e) => e.timestamp);
      const gaps = new Set(at.slice(1).map((t, i) => t - at[i]));
      expect(gaps.has(500), `seed ${seed}`).toBe(true);
      expect(Math.min(...gaps), `seed ${seed}`).toBeLessThan(450);
      expect(swingsBad(r, slow), `seed ${seed}`).toEqual([]);
      expect(swingsBad(r), `seed ${seed}`).toEqual([]); // the log alone
      // the same log without the glyph on the sheet, and with one low-HP swing a tick late
      const bare = { ...slow, defender: { ...slow.defender, stats: { ...slow.defender.stats, mythicGlyph: undefined } } };
      expect(swingsBad(r, bare), `seed ${seed}`).toHaveLength(1);
      const late = clone(r);
      const last = late.ticks.findLast(isSwing);
      for (const e of late.ticks) if (e.timestamp === last.timestamp && e.type.startsWith('defender_')) e.timestamp += 10;
      late.ticks.sort((x, y) => x.timestamp - y.timestamp);
      expect(swingsBad(late, slow), `seed ${seed}`).toHaveLength(1);
      expect(swingsBad(late), `seed ${seed}`).toHaveLength(1);
    }
  });

  it('no swing is due on the tick a spell kills, but one is on the tick a swing kills', () => {
    // swings every 100 ms, so one falls due on the tick of the first Arcane Shard, at 1000 ms
    const caster = fighter('MYSTIC', 'MYSTIC_MAGE', ['ARCANE_SHARD'], { totalAttack: 1000, totalAttackSpeed: 10, totalCritChance: 0, totalDoubleHit: 0 });
    const foe = (totalHp) => ({ ...plainD, stats: { ...plainD.stats, totalHp, totalAttack: 1, totalMissChance: 0 } });
    const duel = (hp, seed) => {
      const fits = { attacker: caster, defender: foe(hp) };
      return { fits, r: runDuel({ ...fits, rng: mulberry32(seed), log: true }).result };
    };
    let spellKills = 0;
    let swingKills = 0;
    for (let hp = 100; hp <= 1500; hp += 10) {
      const { fits, r } = duel(hp, hp);
      expect(swingsBad(r, fits), `hp ${hp}`).toEqual([]);
      const end = r.ticks.filter((e) => e.timestamp === r.totalDuration && !e.type.endsWith('_dead'));
      const swung = end.filter((e) => ['attacker_hit', 'attacker_crit'].includes(e.type));
      if (!swung.length && r.totalDuration % 100 === 0) spellKills++;
      if (swung.length) {
        swingKills++;
        const gone = clone(r); // the killing swing is missing from the log
        gone.ticks = gone.ticks.filter((e) => e.timestamp !== r.totalDuration || e.type.endsWith('_dead'));
        expect(swingsBad(gone, fits), `hp ${hp}`).toHaveLength(1);
      }
    }
    expect(spellKills).toBeGreaterThan(0);
    expect(swingKills).toBeGreaterThan(0);
  });
});
