/**
 * importPlan.js - G3 kind detection and the dry run behind the import report (ia.md §3.1, §5.4).
 *
 * `planImport(text, roster)` reads one JSON text and says what it is and what importing it would do,
 * without writing anything: the roster is never touched. Kinds, checked in this order:
 *   profile   the game's player profile (model/gameProfile.js isGameProfile)
 *   opponent  another player's profile from Rankings (model/opponents.js isRankingsProfile), saved as an opponent
 *   roster    an Eldaryn export, v1 or v2 (has a `characters` list)
 *   fightLog  a fight response the replay checks know (features/verifyLog.js detectFightKind: arena,
 *             dungeon, Village Raid, World Boss, Fortress Boss), routed to Duel > Verify
 *   lootBag   `{pendingItems | oblivionPendingItems}`, routed to Drop Check
 * Anything else is rejected with an ImportError that names the case. A profile's report is the dry
 * run of normaliseCharacter plus the M1/M2/M3 report entries (data-model.md §7), so what the dialog
 * lists as defaulted or dropped is exactly what the import then does.
 */
import { ImportError, parseJsonText } from './storage.js';
import { isGameProfile, gameProfileToCharacter } from './model/gameProfile.js';
import { normaliseCharacter, normaliseRoster, isV1Roster, SCHEMA_VERSION } from './model/index.js';
import { describeProfileUpdate } from './model/merge.js';
import { isRankingsProfile, opponentFromRankingsProfile, MAX_OPPONENTS } from './model/opponents.js';
import { detectFightKind, fightLogEvents } from './features/verifyLog.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** @returns {'profile'|'opponent'|'roster'|'fightLog'|'lootBag'|null} */
export function detectKind(parsed) {
  if (!isObj(parsed)) return null;
  if (isGameProfile(parsed)) return 'profile';
  if (isRankingsProfile(parsed)) return 'opponent';
  if (Array.isArray(parsed.characters)) return 'roster';
  if (detectFightKind(parsed)) return 'fightLog';
  if (Array.isArray(parsed.pendingItems) || Array.isArray(parsed.oblivionPendingItems)) return 'lootBag';
  return null;
}

const occupied = (items) => Object.values(items ?? {}).filter(Boolean).length;
const size = (v) => (Array.isArray(v) ? v.length : isObj(v) ? Object.keys(v).length : 0);

/** Counts per domain for the report (what the character holds after normalisation). */
export function characterCounts(c) {
  return [
    { id: 'set1', label: 'Gear, Set 1', count: occupied(c.equipment?.set1?.items), unit: 'items' },
    { id: 'set2', label: 'Gear, Set 2', count: occupied(c.equipment?.set2?.items), unit: 'items' },
    { id: 'oblivionGear', label: 'Gear, Oblivion', count: occupied(c.equipment?.oblivion?.items), unit: 'items' },
    { id: 'stones', label: 'Stones', count: size(c.enchantStones) + size(c.oblivionEnchantStones), unit: 'stones' },
    {
      id: 'talents',
      label: 'Talents',
      count: (c.talentSets ?? []).reduce((n, s) => n + Object.values(s?.allocation ?? {}).reduce((a, v) => a + (Number(v) || 0), 0), 0),
      unit: 'points',
    },
    { id: 'pets', label: 'Pet Cores', count: size(c.pets?.cores), unit: 'cores' },
    { id: 'mounts', label: 'Mounts', count: size(c.mounts), unit: 'mounts' },
    { id: 'glyphs', label: 'Glyphs', count: size(c.glyphs), unit: 'glyphs' },
    { id: 'sigils', label: 'Sigils', count: size(c.sigils?.owned), unit: 'sigils' },
    { id: 'relics', label: 'Relics', count: size(c.relics), unit: 'relics' },
    { id: 'transcendence', label: 'Transcendence', count: size(c.transcendence?.presets), unit: 'presets' },
  ];
}

const LIVE_FIELD_LABEL = {
  equipmentSet: 'gear set',
  talentSet: 'talent set',
  petId: 'pet',
  mountId: 'mount',
  relicIds: 'relics',
  sigilSpecies: 'sigils',
  utilitySigilSpecies: 'sigils',
  transcendencePresetId: 'transcendence',
};

/** Plain-language lines for one report entry (model M1/M2/M3 kinds; unknown kinds are shown as their kind). */
export function describeReportEntry(e) {
  switch (e.kind) {
    case 'liveLoadoutApplied': {
      const names = [...new Set((e.fields ?? []).map((f) => LIVE_FIELD_LABEL[f] ?? f))];
      return { tone: 'info', text: `Updated ${e.presetName ?? 'the selected preset'} to match what you are wearing${names.length ? `: ${names.join(', ')}` : ''}.` };
    }
    case 'conditionConflict':
      return { tone: 'warn', text: `Sigil ${e.species}: two conditions were set, kept "${e.kept}".` };
    case 'secondaryClamped':
      return { tone: 'warn', text: `${e.slot} secondary ${e.type}: ${e.from} is above the game's maximum, lowered to ${e.to}.` };
    case 'conduitDropped':
      return { tone: 'warn', text: `${e.slot} conduit ${e.type} is not allowed on a ${e.rarity} item, removed.` };
    case 'itemLevelAboveAscension':
      return { tone: 'warn', text: `${e.slot ?? 'An item'} is above your ascension step.` };
    case 'dropped':
      return { tone: 'warn', text: `Removed ${e.count ?? ''} ${e.what ?? 'entries'}${e.reason ? `: ${e.reason}` : ''}.`.replace('  ', ' ') };
    case 'defaulted':
      return { tone: 'info', text: `Filled in a default for ${e.what ?? 'a value'}${e.count ? ` on ${e.count} items` : ''}${e.reason ? `: ${e.reason}` : ''}.` };
    default:
      return { tone: 'info', text: String(e.kind) };
  }
}

// [path in the profile, path in the normalised character, label]: what the game holds vs what the app kept.
const COLLECTIONS = [
  ['enchantStones', 'enchantStones', 'stones'],
  ['mountState.ownedMounts', 'mounts', 'mounts'],
  ['player.glyphs', 'glyphs', 'glyphs'],
  ['petV2.cores', 'pets.cores', 'pet cores'],
  ['sigilState.ownedSigils', 'sigils.owned', 'sigils'],
  ['relicState.ownedRelics', 'relics', 'relics'],
  ['transcendencePresets', 'transcendence.presets', 'transcendence presets'],
];
const at = (o, path) => path.split('.').reduce((v, k) => v?.[k], o);

/** Counts are approximate (collection sizes compared; a remapped or grown collection can hide a drop). */
/** `dropped` / `defaulted` report entries: what the profile held that the app could not keep, and what it filled in. */
function normalisationNotes(profile, norm) {
  const notes = [];
  for (const [from, to, what] of COLLECTIONS) {
    const n = size(at(profile, from)) - size(at(norm, to));
    if (n > 0) notes.push({ kind: 'dropped', what, count: n, reason: 'the game does not have them, or they are not allowed for this class and level' });
  }
  // a capture from before 2.9.1 keeps only its equipped pet, as one core (model/gameProfile.js mapPets)
  if (!profile.petV2) {
    const n = size(at(profile, 'petState.ownedPets')) - size(norm.pets?.cores);
    if (n > 0) notes.push({ kind: 'dropped', what: 'pets', count: n, reason: 'pets from before the 2.9.1 Pet Cores rework; only the equipped one is kept, as a core' });
  }
  return notes;
}

const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/**
 * Read `text` and say what importing it would do. Throws ImportError (leaving everything untouched)
 * on empty text, bad JSON, an unrecognised shape, or a backup with no character.
 * @param {string} text
 * @param {object} roster  the current roster (read only)
 * @param {{now?: string, character?: object}} [opts]  `character`: where a Rankings profile would be saved
 */
export function planImport(text, roster, { now, character: into } = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new ImportError('There is nothing to read: the file or pasted text is empty. Choose a file saved with Export.');
  const parsed = parseJsonText(text);
  const kind = detectKind(parsed);
  if (!kind) {
    throw new ImportError('This file is not a backup from this app, a game profile, a loot bag or a fight log, so nothing was imported. Choose a file saved with Export.');
  }

  if (kind === 'opponent') {
    if (!into) throw new ImportError('This is a player profile from Rankings. It is saved as an opponent, so create or select a character first.');
    const opponent = opponentFromRankingsProfile(parsed, { ...(now ? { now } : {}) });
    const pid = opponent.imported?.playerId;
    const list = into.opponents ?? [];
    const match = pid ? list.find((o) => o.imported?.playerId === pid) ?? null : null;
    // at the cap, saving takes the place of the oldest opponent (store/pvp.js saveRankingsOpponent)
    const replaces = !match && list.length >= MAX_OPPONENTS ? { name: list[0].name } : null;
    return { kind, opponent, match, replaces, sigils: opponent.sigils.length + (opponent.utility ? 1 : 0) + (opponent.ancient ? 1 : 0) };
  }

  if (kind === 'profile') {
    const report = [];
    const raw = gameProfileToCharacter(parsed, { ...(now ? { now } : {}), report });
    const character = normaliseCharacter(raw, { report });
    report.push(...normalisationNotes(parsed, character));
    // the character imported from this player first (it may be "(imported)" or renamed), then the exact name
    const match =
      roster.characters.find((c) => c.importedName && sameName(c.importedName, character.name)) ??
      roster.characters.find((c) => sameName(c.name, character.name)) ??
      null;
    const sheetPreset = character.presets.find((p) => p.sheet) ?? null;
    const pending = (Array.isArray(parsed.pendingItems) ? parsed.pendingItems.length : 0) + (Array.isArray(parsed.oblivionPendingItems) ? parsed.oblivionPendingItems.length : 0);
    return {
      kind,
      character,
      counts: characterCounts(character),
      report,
      sheet: sheetPreset ? { presetName: sheetPreset.name } : null,
      pendingItems: pending,
      match,
      diff: match ? describeProfileUpdate(match, character) : null,
    };
  }

  if (kind === 'roster') {
    const v1 = isV1Roster(parsed);
    const report = [];
    if (!v1) {
      for (const raw of parsed.characters) if (isObj(raw)) normaliseCharacter(raw, { report });
    }
    const incoming = normaliseRoster(parsed);
    if (incoming.characters.length === 0) {
      throw new ImportError('This backup has no characters, so nothing was restored. Your current data was left as it is.');
    }
    return {
      kind,
      roster: incoming,
      v1,
      schemaVersion: v1 ? 1 : SCHEMA_VERSION,
      report,
      incoming: incoming.characters.map((c) => ({ name: c.name, class: c.class, level: c.level, presets: c.presets.length })),
      replaces: { characters: roster.characters.length, presets: roster.characters.reduce((n, c) => n + c.presets.length, 0) },
    };
  }

  if (kind === 'fightLog') {
    return { kind, fight: detectFightKind(parsed), ticks: fightLogEvents(parsed) };
  }

  const base = Array.isArray(parsed.pendingItems) ? parsed.pendingItems.length : 0;
  const oblivion = Array.isArray(parsed.oblivionPendingItems) ? parsed.oblivionPendingItems.length : 0;
  return { kind, items: base + oblivion, oblivionItems: oblivion };
}
