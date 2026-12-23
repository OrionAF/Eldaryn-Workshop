// Parties as they are played now (profiles of 1 Dec 2026, client 2.10.1), for claims about how a fight goes
// at the level the game is played at. The October profiles in this folder stay for the logs captured with
// them; a level 73 tank at level 85 says little about a level 94 party.
//   profile-mystic-l94.json           the damage dealer
//   profile-necromancer-l43.json      a low-level summoner that tanks with its demon
//   leaderboard-warrior-l93-tank.json another player's tank the user groups with (a Rankings profile of the
//                                     same day: stats, sigils and glyphs, no talents)
import { describe, it, expect } from 'vitest';
import mystic from './profile-mystic-l94.json';
import necromancer from './profile-necromancer-l43.json';
import tank from './leaderboard-warrior-l93-tank.json';
import { normaliseCharacter } from '../../model/index.js';
import { gameProfileToCharacter, isGameProfile } from '../../model/gameProfile.js';
import { opponentFromRankingsProfile } from '../../model/opponents.js';
import { buildFighter } from '../../build/fighter.js';
import { opponentFighter, missingStats } from '../../features/duel.js';
import { pickCelestialHold, HOLD_PICK_FIGHTS } from '../../search/celestialObjective.js';
import { prepareCelestialMember, celestialHolderBody, celestialAutoHoldCount, celestialMaxHoldCount } from '../../engine/pve/celestial.js';

const NOW = '2026-12-01T00:00:00.000Z';
const characterOf = (profile) => normaliseCharacter(gameProfileToCharacter(profile, { now: NOW }));
const fighterOf = (c) => buildFighter(c, c.activePresetId);

describe('the current profiles', () => {
  it.each([['Mystic L94', mystic, 94, 'MYSTIC'], ['Necromancer L43', necromancer, 43, 'NECROMANCER']])('%s imports, and its sheet is the server\'s', (_n, profile, level, cls) => {
    expect(isGameProfile(profile)).toBe(true);
    const c = characterOf(profile);
    expect([c.level, c.class]).toEqual([level, cls]);
    const f = fighterOf(c);
    expect(f.stats.totalHp).toBe(profile.computedStats.totalHp);
    expect(f.stats.totalAttack).toBe(profile.computedStats.totalAttack);
    expect(f.stats.totalAttackSpeed).toBe(profile.computedStats.totalAttackSpeed);
  });

  it('the tank\'s Rankings profile carries no identity either, and imports as an opponent that can fight', () => {
    for (const k of ['playerId', 'name', 'server', 'clanId', 'clanAbbreviation', 'avatarId']) expect(tank, k).not.toHaveProperty(k);
    expect([tank.class, tank.level, tank.activeSpec]).toEqual(['WARRIOR', 93, 'WARRIOR_TANK']);
    const f = opponentFighter(opponentFromRankingsProfile(tank, { now: NOW }));
    expect(missingStats(f)).toEqual([]);
    expect(f.stats.totalHp).toBe(tank.computedStats.totalHp);
  });

  it('carry no identity: a made-up name and only the four player fields', () => {
    for (const p of [mystic, necromancer]) {
      expect(p.player.name).toMatch(/^Fixture /);
      expect(Object.keys(p.player).sort()).toEqual(['class', 'glyphs', 'level', 'name']);
      for (const k of ['clan', 'blockedPlayerIds', 'shop', 'premium', 'adminMessages']) expect(p, k).not.toHaveProperty(k);
      expect(JSON.stringify(p)).not.toMatch(/playerId/);
    }
  });
});

describe('hold count: a level 94 Mystic with a level 93 Warrior tank, Hard', () => {
  const me = { ...characterOf(mystic), opponents: [{ ...opponentFromRankingsProfile(tank, { now: NOW }), id: 'tank' }] };
  const target = { kind: 'celestial', difficulty: 'HARD', partner: { source: 'opponent', opponentId: 'tank' }, tank: 'partner', tactics: { focus: 'HOLD' } };
  const pick = (kind) => pickCelestialHold(target, { character: me, fighter: fighterOf(me), objective: { kind } });
  const safe = pick('win-chance');

  it('clears every fight at every count, faster the more adds are held, so the pick is the maximum', () => {
    const max = celestialMaxHoldCount('HARD');
    expect(safe.tried).toHaveLength(max);
    for (const x of safe.tried) expect(x.wins, `hold ${x.holdCount}`).toBe(HOLD_PICK_FIGHTS);
    for (let i = 1; i < safe.tried.length; i++) expect(safe.tried[i].meanMs, `hold ${i + 1}`).toBeLessThanOrEqual(safe.tried[i - 1].meanMs);
    expect(safe.target.tactics).toEqual({ focus: 'HOLD', holdCount: max });
    expect(pick('fastest-clear').target.tactics.holdCount).toBe(max);
    // well inside the 6 minutes
    expect(safe.tried.at(-1).meanMs).toBeLessThan(120_000);
  });

  it('the game\'s own estimate stops at its cap of 4 for this tank', () => {
    expect(celestialAutoHoldCount(tank.computedStats, 94, 'HARD')).toBe(4);
  });
});

describe('hold count: a level 43 Necromancer alone on Normal, its demon holding', () => {
  const necro = characterOf(necromancer);
  const fighter = fighterOf(necro);
  const target = { kind: 'celestial', difficulty: 'NORMAL', partner: null, tactics: { focus: 'HOLD' } };
  const safe = pickCelestialHold(target, { character: necro, fighter, objective: { kind: 'win-chance' } });

  it('clears holding one or two adds and never with three or more; the pick is two, the faster', () => {
    const wins = Object.fromEntries(safe.tried.map((x) => [x.holdCount, x.wins]));
    expect(wins[1]).toBe(HOLD_PICK_FIGHTS);
    expect(wins[2]).toBe(HOLD_PICK_FIGHTS);
    for (let n = 3; n <= celestialMaxHoldCount('NORMAL'); n++) expect(wins[n], `hold ${n}`).toBe(0);
    expect(safe.tried[1].meanMs).toBeLessThan(safe.tried[0].meanMs);
    expect(safe.target.tactics.holdCount).toBe(2);
  });

  it('the game\'s own estimate judges the demon and says three, which loses every fight', () => {
    const m = prepareCelestialMember(fighter).fresh();
    const body = celestialHolderBody(fighter, m.player, m.minion, (m.spells ?? []).map((rt) => rt.config));
    expect(body.totalHp).toBe(m.minion.maxHp);
    expect(body.totalMissChance).toBe(0);
    expect(celestialAutoHoldCount(body, 43, 'NORMAL')).toBe(3);
  });

  it('Hold the line, the demon holding alone, lasts the whole fight at one or two adds and not half of it at three', () => {
    const alone = pickCelestialHold(target, { character: necro, fighter, objective: { kind: 'hold-time' } });
    const held = Object.fromEntries(alone.tried.map((x) => [x.holdCount, x.heldMs]));
    expect(held[1]).toBe(240_000);
    expect(held[2]).toBe(240_000);
    expect(held[3]).toBeLessThan(120_000);
    // a tie goes to the lower count
    expect(alone.target.tactics.holdCount).toBe(1);
  });
});
