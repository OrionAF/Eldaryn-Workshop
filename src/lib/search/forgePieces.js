// Gems, seals and enhancement kits the player could get: hypothetical Forge pieces (simulation.md §Forge piece
// search). Rules: Game/forge.md §2 (which piece works), §4.3 (stack limit), §7 (what a new piece may replace).
//
// `forgePieces: {setKey, slots: {<slot>: {item?: Forge, slot?: Forge}}}` is an overlay on one gear set: `item` parts
// are temporary, `slot` parts permanent (model/forge.js). Only the parts that differ from the saved set are kept.
import {
  FORGE_RARITIES, PERMANENT_FORGE_RARITIES, FORGE_STATS, FORGE_STAT_STACK_LIMIT, KIT_POSITIONS, gemStatCount, isKitStat,
} from '../game/forge.js';
import { SLOT_ORDER } from '../game/gear.js';
import { available } from '../game/classes.js';
import { normaliseForge, forgeStatCounts } from '../model/forge.js';
import { resolveSlotForge } from '../engine/sources/forge.js';
import { stableStringify } from '../engine/metrics.js';
import { stoneSetKey } from './stoneAssignments.js';

const PLACES = ['item', 'slot'];
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const rank = (rarity) => FORGE_RARITIES.indexOf(rarity); // -1 for none
const same = (a, b) => stableStringify(a ?? null) === stableStringify(b ?? null);

/** The pieces a search may assume: the best rarity the player can get, and temporary or permanent ones. */
export const normaliseForgeLimit = (raw) => ({
  rarity: FORGE_RARITIES.includes(raw?.rarity) ? raw.rarity : 'RARE',
  permanent: raw?.permanent === true,
});

const savedPart = (equip, slot, place) => (place === 'item' ? equip?.items?.[slot]?.forge : equip?.forge?.[slot]) ?? null;
const mergePart = (saved, part) => ({ ...saved, ...part, ...(part.kits ? { kits: { ...saved?.kits, ...part.kits } } : {}) });

/** The gear set with the overlay's pieces fitted. */
export function fitForgePieces(equip, slots) {
  const items = { ...equip?.items };
  const forge = { ...equip?.forge };
  for (const [slot, over] of Object.entries(slots ?? {})) {
    if (over.item && items[slot]) items[slot] = { ...items[slot], forge: mergePart(items[slot].forge, over.item) };
    if (over.slot) forge[slot] = mergePart(forge[slot], over.slot);
  }
  return { ...equip, items, ...(Object.keys(forge).length ? { forge } : {}) };
}

/** The overlay without the parts the saved set already has, or null. Invalid parts stay for the legality oracle. */
export function canonicalForgePieces(character, pieces) {
  if (!pieces) return null;
  const equip = character.equipment?.[pieces.setKey];
  const slots = {};
  for (const slot of Object.keys(pieces.slots ?? {}).sort((a, b) => SLOT_ORDER.indexOf(a) - SLOT_ORDER.indexOf(b))) {
    const row = {};
    for (const place of PLACES) {
      const part = pieces.slots[slot]?.[place];
      if (!isObj(part)) continue;
      const saved = savedPart(equip, slot, place);
      const out = {};
      for (const k of ['gem', 'seal']) if (part[k] && !same(part[k], saved?.[k])) out[k] = part[k];
      const kits = Object.fromEntries(Object.entries(part.kits ?? {}).filter(([p, r]) => r !== saved?.kits?.[p]).sort(([a], [b]) => (a < b ? -1 : 1)));
      if (Object.keys(kits).length) out.kits = kits;
      if (Object.keys(out).length) row[place] = out;
    }
    if (Object.keys(row).length) slots[slot] = row;
  }
  return Object.keys(slots).length ? { setKey: pieces.setKey, slots } : null;
}

/** An overlay's pieces one by one: {slot, place, kind: 'gem' | 'seal' | 'p0'.., piece, stat}; a kit's stat is the one it boosts. */
export function forgeUnits(equip, slots) {
  const out = [];
  for (const slot of SLOT_ORDER) {
    for (const place of PLACES) {
      const part = slots?.[slot]?.[place];
      if (!part) continue;
      if (part.gem) out.push({ slot, place, kind: 'gem', piece: part.gem, stat: part.gem.stats[0] });
      if (part.seal) out.push({ slot, place, kind: 'seal', piece: part.seal, stat: part.seal.stat });
      for (const [p, rarity] of Object.entries(part.kits ?? {})) out.push({ slot, place, kind: p, piece: { rarity }, stat: equip?.items?.[slot]?.secondaryStats?.[KIT_POSITIONS.indexOf(p)]?.type ?? null });
    }
  }
  return out;
}

/** The overlay those pieces make up. */
export function unitsToSlots(units) {
  const slots = {};
  for (const { slot, place, kind, piece } of units) {
    const row = (slots[slot] ??= {});
    row[place] = mergePart(row[place], kind === 'gem' || kind === 'seal' ? { [kind]: piece } : { kits: { [kind]: piece.rarity } });
  }
  return slots;
}

const unitKey = (u) => `${u.slot}|${u.place}|${u.kind}`;

/**
 * The pieces in which overlay `to` differs from `from`, grouped by main stat (a removed piece by its own):
 * Map stat -> {removed: units of `from`, added: units of `to`}. One group is one change (effect.js).
 */
export function forgeStatGroups(equip, from, to) {
  const was = new Map(forgeUnits(equip, from).map((u) => [unitKey(u), u]));
  const now = new Map(forgeUnits(equip, to).map((u) => [unitKey(u), u]));
  const groups = new Map();
  for (const k of new Set([...now.keys(), ...was.keys()])) {
    const a = was.get(k), b = now.get(k);
    if (a && b && same(a.piece, b.piece)) continue;
    const { stat } = b ?? a;
    if (!groups.has(stat)) groups.set(stat, { removed: [], added: [] });
    if (a) groups.get(stat).removed.push(a);
    if (b) groups.get(stat).added.push(b);
  }
  return groups;
}

/** Overlay `slots` with the pieces `out` taken away and `put` fitted. */
export function swapForgeUnits(equip, slots, out, put) {
  const gone = new Set([...out, ...put].map(unitKey));
  return unitsToSlots([...forgeUnits(equip, slots).filter((u) => !gone.has(unitKey(u))), ...put]);
}

/** The stats `after` carries more often than the game allows and than `before` already does. */
function stackedStats(before, after) {
  const was = forgeStatCounts(before);
  return [...forgeStatCounts(after)].filter(([stat, n]) => n > Math.max(FORGE_STAT_STACK_LIMIT, was.get(stat) ?? 0)).map(([stat]) => stat);
}

/** Whether a new seal or kit of `rarity` fitted at `place` is one the game accepts and that then works. */
const works = (place, rarity, itemRarity, slotRarity) => (place === 'item'
  ? rank(rarity) > rank(itemRarity) && rank(rarity) > rank(slotRarity)
  : PERMANENT_FORGE_RARITIES.includes(rarity) && rank(rarity) > rank(slotRarity) && rank(rarity) >= rank(itemRarity));

/** What is wrong with an overlay, as messages; empty when the game would accept every piece. */
export function forgePiecesViolations(character, pieces) {
  if (pieces == null) return [];
  const equip = isObj(pieces) ? character.equipment?.[pieces.setKey] : null;
  if (!equip || !isObj(pieces.slots)) return ['Must identify one gear set and its Forge pieces'];
  const errors = [];
  for (const [slot, row] of Object.entries(pieces.slots)) {
    const item = equip.items?.[slot];
    if (!item || !isObj(row)) {
      errors.push(`No item in ${slot} to fit Forge pieces on`);
      continue;
    }
    for (const place of PLACES) {
      const part = row[place];
      if (!part) continue;
      if (!same(normaliseForge(part, { cls: character.class, permanent: place === 'slot' }), part)) errors.push(`Forge pieces on ${slot} are not valid`);
      const own = item.forge, fixed = equip.forge?.[slot];
      if (part.gem && place === 'item' && fixed?.gem) errors.push(`The permanent socket of ${slot} is used, not the item's`);
      if (part.seal && !works(place, part.seal.rarity, own?.seal?.rarity, fixed?.seal?.rarity)) errors.push(`The new seal on ${slot} is not stronger than the one there`);
      for (const [p, rarity] of Object.entries(part.kits ?? {})) {
        if (!isKitStat(item.secondaryStats?.[KIT_POSITIONS.indexOf(p)]?.type)) errors.push(`A kit on ${slot} has no stat to boost`);
        else if (!works(place, rarity, own?.kits?.[p], fixed?.kits?.[p])) errors.push(`The new kit on ${slot} is not stronger than the one there`);
      }
    }
  }
  if (!errors.length) for (const stat of stackedStats(equip, fitForgePieces(equip, pieces.slots))) errors.push(`More than ${FORGE_STAT_STACK_LIMIT} gems and seals with ${stat}`);
  return errors;
}

/** The overlay with new gems and seals taken out, last slot first, until no stat is over the stack limit. */
export function unstackForgePieces(character, pieces) {
  const equip = character.equipment?.[pieces.setKey];
  let slots = pieces.slots;
  for (;;) {
    const over = stackedStats(equip, fitForgePieces(equip, slots));
    if (!over.length) return canonicalForgePieces(character, { setKey: pieces.setKey, slots });
    const carries = (part, k) => part?.[k] && (k === 'gem' ? part.gem.stats : [part.seal.stat]).some((s) => over.includes(s));
    const found = Object.keys(slots).reverse().flatMap((slot) => PLACES.flatMap((place) => ['seal', 'gem'].filter((k) => carries(slots[slot][place], k)).map((k) => [slot, place, k])))[0];
    if (!found) return null; // the saved pieces a revert put back are over it on their own
    const [slot, place, kind] = found;
    const { [kind]: _out, ...rest } = slots[slot][place];
    slots = { ...slots, [slot]: { ...slots[slot], [place]: rest } };
  }
}

/** Whether the search may propose this candidate's pieces: the block is on and none is better than the limit. */
export function forgePiecesAllowed(cand, enabled, limit) {
  if (!cand.forgePieces) return true;
  const ok = (rarity) => rank(rarity) <= rank(limit.rarity);
  return enabled && Object.values(cand.forgePieces.slots).every((row) => PLACES.every((place) => {
    const p = row[place];
    return !p || ((!p.gem || ok(p.gem.rarity)) && (!p.seal || ok(p.seal.rarity)) && Object.values(p.kits ?? {}).every(ok));
  }));
}

/** Sockets of the saved set a piece within the limit may go into, and where it goes. */
function openings(equip, limit) {
  const out = { gem: [], seal: [], kit: [] };
  const place = limit.permanent ? 'slot' : 'item';
  for (const slot of SLOT_ORDER) {
    const item = equip?.items?.[slot];
    if (!item) continue;
    const own = item.forge, fixed = equip.forge?.[slot];
    out.gem.push({ kind: 'gem', slot, place: fixed?.gem ? 'slot' : place });
    if (works(place, limit.rarity, own?.seal?.rarity, fixed?.seal?.rarity)) out.seal.push({ kind: 'seal', slot, place });
    KIT_POSITIONS.forEach((p, i) => {
      const better = rank(limit.rarity) > Math.max(rank(own?.kits?.[p]), rank(fixed?.kits?.[p]));
      if (better && works(place, limit.rarity, own?.kits?.[p], fixed?.kits?.[p]) && isKitStat(item.secondaryStats?.[i]?.type)) out.kit.push({ slot, place, p });
    });
  }
  return out;
}

// What an Epic gem's second stat starts as when a move does not say: any legal stat will do, a later move races the rest.
const SECOND_FIRST = ['ATTACK_PERCENT', 'CRIT_DAMAGE', 'CRIT_CHANCE', 'ATTACK_SPEED', 'PENETRATION', 'DOUBLE_HIT', 'HEALTH_PERCENT', 'DAMAGE_REDUCTION'];

/**
 * Local moves on the gear set's pieces. A gem or seal gives the same stats in every slot, so a move is about how many
 * carry a stat: fill the empty sockets with a stat, or turn one (or all) of a stat's pieces into another, and the same
 * for the second stats of Epic gems. More of a stat never hurts (simulation.md, glyph rule), so every move also fits
 * every kit and raises weaker pieces to the limit's rarity.
 */
export function forgePieceNeighbours(character, cand, realm, limit) {
  const setKey = stoneSetKey(cand, realm);
  const saved = character.equipment?.[setKey];
  const open = openings(saved, limit);
  const sockets = [...open.gem, ...open.seal];
  if (!sockets.length && !open.kit.length) return [];
  const now = fitForgePieces(saved, cand.forgePieces?.setKey === setKey ? cand.forgePieces.slots : {});
  const epic = gemStatCount(limit.rarity) === 2;
  const usable = FORGE_STATS.filter((s) => available(s, character.class));
  // per socket what works in it now: {rarity, main, second}
  const inSocket = (equip) => ({ kind, slot }) => {
    const piece = resolveSlotForge(equip.items[slot], equip.forge?.[slot])?.[kind];
    return { rarity: piece?.rarity ?? null, main: (kind === 'gem' ? piece?.stats[0] : piece?.stat) ?? null, second: (kind === 'gem' && piece?.stats[1]) || null };
  };
  const start = sockets.map(inSocket(now));
  const had = sockets.map(inSocket(saved));
  // stats of pieces no move can touch
  const fixed = forgeStatCounts(now);
  for (const s of start) for (const stat of [s.main, s.second]) if (stat) fixed.set(stat, fixed.get(stat) - 1);

  const out = [];
  const emit = (next, spare = null) => {
    const counts = new Map(fixed);
    const add = (stat) => counts.set(stat, (counts.get(stat) ?? 0) + 1);
    const room = (stat) => FORGE_STAT_STACK_LIMIT - (counts.get(stat) ?? 0);
    const rows = next.map((s) => ({ ...s, rarity: s.main && rank(s.rarity) < rank(limit.rarity) ? limit.rarity : s.rarity }));
    for (const r of rows) for (const stat of [r.main, r.second]) if (stat) add(stat);
    rows.forEach((r, i) => {
      if (sockets[i].kind !== 'gem' || !r.main || r.second || gemStatCount(r.rarity) < 2) return;
      r.second = [spare, ...SECOND_FIRST, ...usable].find((s) => s && s !== r.main && usable.includes(s) && room(s) > 0) ?? null;
      if (r.second) add(r.second);
      else r.main = null; // no legal second stat left: the socket stays as it was
    });
    const slots = {};
    const put = ({ slot, place }, part) => {
      const row = (slots[slot] ??= {});
      row[place] = mergePart(row[place], part);
    };
    rows.forEach((r, i) => {
      if (!r.main || same(r, had[i])) return; // empty, or what the player already has
      if (sockets[i].kind === 'gem') put(sockets[i], { gem: { rarity: r.rarity, stats: r.second ? [r.main, r.second] : [r.main] } });
      else put(sockets[i], { seal: { rarity: r.rarity, stat: r.main } });
    });
    for (const k of open.kit) put(k, { kits: { [k.p]: limit.rarity } });
    out.push({ ...cand, forgePieces: { setKey, slots } });
  };

  /** `n` of the rows `at` now carry `to` as main stat. Second stats in the way make room; `from` may take their place. */
  const turnMain = (at, to, n, from) => {
    const mains = (fixed.get(to) ?? 0) + start.filter((s) => s.main === to).length;
    const count = Math.min(n, FORGE_STAT_STACK_LIMIT - mains);
    const pick = at.slice(0, count);
    if (!pick.length) return 0;
    const next = start.map((s, i) => (pick.includes(i) ? { rarity: limit.rarity, main: to, second: epic && s.second !== to ? s.second : null } : { ...s }));
    let over = mains + pick.length + next.filter((s) => s.second === to).length - FORGE_STAT_STACK_LIMIT;
    for (const s of next) if (over > 0 && s.second === to) (s.second = null), over--;
    emit(next, from);
    return pick.length;
  };

  emit(start);
  const where = (test) => start.flatMap((s, i) => (test(s) ? [i] : []));
  const empty = where((s) => !s.main);
  if (empty.length) for (const to of usable) turnMain(empty, to, empty.length, null);
  for (const from of new Set(start.map((s) => s.main).filter(Boolean))) {
    const at = where((s) => s.main === from);
    for (const to of usable) {
      if (to !== from && turnMain(at, to, at.length, from) > 1) turnMain(at, to, 1, from);
    }
  }
  if (epic) {
    for (const from of new Set(start.map((s) => s.second).filter(Boolean))) {
      for (const to of usable) {
        if (to === from) continue;
        const room = FORGE_STAT_STACK_LIMIT - (fixed.get(to) ?? 0) - start.filter((s) => s.main === to).length - start.filter((s) => s.second === to).length;
        const at = where((s) => s.second === from && s.main !== to).slice(0, Math.max(0, room));
        for (const n of new Set([at.length, Math.min(1, at.length)])) {
          if (n) emit(start.map((s, i) => (at.indexOf(i) >= 0 && at.indexOf(i) < n ? { ...s, second: to } : { ...s })));
        }
      }
    }
  }
  return out;
}

/** How many gem and seal sockets of the candidate's gear set still hold nothing that works. */
export function emptyForgeSockets(character, cand, realm, limit) {
  const setKey = stoneSetKey(cand, realm);
  const saved = character.equipment?.[setKey];
  const now = fitForgePieces(saved, cand.forgePieces?.setKey === setKey ? cand.forgePieces.slots : {});
  const open = openings(saved, limit);
  return [...open.gem, ...open.seal].filter(({ kind, slot }) => !resolveSlotForge(now.items[slot], now.forge?.[slot])?.[kind]).length;
}
