// overviewTiles.js - what the Overview page says about each part of the active preset: one tile per
// Combat Power term, with the count that matters, the art of what is equipped and the page that edits it.
// Pure; the page supplies the power terms (build/power.js) and draws the tiles.
import { slotsForRealm, socketSlots } from '../game/gear.js';
import { relicById, relicsForClass } from '../game/relics.js';
import { sigilBySpecies } from '../game/sigils.js';
import { sigilUnlockLevel } from '../game/classes.js';
import { talentSpec } from '../game/talents.js';
import { AWAKENING_PATHS } from '../game/awakening.js';
import { mountBySpecies } from '../game/mountsGlyphs.js';
import { STONE_TYPES } from '../game/stones.js';
import { transcendenceBoard } from '../game/transcendence.js';
import { boardKeyFor } from '../transcendence.js';
import { coreName } from '../model/pets.js';
import { pointsSpent } from '../model/talents.js';
import {
  UNLOCK_LEVELS, awakeningPointsForLevel, effectiveTranscendencePreset, relicSlotCap, sigilSlotCap, sigilsUnlocked,
  talentPointsForLevel, mountsUnlocked, transcendenceUnlocked,
} from '../model/legality.js';
import { equipSetKey, equippedStones, resolvePreset } from '../build/presetInputs.js';
import { gearImage } from '../assets/gear.js';
import { stoneImage } from '../assets/stones.js';
import { sigilImage } from '../assets/sigils.js';
import { talentImage } from '../assets/talents.js';
import { coreImage } from '../assets/pets.js';
import { mountImage } from '../assets/mounts.js';
import { relicImage } from '../assets/relics.js';
import { transcendenceImage } from '../assets/transcendence.js';
import { assetUrl } from '../assets/base.js';

const title = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : null);
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const ICONS = 6;

/**
 * @param {Object} character  a normalised v2 Character
 * @param {{presetId?: string, realm?: 'base'|'oblivion'}} [opts]
 * @returns {{id: string, term: string, label: string, page: string, line: string, note: string|null,
 *   art: {src: string|null, rarity: string|null, name: string}[], locked: number|null, missing: boolean}[]}
 *   `term` is the Combat Power term (engine/power.js POWER_TERMS), `locked` the level that opens the tile's
 *   system when the character is below it, `missing` true when the preset leaves something free to fill.
 */
export function overviewTiles(character, { presetId, realm = 'base' } = {}) {
  const preset = resolvePreset(character, presetId);
  if (!preset) return [];
  const { level, class: cls } = character;
  const setKey = equipSetKey(preset, realm);
  const oblivion = setKey === 'oblivion';
  const setName = oblivion ? 'Oblivion set' : `Gear Set ${preset.equipmentSet === 2 ? 2 : 1}`;

  const slots = slotsForRealm(oblivion ? 'oblivion' : 'base');
  const items = slots.map((slot) => ({ slot, item: character.equipment?.[setKey]?.items?.[slot] ?? null })).filter((x) => x.item);
  const levels = items.map((x) => x.item.itemLevel).filter((n) => Number.isFinite(n));

  const sockets = socketSlots(setKey).length;
  const stones = equippedStones(character, setKey);
  const sleeping = stones.filter((s) => !s.activated).length;

  const owned = character.sigils?.owned ?? {};
  const generic = [...(preset.sigilSpecies ?? []), preset.ancientSigilSpecies].filter((sp) => sp && owned[sp]);
  const sigils = [...generic, preset.utilitySigilSpecies].filter((sp) => sp && owned[sp]).map(sigilBySpecies).filter(Boolean);
  const sigilCap = sigilSlotCap(level, cls);

  const setIndex = preset.talentSet === 1 ? 1 : 0;
  const talents = character.talentSets?.[setIndex] ?? { spec: null, allocation: {} };
  const spec = talentSpec(talents.spec);
  const spent = pointsSpent(talents.allocation ?? {});
  const points = talentPointsForLevel(level);
  const taken = (spec?.tiers ?? []).flatMap((t) => t.talents).filter((t) => talents.allocation?.[t.id] > 0);

  const pet = (character.pets?.cores ?? []).find((p) => p.id === preset.petId) ?? null;
  const altar = character.pets?.altar ?? { level: 1, tier: 1 };
  const mount = (character.mounts ?? []).find((m) => m.id === preset.mountId) ?? null;
  const mountDef = mount ? mountBySpecies(mount.species) : null;
  const glyphs = mount ? Object.values(mount.glyphs ?? {}).flat().filter(Boolean).length : 0;

  const relics = (preset.relicIds ?? []).map(relicById).filter(Boolean);
  const relicCap = relicSlotCap(level, character.extraRelicSlots);

  const path = AWAKENING_PATHS[character.awakening?.path] ?? null;
  const awakeningCap = awakeningPointsForLevel(level);
  const awakeningLevel = character.awakening?.level ?? 0;

  const board = effectiveTranscendencePreset(character, preset);
  const nodes = board?.allocatedNodeIds?.length ?? 0;
  const allocated = new Set(board?.allocatedNodeIds ?? []);
  const emblems = new Set((transcendenceBoard(boardKeyFor(cls, talents.spec))?.nodes ?? []).filter((n) => allocated.has(n.id)).map(transcendenceImage).filter(Boolean));

  const tile = (id, term, label, page, open, body) => ({
    id, term, label, page, note: null, art: [], missing: false, locked: open === true ? null : open, line: '', ...(open === true ? body : {}),
  });
  const gate = (ok, at) => (ok ? true : at);

  return [
    tile('gear', 'equipment', 'Gear', 'character/gear', true, {
      line: `${setName}, ${items.length} of ${slots.length} slots`,
      note: levels.length ? `Average item level ${Math.round(levels.reduce((a, b) => a + b, 0) / levels.length)}` : null,
      art: items.map(({ slot, item }) => ({ src: gearImage(item, slot, cls), rarity: title(item.rarity), name: slot })),
      missing: items.length < slots.length,
    }),
    tile('stones', 'enchants', 'Stones', 'character/gear/stones', true, {
      line: `${stones.length} of ${sockets} sockets filled`,
      note: sleeping ? `${sleeping} not activated` : oblivion ? 'The game leaves Rift stones out of Combat Power' : null,
      art: stones.map((s) => ({ src: stoneImage(s.type), rarity: oblivion ? 'Oblivion' : null, name: STONE_TYPES.find((t) => t.enum === s.type)?.name ?? 'Stone' })),
      missing: stones.length < sockets,
    }),
    tile('talents', 'talents', 'Talents', 'character/talents', gate(points > 0, UNLOCK_LEVELS.TALENTS), {
      line: spec ? `${spec.name}, ${spent} of ${points} points` : 'No specialisation picked',
      note: `Set ${setIndex === 1 ? 'B' : 'A'}`,
      art: taken.slice(-ICONS).map((t) => ({ src: talentImage(talents.spec, t.name), rarity: null, name: t.name })),
      missing: !spec || spent < points,
    }),
    tile('sigils', 'sigils', 'Sigils', 'character/sigils', gate(sigilsUnlocked(level, cls), sigilUnlockLevel(cls)), {
      line: `${generic.length} of ${plural(sigilCap, 'slot')}${preset.utilitySigilSpecies && owned[preset.utilitySigilSpecies] ? ' and the utility slot' : ''}`,
      note: `Altar tier ${character.sigils?.altarTier ?? 1}`,
      art: sigils.map((s) => ({ src: sigilImage(s.class, s.id), rarity: s.rarity, name: s.name })),
      missing: generic.length < sigilCap,
    }),
    tile('pet', 'pet', 'Pet', 'character/pets', true, {
      line: pet ? coreName(pet) : 'None equipped',
      note: `Altar level ${altar.level}, tier ${altar.tier}`,
      art: pet ? [{ src: coreImage(pet.rarity), rarity: title(pet.rarity), name: coreName(pet) }] : [],
      missing: !pet,
    }),
    tile('mount', 'mount', 'Mount', 'character/mounts', gate(mountsUnlocked(level), UNLOCK_LEVELS.MOUNTS), {
      line: mount ? `${mountDef?.name ?? mount.species}, level ${mount.level}` : 'None equipped',
      note: mount ? `${plural(glyphs, 'glyph')} socketed` : null,
      art: mount ? [{ src: mountImage(mount.species), rarity: title(mountDef?.rarity), name: mountDef?.name ?? mount.species }] : [],
      missing: !mount,
    }),
    tile('relics', 'relics', 'Relics', 'character/relics', gate(relicCap > 0, UNLOCK_LEVELS.RELICS), {
      line: `${relics.length} of ${plural(relicCap, 'slot')}`,
      note: `${Object.keys(character.relics ?? {}).length} of ${relicsForClass(cls).length} owned`,
      art: relics.map((r) => ({ src: relicImage(r.tier), rarity: null, name: r.name })),
      missing: relics.length < relicCap,
    }),
    tile('awakening', 'awakening', 'Awakening', 'character/awakening', gate(awakeningCap > 0, UNLOCK_LEVELS.AWAKENING), {
      line: path ? `${path.name}, level ${awakeningLevel} of ${awakeningCap}` : 'No path chosen',
      art: path ? [{ src: assetUrl(`awakening_${character.awakening.path.toLowerCase()}_path`), rarity: null, name: path.name }] : [],
      missing: !path || awakeningLevel < awakeningCap,
    }),
    tile('transcendence', 'transcendence', 'Transcendence', 'character/transcendence', gate(transcendenceUnlocked(level), UNLOCK_LEVELS.TRANSCENDENCE), {
      line: board ? `${board.name}, ${plural(nodes, 'node')}` : 'No board',
      art: [...emblems].slice(0, ICONS).map((src) => ({ src, rarity: null, name: 'Node' })),
      missing: nodes === 0,
    }),
  ];
}
