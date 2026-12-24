// Replay check of a real World Boss fight (Adamant Scales) against the app's World Boss rules
// (engine/pve/worldBossReplay.js, Game/combat-pve.md §16.1 and §16.2). The capture has no matching profile,
// so the rules that need the attacker's sheet stay skipped: what is held here is the client codec on a
// server log and the rules that run on the log alone.
import { describe, it, expect } from 'vitest';
import fight from './world-boss-fortified-mystic.json';
import enraged from './world-boss-enraged-mystic-l95.json';
import adamant from './world-boss-fortified-mystic-l95.json';
import rebounds from './world-boss-enraged-sentinel-l43.json';
import warrior from './world-boss-enraged-warrior-l75.json';
import necromancer from './world-boss-enraged-necromancer-l47.json';
import { decodeWorldBossLog, worldBossReplayCheck, worldBossDamageOf, simulateWorldBoss } from '../../engine/pve/worldBossReplay.js';
import { worldBossHooks } from '../../engine/pve/fight.js';
import { worldBossMob } from '../../engine/pve/enemies.js';
import { laneRng } from '../../engine/rng.js';
import { detectFightKind, fightLogEvents } from '../../features/verifyLog.js';

const rows = decodeWorldBossLog(fight.combatLog);
const check = (log, opts = {}) => worldBossReplayCheck(log, { affinity: 'FORTIFIED', ...opts });
const rule = (report, name) => report.rules.find((r) => r.rule === name);
// the response with its log as decoded rows, edited (the check takes rows as they are)
const edited = (edit, top = {}) => {
  const copy = structuredClone(rows);
  edit(copy);
  return { ...fight, ...top, combatLog: copy };
};
const SWING = ['attacker_hit', 'attacker_crit', 'defender_block'];
const sizes = (type) => [...new Set(rows.filter((e) => e.type === type).map((e) => e.damage))].sort((a, b) => a - b);

describe('real World Boss fight (Adamant Scales, Mystic Mage)', () => {
  it('the codec port decodes the server\'s log: every row, the 60 s end and the damage total', () => {
    expect(rows).toHaveLength(fight.combatLog.ticks.length);
    expect(rows.at(-1)).toMatchObject({ timestamp: 60000, type: 'time_up', damage: 0 });
    expect(worldBossDamageOf(rows)).toBe(fight.damageDealt);
    expect(fight.bossHp - rows.at(-1).defenderHpAfter).toBe(fight.damageDealt);
    expect(rows[0]).toMatchObject({ timestamp: 700, type: 'defender_block', attackerHpAfter: 3099080, attackerShieldHpAfter: fight.combatLog.shieldMax });
    expect(rows[1]).toMatchObject({ type: 'attacker_spell_debuff_applied', spell: { species: 'ARCANE_CORRUPTION' }, debuffStacks: 1, debuffMaxStacks: 8, debuffPermanent: true });
  });

  it('is read as a World Boss log', () => {
    expect(detectFightKind(fight)).toBe('worldBoss');
    expect(fightLogEvents(fight)).toBe(rows.length);
  });

  it('no rule fails; the rules that need the sheet are skipped with the reason', () => {
    const report = check(fight);
    expect(report.mismatches).toEqual([]);
    expect(report.ok).toBe(true);
    for (const name of ['shape', 'terminal', 'tick-grid', 'boss-swings', 'hp-chain', 'affinity']) {
      expect(rule(report, name), name).toMatchObject({ status: 'pass', failed: 0 });
      expect(rule(report, name).checked, name).toBeGreaterThan(0);
    }
    for (const name of ['player-swings', 'spell-schedule', 'hit-sizes']) {
      expect(rule(report, name), name).toMatchObject({ status: 'skipped', checked: 0 });
      expect(rule(report, name).note, name).toMatch(/needs the attacker's sheet/);
    }
    expect(check(fight, { affinity: null }).ok).toBe(true);
  });

  // what combat-pve.md §16.2 reads from this log
  it('the dragon blocks about four swings in five and never hits back', () => {
    const swings = rows.filter((e) => SWING.includes(e.type));
    const blocked = swings.filter((e) => e.type === 'defender_block');
    expect([swings.length, blocked.length]).toEqual([92, 74]);
    expect(rows.some((e) => /^defender_(hit|crit)$/.test(e.type) || e.type === 'attacker_dead')).toBe(false);
    expect(rows.every((e) => e.attackerHpAfter === 3099080)).toBe(true);
  });

  it('a blocked swing lets the pierce through first, and a crit multiplies what got through', () => {
    const [hit] = sizes('attacker_hit');
    const [crit] = sizes('attacker_crit');
    const [blockedHit, blockedCrit] = sizes('defender_block');
    expect(sizes('defender_block')).toHaveLength(2);
    expect(blockedHit).toBe(Math.round(hit * 0.227));
    expect(crit).toBe(Math.round(hit * 4.83));
    expect(blockedCrit).toBe(Math.round(blockedHit * 4.83));
    expect(blockedCrit).not.toBe(Math.round(crit * 0.227)); // the other order is 2 off
  });

  it('a time_up off the fight\'s end, a wrong total, a broken HP chain or a boss hit fails', () => {
    const late = check({ ...fight, fightDurationMs: 60100 }, { affinity: null });
    expect(rule(late, 'terminal').status).toBe('fail');
    const notLast = check(edited((r) => { r.push({ ...r.at(-2), timestamp: 60000 }); }));
    expect(rule(notLast, 'terminal').status).toBe('fail');
    const total = check({ ...fight, damageDealt: fight.damageDealt + 1 });
    expect(rule(total, 'terminal').status).toBe('fail');
    const chain = check(edited((r) => { r[11].defenderHpAfter += 1000; }));
    expect(rule(chain, 'hp-chain').status).toBe('fail');
    const hit = check(edited((r) => { r.splice(12, 0, { ...r[11], type: 'defender_hit', damage: 500000, attackerHpAfter: 2599080 }); }));
    expect(hit.ok).toBe(false);
    expect(rule(hit, 'boss-swings').status).toBe('fail');
  });
});

// The user's Mystic Mage against Rising Wrath, with the sheet it fought on (combat-pve.md §16.4)
describe('real World Boss fight (Rising Wrath, Mystic Mage L95)', () => {
  const log = enraged.response;
  const wrathRows = decodeWorldBossLog(log.combatLog);
  const checkWrath = (response, opts = {}) => worldBossReplayCheck(response, { attacker: enraged.fighter, affinity: 'ENRAGED', ...opts });
  const tampered = (edit, top = {}) => {
    const copy = structuredClone(wrathRows);
    edit(copy);
    return { ...log, ...top, combatLog: copy };
  };
  const at = (r, ts, type) => r.find((e) => e.timestamp === ts && e.type === type);

  it('no rule fails, with the sheet and without the sheet or the affinity', () => {
    const report = checkWrath(log);
    expect(report.mismatches).toEqual([]);
    for (const name of ['terminal', 'player-swings', 'spell-schedule', 'hit-sizes', 'regen', 'hp-chain', 'affinity']) {
      expect(rule(report, name), name).toMatchObject({ status: 'pass', failed: 0 });
    }
    expect(checkWrath(log, { attacker: null }).mismatches).toEqual([]);
    expect(checkWrath(log, { attacker: null, affinity: null }).mismatches).toEqual([]);
  });

  it('wrath cuts the ticks after 30 000 ms, not that tick itself', () => {
    expect(at(wrathRows, 30000, 'attacker_crit').damage).toBe(34755709);
    expect(at(wrathRows, 30500, 'attacker_hit').damage).toBe(689597); // a tenth of 6 895 974
    expect(rule(checkWrath(tampered((r) => { at(r, 30000, 'attacker_crit').damage = 3475571; })), 'hit-sizes').status).toBe('fail');
    expect(rule(checkWrath(tampered((r) => { at(r, 30500, 'attacker_hit').damage = 6895974; })), 'hit-sizes').status).toBe('fail');
  });

  it('only a rounding is let through, and only in a pass of several damage rows under wrath', () => {
    // 31 000 ms: two spells whose rows add up to one less than the boss lost
    expect(rule(checkWrath(tampered((r) => { at(r, 31000, 'attacker_spell_damage').damage -= 1; })), 'hp-chain').status).toBe('fail');
    // 32 000 ms: one spell; 28 000 ms: three spells, before wrath
    for (const ts of [32000, 28000]) {
      expect(rule(checkWrath(tampered((r) => { at(r, ts, 'attacker_spell_damage').damage -= 1; })), 'hp-chain').status, String(ts)).toBe('fail');
    }
    expect(rule(checkWrath({ ...log, damageDealt: log.damageDealt - 1 }), 'terminal').status).toBe('fail');
  });

  it('the app\'s boss swings on the same ticks, and its hits are within 15 % of the app\'s', () => {
    const hits = wrathRows.filter((e) => e.type === 'defender_hit');
    expect(hits).toHaveLength(201);
    const sim = simulateWorldBoss(enraged.fighter, 'ENRAGED', laneRng(1));
    const times = sim.log.filter((e) => e.type === 'defender_hit' || (e.type === 'attacker_dead' && e.damage > 0)).map((e) => e.timestamp);
    expect(times.slice(0, 201)).toEqual(hits.map((e) => e.timestamp));
    const { enemyAt } = worldBossHooks(worldBossMob('ENRAGED').affinity, enraged.fighter.stats.totalHp);
    const share = hits.map((e) => e.damage / enemyAt(e.timestamp).attack);
    expect(Math.min(...share)).toBeGreaterThanOrEqual(0.85);
    expect(Math.max(...share)).toBeLessThanOrEqual(1.15);
    // the spread is real: a single fixed size would not cover it
    expect(Math.max(...share) - Math.min(...share)).toBeGreaterThan(0.25);
  });
});

// The user's Sentinel against Rising Wrath: dodges, blinds and stuns that deal the hit back (combat-pve.md §16.5)
describe('real World Boss fight (Rising Wrath, Sentinel L43)', () => {
  const log = rebounds.response;
  const own = decodeWorldBossLog(log.combatLog);
  const run = (response) => worldBossReplayCheck(response, { attacker: rebounds.fighter, affinity: 'ENRAGED' });
  const tampered = (edit) => {
    const copy = structuredClone(own);
    edit(copy);
    return { ...log, combatLog: copy };
  };
  const reboundAt = (r, ts) => r.find((e) => e.timestamp === ts && e.type === 'thorns_reflect');

  it('every rule runs and none fails', () => {
    const report = run(log);
    expect(report.mismatches).toEqual([]);
    expect(report.rules.filter((r) => r.status !== 'pass')).toEqual([]);
    const thrown = own.filter((e) => e.type === 'thorns_reflect');
    expect(thrown).toHaveLength(14);
    // all 14, the death and the Dormant block rule
    expect(rule(report, 'affinity').checked).toBe(16);
  });

  it('a stunned or blinded swing deals back 60 %, with the frenzy growth counted twice', () => {
    const base = Math.round(rebounds.fighter.stats.totalHp * 0.18);
    for (const ts of [1000, 14000, 24200, 25600, 26300, 26900, 27500, 31500]) {
      const ramp = 1 + (0.03 * Math.max(0, ts - 20000)) / 1000;
      expect(reboundAt(own, ts).damage, String(ts)).toBe(Math.round(Math.round(base * ramp) * ramp * 0.6));
    }
  });

  it('wrath does not cut lifesteal: a hit after 30 s heals from its full size', () => {
    const { totalAttack, totalCritDamage, totalLifesteal, totalHp } = rebounds.fighter.stats;
    const healed = (list, hpOf) => list.flatMap((e, i) => (/^attacker_(hit|crit)$/.test(e.type) && e.timestamp > 30000 && hpOf(e) > hpOf(list[i - 1]) && hpOf(e) < totalHp
      ? [[hpOf(e) - hpOf(list[i - 1]), e.type === 'attacker_crit' ? Math.round(totalAttack * totalCritDamage) : totalAttack]] : []));
    const server = healed(own, (e) => e.attackerHpAfter);
    expect(server).toHaveLength(7);
    const app = healed(simulateWorldBoss(rebounds.fighter, 'ENRAGED', laneRng(1)).log, (e) => e.attackerHp);
    expect(app.length).toBeGreaterThan(0);
    for (const [heal, full] of [...server, ...app]) expect(Math.abs(heal - (full * totalLifesteal) / 100)).toBeLessThanOrEqual(1);
  });

  it('a stunned swing\'s rebound is exact, a dodged one is held to the roll, and a missing one fails', () => {
    const affinityOf = (edit) => rule(run(tampered(edit)), 'affinity').status;
    expect(affinityOf((r) => { reboundAt(r, 25600).damage += 1; })).toBe('fail');
    expect(affinityOf((r) => { reboundAt(r, 29900).damage += 1; })).toBe('pass');
    expect(affinityOf((r) => { reboundAt(r, 29900).damage *= 1.2; })).toBe('fail');
    expect(affinityOf((r) => { r.splice(r.indexOf(reboundAt(r, 26900)), 1); })).toBe('fail');
  });
});

// The user's Warrior and Necromancer against Rising Wrath: blocks, max-HP stacks and a minion (combat-pve.md §16.7)
describe('real World Boss fights (Rising Wrath, Warrior L75 and Necromancer L47)', () => {
  const run = (fight, response = fight.response) => worldBossReplayCheck(response, { attacker: fight.fighter, affinity: 'ENRAGED' });
  const tampered = (fight, edit) => {
    const copy = structuredClone(decodeWorldBossLog(fight.response.combatLog));
    edit(copy);
    return { ...fight.response, combatLog: copy };
  };

  it('no rule fails on either', () => {
    expect(run(warrior).mismatches).toEqual([]);
    expect(run(necromancer).mismatches).toEqual([]);
    for (const name of ['player-swings', 'boss-swings', 'hit-sizes', 'regen', 'hp-chain', 'affinity']) {
      expect(rule(run(necromancer), name).status, name).toBe('pass');
    }
  });

  it('a blocked hit deals back 60 % within the roll, whatever the damage reduction', () => {
    const own = decodeWorldBossLog(warrior.response.combatLog);
    const hooks = worldBossHooks(worldBossMob('ENRAGED').affinity, warrior.fighter.stats.totalHp);
    const blocks = own.filter((e) => e.type === 'attacker_block');
    expect(blocks).toHaveLength(17);
    for (const b of blocks) {
      const thrown = own.find((e) => e.timestamp === b.timestamp && e.type === 'thorns_reflect').damage;
      const share = thrown / hooks.reboundFor(b, hooks.enemyAt(b.timestamp));
      expect(share, String(b.timestamp)).toBeGreaterThan(0.85);
      expect(share, String(b.timestamp)).toBeLessThan(1.15);
    }
  });

  it('a max-HP stack lost on the hit clamps the HP first; HP below that, or a gain, still fails', () => {
    const chain = (by) => rule(run(warrior, tampered(warrior, (r) => {
      r.find((e) => e.timestamp === 33900 && e.type === 'defender_hit').attackerHpAfter += by;
    })), 'hp-chain').status;
    expect(chain(0)).toBe('pass');
    expect(chain(-1)).toBe('fail');
    expect(chain(100000)).toBe('fail');
  });

  it('the ramp and wrath count from the end of the summon window, and wrath leaves minion lifesteal whole', () => {
    const own = decodeWorldBossLog(necromancer.response.combatLog);
    const swings = (r) => [...new Set(r.filter((e) => e.type === 'minion_damaged' || e.type === 'defender_hit').map((e) => e.timestamp))];
    const sim = simulateWorldBoss(necromancer.fighter, 'ENRAGED', laneRng(2)).log;
    const n = Math.min(swings(own).length, swings(sim).length);
    expect(n).toBeGreaterThan(45);
    expect(swings(sim).slice(0, n)).toEqual(swings(own).slice(0, n));
    // 31 300 ms lands in full, 31 800 is cut; both heal 18.3 % of 24 863
    const heal = (list, ts, key) => {
      const i = list.findIndex((e) => e.timestamp === ts && e.type === 'minion_hit');
      return [list[i].damage, list[i][key] - list[i - 1][key]];
    };
    expect(heal(own, 31300, 'minionHpAfter')).toEqual([24863, 4549]);
    expect(heal(own, 31800, 'minionHpAfter')).toEqual([2486, 4549]);
    expect(heal(sim, 31800, 'minionHp')).toEqual([2486, 4549]);
  });
});

// Two Adamant Scales fights of one Mage, with the sheet that fought: 2026-12-23 (Penetration 29.2) and
// 2026-12-24 (33.9). Every spell size needs the 60 % Spell Resist cut by the Penetration (Game/combat-pve.md §16.2)
describe('real Adamant Scales fights with the sheet: Penetration cuts the Spell Resist', () => {
  const run = (f, fighter = f.fighter) => worldBossReplayCheck(f.response, { attacker: fighter, affinity: 'FORTIFIED' });
  const withPen = (f, totalPenetration) => ({ ...f.fighter, stats: { ...f.fighter.stats, totalPenetration } });

  it('every rule passes, and the spell sizes are compared', () => {
    expect(adamant.fights.map((f) => f.fighter.stats.totalPenetration)).toEqual([29.2, 33.9]);
    for (const f of adamant.fights) {
      const report = run(f);
      expect(report.mismatches).toEqual([]);
      expect(rule(report, 'spell-sizes').status).toBe('pass');
      expect(rule(report, 'spell-sizes').checked).toBeGreaterThan(100);
    }
  });

  it('another Penetration gives other spell sizes', () => {
    for (const pen of [0, 33.8, 34]) {
      const r = rule(run(adamant.fights[1], withPen(adamant.fights[1], pen)), 'spell-sizes');
      expect(r.failed, `Penetration ${pen}`).toBe(r.checked);
      expect(r.status).toBe('fail');
    }
  });

  it('the app\'s mean damage is near the server\'s', () => {
    for (const { fighter, response } of adamant.fights) {
      let sum = 0;
      for (let seed = 1; seed <= 40; seed++) sum += simulateWorldBoss(fighter, 'FORTIFIED', laneRng(seed)).damageDealt;
      expect(Math.abs(sum / 40 / response.damageDealt - 1)).toBeLessThan(0.08);
    }
  });
});
