/**
 * verifyLog.js - one entry point for the replay checks (ia.md §3.4, §5.19; simulation.md, Replay checks).
 * Says which fight an exported server response is, and runs the engine's checker for it. Each checker
 * returns the same report (`{ok, mismatches, rules, totalMismatches}`), so the Verify tab shows them alike.
 *
 * Campaign is not here: the client runs that fight itself and sends the server only the level it
 * finished (Game/combat-pve.md §1), so there is no log to check.
 */
import { replayCheck } from '../engine/pvp/replayCheck.js';
import { dungeonReplayCheck } from '../engine/pve/dungeonReplay.js';
import { fortressReplayCheck } from '../engine/pve/fortressReplay.js';
import { worldBossReplayCheck, decodeWorldBossLog } from '../engine/pve/worldBossReplay.js';
import { celestialMemberCheck } from '../engine/pve/celestialReplay.js';
import { celestialBossStats, celestialAddStats } from '../engine/pve/celestial.js';
import { crusadeReplay, crusadeMemberCheck, crusadeResultOf, crusadeRows, crusadeSeats, crusadeDifficultyOf, loggedBossMaxHp } from '../engine/pve/crusadeReplay.js';
import { crusadeBossEntity } from '../engine/pve/crusade.js';
import { dungeonMobs, raidMobs, raidSteps, dungeonSteps, DUNGEON_IDS, oblivionFloorMob } from '../engine/pve/enemies.js';
import { FORTRESS_BOSS_GROUPS } from '../engine/pve/fortressBoss.js';
import { FORTRESS_BOSSES, RAIDS, raidById } from '../game/fortress.js';
import { CLASSIC_DUNGEONS, CRUSADE_HELL_BOSSES, CRUSADE_DIFFICULTIES, OBLIVION_FLOORS } from '../game/pveContent.js';
import { presetDuelFighter, opponentFighter, missingStats, arrange } from './duel.js';
import { buildFighter } from '../build/fighter.js';
import { activeRealmOf } from '../model/oblivion.js';
import { WORLD_BOSS_AFFINITIES } from '../game/worldBoss.js';

/** The fights a log can be checked for, in the order the picker lists them. */
export const FIGHT_KINDS = Object.freeze([
  { id: 'arena', label: 'Arena duel' },
  { id: 'dungeon', label: 'Dungeon' },
  { id: 'raid', label: 'Village Raid' },
  { id: 'oblivion', label: 'Oblivion Floor' },
  { id: 'worldBoss', label: 'World Boss' },
  { id: 'fortressBoss', label: 'Fortress Boss' },
  { id: 'celestial', label: 'Celestial Trial' },
  { id: 'crusade', label: 'Hell Crusade' },
]);
const KIND_IDS = FIGHT_KINDS.map((k) => k.id);
export const fightKindLabel = (id) => FIGHT_KINDS.find((k) => k.id === id)?.label ?? '';
/** Kinds whose attacker is one of the character's presets (the arena takes the duel's two fighters). */
export const isPveKind = (id) => id !== 'arena' && KIND_IDS.includes(id);

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const numbered = (n) => Array.from({ length: n }, (_, i) => ({ value: i + 1, label: String(i + 1) }));

// What the log itself does not say and the user picks: which step, boss or affinity was fought.
export const DUNGEON_OPTIONS = Object.freeze([
  ...CLASSIC_DUNGEONS.map((d) => ({ value: d.id, label: d.name })),
  ...CLASSIC_DUNGEONS.map((d) => ({ value: `${d.id}_hard`, label: `Hard: ${d.name}` })),
]);
export const RAID_OPTIONS = Object.freeze(RAIDS.map((r) => ({ value: r.id, label: r.name })));
// dungeons and raids both have this many steps (pve-content.md §4, clan-fortress.md §5)
export const STEP_OPTIONS = Object.freeze(numbered(dungeonSteps(DUNGEON_IDS[0]).length));
export const FLOOR_OPTIONS = Object.freeze(numbered(Math.max(...OBLIVION_FLOORS.map((f) => f.floor))));
export const AFFINITY_OPTIONS = Object.freeze(Object.values(WORLD_BOSS_AFFINITIES).map((a) => ({ value: a.id, label: a.name })));
export const FORTRESS_OPTIONS = Object.freeze(FORTRESS_BOSS_GROUPS.map((g) => ({ value: g, label: FORTRESS_BOSSES[g]?.name ? `${FORTRESS_BOSSES[g].name} (${g})` : g })));

/** The rows of a Celestial Trial response, or null. */
const celestialTicks = (parsed) => (isObj(parsed.celestialResult) && Array.isArray(parsed.celestialResult.ticks) ? parsed.celestialResult.ticks : null);

/** The fight of an Oblivion floor response: `floor-resolve` nests it under `fight`, `floor-prepare` is it. */
const oblivionFight = (parsed) => (isObj(parsed.fight) && Array.isArray(parsed.fight.ticks) ? parsed.fight : parsed);

/** The rows of a `{result: {ticks}}`, `{fight: {ticks}}` or `{ticks}` response, or null. */
const tickRows = (parsed) => {
  const rows = (isObj(parsed.result) ? parsed.result : oblivionFight(parsed)).ticks;
  return Array.isArray(rows) ? rows : null;
};

/**
 * What an Oblivion floor response (`POST /oblivion-dungeon/floor-prepare` or `floor-resolve`) says about
 * itself: the floor, read from the mob's Max Health (the response does not name it), and the Oblivion
 * Power the server counted (`status.oblivionPower`). Nulls for what it does not say.
 * @returns {{floor: number|null, power: number|null}}
 */
export function oblivionRunOf(parsed) {
  if (!isObj(parsed)) return { floor: null, power: null };
  const hp = parsed.mob?.maxHp;
  const row = Number.isFinite(hp) ? OBLIVION_FLOORS.find((f) => f.mobHp === hp) : null;
  const power = parsed.status?.oblivionPower;
  return { floor: row?.floor ?? null, power: Number.isFinite(power) ? power : null };
}

/**
 * Which fight a parsed response is, from its own fields; null when it is not a fight log.
 * A dungeon and a raid share one shape. Only a raid's rows go back to an earlier mob, because its other
 * mobs swing while the first is fought (Game/combat-pve.md §21.1); a raid log that never does reads as
 * a dungeon, which is why the Verify tab lets the user change the fight.
 * An Oblivion floor has a dungeon's rows too; its response carries the dungeon's `status.floors`, and
 * with net strain its rows have `player_instability` pulses.
 * @returns {'arena'|'dungeon'|'raid'|'oblivion'|'worldBoss'|'fortressBoss'|'celestial'|'crusade'|null}
 */
export function detectFightKind(parsed) {
  if (!isObj(parsed)) return null;
  // a finished Celestial Trial (`GET /crusade/<id>`): the fight is under `celestialResult`; a lobby has none
  if (celestialTicks(parsed)) return 'celestial';
  // a Hell Crusade (`POST /crusade/solo`, or a party's `GET /crusade/<id>`): one fight per boss under
  // `result.bossResults`
  if (crusadeResultOf(parsed)) return 'crusade';
  const log = parsed.combatLog;
  // The Fortress sends its rows as they are; the World Boss sends them packed as `{v, types, ticks}`
  // (Game/combat-pve.md §17), which engine/pve/worldBossReplay.js decodes.
  if (Array.isArray(log)) return 'damageDealt' in parsed || 'playerDied' in parsed || 'bossHp' in parsed ? 'worldBoss' : 'fortressBoss';
  if (isObj(log) && Array.isArray(log.ticks)) return 'worldBoss';
  if (log !== undefined) return null;
  const rows = tickRows(parsed);
  if (!rows) return null;
  if (Array.isArray(parsed.status?.floors) || rows.some((e) => e?.type === 'player_instability')) return 'oblivion';
  if (!rows.some((e) => Number.isInteger(e?.mobIndex))) return 'arena';
  let high = -1;
  for (const e of rows) {
    if (!Number.isInteger(e?.mobIndex)) continue;
    if (e.mobIndex < high) return 'raid';
    high = e.mobIndex;
  }
  return rows[0]?.mobIndex > 0 ? 'raid' : 'dungeon';
}

/** How many events the log holds (the import report's count); 0 when they cannot be read. */
export function fightLogEvents(parsed) {
  if (!isObj(parsed)) return 0;
  // an array passes through the decoder unchanged, so this counts the Fortress's rows too
  if (celestialTicks(parsed)) return celestialTicks(parsed).length;
  if (crusadeResultOf(parsed)) return crusadeRows(crusadeResultOf(parsed)).length;
  if (parsed.combatLog !== undefined) return decodeWorldBossLog(parsed.combatLog)?.length ?? 0;
  return tickRows(parsed)?.length ?? 0;
}

/** The fortress group a response names (`bossName`), or null: the log carries no group id. */
export function fortressGroupOf(parsed) {
  const name = isObj(parsed) ? parsed.bossName : null;
  return (typeof name === 'string' && FORTRESS_BOSS_GROUPS.find((g) => FORTRESS_BOSSES[g]?.name === name)) || null;
}

/**
 * The raid and step a Village Raid log was fought on, or null. The response names neither, but a mob behind
 * the target shows its full HP, and that fits one step only.
 * @returns {{raid: string, step: number}|null}
 */
export function raidStepOf(parsed) {
  const fullHp = new Map();
  let dead = 0;
  for (const e of tickRows(parsed) ?? []) {
    if (e?.type === 'mob_death') dead += 1;
    else if (Number.isInteger(e?.mobIndex) && e.mobIndex > dead && Number.isFinite(e.mobHpAfter)) fullHp.set(e.mobIndex, e.mobHpAfter);
  }
  if (!fullHp.size) return null;
  const fits = RAIDS.flatMap((r) => raidSteps(r.id)
    .filter((s) => [...fullHp].every(([i, hp]) => s.mobs[i]?.hp === hp))
    .map((s) => ({ raid: r.id, step: s.step })));
  return fits.length === 1 ? fits[0] : null;
}

const DIFFICULTY_NAMES = { NORMAL: 'Normal', HARD: 'Hard', MYTHIC: 'Mythic' };

/**
 * What the check was held against, in words, for the report's heading.
 * @param {string} kind
 * @param {Object} [target]  as `verifyFightLog` takes it
 */
export function describeFight(kind, target = {}) {
  const step = target.step ? `, step ${target.step}` : '';
  if (kind === 'dungeon') {
    const d = DUNGEON_OPTIONS.find((o) => o.value === target.dungeon);
    return d ? `Dungeon: ${d.label}${step}` : 'Dungeon';
  }
  if (kind === 'raid') {
    const r = raidById(target.raid);
    return r ? `Village Raid: ${r.name}${step}` : 'Village Raid';
  }
  if (kind === 'oblivion') return target.floor ? `Oblivion Floor ${target.floor}` : 'Oblivion Floor';
  if (kind === 'worldBoss') {
    const a = WORLD_BOSS_AFFINITIES[target.affinity];
    return a ? `World Boss (${a.name})` : 'World Boss';
  }
  if (kind === 'fortressBoss') {
    const b = FORTRESS_BOSSES[target.group];
    return b ? `Fortress Boss: ${b.name ?? target.group}` : 'Fortress Boss';
  }
  if (kind === 'celestial') {
    const d = DIFFICULTY_NAMES[target.difficulty];
    return `Celestial Trial${d ? ` (${d})` : ''}${target.member ? `, as ${target.member}` : ''}`;
  }
  if (kind === 'crusade') {
    const d = DIFFICULTY_NAMES[target.difficulty];
    const size = target.seats > 1 ? `party of ${target.seats}` : 'solo';
    return `Hell Crusade (${size}${d ? `, ${d}${target.mythicPlus > 0 ? `+${target.mythicPlus}` : ''}` : ''})${target.seats > 1 && target.member ? `, as ${target.member}` : ''}`;
  }
  return fightKindLabel(kind);
}

/**
 * What a Hell Crusade response says about itself: `{difficulty, mythicPlus, seats}`. A party's response
 * names the difficulty; a solo one does not, so it is read from the bosses' HP. Nulls when it is not a Crusade.
 */
export function crusadeRunOf(parsed) {
  const res = isObj(parsed) ? crusadeResultOf(parsed) : null;
  if (!res) return { difficulty: null, mythicPlus: 0, seats: 0 };
  const mythicPlus = Number.isInteger(parsed.mythicPlusLevel) && parsed.mythicPlusLevel > 0 ? parsed.mythicPlusLevel : 0;
  const seats = crusadeSeats(res).length;
  const named = CRUSADE_DIFFICULTIES.includes(parsed.difficulty) ? parsed.difficulty : null;
  return { difficulty: named ?? crusadeDifficultyOf(res, { playerCount: Math.max(1, seats), mythicPlus }), mythicPlus, seats };
}

const nameOf = (p) => (typeof p?.playerName === 'string' ? p.playerName : null);
/** The seat of the participant with the character's name, else the first. */
function seatByName(parsed, characterName) {
  const list = Array.isArray(parsed.participants) ? parsed.participants : [];
  const want = String(characterName ?? '').trim().toLowerCase();
  const hit = want ? list.findIndex((p) => String(p?.playerName ?? '').trim().toLowerCase() === want) : -1;
  const index = hit >= 0 ? hit : 0;
  return { index, name: nameOf(list[index]) };
}
/** Every participant but the one at `index`: `[{index, playerId, name}]`. */
const othersOf = (parsed, index) => (Array.isArray(parsed.participants) ? parsed.participants : [])
  .map((p, i) => ({ index: i, playerId: typeof p?.playerId === 'string' ? p.playerId : null, name: nameOf(p) }))
  .filter((p) => p.index !== index);

/**
 * Which member of a Hell Crusade response the user is (the participant with the character's name, else the
 * first): `{index, name}`; nulls when the response is not a Crusade. A solo response lists no one: seat 0.
 */
export function crusadeSeatOf(parsed, characterName = null) {
  if (!isObj(parsed) || !crusadeResultOf(parsed)) return { index: null, name: null };
  return seatByName(parsed, characterName);
}

/** The other members of a party Hell Crusade: `[{index, playerId, name}]` (empty for a solo run). */
export function crusadePartnersOf(parsed, characterName = null) {
  const seat = crusadeSeatOf(parsed, characterName);
  if (seat.index == null) return [];
  const living = new Set(crusadeSeats(crusadeResultOf(parsed)));
  return othersOf(parsed, seat.index).filter((p) => living.has(p.index));
}

/**
 * Which party member of a Celestial response the user is: the participant with the character's name,
 * else the first. `{index, name, difficulty}`; nulls when the response is not a Celestial fight.
 */
export function celestialSeatOf(parsed, characterName = null) {
  if (!isObj(parsed) || !celestialTicks(parsed)) return { index: null, name: null, difficulty: null };
  return { ...seatByName(parsed, characterName), difficulty: typeof parsed.difficulty === 'string' ? parsed.difficulty : null };
}

/**
 * The other members of a Celestial response: `[{index, playerId, name}]` (empty for a solo run or another
 * kind of response). A saved opponent imported from that player (`imported.playerId`) gives the build to
 * check their rows with.
 */
export function celestialPartnersOf(parsed, characterName = null) {
  const seat = celestialSeatOf(parsed, characterName);
  if (seat.index == null) return [];
  return othersOf(parsed, seat.index);
}

const rule = (name, checked, failed, note) => ({ rule: name, status: checked === 0 ? 'skipped' : failed > 0 ? 'fail' : 'pass', checked, failed, ...(note ? { note } : {}) });

/**
 * The Celestial Trial report. Enemy HP is checked from the log alone. With the user's Fighter, their own
 * rows are replayed (engine/pve/celestialReplay.js `celestialMemberCheck`): the rest of the party is not
 * known, so boss HP, add HP and the others' deaths are taken from the log.
 */
function celestialReport(parsed, attacker, characterName, partners = []) {
  const cr = parsed.celestialResult;
  const { index, difficulty } = celestialSeatOf(parsed, characterName);
  const mismatches = [];
  const rules = [];
  let checked = 0, failed = 0;
  try {
    const boss = celestialBossStats(cr.highestLevel, difficulty);
    const add = celestialAddStats(cr.highestLevel, difficulty);
    const cmp = (what, got, want, at) => {
      checked += 1;
      if (got === want) return;
      failed += 1;
      mismatches.push({ rule: 'Enemy HP', index: at, message: `${what}: the log has ${got}, the app ${want}` });
    };
    if (typeof cr.bossMaxHp === 'number') cmp('boss max HP', cr.bossMaxHp, boss.hp, 0);
    for (const t of cr.ticks) if (t.type === 'add_spawn' && typeof t.addMaxHp === 'number') cmp(`add ${t.addId} max HP`, t.addMaxHp, add.hp, t.timestamp);
    rules.push(rule('Enemy HP', checked, failed, `Boss and add HP for level ${cr.highestLevel}.`));
  } catch {
    rules.push(rule('Enemy HP', 0, 0, 'The app has no enemy table for this difficulty.'));
  }
  // one seat's three rules: `who` is 'Your' or the partner's name, `fighter` null leaves them skipped
  const seat = (who, fighter, at, notes, missing) => {
    const names = [`${who} events`, `${who} damage`, `${who} HP`];
    const skipAll = (note) => { for (const n of names) rules.push(rule(n, 0, 0, note)); };
    if (!fighter) return skipAll(missing);
    if (difficulty !== 'NORMAL' && difficulty !== 'HARD') return skipAll('Mythic is not simulated: the server applies rules the app does not have.');
    const r = celestialMemberCheck(parsed, { fighter, index: at, difficulty, tactics: parsed.celestialTactics ?? undefined, maxMismatches: 40 });
    if (r.skipped) return skipAll(`Not checked: ${r.reason}.`);
    rules.push(rule(names[0], r.events.logged + r.events.extra, r.events.missing + r.events.extra, notes.events));
    rules.push(rule(names[1], r.damage.checked, r.damage.failed, r.spellCrits ? `${r.spellCrits} spell and DoT crits are not compared: the log shows a crit only after the roll.` : ''));
    rules.push(rule(names[2], r.hp.checked, r.hp.failed, notes.hp));
    const RULE = { missing: names[0], extra: names[0], damage: names[1], hp: names[2] };
    for (const m of r.mismatches) {
      const what = `${m.type}${m.addId > 0 ? ` (add ${m.addId})` : ''}`;
      mismatches.push({
        rule: RULE[m.kind], index: m.timestamp,
        message: m.kind === 'missing' ? `${what}: in the log, not produced by the app` : m.kind === 'extra' ? `${what}: produced by the app, not in the log`
          : `${what}: the log has ${m.expected}, the app ${m.actual}`,
      });
    }
    return null;
  };
  seat('Your', attacker, index, {
    events: 'Each of your rows comes at the same tick, and the app adds none. Stuns, blinds and kills are left out: the rest of the party decides them.',
    hp: 'Your HP after each of your rows.',
  }, 'Needs one of your presets.');
  // a partner whose build is saved (an opponent imported from that player) is checked from their own seat
  for (const p of partners) {
    if (!p?.fighter || !Number.isInteger(p.index) || p.index === index) continue;
    const who = `${p.name || 'Partner'}'s`;
    seat(who, p.fighter, p.index, {
      events: `From ${p.name || 'the partner'}'s saved Rankings profile, which has their stats, sigils and glyphs but no talents: differences here can come from that.`,
      hp: 'Their HP after each of their rows.',
    }, '');
  }
  const totalMismatches = rules.reduce((n, r) => n + r.failed, 0);
  return { ok: totalMismatches === 0, mismatches, rules, totalMismatches };
}

/**
 * The Hell Crusade report (engine/pve/crusadeReplay.js). The bosses' HP is checked from the log alone.
 * A solo run is replayed whole with the user's Fighter, the rolls taken from the log, and every row compared.
 * A party run is checked one seat at a time (`crusadeMemberCheck`): the user's, and each partner whose build
 * is saved; what the rest of the party decides is taken from the log.
 */
function crusadeReport(parsed, attacker, characterName = null, partners = []) {
  const res = crusadeResultOf(parsed);
  const { difficulty, mythicPlus, seats } = crusadeRunOf(parsed);
  const mismatches = [];
  const rules = [];
  const REPLAY = ['Fights', 'Events', 'Damage', 'Boss HP', 'Your HP', 'Minion HP'];
  const skipAll = (note) => { for (const n of REPLAY) rules.push(rule(n, 0, 0, note)); };
  const done = () => {
    const totalMismatches = rules.reduce((n, r) => n + r.failed, 0);
    return { ok: totalMismatches === 0, mismatches, rules, totalMismatches };
  };
  if (!difficulty) {
    rules.push(rule('Enemy HP', 0, 0, 'The bosses\' HP fits no single difficulty of the app\'s boss table.'));
    skipAll('Needs the difficulty.');
    return done();
  }
  let checked = 0, failed = 0;
  res.bossResults.forEach((b, k) => {
    const boss = CRUSADE_HELL_BOSSES[b.bossIndex ?? k];
    if (!boss) return;
    const got = loggedBossMaxHp(b.ticks);
    if (got == null) return; // killed by its first row: the log does not show its max HP
    const want = crusadeBossEntity(boss, Math.max(1, seats), difficulty, mythicPlus).maxHp;
    checked += 1;
    if (got === want) return;
    failed += 1;
    mismatches.push({ rule: 'Enemy HP', index: b.ticks?.[0]?.timestamp ?? 0, message: `boss ${k + 1} max HP: the log has ${got}, the app ${want}` });
  });
  rules.push(rule('Enemy HP', checked, failed, `The three bosses' HP on ${DIFFICULTY_NAMES[difficulty]}${mythicPlus > 0 ? `+${mythicPlus}` : ''} (read from the bosses' HP: the log does not name the difficulty).`));
  if (seats !== 1) {
    const mine = crusadeSeatOf(parsed, characterName).index;
    // one seat's rules: `who` is 'Your' or the partner's name; `fighter` null leaves them skipped
    const seat = (who, fighter, index, notes, missing) => {
      const names = [`${who} events`, `${who} damage`, `${who} HP`, `${who} minion HP`];
      if (!fighter) {
        for (const n of names.slice(0, 3)) rules.push(rule(n, 0, 0, missing));
        return;
      }
      const r = crusadeMemberCheck(res, { fighter, index, difficulty, mythicPlus, maxMismatches: 40 });
      rules.push(rule(names[0], r.events.logged + r.events.extra, r.events.missing + r.events.extra, `${notes.events}${r.sharedDots ? ' DoT rows are left out too: another member\'s DoTs stack onto the same one.' : ''}`));
      rules.push(rule(names[1], r.damage.checked, r.damage.failed, notes.damage));
      rules.push(rule(names[2], r.hp.checked, r.hp.failed, notes.hp));
      if (r.minionHp.checked > 0) rules.push(rule(names[3], r.minionHp.checked, r.minionHp.failed));
      const RULE = { missing: names[0], extra: names[0], damage: names[1], hp: names[2], minionHp: names[3] };
      for (const m of r.mismatches) {
        const where = `boss ${m.boss + 1}, ${m.type}`;
        mismatches.push({
          rule: RULE[m.kind], index: m.timestamp,
          message: m.kind === 'missing' ? `${where}: in the log, not produced by the app` : m.kind === 'extra' ? `${where}: produced by the app, not in the log`
            : `${where}: the log has ${m.expected}, the app ${m.actual}`,
        });
      }
    };
    seat('Your', attacker, mine, {
      events: 'Each of your rows comes at the same tick, and the app adds none. The boss\'s stuns, blinds and lost swings are left out: the whole party decides them.',
      damage: 'What you deal, and what the boss deals to you (a partner\'s weakening debuff is not known and shows up here).',
      hp: 'Your HP after each of your rows.',
    }, 'Needs one of your presets.');
    for (const p of partners) {
      if (!p?.fighter || !Number.isInteger(p.index) || p.index === mine) continue;
      seat(`${p.name || 'Partner'}'s`, p.fighter, p.index, {
        events: `From ${p.name || 'the partner'}'s saved Rankings profile, which has their stats, sigils and glyphs but no talents: differences here can come from that.`,
        damage: '',
        hp: 'Their HP after each of their rows.',
      }, '');
    }
    return done();
  }
  if (!attacker) {
    skipAll('Needs one of your presets.');
    return done();
  }
  const r = crusadeReplay(res, { party: [attacker], difficulty, mythicPlus, maxMismatches: 40 });
  rules.push(rule(REPLAY[0], r.bosses.checked, r.bosses.failed, 'Each boss: its HP, whether it died and how long the fight took.'));
  rules.push(rule(REPLAY[1], r.events.logged + r.events.extra, r.events.missing + r.events.extra, 'Every row comes at the same tick, and the app adds none. Crits, blocks, blinds and stuns are taken from the log.'));
  rules.push(rule(REPLAY[2], r.damage.checked, r.damage.failed));
  rules.push(rule(REPLAY[3], r.bossHp.checked, r.bossHp.failed));
  rules.push(rule(REPLAY[4], r.hp.checked, r.hp.failed, 'Your HP after every row.'));
  if (r.minionHp.checked > 0) rules.push(rule(REPLAY[5], r.minionHp.checked, r.minionHp.failed, 'Your minion\'s HP after every row.'));
  const RULE = { boss: REPLAY[0], bossMaxHp: REPLAY[0], outcome: REPLAY[0], duration: REPLAY[0], missing: REPLAY[1], extra: REPLAY[1], damage: REPLAY[2], bossHp: REPLAY[3] };
  for (const m of r.mismatches) {
    const where = `boss ${m.boss + 1}`;
    mismatches.push({
      rule: RULE[m.kind] ?? (m.kind.startsWith('minionHp') ? REPLAY[5] : REPLAY[4]), index: m.timestamp ?? 0,
      message: m.kind === 'missing' ? `${where}, ${m.type}: in the log, not produced by the app` : m.kind === 'extra' ? `${where}, ${m.type}: produced by the app, not in the log`
        : `${where}, ${m.type ?? m.kind}: the log has ${m.expected}, the app ${m.actual}`,
    });
  }
  return done();
}

/**
 * The saved opponent an Arena log was fought against, or null. The response does not name the opponent;
 * a log from the live feed carries `opponentId` (the game id, added from the request), and an opponent
 * imported from that player's Rankings profile has it as `imported.playerId`.
 */
export function arenaOpponentOf(parsed, opponents = []) {
  const id = isObj(parsed) && typeof parsed.opponentId === 'string' ? parsed.opponentId : null;
  return id ? (opponents ?? []).find((o) => o?.imported?.playerId === id) ?? null : null;
}

/**
 * The realms whose gear may have fought a log, the likeliest first. A log does not name its realm, and the
 * character may have switched since, so both are tried when both can fight: the active realm, then the other one
 * (the Oblivion gear only when there is some). An Oblivion floor is always fought with the Oblivion gear, Celestial Normal and
 * Hard with the base gear (Game/pve-content.md §9).
 * @param {Object} character
 * @param {{kind?: string, difficulty?: string|null}} [o]  `difficulty`: Celestial
 * @returns {Array<'base'|'oblivion'>}
 */
export function realmsOfLog(character, { kind = 'arena', difficulty = null } = {}) {
  if (kind === 'oblivion') return ['oblivion'];
  if (kind === 'celestial' && difficulty !== 'MYTHIC') return ['base'];
  if (activeRealmOf(character) === 'oblivion') return ['oblivion', 'base'];
  const o = character?.oblivion;
  const hasGear = !!o?.sheet || Object.values(character?.equipment?.oblivion?.items ?? {}).some(Boolean);
  return o?.unlocked && hasGear ? ['base', 'oblivion'] : ['base'];
}

const comparedOf = (report) => report.rules.filter((r) => r.status !== 'skipped').length;

/**
 * An Arena log checked against one opponent with each of the character's presets, in each realm's gear
 * (`realmsOfLog`), best first: the game fights with the preset active there, which the log does not name and
 * which need not be the one the Duel tab has picked. Fewest differences wins, then the most rules compared,
 * then the active realm, then `prefer` (a preset id), then the character's active preset. Null when the
 * opponent's sheet cannot fight.
 * @param {Object} parsed
 * @param {{character: Object, opponent: Object, prefer?: string|null}} o
 * @returns {{presetId: string, realm: string, report: Object, tried: Array<{presetId: string, realm: string, differences: number, compared: number}>}|null}
 */
export function bestArenaCheck(parsed, { character, opponent, prefer = null }) {
  const theirs = opponent ? opponentFighter(opponent) : null;
  if (!theirs || missingStats(theirs).length) return null;
  const tried = [];
  const realms = realmsOfLog(character);
  for (const realm of realms) {
    for (const p of character?.presets ?? []) {
      const mine = presetDuelFighter(character, p.id, { realm });
      if (missingStats(mine).length) continue;
      const sides = arrange(mine, theirs, 'attacker');
      const report = replayCheck(parsed, { attacker: sides.attacker, defender: sides.defender });
      tried.push({ presetId: p.id, realm, report, differences: report.totalMismatches, compared: comparedOf(report) });
    }
  }
  if (!tried.length) return null;
  const rank = (x) => (x.presetId === prefer ? 0 : x.presetId === character.activePresetId ? 1 : 2);
  tried.sort((a, b) => a.differences - b.differences || b.compared - a.compared || realms.indexOf(a.realm) - realms.indexOf(b.realm) || rank(a) - rank(b));
  return { presetId: tried[0].presetId, realm: tried[0].realm, report: tried[0].report, tried: tried.map(({ presetId, realm, differences, compared }) => ({ presetId, realm, differences, compared })) };
}

/**
 * A log of any other fight checked against one preset in the gear of each realm it may have been fought in
 * (`realmsOfLog`): fewest differences wins, then the most rules compared, then the active realm.
 * @param {Object} parsed
 * @param {{character: Object, presetId: string, kind: string, target?: Object, partners?: Array<Object>}} o
 *   `target` and `partners` as verifyFightLog takes them
 * @returns {{realm: 'base'|'oblivion', report: Object}}
 */
export function bestRealmCheck(parsed, { character, presetId, kind, target = {}, partners = [] }) {
  const tried = realmsOfLog(character, { kind, difficulty: target.difficulty }).map((realm) => {
    const report = verifyFightLog(parsed, { kind, target, partners, attacker: buildFighter(character, presetId, { realm }) });
    return { realm, report };
  });
  // a stable sort: on a tie the likelier realm stays first
  tried.sort((a, b) => a.report.totalMismatches - b.report.totalMismatches || comparedOf(b.report) - comparedOf(a.report));
  return tried[0];
}

/**
 * Runs the checker for `kind` on a parsed response.
 * @param {Object} parsed  the server response
 * @param {Object} o
 * @param {string} o.kind  a FIGHT_KINDS id
 * @param {Object|null} [o.attacker]  arena: the duel attacker (features/duel.js `arrange`); every other
 *   kind: a Fighter (build/fighter.js `buildFighter`). Null leaves the sheet rules skipped.
 * @param {Object|null} [o.defender]  arena only
 * @param {{dungeon?: string, raid?: string, step?: number, floor?: number, affinity?: string, group?: string, member?: string}} [o.target]
 *   (`member`: Celestial or a party Crusade, the character's name, which picks its seat in the party)
 *   what was fought; a part left out leaves the rules that need it skipped (a raid's is read from the log)
 * @param {Array<{index: number, name: string|null, fighter: Object}>} [o.partners]  Celestial or a party
 *   Crusade: other members whose build is known (celestialPartnersOf / crusadePartnersOf give the seats); each is checked from their own seat
 * @returns {{ok: boolean, mismatches: Array<Object>, rules: Array<Object>, totalMismatches: number}}
 */
export function verifyFightLog(parsed, { kind, attacker = null, defender = null, target = {}, partners = [] } = {}) {
  switch (kind) {
    case 'arena':
      return replayCheck(parsed, attacker && defender ? { attacker, defender } : {});
    case 'dungeon':
      return dungeonReplayCheck(parsed, { attacker, mobs: target.dungeon && target.step ? dungeonMobs(target.dungeon, target.step) : null, mode: 'dungeon' });
    case 'raid': {
      const at = target.raid && target.step ? target : raidStepOf(parsed);
      return dungeonReplayCheck(parsed, { attacker, mobs: at ? raidMobs(at.raid, at.step) : null, mode: 'raid' });
    }
    case 'oblivion': {
      // the attacker is the Oblivion-realm Fighter; the power is the one the server counted, when it says
      const run = oblivionRunOf(parsed);
      const mob = oblivionFloorMob(Number(target.floor) || run.floor || 0);
      return dungeonReplayCheck(oblivionFight(parsed), { attacker, mobs: mob ? [mob] : null, mode: 'oblivion', oblivionPower: run.power });
    }
    case 'worldBoss':
      return worldBossReplayCheck(parsed, { attacker, affinity: target.affinity || null });
    case 'fortressBoss':
      return fortressReplayCheck(parsed, { attacker, group: target.group || null });
    case 'celestial':
      if (!celestialTicks(parsed)) throw new Error('this is not a finished Celestial Trial');
      return celestialReport(parsed, attacker, target.member ?? null, Array.isArray(partners) ? partners : []);
    case 'crusade':
      if (!crusadeResultOf(parsed)) throw new Error('this is not a Hell Crusade result');
      return crusadeReport(parsed, attacker, target.member ?? null, Array.isArray(partners) ? partners : []);
    default:
      throw new Error(`unknown fight '${kind}'`);
  }
}
