// Shield breaks in a duel: Barrier Surge (Godstone) and the flag Shatter (mythic glyph) reads.
// Port of shieldJustBroke and arenaBarrierSurge (client 3.0.2, module 6317). Rules: Game/forge.md §4.2,
// Game/mounts-glyphs.md §11.
import { barrierSurgeId, godstoneBarrierSurge } from '../core/godstones.js';

/** Whether the shield that had `before` HP is gone while its owner lives. */
export const shieldJustBroke = (entity, before) => before > 0 && entity.shieldHp <= 0 && entity.hp > 0;

/**
 * The shield Barrier Surge puts back on a just-broken shield (0 without it). Mutates `entity.shieldHp`.
 * @param {Object} entity @param {Object|null} rt  its Godstone runtime
 * @param {number} before  its shield HP before the damage
 * @param {number} shieldBase  shieldBaseFor(entity)
 */
export function arenaBarrierSurge(entity, rt, before, shieldBase) {
  if (!rt || !shieldJustBroke(entity, before)) return 0;
  const surge = godstoneBarrierSurge(entity, rt, shieldBase, entity.shieldMax);
  if (surge > 0) entity.shieldHp = surge;
  return surge;
}

/** The log fields of a Barrier Surge row (a `<side>_regen` row with damage 0). */
export const surgeExtra = (entity, surge) => ({ godstone: barrierSurgeId(entity), godstoneValue: surge });
