// The Oblivion floor replay check (dungeonReplay.js, mode 'oblivion'; Game/pve-content.md §11.1): the app's
// own floor fight passes its rules for every class, and a row that breaks one of the rift's rules is caught.
import { describe, it, expect } from 'vitest';
import { fixtureCharacter } from '../../build/fixtures.js';
import { normaliseCharacter } from '../../model/index.js';
import { buildFighter } from '../../build/fighter.js';
import { mulberry32 } from '../rng.js';
import { simulatePve, preparePveFighter } from './fight.js';
import { oblivionFloorMob } from './enemies.js';
import { dungeonResponseOf, dungeonReplayCheck, OBLIVION_REPLAY_RULES, DUNGEON_REPLAY_RULES } from './dungeonReplay.js';

// no buffs, no sigils: every size rule runs
const PLAIN = { stats: { totalHp: 4e6, totalAttack: 3e5, totalAttackSpeed: 1.2, totalDoubleHit: 0.1, totalCritChance: 0.2,
  totalCritDamage: 1.8, totalLifesteal: 0.05, totalHpRegen: 0.01, totalDamageReduction: 0.1, totalBlockChance: 0.1,
  totalMissChance: 0.05, totalBlindChance: 0, totalParalyzeChance: 0, totalPenetration: 0.1,
  totalPvpAttack: 0, totalPvpDefense: 0, totalOblivionPower: 0 }, class: 'WARRIOR', spec: null, sigils: [] };
const fighterOf = (cls) => cls === 'PLAIN' ? PLAIN : buildFighter(normaliseCharacter(fixtureCharacter(cls)), 'p1', { realm: 'oblivion' });
// the fixture has no Oblivion Power; `power` says how much of the floor's strain is cancelled
function run(cls, floor, { power = 0, seed = 1 } = {}) {
  const fighter = fighterOf(cls);
  const prepared = preparePveFighter(fighter);
  const mob = oblivionFloorMob(floor);
  const sim = simulatePve({ fighter: prepared, enemy: mob, mode: 'oblivion', oblivion: { power }, rng: mulberry32(seed), log: true });
  const response = dungeonResponseOf(sim, { shieldMax: prepared.fresh().player.shieldMax });
  const check = (res = response) => dungeonReplayCheck(res, { attacker: fighter, mobs: [mob], mode: 'oblivion', oblivionPower: power });
  return { sim, response, check, mob };
}
const failed = (report) => report.rules.filter((r) => r.status === 'fail').map((r) => r.rule);
const status = (report, rule) => report.rules.find((r) => r.rule === rule).status;

describe('Oblivion floor replay check', () => {
  it('adds the instability rule to the dungeon rules', () => {
    expect(OBLIVION_REPLAY_RULES).toEqual([...DUNGEON_REPLAY_RULES.slice(0, -4), 'instability', ...DUNGEON_REPLAY_RULES.slice(-4)]);
    const { check } = run('WARRIOR', 6);
    expect(check().rules.map((r) => r.rule)).toEqual([...OBLIVION_REPLAY_RULES]);
  });

  for (const cls of ['WARRIOR', 'SENTINEL', 'MYSTIC', 'NECROMANCER']) {
    for (const [floor, power] of [[3, 0], [6, 0], [9, 111], [9, 147]]) {
      it(`${cls}: the app's floor ${floor} fight at ${power} Oblivion Power passes every rule that runs`, () => {
        const { check, sim } = run(cls, floor, { power });
        const report = check();
        expect(report.mismatches).toEqual([]);
        expect(failed(report)).toEqual([]);
        expect(sim.log.length).toBeGreaterThan(0);
      });
    }
  }

  it('with net strain the pulses, the HP chain and the hit sizes are all compared for a plain build', () => {
    const { check } = run('PLAIN', 6);
    const report = check();
    for (const rule of ['instability', 'hit-sizes', 'mob-hp', 'regen', 'hp-chain']) expect(status(report, rule), rule).toBe('pass');
  });

  it('a floor with no net strain has no pulses, and one that shows up fails', () => {
    const { check, response } = run('PLAIN', 9, { power: 147 });
    expect(response.result.ticks.some((e) => e.type === 'player_instability')).toBe(false);
    expect(status(check(), 'instability')).toBe('pass');
    const first = response.result.ticks[0];
    const forged = { result: { ...response.result, ticks: [{ ...first, type: 'player_instability', damage: 5 }, ...response.result.ticks] } };
    expect(status(check(forged), 'instability')).toBe('fail');
  });

  const tampered = (response, at, change) => ({ result: { ...response.result, ticks: response.result.ticks.map((e, i) => (i === at ? { ...e, ...change(e) } : e)) } });

  it('a pulse of the wrong size fails instability', () => {
    const { check, response } = run('PLAIN', 6);
    const at = response.result.ticks.findIndex((e) => e.type === 'player_instability');
    const report = check(tampered(response, at, (e) => ({ damage: e.damage + 1 })));
    expect(failed(report)).toContain('instability');
  });

  it('an uncut hit fails hit-sizes: the sheet\'s Attack is not what lands', () => {
    const { check, response, sim } = run('PLAIN', 6);
    const at = response.result.ticks.findIndex((e) => e.type === 'player_attack');
    const cut = response.result.ticks[at].damage;
    expect(cut).toBeLessThan(fighterOf('PLAIN').stats.totalAttack / 2);
    const report = check(tampered(response, at, () => ({ damage: fighterOf('PLAIN').stats.totalAttack })));
    expect(failed(report)).toContain('hit-sizes');
    expect(sim.mode).toBe('oblivion');
  });

  it('a mob hit at the mob\'s bare Attack fails: the hit comes from Max Health and the 35 % DR floor', () => {
    const { check, response, mob } = run('PLAIN', 6);
    const at = response.result.ticks.findIndex((e) => e.type === 'mob_attack');
    expect(at).toBeGreaterThan(-1);
    const report = check(tampered(response, at, () => ({ damage: mob.attack })));
    expect(failed(report).length).toBeGreaterThan(0);
  });

  it('without the floor it runs as a dungeon log and says the pulses are not modelled', () => {
    const { response } = run('PLAIN', 6);
    const report = dungeonReplayCheck(response, { attacker: fighterOf('PLAIN'), mobs: null, mode: 'oblivion' });
    expect(report.rules.map((r) => r.rule)).toEqual([...DUNGEON_REPLAY_RULES]);
    expect(failed(report)).toEqual([]);
  });
});
