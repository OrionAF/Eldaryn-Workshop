// Replay check of two real Village Raid fights of 2026-11-28 (engine/pve/dungeonReplay.js in the raid mode,
// Game/combat-pve.md §21.3): raid_2 step 5 by `/raid/fast-pass` and step 6 by `/raid/fight-prepare` and
// `/raid/fight-resolve`, both won, by a level-33 Necromancer with Bone Servant, Graveborn Vigor, Withering Hex
// and Fate Unraveled. The profile captured a minute earlier reproduces the server's sheet (attack 14 949,
// attack speed 1.33). The logs show three things the 2026-11-23 pair did not: the minion's swing due on the
// tick of a player's swing kill lands on the next target in that tick; the minion's end-of-tick rows after a
// kill carry the next target; and two casts in one tick come before their two debuffs.
import { describe, it, expect } from 'vitest';
import log from './raid-village-necromancer-r2s5.json';
import profile from './profile-necromancer-l33.json';
import { normaliseCharacter } from '../../model/index.js';
import { gameProfileToCharacter } from '../../model/gameProfile.js';
import { buildFighter } from '../../build/fighter.js';
import { raidMobs } from '../../engine/pve/enemies.js';
import { preparePveFighter, simulatePve } from '../../engine/pve/fight.js';
import { laneRng } from '../../engine/rng.js';
import { dungeonReplayCheck, dungeonResponseOf, RAID_REPLAY_RULES } from '../../engine/pve/dungeonReplay.js';
import { verifyFightLog, detectFightKind } from '../../features/verifyLog.js';

const c = normaliseCharacter(gameProfileToCharacter(profile));
const fighter = buildFighter(c, c.activePresetId);
const rule = (report, name) => report.rules.find((r) => r.rule === name);
const STEPS = [5, 6];
const fight = (n) => log.fights[n];
const verify = (result, step, attacker = fighter) => verifyFightLog({ result }, { kind: 'raid', attacker, target: { raid: 'raid_2', step } });
const mutated = (n, fn) => {
  const r = structuredClone(fight(n).result);
  fn(r.ticks);
  r.ticks.sort((a, b) => a.timestamp - b.timestamp);
  return r;
};
const at = (ticks, ts) => ticks.filter((e) => e.timestamp === ts).map((e) => [e.type, e.mobIndex, e.mobHpAfter]);
const SHEET_RULES = ['player-swings', 'spell-schedule', 'spell-damage', 'spell-heals', 'hit-sizes'];
const MOB_RULES = ['shape', 'tick-grid', 'terminal', 'mobs', 'transitions', 'mob-swings', 'mob-hp'];

describe('real Village raid logs of 2026-11-28 (raid_2 steps 5-6, Necromancer L33, both won)', () => {
  it('the profile gives the server\'s sheet; the logs read as raids of the step\'s five mobs', () => {
    const p = preparePveFighter(fighter).fresh().player;
    expect([p.attack, p.attackSpeed, p.maxHp]).toEqual([14949, 1.33, 53446]);
    STEPS.forEach((step, n) => {
      expect(detectFightKind({ result: fight(n).result })).toBe('raid');
      expect(fight(n).result.mobsDefeated).toBe(5);
      expect(raidMobs('raid_2', step)).toHaveLength(5);
    });
  });

  it('every rule it can run passes, with the sheet and without it', () => {
    STEPS.forEach((step, n) => {
      const report = verify(fight(n).result, step);
      expect(report.mismatches, `fight ${n}`).toEqual([]);
      expect(report.rules.map((r) => r.rule)).toEqual([...RAID_REPLAY_RULES]);
      for (const name of [...MOB_RULES, ...SHEET_RULES]) {
        expect(rule(report, name).status, `fight ${n} ${name}`).toBe('pass');
        expect(rule(report, name).checked, `fight ${n} ${name}`).toBeGreaterThan(0);
      }
      expect(rule(report, 'player-swings').note).toBe('752 ms');
      const bare = verify(fight(n).result, step, null);
      expect(bare.mismatches, `fight ${n} without the sheet`).toEqual([]);
    });
  });

  it('a swing kill: the minion\'s swing due in that tick hits the next target in the same tick', () => {
    // step 6, 4 260: the player's swing kills mob 0, the minion's swing (on its 750 ms clock) takes 5 358 off mob 1
    expect(at(fight(1).result.ticks, 4260)).toEqual([
      ['player_attack', 0, 0], ['mob_death', 0, 0], ['minion_hit', 1, 68842], ['minion_heal', 1, 68842],
    ]);
    // step 5, 8 770: the same on mob 2's death
    expect(at(fight(0).result.ticks, 8770)).toEqual([
      ['player_attack', 2, 0], ['mob_death', 2, 0], ['minion_hit', 3, 60442], ['minion_heal', 3, 60442],
    ]);
    // the minion's hit on mob 1 counts: a log that left mob 1 whole after it fails
    const r = mutated(1, (ticks) => { for (const e of ticks) if (e.mobIndex === 1 && e.timestamp === 4260) e.mobHpAfter = 74200; });
    expect(rule(verify(r, 6), 'mob-hp').status).toBe('fail');
  });

  it('two casts in one tick come before their debuffs', () => {
    for (const n of [0, 1]) {
      expect(fight(n).result.ticks.filter((e) => e.timestamp === 3000).map((e) => `${e.type} ${e.spell.species}`)).toEqual([
        'spell_cast WITHERING_HEX', 'spell_cast FATE_UNRAVELED',
        'spell_debuff_applied WITHERING_HEX', 'spell_debuff_applied FATE_UNRAVELED',
      ]);
    }
  });
});

describe('the app\'s raid fight for this character against the 2026-11-28 logs', () => {
  const prepared = preparePveFighter(fighter);
  // nothing else draws (no crit); the mobs' random start points change only the minion's HP, and with it
  // which of its heals are capped, so those rows are left out
  const key = (e) => `${e.timestamp} ${e.type} ${e.damage} ${e.mobIndex} ${e.mobHpAfter}`;
  const keep = (rows) => rows.filter((e) => e.type !== 'minion_damaged' && e.type !== 'minion_heal').map(key);

  STEPS.forEach((step, n) => {
    it(`raid_2 step ${step}: the replay rules pass and the rows match the log (seeds 1-5)`, () => {
      const mobs = raidMobs('raid_2', step);
      for (let seed = 1; seed <= 5; seed++) {
        const sim = simulatePve({ fighter: prepared, enemy: mobs, mode: 'raid', rng: laneRng(seed), log: true });
        expect(sim.won, `seed ${seed}`).toBe(true);
        expect(sim.timeMs).toBe(fight(n).result.totalDuration);
        const response = dungeonResponseOf(sim);
        const report = dungeonReplayCheck(response, { attacker: prepared, mobs, mode: 'raid' });
        expect(report.mismatches, `seed ${seed}`).toEqual([]);
        expect(keep(response.result.ticks), `seed ${seed}`).toEqual(keep(fight(n).result.ticks));
        // the minion's hits on the next target count toward the damage dealt: every mob's HP, in full
        const total = mobs.reduce((a, m) => a + m.hp, 0);
        expect(total).toBeGreaterThan(0);
        expect(sim.damageDealt).toBe(total);
      }
    });
  });
});
