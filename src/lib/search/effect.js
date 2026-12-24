// search/effect.js (A2): the effect oracle (redesign plan A.5, invariant I2). Deterministic, no
// simulation: two builds are engine-identical when the engine reads exactly the same inputs.
//   engineKey(fighter, mode)     fingerprint of what the engine reads
//   changesOf(space, B, X)       atomic changes from baseline B to X, with scope and side effects
//   revert / addChange           move one change between two candidates
//   canonicalise(space, B, X)    revert every change that leaves the engine inputs unchanged
//   mergeByEngine(space, arms)   one arm per engineKey, the one with the fewest changes kept
//   writesOf(space, B, X)        the changes grouped as Apply review shows them (A.11)
import { metricKey } from '../engine/metrics.js';
import { socketSlots, slotDisplayName } from '../game/gear.js';
import { statLabel as gearStatLabel, stoneBlock, stoneLine, stoneText } from '../build/statText.js';
import { stonePool, stoneSlots } from './stoneAssignments.js';
import { canonicalForgePieces, forgeStatGroups, swapForgeUnits } from './forgePieces.js';
import { gemName, sealName } from '../game/forge.js';
import { preparePveFighter } from '../engine/pve/fight.js';
import { fighterDuelArgs } from '../engine/pvp/resolver.js';
import { fortressPlayerDuelArgs } from '../engine/pve/fortressBoss.js';
import { sigilBySpecies } from '../game/sigils.js';
import { petText, mountText } from '../build/statText.js';
import { mountBySpecies } from '../game/mountsGlyphs.js';
import { specsForClass } from '../game/classes.js';
import { talentById } from '../game/talents.js';
import { DEFAULT_CONDITION, conditionLabel } from '../model/sigils.js';
import { GLYPH_TIERS, MOUNT_GLYPH_SOCKETS } from '../model/glyphs.js';
import { EngineInputError } from '../engine/validate.js';
import { savedSockets, conditionOf, relicName, glyphLabel, sameAlloc } from './space.js';
import { legalityOf } from './legality.js';
import { relicLevel, relicCost, relicSpend } from './relicProgression.js';
import { allocationOf, boardKeyOf, boardCapacity, savedBoard } from './boardAllocation.js';
import { glyphsOf } from './boardGlyphs.js';
import { glyphMoves, glyphMoveText, glyphLabel as boardGlyphLabel, socketNumbers } from '../build/transcendenceGlyphs.js';
import { transcendenceBoard } from '../game/transcendence.js';
import { boardGraph, setTotalCost, transcendenceBonuses } from '../transcendence.js';
import { effectiveTranscendencePreset, ancientActive } from '../model/legality.js';
import { statLabel, formatNodeStat } from '../build/transcendenceText.js';
import { awakeningOf, awakeningLabel, awakeningCostNote } from './awakeningChoices.js';

// PVE casts DAMAGE and DEBUFF spells on cooldown whatever their condition (combat-pve.md §10.1), and a
// TRANSFORM never passes the cast check, so their stored condition is not an input there.
const PVE_UNCONDITIONED = new Set(['DAMAGE', 'DEBUFF', 'TRANSFORM']);

/**
 * Fingerprint of everything the engine reads for this fighter. PVE: `preparePveFighter(f).inputs` (E1:
 * `fresh()` reads only these), with conditions the PVE spell pass ignores left out, plus the Oblivion
 * power an Oblivion fight reads from the stats. PVP: `fighterDuelArgs(f)` (the resolver's arguments).
 * Fortress boss: `fortressPlayerDuelArgs(f)`, the duel arguments under the Fortress rules.
 * @param {import('../engine/types.js').Fighter} fighter
 * @param {'pve'|'pvp'|'fortress'} mode
 * @throws EngineInputError when the fighter cannot fight (engine/validate.js)
 */
export function engineKey(fighter, mode) {
  if (mode === 'pvp') return metricKey('engine-pvp', fighterDuelArgs(fighter));
  if (mode === 'fortress') return metricKey('engine-fortress', fortressPlayerDuelArgs(fighter));
  const { inputs } = preparePveFighter(fighter);
  const spells = inputs.spells.map((s) => {
    const { activationCondition, ...rest } = s;
    return PVE_UNCONDITIONED.has(s.spell?.spellType) ? rest : { ...rest, activationCondition: activationCondition ?? DEFAULT_CONDITION };
  });
  const oblivionPower = fighter.realm === 'oblivion' ? Math.round(Number(fighter.stats?.totalOblivionPower) || 0) : null;
  return metricKey('engine-pve', { ...inputs, spells }, oblivionPower);
}

/** engineKey of a candidate, memoised per space and mode. */
const engineKeys = new WeakMap();
export function candidateEngineKey(space, cand, mode = space.mode) {
  if (!engineKeys.has(space)) engineKeys.set(space, new Map());
  const memo = engineKeys.get(space);
  const k = `${mode}|${space.key(cand)}`;
  if (!memo.has(k)) memo.set(k, engineKey(space.fighterOf(cand), mode));
  return memo.get(k);
}

// --- labels --------------------------------------------------------------------------------------
const NONE = 'None';
const sigilName = (sp) => (sp ? sigilBySpecies(sp)?.name ?? sp : NONE);
const listLabel = (list, name) => (list.length ? list.map(name).join(', ') : NONE);
/** The Presets page's names for the two talent sets (components/builds/presetLabels.js). */
const setLetter = (set) => (set === 0 ? 'Set A' : 'Set B');
function specLabel(character, set) {
  const spec = character.talentSets?.[set]?.spec ?? null;
  const name = spec ? specsForClass(character.class).find((s) => s.key === spec)?.name ?? spec : 'No spec';
  return `${setLetter(set)} · ${name}`;
}
function allocLabel(alloc) {
  const parts = Object.entries(alloc ?? {}).filter(([, r]) => r > 0).map(([id, r]) => `${talentById(id)?.name ?? id} ${r}`);
  return parts.length ? parts.join(', ') : NONE;
}
// An owned pet or mount is named with what tells copies apart (build/statText.js, backlog §6).
const petLabel = (character, id) => petText(character, (character.pets?.cores ?? []).find((p) => p.id === id) ?? null);
const mountChoiceLabel = (character, id) => mountText(character, (character.mounts ?? []).find((x) => x.id === id) ?? null);
/** The mount's bare name, for socket labels ("Night Wolf minor socket 2"). */
const mountLabel = (character, id) => {
  const m = (character.mounts ?? []).find((x) => x.id === id);
  return m ? mountBySpecies(m.species)?.name ?? m.species : NONE;
};
/** What a board's stats gain and lose between two allocations, gains first: "Crit Damage +7%, Max HP −3%". */
function boardNet(key, from, to) {
  const was = transcendenceBonuses(key, from), now = transcendenceBonuses(key, to);
  const moves = [...new Set([...Object.keys(now), ...Object.keys(was)])].map((stat) => [stat, (now[stat] ?? 0) - (was[stat] ?? 0)]).filter(([, d]) => Math.abs(d) > 1e-9);
  const text = ([stat, d]) => `${statLabel(stat)} ${d > 0 ? formatNodeStat(stat, d) : formatNodeStat(stat, -d).replace('+', '−')}`;
  return [...moves.filter(([, d]) => d > 0), ...moves.filter(([, d]) => d < 0)].map(text).join(', ') || 'the same stats';
}

/** Only the talents whose points moved: "Essence Siphon 2 → 0, Focused Casting 0 → 3". */
function movedTalents(from, to) {
  const ids = [...new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})])];
  return ids
    .filter((id) => (from?.[id] ?? 0) !== (to?.[id] ?? 0))
    .map((id) => `${talentById(id)?.name ?? id} ${from?.[id] ?? 0} → ${to?.[id] ?? 0}`)
    .join(', ');
}
const boardLabel = (character, id) => (character.transcendence?.presets ?? []).find((p) => p.id === id)?.name ?? NONE;

const setLabel = (setKey) => (setKey === 'oblivion' ? 'Oblivion' : `Set ${setKey.slice(3)}`);
const realmLabel = (realm) => (realm === 'oblivion' ? 'Oblivion gear and stones' : 'Base gear and stones');
const usesSet = (setKey) => (p) => setKey === 'oblivion' || `set${p.equipmentSet === 2 ? 2 : 1}` === setKey;
const titleCase = (s) => s.charAt(0) + s.slice(1).toLowerCase();
const BOUND = { item: 'temporary', slot: 'permanent' };
/** Forge pieces as lines, a slot's together: "Weapon: Rare Ruby (Attack %), Rare kit (temporary)". */
function forgeLines(units) {
  const rows = new Map();
  for (const { slot, place, kind, piece } of units) {
    const what = kind === 'gem' ? `${gemName(piece.stats[0])} (${piece.stats.map(gearStatLabel).join(', ')})` : kind === 'seal' ? sealName(piece.stat) : 'kit';
    const k = `${slot}|${place}`;
    if (!rows.has(k)) rows.set(k, { slot, place, list: [] });
    rows.get(k).list.push(`${titleCase(piece.rarity)} ${what}`);
  }
  return [...rows.values()].map((r) => `${slotDisplayName(r.slot)}: ${r.list.join(', ')} (${BOUND[r.place]})`);
}
const forgeSlotsOf = (c, setKey) => (c.forgePieces?.setKey === setKey ? c.forgePieces.slots : {});

/**
 * The nodes the run's start gives back on board `boardId` because no preset there equips their Ancient (space.js
 * startCandidate), when `B`'s board is that start's: a change list against `B` cannot show them.
 */
function idleNodesFreed(space, B, boardId) {
  const start = allocationOf(space.character, space.canonical(space.start), boardId);
  if (!setEq(allocationOf(space.character, B, boardId), start)) return [];
  return (savedBoard(space.character, boardId)?.allocatedNodeIds ?? []).filter((id) => !start.includes(id));
}

// --- changes ------------------------------------------------------------------------------------
const setEq = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const allocFor = (character, c, set) => (c.talentSet === set && c.talentAllocation ? c.talentAllocation : character.talentSets?.[set]?.allocation ?? {});
/** Sockets of mount `m` in candidate `c` (its saved sockets unless `c` rides `m` with an override). */
const socketsOn = (character, c, m) => (c.mountId === m && c.mountGlyphs ? c.mountGlyphs : savedSockets(character, m));

function otherPresets(space, test, reason) {
  return space.character.presets
    .filter((p) => p.id !== space.presetId && test(p))
    .map((p) => ({ presetId: p.id, name: p.name, reason }));
}

/**
 * Atomic changes from B to X (both candidates of `space`), in a stable order. Each is a Change of the
 * result contract (A.9) without its statistics: {id, dimension, label, from, to, scope, owner,
 * sideEffects, bundle}. `bundle` lists the changes legality forces along with it (`legalise(B + c)`).
 * @returns {Object[]}
 */
export function changesOf(space, B0, X0, { bundles = true } = {}) {
  const { character } = space;
  const B = space.canonical(B0);
  const X = space.canonical(X0);
  const out = [];
  const push = (id, dimension, label, from, to, scope, owner, sideEffects = [], extra = {}) => {
    out.push({ id, dimension, label, from, to, scope, owner, sideEffects, bundle: [], ...extra });
  };
  const presetOwner = { presetId: space.presetId };
  const beforeAwakening = awakeningOf(character, B), afterAwakening = awakeningOf(character, X);
  if (beforeAwakening.path !== afterAwakening.path || beforeAwakening.level !== afterAwakening.level) {
    push('awakening', 'awakening', 'Awakening', awakeningLabel(beforeAwakening), awakeningLabel(afterAwakening), 'character', {},
      otherPresets(space, () => true, 'shares character-wide Awakening'), { costNote: awakeningCostNote(character, afterAwakening) });
  }
  for (const boardId of [...new Set([B.boardAllocation?.boardId, X.boardAllocation?.boardId].filter(Boolean))]) {
    const to = allocationOf(character, X, boardId);
    if (setEq(allocationOf(character, B, boardId), to)) continue;
    // the saved board, not the start, is what the player sees and Apply writes to: a node the start gave back is one
    // more to take off, or, when X keeps it, no change at all
    const from = [...allocationOf(character, B, boardId), ...idleNodesFreed(space, B, boardId)];
    if (setEq(from, to)) continue;
    const key = boardKeyOf(character, X), graph = boardGraph(key);
    const nodeText = (id) => {
      const n = graph?.byId.get(id);
      const stats = (n?.stats ?? []).map((s) => `${statLabel(s.stat)} ${formatNodeStat(s.stat, s.value)}`).join(', ');
      return `${n?.name ?? (n?.kind === 'sigil' ? 'Ancient Sigil' : 'Node')} (${n?.col}, ${n?.row})${stats ? `: ${stats}` : ''}`;
    };
    const removed = from.filter((id) => !to.includes(id)), added = to.filter((id) => !from.includes(id));
    push(`board:${boardId}`, 'boardAllocation', `Board allocation (${savedBoard(character, boardId)?.name ?? 'Board'})`,
      removed.length ? removed.map(nodeText).join('; ') : 'No removed nodes', added.length ? added.map(nodeText).join('; ') : 'No added nodes',
      'character', { boardId }, otherPresets(space, (p) => effectiveTranscendencePreset(character, p)?.id === boardId,
        'shares this board; its stats and Ancient sigil availability may change'),
      { net: boardNet(key, from, to), costNote: `Ichor in use: ${setTotalCost(key, from)} → ${setTotalCost(key, to)}; capacity ${boardCapacity(character, X, boardId, space.boardIchorBudget)}. Live reset charges unknown.` });
  }
  for (const boardId of [...new Set([B.boardGlyphs?.boardId, X.boardGlyphs?.boardId].filter(Boolean))]) {
    const from = glyphsOf(character, B, boardId), to = glyphsOf(character, X, boardId);
    const board = transcendenceBoard(boardKeyOf(character, X));
    const moves = glyphMoves(board, from, to);
    if (!moves.length) continue;
    const at = (glyphs) => [...socketNumbers(board)].filter(([id]) => glyphs[id]).map(([id, n]) => `Socket ${n}: ${boardGlyphLabel(glyphs[id])}${glyphs[id].stats.length ? ` on ${glyphs[id].stats.map(statLabel).join(' and ')}` : ''}`).join('; ');
    push(`boardGlyphs:${boardId}`, 'boardGlyphs', `Board glyphs (${savedBoard(character, boardId)?.name ?? 'Board'})`, at(from), at(to), 'character', { boardId },
      otherPresets(space, (p) => effectiveTranscendencePreset(character, p)?.id === boardId, 'shares this board and its glyphs'),
      { toLines: moves.map((m) => glyphMoveText(board, m)), costNote: 'Moving a bound glyph and picking its stats again is free in the game.' });
  }
  for (const id of [...new Set([...Object.keys(B.relicLevels ?? {}), ...Object.keys(X.relicLevels ?? {})])].sort()) {
    const from = relicLevel(character, B, id);
    const to = relicLevel(character, X, id);
    if (from === to) continue;
    const purchase = !(character.relics?.[id] > 0);
    push(`relicLevel:${id}`, purchase ? 'relicPurchases' : 'relicUpgrades', `${purchase ? 'Buy' : 'Upgrade'} ${relicName(id)}`,
      from ? `Level ${from}` : 'Not owned', to ? `Level ${to}` : 'Not owned', 'character', { relicId: id },
      otherPresets(space, (p) => p.relicIds?.includes(id), `also equips ${relicName(id)}`),
      { medalCost: to > 0 ? relicCost(character, id, to) : null });
  }
  const stoneSets = [...new Set([B.stoneAssignment?.setKey, X.stoneAssignment?.setKey].filter(Boolean))];
  for (const setKey of stoneSets) {
    const from = stoneSlots(character, B, setKey);
    const to = stoneSlots(character, X, setKey);
    const changed = socketSlots(setKey).filter((slot) => (from[slot] ?? null) !== (to[slot] ?? null));
    if (!changed.length) continue;
    const stones = new Map(stonePool(character, setKey).map((s) => [s.id, s]));
    const label = (slots) => changed.map((slot) => {
      const stone = stones.get(slots[slot]);
      return `${slotDisplayName(slot)}: ${stoneText(stone)}`;
    }).join(', ');
    // the search never fills the Rift Core's second place, but it can take that place's stone for a normal socket
    const second = setKey === 'oblivion' ? character.equipment.oblivion.riftSocket?.stone : null;
    const emptied = second != null && changed.some((slot) => to[slot] === second);
    push(`stones:${setKey}`, 'stones', `${setKey === 'oblivion' ? 'Oblivion' : `Set ${setKey.slice(3)}`} stones`,
      label(from), label(to), 'character', { setKey },
      otherPresets(space, (p) => setKey === 'oblivion' || `set${p.equipmentSet === 2 ? 2 : 1}` === setKey,
        `also uses ${setKey} stone sockets`),
      {
        toLines: changed.map((slot) => `${slotDisplayName(slot)}: ${stoneLine(stones.get(to[slot]))}`),
        toStones: changed.map((slot) => ({ slot: slotDisplayName(slot), ...stoneBlock(stones.get(to[slot])) })),
        ...(emptied ? { costNote: `Takes the stone out of the ${slotDisplayName('RIFT_CORE')}'s second place, which stays empty.` } : {}),
      });
  }
  for (const setKey of [...new Set([B.forgePieces?.setKey, X.forgePieces?.setKey].filter(Boolean))]) {
    for (const [stat, { removed, added }] of forgeStatGroups(character.equipment[setKey], forgeSlotsOf(B, setKey), forgeSlotsOf(X, setKey))) {
      const from = forgeLines(removed), to = forgeLines(added);
      const kitsOnly = [...removed, ...added].every((u) => /^p\d$/.test(u.kind));
      push(`forge:${setKey}:${stat}`, 'forge', `${gearStatLabel(stat)} ${kitsOnly ? 'kits' : 'gems, seals and kits'} (${setLabel(setKey)})`,
        from.join('; ') || 'Nothing new', to.join('; ') || 'Nothing new', 'character', { setKey }, otherPresets(space, usesSet(setKey), `also uses the ${setLabel(setKey)} gear`),
        { ...(to.length ? { toLines: to } : {}), ...(added.length ? { costNote: `${added.length} ${added.length === 1 ? 'piece' : 'pieces'} to craft or buy; the price is not known here.` } : {}) });
    }
  }
  const [fromRealm, toRealm] = [space.realmOf(B), space.realmOf(X)];
  if (fromRealm !== toRealm) {
    push('realm', 'realm', 'Gear realm', realmLabel(fromRealm), realmLabel(toRealm), 'character', {},
      otherPresets(space, () => true, 'fights in the realm the character is in'));
  }
  if (toRealm !== 'oblivion' && X.equipmentSet !== B.equipmentSet) {
    push('equipmentSet', 'equipmentSet', 'Gear set', `Set ${B.equipmentSet}`, `Set ${X.equipmentSet}`, 'preset', presetOwner);
  }
  if (X.talentSet !== B.talentSet) {
    push('spec', 'spec', 'Talent set', specLabel(character, B.talentSet), specLabel(character, X.talentSet), 'preset', presetOwner);
  }
  const sets = new Set([X.talentAllocation ? X.talentSet : null, B.talentAllocation ? B.talentSet : null].filter((s) => s != null));
  for (const set of [...sets].sort()) {
    const from = allocFor(character, B, set);
    const to = allocFor(character, X, set);
    if (sameAlloc(from, to)) continue;
    push(`talents:${set}`, 'talents', `Talents (${setLetter(set)})`, allocLabel(from), allocLabel(to), 'character', { talentSet: set },
      otherPresets(space, (p) => (p.talentSet === 1 ? 1 : 0) === set, `also uses Talent ${setLetter(set)}`), { moved: movedTalents(from, to) });
  }
  if (X.petId !== B.petId) push('pet', 'pet', 'Pet', petLabel(character, B.petId), petLabel(character, X.petId), 'preset', presetOwner);
  if (X.mountId !== B.mountId) push('mount', 'mount', 'Mount', mountChoiceLabel(character, B.mountId), mountChoiceLabel(character, X.mountId), 'preset', presetOwner);
  if (!setEq(X.relicIds, B.relicIds)) {
    push('relics', 'relics', 'Relics', listLabel(B.relicIds, relicName), listLabel(X.relicIds, relicName), 'preset', presetOwner);
  }
  if (!setEq(X.sigilSpecies, B.sigilSpecies)) {
    push('sigils', 'sigils', 'Sigils', listLabel(B.sigilSpecies, sigilName), listLabel(X.sigilSpecies, sigilName), 'preset', presetOwner);
  }
  if (X.utilitySigilSpecies !== B.utilitySigilSpecies) {
    push('utility', 'utility', 'Utility sigil', sigilName(B.utilitySigilSpecies), sigilName(X.utilitySigilSpecies), 'preset', presetOwner);
  }
  if (X.ancientSigilSpecies !== B.ancientSigilSpecies) {
    push('ancient', 'ancient', 'Ancient sigil', sigilName(B.ancientSigilSpecies), sigilName(X.ancientSigilSpecies), 'preset', presetOwner);
  }
  if (X.transcendencePresetId !== B.transcendencePresetId) {
    push('transcendence', 'transcendence', 'Transcendence', boardLabel(character, B.transcendencePresetId), boardLabel(character, X.transcendencePresetId), 'preset', presetOwner);
  }
  // Conditions are character-wide (sigils.md §7): every other preset equipping the sigil changes too.
  const condSpecies = [...new Set([...Object.keys(B.sigilConditions), ...Object.keys(X.sigilConditions)])].sort();
  for (const sp of condSpecies) {
    const from = conditionOf(character, B, sp);
    const to = conditionOf(character, X, sp);
    if (from === to) continue;
    push(`condition:${sp}`, 'conditions', `${sigilName(sp)} condition`, conditionLabel(from, sp), conditionLabel(to, sp), 'character', { species: sp },
      otherPresets(space, (p) => [...(p.sigilSpecies ?? []), p.utilitySigilSpecies, p.ancientSigilSpecies].includes(sp), `also equips ${sigilName(sp)}`));
  }
  // Sockets are per mount: every other preset riding the mount changes too.
  if (X.mountId) {
    const m = X.mountId;
    const from = socketsOn(character, B, m);
    const to = socketsOn(character, X, m);
    for (const tier of GLYPH_TIERS) {
      for (let i = 0; i < MOUNT_GLYPH_SOCKETS[tier]; i++) {
        const a = from[tier]?.[i] ?? null;
        const b = to[tier]?.[i] ?? null;
        if (a === b) continue;
        push(`glyph:${m}:${tier}:${i}`, `${tier}Glyphs`, `${mountLabel(character, m)} ${tier} socket ${i + 1}`,
          glyphLabel(character, a), glyphLabel(character, b), 'mount', { mountId: m },
          otherPresets(space, (p) => p.mountId === m, `also rides ${mountLabel(character, m)}`));
      }
    }
  }
  if (bundles) {
    for (const c of out) {
      const alone = space.legalise(addChange(space, B, X, c));
      c.bundle = changesOf(space, B, alone, { bundles: false }).map((d) => d.id).filter((id) => id !== c.id);
    }
  }
  return out;
}

/** What wearing gear set `setKey` takes: its realm, and for a base set the preset's set choice. */
const wearing = (t, setKey) => (setKey === 'oblivion' ? { realm: 'oblivion', equipmentSet: t.equipmentSet } : { realm: 'base', equipmentSet: Number(setKey.slice(3)) });

/** `target` with the part named by change id `id` taken from `source` (both candidates of `space`). */
function withPart(space, target0, source0, id, X) {
  const { character } = space;
  const t = space.canonical(target0);
  const s = space.canonical(source0);
  if (id === 'awakening') return { ...t, awakening: { ...awakeningOf(character, s) } };
  if (id.startsWith('board:')) {
    const boardId = id.slice(6);
    return { ...t, transcendencePresetId: s.boardAllocation?.boardId === boardId ? s.transcendencePresetId : t.transcendencePresetId,
      boardAllocation: { boardId, allocatedNodeIds: [...allocationOf(character, s, boardId)] } };
  }
  if (id.startsWith('boardGlyphs:')) {
    const boardId = id.slice(12);
    return { ...t, transcendencePresetId: s.boardGlyphs?.boardId === boardId ? s.transcendencePresetId : t.transcendencePresetId,
      boardGlyphs: { boardId, glyphs: glyphsOf(character, s, boardId) } };
  }
  if (id === 'transcendence') return { ...t, transcendencePresetId: s.transcendencePresetId, boardAllocation: s.boardAllocation, boardGlyphs: s.boardGlyphs };
  if (id === 'ancient') {
    const board = savedBoard(character, t.transcendencePresetId);
    const ids = t.boardAllocation?.allocatedNodeIds ?? board?.allocatedNodeIds ?? [];
    // back to a source whose start gave this Ancient's node back: the node goes with it (changesOf lists no board change)
    const freesNode = !s.ancientSigilSpecies && board && setEq(ids, board.allocatedNodeIds) && idleNodesFreed(space, s, board.id).length > 0;
    const needsBoard = freesNode || (s.ancientSigilSpecies && !ancientActive(s.ancientSigilSpecies, ids));
    return { ...t, ancientSigilSpecies: s.ancientSigilSpecies,
      ...(needsBoard ? { transcendencePresetId: s.transcendencePresetId, boardAllocation: s.boardAllocation } : {}) };
  }
  if (id.startsWith('relicLevel:')) {
    const relicId = id.slice(11);
    const levels = { ...t.relicLevels };
    if (s.relicLevels?.[relicId] != null) levels[relicId] = s.relicLevels[relicId];
    else delete levels[relicId];
    // A purchase is a compound move: ownership and the equipment choice enabling its effect.
    const relicIds = !character.relics?.[relicId] && s.relicIds.includes(relicId) ? [...s.relicIds] : t.relicIds;
    return { ...t, relicIds, relicLevels: levels };
  }
  if (id === 'relics') {
    const levels = { ...t.relicLevels };
    for (const relicId of s.relicIds) if (!character.relics?.[relicId] && s.relicLevels?.[relicId]) levels[relicId] = s.relicLevels[relicId];
    return { ...t, relicIds: [...s.relicIds], relicLevels: levels };
  }
  if (id.startsWith('stones:')) {
    const setKey = id.slice(7);
    const assignment = { setKey, slots: { ...stoneSlots(character, s, setKey) } };
    // stones only count on the set that is worn, so taking them over takes the set (and its realm) along
    return { ...t, ...(s.stoneAssignment?.setKey === setKey ? wearing(t, setKey) : {}), stoneAssignment: assignment };
  }
  if (id.startsWith('forge:')) {
    // the group is named by the pieces of X, whichever of the two X is
    const [, setKey, stat] = id.split(':');
    const equip = character.equipment[setKey];
    const there = forgeSlotsOf(s, setKey), here = forgeSlotsOf(t, setKey), final = forgeSlotsOf(space.canonical(X), setKey);
    const reverting = space.key(X) === space.key(target0);
    const g = forgeStatGroups(equip, reverting ? there : here, final).get(stat) ?? { removed: [], added: [] };
    const slots = reverting ? swapForgeUnits(equip, here, g.added, g.removed) : swapForgeUnits(equip, here, g.removed, g.added);
    const wears = !reverting && s.forgePieces?.setKey === setKey;
    return { ...t, ...(wears ? wearing(t, setKey) : {}), forgePieces: canonicalForgePieces(character, { setKey, slots }) };
  }
  if (id === 'realm') return { ...t, realm: space.realmOf(s) };
  // a base set is only worn in the base realm: choosing one from the rift takes the switch along
  if (id === 'equipmentSet') return { ...t, equipmentSet: s.equipmentSet, ...(space.realmOf(s) === 'base' ? { realm: 'base' } : {}) };
  const field = { pet: 'petId', relics: 'relicIds', sigils: 'sigilSpecies', utility: 'utilitySigilSpecies', ancient: 'ancientSigilSpecies', transcendence: 'transcendencePresetId' }[id];
  if (field) return { ...t, [field]: s[field] };
  if (id === 'spec') return { ...t, talentSet: s.talentSet, talentAllocation: s.talentAllocation };
  if (id === 'mount') return { ...t, mountId: s.mountId, mountGlyphs: s.mountGlyphs };
  if (id.startsWith('talents:')) {
    const set = Number(id.slice(8));
    if (t.talentSet !== set) return t;
    const a = allocFor(character, s, set);
    return { ...t, talentAllocation: { ...a } };
  }
  if (id.startsWith('condition:')) {
    const sp = id.slice(10);
    const conds = { ...t.sigilConditions };
    if (sp in s.sigilConditions) conds[sp] = s.sigilConditions[sp];
    else conds[sp] = conditionOf(character, s, sp);
    return { ...t, sigilConditions: conds };
  }
  if (id.startsWith('glyph:')) {
    const [, m, tier, i] = id.split(':');
    if (t.mountId !== m) return t;
    const rows = socketsOn(character, t, m);
    const next = { ...rows, [tier]: [...rows[tier]] };
    const v = socketsOn(character, s, m)[tier]?.[Number(i)] ?? null;
    next[tier] = next[tier].map((x) => (x === v ? null : x)); // one instance per mount
    next[tier][Number(i)] = v;
    return { ...t, mountGlyphs: next };
  }
  throw new Error(`Unknown change ${id}`);
}

/** X with change `c` undone (taken back from B). Not legalised. */
export const revert = (space, B, X, c) => space.canonical(withPart(space, X, B, c.id ?? c, X));
/** B with change `c` of X applied. Not legalised. */
export const addChange = (space, B, X, c) => space.canonical(withPart(space, B, X, c.id ?? c, X));

/**
 * Revert every change of X (relative to B) that leaves the engine inputs unchanged, one at a time,
 * until none does (A.5). A revert is kept only when the legalised result is legal and engine-identical.
 * @param {Object} space  createBuildSpace(...)
 * @param {{mode?: 'pve'|'pvp'|'fortress', keyOf?: (cand: Object) => string}} [o]
 * @returns {{candidate: Object, inert: Object[]}}  `inert`: the changes reverted, in order
 */
export function canonicalise(space, B, X0, { mode = space.mode, keyOf } = {}) {
  const key = keyOf ?? ((c) => candidateEngineKey(space, c, mode));
  let X = space.canonical(X0);
  const target = key(X);
  const inert = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const c of changesOf(space, B, X, { bundles: false })) {
      const Y = space.legalise(revert(space, B, X, c));
      if (space.key(Y) === space.key(X)) continue;
      if (space.admissible && !space.admissible(Y)) continue; // the Combat Power guard holds it
      if (!legalityOf(space.character, space.presetId, Y, { roundTrip: false }).ok) continue;
      if (key(Y) !== target) continue;
      inert.push(c);
      X = Y;
      changed = true;
      break;
    }
  }
  return { candidate: X, inert };
}

/**
 * How much one change moves: a board change counts every node added or taken off, a board glyph change every glyph
 * moved or picked again, any other change one. Of two
 * builds that fight the same, the one that changes fewer nodes is the nearer (search.js distanceOf).
 */
export function changeSize(space, B, X, c) {
  const id = c.id ?? c;
  if (id.startsWith('boardGlyphs:')) {
    const layout = (c1) => glyphsOf(space.character, space.canonical(c1), id.slice(12));
    return Math.max(1, glyphMoves(transcendenceBoard(boardKeyOf(space.character, X)), layout(B), layout(X)).length);
  }
  if (!id.startsWith('board:')) return 1;
  const from = allocationOf(space.character, space.canonical(B), id.slice(6));
  const to = allocationOf(space.character, space.canonical(X), id.slice(6));
  return Math.max(1, from.filter((n) => !to.includes(n)).length + to.filter((n) => !from.includes(n)).length);
}

/**
 * One arm per engineKey: of engine-identical arms the one with the fewest changes from `base` is kept (a board
 * change counted by its nodes, changeSize)
 * (ties: the first). Arms whose fighter cannot fight (EngineInputError) are kept apart, never merged.
 * @returns {{arms: Object[], merged: number}}
 */
export function mergeByEngine(space, arms, { mode = space.mode, base = space.start } = {}) {
  const best = new Map();
  const order = [];
  for (const a of arms) {
    let k;
    try {
      k = candidateEngineKey(space, a, mode);
    } catch (e) {
      if (!(e instanceof EngineInputError)) throw e;
      k = `unfightable:${order.length}`; // nothing to compare it with: its own arm
    }
    const n = changesOf(space, base, a, { bundles: false }).reduce((sum, c) => sum + changeSize(space, base, a, c), 0);
    const spend = relicSpend(space.character, a);
    const prev = best.get(k);
    if (!prev) {
      best.set(k, { a, n, spend });
      order.push(k);
    } else {
      const tiers = Object.keys(spend);
      const cheaper = tiers.every((tier) => spend[tier] <= prev.spend[tier]) && tiers.some((tier) => spend[tier] < prev.spend[tier]);
      const dearer = tiers.every((tier) => spend[tier] >= prev.spend[tier]) && tiers.some((tier) => spend[tier] > prev.spend[tier]);
      if (cheaper || (!dearer && n < prev.n)) best.set(k, { a, n, spend });
    }
  }
  return { arms: order.map((k) => best.get(k).a), merged: arms.length - order.length };
}

/**
 * The changes grouped into write groups (Apply review, A.11): the preset's own choices, each
 * character-wide write and each mount's sockets, with the other presets each group also changes. A row that
 * leaves the board as the run's start has it, with an idle Ancient node given back, gets one more group: no change
 * covers it (`changeIds` is empty), its `owner.freesNodes` lists the nodes as {id, at}.
 * @returns {Array<{scope: string, title: string, owner: Object, changeIds: string[], sideEffects: Object[]}>}
 */
export function writesOf(space, B, X, changes = changesOf(space, B, X, { bundles: false })) {
  const groups = new Map();
  for (const c of changes) {
    const separate = c.id === 'awakening' || c.id === 'realm' || /^(talents|stones|relicLevel|board|boardGlyphs):/.test(c.id);
    const k = c.scope === 'preset' ? 'preset' : c.scope === 'mount' ? `mount:${c.owner.mountId}` : separate ? c.id : c.dimension === 'forge' ? `forge:${c.owner.setKey}` : 'conditions';
    if (!groups.has(k)) {
      const title = c.scope === 'preset' ? `Preset ${space.preset.name}`
        : c.scope === 'mount' ? `${mountLabel(space.character, c.owner.mountId)} sockets`
          : separate ? c.label : c.dimension === 'forge' ? `${setLabel(c.owner.setKey)} gems, seals and kits` : 'Sigil conditions';
      const owner = c.scope === 'preset' ? { presetId: space.presetId } : k === 'conditions' ? { species: [] } : { ...c.owner };
      groups.set(k, { scope: c.scope, title, owner, changeIds: [], sideEffects: [] });
    }
    const g = groups.get(k);
    if (k === 'conditions') g.owner.species.push(c.owner.species);
    g.changeIds.push(c.id);
    for (const s of c.sideEffects) if (!g.sideEffects.some((x) => x.presetId === s.presetId && x.reason === s.reason)) g.sideEffects.push(s);
  }
  const out = [...groups.values()];
  const board = space.canonical(X).boardAllocation;
  const nodes = board && setEq(board.allocatedNodeIds, allocationOf(space.character, space.canonical(B), board.boardId))
    ? idleNodesFreed(space, space.canonical(B), board.boardId) : [];
  if (nodes.length) {
    const graph = boardGraph(boardKeyOf(space.character, X));
    out.push({
      scope: 'character', title: `Idle Ancient node${nodes.length === 1 ? '' : 's'} (${savedBoard(space.character, board.boardId)?.name ?? 'Board'})`,
      owner: { boardId: board.boardId, freesNodes: nodes.map((id) => ({ id, at: `(${graph?.byId.get(id)?.col}, ${graph?.byId.get(id)?.row})` })) },
      changeIds: [],
      sideEffects: otherPresets(space, (p) => effectiveTranscendencePreset(space.character, p)?.id === board.boardId,
        'shares this board; its stats stay the same, its Combat Power drops a little'),
    });
  }
  return out;
}
