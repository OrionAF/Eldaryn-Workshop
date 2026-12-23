// Replay check of six real boss fights by a summoner (Game/combat-pve.md §16.3): three Fortress boss fights
// (BOTTOM, 2026-11-28) by a level-38 Necromancer and three FORTIFIED World Boss fights (2026-11-30) by the
// same character at level 42, each with Bone Servant, Graveborn Vigor, Withering Hex and Fate Unraveled. The
// profiles captured before each set reproduce the server's sheet, so the sheet rules run. The logs show that
// both boss fights run their 60 s after the 1 500 ms opening summon window: `time_up` and `fightDurationMs`
// are at 61 500, and the app's own fights now end there too.
import { describe, it, expect } from 'vitest';
import fortressLog from './fortress-boss-necromancer-l38.json';
import worldBossLog from './world-boss-fortified-necromancer-l42.json';
import profile38 from './profile-necromancer-l38.json';
import profile42 from './profile-necromancer-l42.json';
import { normaliseCharacter } from '../../model/index.js';
import { gameProfileToCharacter } from '../../model/gameProfile.js';
import { buildFighter } from '../../build/fighter.js';
import { laneRng } from '../../engine/rng.js';
import { simulateFortressBoss } from '../../engine/pve/fortressBoss.js';
import { simulateWorldBoss, decodeWorldBossLog } from '../../engine/pve/worldBossReplay.js';
import { verifyFightLog, detectFightKind, fortressGroupOf } from '../../features/verifyLog.js';

const fighterOf = (p) => {
  const c = normaliseCharacter(gameProfileToCharacter(p));
  return buildFighter(c, c.activePresetId);
};
const f38 = fighterOf(profile38);
const f42 = fighterOf(profile42);
const rule = (report, name) => report.rules.find((r) => r.rule === name);
const fortress = (response, attacker) => verifyFightLog(response, { kind: 'fortressBoss', attacker, target: { group: 'BOTTOM' } });
const worldBoss = (response, attacker) => verifyFightLog(response, { kind: 'worldBoss', attacker, target: { affinity: 'FORTIFIED' } });
const SUMMON = 1500;
const END = 60000 + SUMMON;

describe('real Fortress boss logs of a summoner (BOTTOM, Necromancer L38)', () => {
  const fights = fortressLog.fights.map((f) => f.response);

  it('open with the summon window and end with time_up 60 s after it', () => {
    for (const r of fights) {
      expect(detectFightKind(r)).toBe('fortressBoss');
      expect(fortressGroupOf(r)).toBe('BOTTOM');
      expect(r.combatLog[0]).toMatchObject({ timestamp: 0, type: 'minion_summoned', summonReadyMs: SUMMON });
      expect(r.combatLog.at(-1)).toMatchObject({ timestamp: END, type: 'time_up' });
      expect(r.fightDurationMs).toBe(END);
    }
  });

  it('every rule it can run passes, with the sheet and without it', () => {
    for (const [i, r] of fights.entries()) {
      const sheet = fortress(r, f38);
      expect(sheet.mismatches, `fight ${i}`).toEqual([]);
      for (const name of ['terminal', 'max-hp', 'tick-grid', 'player-swings', 'boss-swings', 'spell-casts', 'hit-sizes', 'regen', 'hp-chain']) {
        expect(rule(sheet, name).status, `fight ${i} ${name}`).toBe('pass');
      }
      const bare = fortress(r, null);
      expect(bare.mismatches, `fight ${i} without the sheet`).toEqual([]);
      expect(rule(bare, 'terminal').status).toBe('pass');
      // Withering Hex slows the boss at 2 500, before its first swing: without the sheet nothing is left to compare
      expect(rule(bare, 'boss-swings').status).toBe('skipped');
      expect(rule(bare, 'boss-swings').note).toMatch(/compared up to 2500/);
    }
  });

  it('the boss swings on a slowed clock while Withering Hex holds, then on its own 1 000 ms', () => {
    const t = [...new Set(fights[0].combatLog.filter((e) => e.type === 'defender_hit').map((e) => e.timestamp))];
    expect(t.slice(0, 3)).toEqual([2630, 3750, 4870]);
    expect(t.slice(10, 13)).toEqual([13840, 14840, 15840]);
    // a boss swing moved by a tick fails the rule
    const moved = structuredClone(fights[0]);
    moved.combatLog.find((e) => e.type === 'defender_hit' && e.timestamp === 3750).timestamp = 3760;
    moved.combatLog.sort((a, b) => a.timestamp - b.timestamp);
    expect(rule(fortress(moved, f38), 'boss-swings').status).toBe('fail');
  });

  it('a fight length counted from 0 fails terminal', () => {
    const short = { ...fights[0], fightDurationMs: 60000 };
    expect(rule(fortress(short, null), 'terminal').status).toBe('fail');
  });

  it('the app\'s fight runs to 61 500 and its log ends at time_up', () => {
    const r = simulateFortressBoss({ fighter: f38, group: 'BOTTOM', rng: laneRng(1), log: true });
    expect(r.timeMs).toBe(END);
    expect(r.playerDied).toBe(false);
    expect(r.combatLog.at(-1)).toMatchObject({ timestamp: END, type: 'time_up' });
  });
});

describe('real FORTIFIED World Boss logs of a summoner (Necromancer L42)', () => {
  const fights = worldBossLog.fights.map((f) => f.response);

  it('run to 61 500: 60 s after the summon window', () => {
    for (const r of fights) {
      expect(detectFightKind(r)).toBe('worldBoss');
      const rows = decodeWorldBossLog(r.combatLog);
      expect(rows[0]).toMatchObject({ timestamp: 0, type: 'minion_summoned', summonReadyMs: SUMMON });
      expect(rows.at(-1)).toMatchObject({ timestamp: END, type: 'time_up' });
      expect(r.fightDurationMs).toBe(END);
      expect(r.playerDied).toBe(false);
    }
  });

  it('every rule it can run passes, with the sheet and without it', () => {
    for (const [i, r] of fights.entries()) {
      const sheet = worldBoss(r, f42);
      expect(sheet.mismatches, `fight ${i}`).toEqual([]);
      for (const name of ['terminal', 'tick-grid', 'player-swings', 'spell-schedule', 'hit-sizes', 'hp-chain', 'affinity']) {
        expect(rule(sheet, name).status, `fight ${i} ${name}`).toBe('pass');
      }
      const bare = worldBoss(r, null);
      expect(bare.mismatches, `fight ${i} without the sheet`).toEqual([]);
      expect(rule(bare, 'terminal').status).toBe('pass');
    }
  });

  it('a fight length counted from 0 fails terminal', () => {
    const short = { ...fights[0], fightDurationMs: 60000 };
    expect(rule(worldBoss(short, null), 'terminal').status).toBe('fail');
  });

  it('the app\'s fight runs to 61 500 too', () => {
    const r = simulateWorldBoss(f42, 'FORTIFIED', laneRng(1));
    expect(r.timedOut).toBe(true);
    expect(r.timeMs).toBe(END);
    // its last swings and casts land after 60 000, inside the 60 s that follow the window
    expect(r.log.some((e) => e.timestamp > 60000)).toBe(true);
  });
});
