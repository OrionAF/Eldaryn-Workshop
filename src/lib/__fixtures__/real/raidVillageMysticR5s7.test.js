// Four real Village Raid fights of 2026-12-20 (raid_5 steps 6 and 7, a level-95 Mystic Mage), each with the
// Fighter that fought it. They settled where the mobs' swing clocks start: at a fixed point, the same in
// every fight (Game/combat-pve.md §21.1). With random starts the app gave the last build about 89 % on
// step 7, where the server killed it at 2 470 ms nine times out of nine.
import { describe, it, expect } from 'vitest';
import log from './raid-village-mystic-r5s7.json';
import { raidMobs } from '../../engine/pve/enemies.js';
import { preparePveFighter, simulatePve } from '../../engine/pve/fight.js';
import { laneRng } from '../../engine/rng.js';
import { verifyFightLog, raidStepOf } from '../../features/verifyLog.js';

const rule = (report, name) => report.rules.find((r) => r.rule === name);
const outcomes = ({ fighter, raid, step }, n = 200) => {
  const prepared = preparePveFighter(fighter);
  const enemy = raidMobs(raid, step);
  return Array.from({ length: n }, (_, i) => simulatePve({ fighter: prepared, enemy, rng: laneRng(i + 1) }));
};
const [lost6, won6, lost7, stuck7] = log.fights;

describe('real Village raid logs of 2026-12-20 (raid_5 steps 6-7, Mystic Mage L95)', () => {
  it('the raid and step are read from the log, and every swing of every mob is on its clock', () => {
    for (const f of log.fights) {
      expect(raidStepOf({ result: f.result })).toEqual({ raid: f.raid, step: f.step });
      const report = verifyFightLog({ result: f.result }, { kind: 'raid', attacker: f.fighter });
      expect(report.mismatches).toEqual([]);
      expect(rule(report, 'mob-swings').status).toBe('pass');
    }
  });

  it('a first swing one tick off fails the check', () => {
    const result = structuredClone(stuck7.result);
    result.ticks.find((e) => e.timestamp === 660).timestamp = 670;
    expect(rule(verifyFightLog({ result }, { kind: 'raid' }), 'mob-swings').status).toBe('fail');
  });

  it('a log whose mobs fit no step names none', () => {
    const result = structuredClone(stuck7.result);
    for (const e of result.ticks) e.mobHpAfter += 1;
    expect(raidStepOf({ result })).toBeNull();
    expect(raidStepOf({ result: { ticks: [] } })).toBeNull();
  });

  it('the app loses the fights the server lost, at the same moment, and wins the one it won', () => {
    expect(outcomes(lost6).every((r) => !r.won && r.timeMs === lost6.result.totalDuration)).toBe(true);
    expect(outcomes(won6).filter((r) => r.won).length).toBeGreaterThan(190);
    const stuck = outcomes(stuck7);
    expect(stuck.filter((r) => r.won)).toHaveLength(0);
    expect(stuck.every((r) => r.timeMs === stuck7.result.totalDuration)).toBe(true);
    const seven = outcomes(lost7);
    expect(seven.filter((r) => r.won).length).toBeLessThan(20);
    expect(seven.some((r) => r.timeMs === lost7.result.totalDuration && r.mobsDefeated === lost7.result.mobsDefeated)).toBe(true);
  });
});
