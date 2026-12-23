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
import { arenaOpponentOf, bestArenaCheck, bestRealmCheck, realmsOfLog } from './verifyLog.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { buildFighter } from '../build/fighter.js';
import { simulatePve } from '../engine/pve/fight.js';
import { dungeonMobs } from '../engine/pve/enemies.js';
import { dungeonResponseOf } from '../engine/pve/dungeonReplay.js';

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

describe('the realm a log was fought in', () => {
  const two = normaliseCharacter(fixtureCharacter('WARRIOR'));
  const standingIn = (activeRealm, over = {}) => ({ ...two, oblivion: { ...two.oblivion, activeRealm, ...over } });

  it('both realms are tried, the active one first, unless the fight is tied to one or there is no Oblivion gear', () => {
    expect(realmsOfLog(standingIn('base'))).toEqual(['base', 'oblivion']);
    expect(realmsOfLog(standingIn('oblivion'))).toEqual(['oblivion', 'base']);
    expect(realmsOfLog(standingIn('base', { unlocked: false }))).toEqual(['base']);
    const bare = { ...standingIn('base'), equipment: { ...two.equipment, oblivion: { ...two.equipment.oblivion, items: {} } } };
    expect(realmsOfLog(bare)).toEqual(['base']);
    expect(realmsOfLog(standingIn('base'), { kind: 'oblivion' })).toEqual(['oblivion']);
    expect(realmsOfLog(standingIn('oblivion'), { kind: 'celestial', difficulty: 'HARD' })).toEqual(['base']);
  });

  it.each([['oblivion', 'base'], ['base', 'oblivion']])('an Arena fight in %s gear fits it while the character is in the %s realm', (fought, now) => {
    const sides = arrange(presetDuelFighter(two, 'p1', { realm: fought }), opponentFighter(foe), 'attacker');
    const log = { result: runDuel({ attacker: sides.attacker, defender: sides.defender, rng: mulberry32(3), log: true }).result, won: true };
    const best = bestArenaCheck(log, { character: standingIn(now), opponent: foe, prefer: 'p1' });
    expect(best).toMatchObject({ presetId: 'p1', realm: fought });
    const differences = (realm) => best.tried.find((x) => x.presetId === 'p1' && x.realm === realm).differences;
    expect(differences(fought)).toBeLessThan(differences(now));
  });

  it.each([['oblivion', 'base'], ['base', 'oblivion']])('a dungeon fought in %s gear fits it while the character is in the %s realm', (fought, now) => {
    const target = { dungeon: 'dungeon_1', step: 1 };
    const fighter = buildFighter(two, 'p1', { realm: fought });
    const sim = simulatePve({ fighter, enemy: dungeonMobs(target.dungeon, target.step), mode: 'dungeon', rng: mulberry32(1), log: true });
    const best = bestRealmCheck(dungeonResponseOf(sim, { shieldMax: 0 }), { character: standingIn(now), presetId: 'p1', kind: 'dungeon', target });
    expect(best.realm).toBe(fought);
  });
});
