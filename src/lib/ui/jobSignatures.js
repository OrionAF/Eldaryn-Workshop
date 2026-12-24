/**
 * jobSignatures.js - the staleness signature of each tool's job, in one place (jobs.svelte.js, "Staleness").
 *
 * Live jobs get their `currentSignature` closure from the page that starts them; those pages and the
 * resolver for jobs restored after a reload both call the functions here, so the two cannot drift. The
 * job store may not import the roster store or pages (CLAUDE.md layers), so the shell registers
 * `restoredJobSignature` with `setRestoredSignatureResolver`.
 */
import { jobSignature } from '../jobs.svelte.js';
import { metricKey } from '../engine/metrics.js';
import { presetDuelFighter, opponentFighter } from '../features/duel.js';
import { floorScanInputs } from '../features/oblivionDungeon.js';
import { statWeightsRequest, statWeightsInputs } from '../features/statWeights.js';
import { stoneCheckRequest, stoneCheckInputs } from '../features/stoneCheck.js';
import { signatureOf, searchCharacter, otherCharacters } from './optimiserSetup.js';
import { statWeightGoals } from './statWeightGoals.js';

/** Drop Check (single, bag, deep): everything a fight reads of the character, its drop and goals, plus the bag's entry keys. */
export function dropSignature(character, extra = '') {
  const c = character;
  return jobSignature({ characterKey: c?.id ?? '', presetId: '', inputs: JSON.stringify([c ? metricKey('character', searchCharacter(c)) : null, c?.drop ?? null, c?.dropCheck ?? null, extra]) });
}

/**
 * One duel job; null when the character, opponent or preset is gone. `realm` is the one the run used
 * (`meta.realm`; jobs saved before it existed fought with base gear), not the one the character is in: switching
 * realm does not make a run stale, the page says which gear it used instead.
 */
export function duelSignature(character, presetId, opponentId, seatId, n, realm = 'base') {
  const o = character?.opponents.find((x) => x.id === opponentId);
  if (!character || !o || !character.presets.some((p) => p.id === presetId)) return null;
  const inputs = metricKey('duel-inputs', presetDuelFighter(character, presetId, { realm }), opponentFighter(o), seatId, n);
  return jobSignature({ characterKey: character.id, presetId, inputs });
}

/**
 * One Fortress boss run of the Duel page; null when the character or preset is gone. Only the fortress group is
 * part of it: stars, the shield and defender kills scale the credit after the run (features/fortressDuel.js).
 */
export function fortressDuelSignature(character, presetId, group, n, realm = 'base') {
  if (!character || !character.presets.some((p) => p.id === presetId)) return null;
  const inputs = metricKey('fortress-duel-inputs', presetDuelFighter(character, presetId, { realm }), group, n);
  return jobSignature({ characterKey: character.id, presetId, inputs });
}

/** Oblivion floor scan; null when the character, or the preset the scan named (none: the default), is gone. */
export function floorScanSignature(character, opts) {
  if (!character || (opts?.presetId && !character.presets.some((p) => p.id === opts.presetId))) return null;
  return jobSignature({ characterKey: character.id, inputs: floorScanInputs(character, opts) });
}

/** One stat weights run: the request it would send, and nothing about the run itself. */
export const statWeightsRequestSignature = (characterId, request) =>
  jobSignature({ characterKey: characterId, presetId: request.presetId, inputs: statWeightsInputs(request) });

/**
 * One stat weights job, on its goal as it is now (an edit keeps the goal's id); null when the preset or the goal is gone. A
 * saved result's goal is renumbered when a newer result names the same fight, so that one is also found by its label.
 * @param {{presetId: string, realm: string, precision: string, profileId: string, goal: {id: string, source: string, label: string}}} meta
 * @param {Object[]} characters  the whole roster: a Celestial partner can be another character's preset
 */
export function statWeightsSignature(character, meta, characters) {
  if (!meta?.goal || !character?.presets.some((p) => p.id === meta.presetId)) return null;
  const { presetId, realm, precision, profileId, goal } = meta;
  const all = statWeightGoals(character, { characters: otherCharacters(character, characters), realm, presetId, profileId });
  const now = all.find((g) => g.id === goal.id) ?? (goal.source === 'run' ? all.find((g) => g.label === goal.label) : null);
  if (!now) return null;
  return statWeightsRequestSignature(character.id, statWeightsRequest(character, presetId, { goal: now.goal, partner: now.partner, precision, realm }));
}

/**
 * One stone check, on the character as it is now; null when the character or preset is gone. Which stones are socketed
 * is no part of it (features/stoneCheck.js stoneCheckInputs).
 * @param {{presetId: string, fights: string[], precision: string}} meta
 */
export function stoneCheckSignature(character, meta) {
  if (!meta || !character?.presets.some((p) => p.id === meta.presetId)) return null;
  return jobSignature({ characterKey: character.id, presetId: meta.presetId, inputs: stoneCheckInputs(stoneCheckRequest(character, meta.presetId, meta)) });
}

/**
 * The signature a restored job's run would get now. `findCharacter(id)` returns the character or null, `characters` is the roster.
 * Returns null (stale) when the character or preset no longer exists, and the saved signature when the
 * tool is unknown (nothing to compare).
 */
export function restoredJobSignature(job, findCharacter, characters = []) {
  let key;
  try {
    key = JSON.parse(job.signature)[0];
  } catch {
    return job.signature ?? null;
  }
  const character = findCharacter(key);
  if (!character) return null;
  const m = job.request?.meta ?? {};
  switch (job.tool) {
    case 'optimiser':
      return character.presets.some((p) => p.id === m.presetId) ? signatureOf(character, m.presetId) : null;
    case 'duel':
      return m.boss
        ? fortressDuelSignature(character, m.presetId, m.boss.group, m.n, m.realm)
        : duelSignature(character, m.presetId, m.opponentId, m.seat, m.n, m.realm);
    case 'oblivion-floors':
      return floorScanSignature(character, job.meta?.opts);
    case 'stat-weights':
      return statWeightsSignature(character, job.meta, characters);
    case 'stone-check':
      return stoneCheckSignature(character, job.meta);
    case 'drop':
    case 'drop-deep':
      return dropSignature(character);
    case 'drop-bag':
      return dropSignature(character, job.meta?.extra ?? '');
    default:
      return job.signature ?? null;
  }
}
