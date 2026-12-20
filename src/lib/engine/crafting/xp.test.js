import { expect, it } from 'vitest';
import { applyCraftXp, clampSkillXp, craftMinutes, craftXp, daysUntilSkill, maxBatch, skillCeiling, totalXpAt, xpFadePct, xpForSkill } from './xp.js';
import { recipeDef } from '../../game/crafting.js';

// the curve's corners and the total: Game/professions.md §2.3
it('follows the XP curve', () => {
  expect([1, 44, 45, 59, 60, 74, 75, 99, 100, 144, 145, 159, 160, 199].map(xpForSkill)).toEqual([25, 35, 100, 300, 300, 380, 390, 490, 365, 505, 240, 255, 175, 210]);
  expect(totalXpAt(1)).toBe(0);
  expect(totalXpAt(200)).toBe(51410);
});

it('fades by how far skill is past the recipe', () => {
  expect([29, 30, 44, 45, 59, 60, 74, 75].map((s) => xpFadePct(s, 30))).toEqual([0, 100, 100, 50, 50, 25, 25, 0]);
  const frame = recipeDef('bs_iron_frame'); // 35 XP, skill 30
  expect([30, 45, 60, 75].map((s) => craftXp(s, frame))).toEqual([35, 17, 8, 0]);
  expect(craftXp(200, recipeDef('bs_rift_chisel'))).toBe(0);
});

it('adds XP craft by craft, so a batch fades and stops on the way', () => {
  const ingot = recipeDef('bs_iron_ingot');
  let one = { skill: 14, xp: 3 };
  let gained = 0;
  for (let i = 0; i < 400; i++) { const r = applyCraftXp(one, ingot, 1); gained += r.gained; one = { skill: r.skill, xp: r.xp }; }
  expect(applyCraftXp({ skill: 14, xp: 3 }, ingot, 400)).toEqual({ ...one, gained });
  expect(one.skill).toBe(46); // 45 past skill 1: nothing more
  expect(applyCraftXp({ skill: 199, xp: 200 }, recipeDef('bs_enhancement_kit_perm'), 5)).toMatchObject({ skill: 200, xp: 0 });
});

it('keeps XP inside its skill', () => {
  expect([clampSkillXp(1, 99), clampSkillXp(1, -3), clampSkillXp(200, 5), clampSkillXp(10, NaN)]).toEqual([24, 0, 0, 0]);
});

it('times crafts and batches: Bellows, 100 crafts, 24 hours', () => {
  expect(craftMinutes(recipeDef('bs_rift_chisel'), 30)).toBe(336);
  expect([maxBatch(recipeDef('bs_iron_ingot')), maxBatch(recipeDef('bs_seal_war_temp_c')), maxBatch(recipeDef('bs_rift_chisel')), maxBatch(recipeDef('bs_rift_chisel'), 30)]).toEqual([100, 36, 3, 4]);
});

it('raises the daily skill limit at 00:00 UTC: Game/professions.md §2.5', () => {
  const at = (t) => skillCeiling(Date.parse(t));
  // the 3.0.7 patch note: 65 on December 19
  expect(['2026-12-16T15:00Z', '2026-12-18T23:59Z', '2026-12-19T00:00Z', '2026-12-19T23:59Z', '2026-12-20T00:00Z'].map(at)).toEqual([51, 61, 65, 65, 68]);
  expect([at('2027-02-07T12:00Z'), at('2027-02-08T00:00Z'), at('2030-01-01T00:00Z')]).toEqual([199, 200, 200]);
  expect(at('2026-12-01T00:00Z')).toBe(200); // the client has no limit before the opening
});

it('counts the days until the limit allows a skill', () => {
  const now = Date.parse('2026-12-20T06:00Z');
  expect([daysUntilSkill(68, now), daysUntilSkill(69, now), daysUntilSkill(72, now), daysUntilSkill(73, now)]).toEqual([0, 0.75, 0.75, 1.75]);
  expect(daysUntilSkill(200, now)).toBe(49.75);
});
