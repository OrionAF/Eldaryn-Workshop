// An Arena log in Verify picks its own sides (features/verifyLog.js): the opponent fought when the log
// names one that is saved, and the preset of the character that fits the fight. The game fights with the
// preset active there, which need not be the one the Duel tab has picked.
import { describe, it, expect } from 'vitest';
import sentinel from '../__fixtures__/real/profile-sentinel-l85-oct15b.json';
import warrior from '../__fixtures__/real/profile-warrior-l73.json';
import { normaliseCharacter } from '../model/index.js';
import { gameProfileToCharacter } from '../model/gameProfile.js';
import { runDuel } from '../engine/pvp/resolver.js';
import { mulberry32 } from '../engine/rng.js';
import { cloneAsOpponent, presetDuelFighter, opponentFighter, arrange } from './duel.js';
import { arenaOpponentOf, bestArenaCheck } from './verifyLog.js';

const NOW = '2026-10-15T00:00:00.000Z';
const base = normaliseCharacter(gameProfileToCharacter(sentinel, { now: NOW }));
const warriorChar = normaliseCharacter(gameProfileToCharacter(warrior, { now: NOW }));
const tank = warriorChar.presets.find((p) => p.name === 'TANK');
const foe = { ...cloneAsOpponent(warriorChar, tank.id, 'WARRIOR_TANK', 'Tin Can'), id: 'opp-1', imported: { playerId: 'a'.repeat(24), level: 73 } };
const other = { ...cloneAsOpponent(warriorChar, warriorChar.presets.find((p) => p.name === 'PVP').id, 'WARRIOR_DPS', 'Sharp Can'), id: 'opp-2' };
const me = { ...base, opponents: [other, foe] };
const [pvp, boss] = ['PVP', 'BOSS'].map((n) => me.presets.find((p) => p.name === n));
/** The server's response for a fight of `preset` against `opponent`. */
const fightOf = (preset, opponent, seed = 3) => {
  const sides = arrange(presetDuelFighter(me, preset.id), opponentFighter(opponent), 'attacker');
  return { result: runDuel({ attacker: sides.attacker, defender: sides.defender, rng: mulberry32(seed), log: true }).result, won: true };
};

describe('the opponent an Arena log was fought against', () => {
  it('is the saved opponent imported from the player the log names; a log without a name has none', () => {
    const log = fightOf(boss, foe);
    expect(arenaOpponentOf(log, me.opponents)).toBeNull();
    expect(arenaOpponentOf({ ...log, opponentId: 'a'.repeat(24) }, me.opponents)).toBe(foe);
    expect(arenaOpponentOf({ ...log, opponentId: 'b'.repeat(24) }, me.opponents)).toBeNull();
    expect(arenaOpponentOf({ ...log, opponentId: 7 }, me.opponents)).toBeNull();
    expect(arenaOpponentOf(null, me.opponents)).toBeNull();
  });
});

describe('the preset an Arena log was fought with', () => {
  it('the two presets are different builds', () => {
    expect(presetDuelFighter(me, pvp.id).stats.totalHp).not.toBe(presetDuelFighter(me, boss.id).stats.totalHp);
  });

  it.each([['BOSS', boss, pvp], ['PVP', pvp, boss]])('a fight of %s fits %s with no difference, whatever the Duel tab has picked', (_n, fought, tab) => {
    const log = fightOf(fought, foe);
    const best = bestArenaCheck(log, { character: me, opponent: foe, prefer: tab.id });
    expect(best.presetId).toBe(fought.id);
    expect(best.report.ok).toBe(true);
    expect(best.report.mismatches).toEqual([]);
    const wrong = best.tried.find((x) => x.presetId === tab.id);
    expect(wrong.differences).toBeGreaterThan(0);
    expect(best.tried[0]).toMatchObject({ presetId: fought.id, differences: 0 });
  });

  it('against the wrong opponent every preset differs, and the least wrong one is reported', () => {
    const best = bestArenaCheck(fightOf(boss, foe), { character: me, opponent: other });
    expect(best.report.ok).toBe(false);
    expect(best.tried.every((x) => x.differences > 0)).toBe(true);
    expect(best.tried[0].differences).toBeLessThanOrEqual(best.tried[1].differences);
  });

  it('nothing to check against an opponent whose sheet cannot fight', () => {
    expect(bestArenaCheck(fightOf(boss, foe), { character: me, opponent: { id: 'x', name: 'Empty', stats: {} } })).toBeNull();
    expect(bestArenaCheck(fightOf(boss, foe), { character: me, opponent: null })).toBeNull();
  });
});