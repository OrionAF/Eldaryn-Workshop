// The Verify tab's panel for every fight it knows (the arena cases are in pages/ToolsDuelPage.test.js).
import { it, expect, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { createClassComponent } from 'svelte/legacy';
import { setup, click } from '../ui/testkit.js';
import VerifyFightLog from './VerifyFightLog.svelte';
import dungeon from '../../lib/__fixtures__/real/dungeon-run-mystic-d4s8.json';
import raid from '../../lib/__fixtures__/real/raid-run-mystic-r4s8.json';
import fortress from '../../lib/__fixtures__/real/fortress-boss-top-fight.json';
import mystic from '../../lib/__fixtures__/real/profile-mystic-l50.json';
import sentinel from '../../lib/__fixtures__/real/profile-sentinel-l85-miss.json';
import { normaliseCharacter } from '../../lib/model/index.js';
import { gameProfileToCharacter } from '../../lib/model/gameProfile.js';
import { buildFighter } from '../../lib/build/fighter.js';
import { simulateWorldBoss, worldBossResponseOf } from '../../lib/engine/pve/worldBossReplay.js';
import { laneRng } from '../../lib/engine/rng.js';
import { simulateCrusade } from '../../lib/engine/pve/crusade.js';
import { simulatePve } from '../../lib/engine/pve/fight.js';
import { oblivionFloorMob } from '../../lib/engine/pve/enemies.js';
import { dungeonResponseOf } from '../../lib/engine/pve/dungeonReplay.js';
import warrior from '../../lib/__fixtures__/real/profile-warrior-l73.json';
import sentinelB from '../../lib/__fixtures__/real/profile-sentinel-l85-oct15b.json';
import { runDuel } from '../../lib/engine/pvp/resolver.js';
import { mulberry32 } from '../../lib/engine/rng.js';
import { cloneAsOpponent, presetDuelFighter, opponentFighter, arrange } from '../../lib/features/duel.js';

let view;
afterEach(() => view?.done());

const characterOf = (profile) => normaliseCharacter(gameProfileToCharacter(profile));
const open = (log, props = {}) => {
  view = setup(VerifyFightLog, { handoff: { text: JSON.stringify(log), n: 1 }, ...props });
  flushSync();
};
const select = (label) => {
  const l = view.qa('[data-testid="verify-setup"] label').find((x) => x.textContent.trim() === label);
  return l ? document.getElementById(l.getAttribute('for')) : null;
};
const pick = (label, value) => {
  const el = select(label);
  el.value = String(value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
};
const text = (id) => view.q(`[data-testid="${id}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null;

it('with no log it lists the fights, says why Campaign is not one, and cannot check', () => {
  view = setup(VerifyFightLog);
  expect([...select('Fight').options].map((o) => o.textContent)).toEqual(['Arena duel', 'Dungeon', 'Village Raid', 'Oblivion Floor', 'World Boss', 'Fortress Boss', 'Celestial Trial', 'Hell Crusade']);
  expect(text('campaign-note')).toMatch(/Campaign is not listed/);
  expect(view.qa('button').find((b) => /Check log again/.test(b.textContent)).disabled).toBe(true);
  expect(text('replay-rules')).toBeNull();
});

it('an Oblivion floor log: the fight and the floor are read from it', () => {
  const mob = oblivionFloorMob(6);
  const fighter = buildFighter(characterOf(mystic), characterOf(mystic).presets[0].id, { realm: 'oblivion' });
  const sim = simulatePve({ fighter, enemy: mob, mode: 'oblivion', oblivion: { power: 0 }, rng: mulberry32(1), log: true });
  open({ ...dungeonResponseOf(sim, { shieldMax: 0 }).result, mob: { maxHp: mob.hp }, status: { oblivionPower: 0, floors: [] } });
  expect(select('Fight').value).toBe('oblivion');
  expect(select('Floor').value).toBe('6');
  expect(text('replay-checked')).toBe('Checked as Oblivion Floor 6.');
  expect(view.qa('[data-testid="replay-rules"] tr.fail').length).toBe(0);
  pick('Floor', 7);
  expect(text('replay-checked')).toBe('Checked as Oblivion Floor 7.');
});

it('a dungeon log: the fight is read from it, and the step is asked for', () => {
  open(dungeon);
  expect(select('Fight').value).toBe('dungeon');
  expect(view.q('[data-testid="verify-setup"]').textContent).toContain('Read from the log.');
  expect(text('replay-checked')).toBe('Checked as Dungeon.');
  const before = view.qa('[data-testid="replay-rules"] tr.skipped').length;
  expect(before).toBeGreaterThan(0);
  pick('Dungeon', 'dungeon_4');
  pick('Step', 8);
  expect(text('replay-checked')).toMatch(/^Checked as Dungeon: .+, step 8\.$/);
  expect(view.qa('[data-testid="replay-rules"] tr.skipped').length).toBeLessThan(before);
  expect(text('replay-verdict')).toBe('No rule failed');
});

it('a dungeon log against the preset that fought it: nothing is skipped', () => {
  const character = characterOf(mystic);
  open(dungeon, { character });
  pick('Dungeon', 'dungeon_4');
  pick('Step', 8);
  expect(select('Preset')).toBeNull();
  click(view.q('[data-testid="verify-setup"] input[type="checkbox"]'));
  expect(select('Preset').value).toBe(character.activePresetId);
  expect(text('replay-verdict')).toBe('No rule failed');
  expect(text('replay-skipped')).toBeNull();
  expect(text('replay-checked')).toContain(`against ${character.presets.find((p) => p.id === character.activePresetId).name}`);
});

it('without a character the preset check is off, and says why', () => {
  open(dungeon);
  const box = view.q('[data-testid="verify-setup"] input[type="checkbox"]');
  expect(box.disabled).toBe(true);
  expect(view.q('[data-testid="verify-setup"]').textContent).toContain('no character is selected');
});

it('a Village Raid log is told from a dungeon, and the wrong step shows differences', () => {
  open(raid);
  expect(select('Fight').value).toBe('raid');
  pick('Village Raid', 'raid_4');
  pick('Step', 8);
  expect(text('replay-checked')).toBe('Checked as Village Raid: Shadow Enclave, step 8.');
  expect(text('replay-verdict')).toBe('No rule failed');
  pick('Step', 1);
  expect(text('replay-verdict')).toMatch(/differences? found/);
});

it('a Fortress log: the fortress comes from the boss it names', () => {
  open(fortress, { character: characterOf(sentinel) });
  expect(select('Fight').value).toBe('fortressBoss');
  expect(select('Fortress').value).toBe('TOP');
  expect(text('replay-checked')).toBe('Checked as Fortress Boss: Fortress Guardian.');
  click(view.q('[data-testid="verify-setup"] input[type="checkbox"]'));
  expect(text('replay-verdict')).toBe('No rule failed');
  expect(text('replay-skipped')).toBeNull();
});

it('a World Boss log: the affinity is asked for and the report says the fight is estimated', () => {
  const character = characterOf(sentinel);
  open(worldBossResponseOf(simulateWorldBoss(buildFighter(character, character.activePresetId), 'ENRAGED', laneRng(3))), { character });
  expect(select('Fight').value).toBe('worldBoss');
  expect(view.q('[data-testid="replay-check"] [role="status"]').textContent).toContain('not all of its rules are known');
  pick('Affinity', 'ENRAGED');
  click(view.q('[data-testid="verify-setup"] input[type="checkbox"]'));
  expect(text('replay-checked')).toMatch(/^Checked as World Boss \(Rising Wrath\), against /);
  expect(text('replay-verdict')).toBe('No rule failed');
});

it('picking another fight than the log shows says what the log looks like', () => {
  open(dungeon);
  pick('Fight', 'raid');
  expect(view.q('[data-testid="verify-setup"]').textContent).toContain('The log looks like Dungeon.');
  expect(select('Village Raid')).not.toBeNull();
  expect(select('Dungeon')).toBeNull();
});

it('a solo Hell Crusade: read from the log and replayed with the active preset at once', () => {
  const character = characterOf(sentinel);
  const r = simulateCrusade({ party: [buildFighter(character, character.activePresetId)], difficulty: 'NORMAL', rng: laneRng(4), log: true });
  open({
    result: {
      success: r.success, totalDuration: r.totalDuration, playerMaxHps: [r.playerMaxHps[0], 0, 0], enchantStoneDrops: [],
      bossResults: r.bossResults.map((b, k) => ({ bossIndex: k, success: b.success, ticks: b.ticks, totalDuration: b.totalDuration })),
    },
    realm: 'BASE', mythicPlusLevel: 0,
  }, { character });
  expect(select('Fight').value).toBe('crusade');
  // nothing to pick: the difficulty comes from the first boss's HP, and the preset is used straight away
  expect(view.q('[data-testid="verify-setup"] input[type="checkbox"]').checked).toBe(true);
  expect(text('replay-checked')).toMatch(/^Checked as Hell Crusade \(solo, Normal\), against /);
  expect(text('replay-verdict')).toBe('No rule failed');
  expect(text('replay-skipped')).toBeNull();
  expect(view.q('[data-testid="replay-check"] [role="status"]').textContent).toContain('replays the whole run with your preset');
  expect([...view.qa('[data-testid="replay-rules"] tbody th')].map((x) => x.textContent.trim())).toEqual(['Enemy HP', 'Fights', 'Events', 'Damage', 'Boss HP', 'Your HP']);
});

it('a party Hell Crusade: your seat is checked with the active preset, a saved partner from their saved build', () => {
  const w = characterOf(warrior);
  const foe = { ...cloneAsOpponent(w, w.presets.find((p) => p.name === 'TANK').id, 'WARRIOR_TANK', 'Tin Can'), id: 'opp-1', imported: { playerId: 'a'.repeat(24), level: 73 } };
  const base = characterOf(sentinel);
  const mine = buildFighter(base, base.activePresetId);
  const r = simulateCrusade({ party: [opponentFighter(foe), mine], difficulty: 'NORMAL', rng: laneRng(9), log: true, stackSigils: [true, true] });
  const run = {
    id: 'c1', crusadeType: 'HELL', difficulty: 'NORMAL', mythicPlusLevel: 0, isSolo: false,
    participants: [{ playerId: 'a'.repeat(24), playerName: 'Tin Can' }, { playerId: 'b'.repeat(24), playerName: base.name }],
    result: {
      success: r.success, totalDuration: r.totalDuration, playerMaxHps: [...r.playerMaxHps, 0], enchantStoneDrops: [],
      bossResults: r.bossResults.map((b, k) => ({ bossIndex: k, success: b.success, ticks: b.ticks, totalDuration: b.totalDuration })),
    },
  };
  open(run, { character: base });
  expect(select('Fight').value).toBe('crusade');
  expect(text('replay-checked')).toContain(`Checked as Hell Crusade (party of 2, Normal), as ${base.name}, against `);
  expect(text('replay-verdict')).toBe('No rule failed');
  expect(text('crusade-party')).toContain('Your partners are not checked');
  const rules = () => [...view.qa('[data-testid="replay-rules"] tbody th')].map((x) => x.textContent.trim());
  expect(rules().slice(0, 4)).toEqual(['Enemy HP', 'Your events', 'Your damage', 'Your HP']);
  expect(rules().some((x) => x.startsWith('Tin Can'))).toBe(false);

  open(run, { character: { ...base, opponents: [foe] } });
  expect(text('replay-verdict')).toBe('No rule failed');
  expect(text('crusade-party')).toContain('Tin Can is checked from the saved opponent of that name.');
  expect(rules()).toEqual(expect.arrayContaining(["Tin Can's events", "Tin Can's damage", "Tin Can's HP"]));
});

// An Arena log: the tab picks the opponent fought (when the log names a saved one) and the preset that fits.
const arenaCase = () => {
  const w = characterOf(warrior);
  const foe = { ...cloneAsOpponent(w, w.presets.find((p) => p.name === 'TANK').id, 'WARRIOR_TANK', 'Tin Can'), id: 'opp-1', imported: { playerId: 'a'.repeat(24), level: 73 } };
  const other = { ...cloneAsOpponent(w, w.presets.find((p) => p.name === 'PVP').id, 'WARRIOR_DPS', 'Sharp Can'), id: 'opp-2' };
  const character = { ...characterOf(sentinelB), opponents: [other, foe] };
  const [pvp, boss] = ['PVP', 'BOSS'].map((n) => character.presets.find((p) => p.name === n));
  const sides = arrange(presetDuelFighter(character, boss.id), opponentFighter(foe), 'attacker');
  const log = { result: runDuel({ attacker: sides.attacker, defender: sides.defender, rng: mulberry32(3), log: true }).result, won: true };
  return { character, pvp, other, log };
};

it('an Arena log from the feed: checked against the saved opponent it names and the preset that fits, not the Duel tab\'s picks', () => {
  const { character, pvp, other, log } = arenaCase();
  open({ ...log, opponentId: 'a'.repeat(24) }, { character, duel: { presetId: pvp.id, opponent: other } });
  expect(select('Fight').value).toBe('arena');
  expect(text('replay-verdict')).toBe('No rule failed');
  expect(text('replay-checked')).toBe('Checked as Arena duel, against BOSS vs Tin Can.');
  const sides = text('arena-sides');
  expect(sides).toContain('This fight was against Tin Can, one of your saved opponents.');
  expect(sides).toMatch(/of yours, BOSS fits this log best \(PVP: \d+ differences?\)\. The Duel tab has PVP picked\./);
});

it('switching character holds the loaded log against the new one, not the last one', () => {
  const { character, pvp, other, log } = arenaCase();
  const named = { ...log, opponentId: 'a'.repeat(24) };
  const target = document.body.appendChild(document.createElement('div'));
  const app = createClassComponent({ component: VerifyFightLog, target, props: { handoff: { text: JSON.stringify(named), n: 1 }, character, duel: { presetId: pvp.id, opponent: other } } });
  view = { q: (s) => target.querySelector(s), done() { app.$destroy(); target.remove(); } };
  flushSync();
  expect(text('replay-checked')).toContain('against BOSS vs Tin Can');
  app.$set({ character: { ...characterOf(warrior), id: 'someone-else', opponents: [] }, duel: null });
  flushSync();
  expect(text('replay-checked')).not.toContain('Tin Can');
  expect(text('arena-sides')).toBeNull();
});

it('an Arena log that names nobody: the Duel tab\'s opponent is used, and the report says differences are expected', () => {
  const { character, pvp, other, log } = arenaCase();
  open(log, { character, duel: { presetId: pvp.id, opponent: other } });
  expect(text('replay-checked')).toMatch(/^Checked as Arena duel, against \w+ vs Sharp Can\.$/);
  expect(text('arena-sides')).toContain('The log does not say who was fought, so it is checked against Sharp Can');
  expect(text('replay-verdict')).toMatch(/differences? found/);
  // a named opponent that is not saved says so
  view.done();
  open({ ...log, opponentId: 'b'.repeat(24) }, { character, duel: { presetId: pvp.id, opponent: other } });
  expect(text('arena-sides')).toContain('The opponent of this fight is not among your saved opponents');
});

it('an Arena log fought in the Oblivion gear is held against that gear, whichever realm the character is in now', () => {
  const { character, pvp, other } = arenaCase();
  const foe = character.opponents[1];
  const stats = presetDuelFighter(character, pvp.id).stats;
  const me = { ...character, oblivion: { unlocked: true, level: 20, activeRealm: 'base', sheet: { presetId: pvp.id, values: { totalHp: stats.totalHp * 2, totalAttack: stats.totalAttack * 2, totalAttackSpeed: 1.2 } } } };
  const sides = arrange(presetDuelFighter(me, pvp.id, { realm: 'oblivion' }), opponentFighter(foe), 'attacker');
  const log = { result: runDuel({ attacker: sides.attacker, defender: sides.defender, rng: mulberry32(3), log: true }).result, won: true, opponentId: 'a'.repeat(24) };
  open(log, { character: me, duel: { presetId: pvp.id, opponent: other } });
  expect(text('replay-verdict')).toBe('No rule failed');
  expect(text('replay-checked')).toBe('Checked as Arena duel, against PVP in Oblivion gear vs Tin Can.');
  expect(text('arena-sides')).toMatch(/PVP in base gear: \d+ differences?/);
});
