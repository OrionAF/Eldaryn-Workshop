// ui/lastOpponent.js - the PVP opponent last viewed per character (opened on Opponents, chosen in Duel or
// imported from Rankings), which the Fight picker and the Optimiser preselect. Kept in the UI key (uiState.js).
// A view is applied to an open PVP setup once, so a choice made by hand afterwards stays.
import { loadUi, saveUi } from '../uiState.js';

/**
 * Remember `opponentId` as the one `characterId` viewed last, at `at` (epoch ms). A view older than the one
 * kept, or the same view reported again, changes nothing.
 */
export function noteOpponentViewed(characterId, opponentId, at = Date.now()) {
  if (!characterId || !opponentId) return;
  const last = loadUi().lastOpponents[characterId];
  if (last && (at < last.at || (at === last.at && opponentId === last.id))) return;
  saveUi({ lastOpponents: { [characterId]: { id: opponentId, at, applied: false } } });
}

/** What choosing PVP preselects: the opponent viewed last, else (none, or deleted since) the first. */
export function defaultOpponentIds(characterId, opponents = []) {
  const id = loadUi().lastOpponents[characterId]?.id;
  const pick = opponents.find((o) => o.id === id) ?? opponents[0];
  return pick ? [pick.id] : [];
}

/**
 * The Optimiser's stored setup as it opens: a PVP fight against at most one opponent moves to the one viewed
 * since the Optimiser was last open. Several opponents were ticked by hand and stay. The view is spent
 * whatever the fight is, so it cannot replace the opponent of a past run reopened later.
 */
export function applyViewedOpponent(setup, character) {
  const last = loadUi().lastOpponents[character?.id];
  if (!last || last.applied) return setup;
  saveUi({ lastOpponents: { [character.id]: { ...last, applied: true } } });
  const t = setup.target;
  if (t.kind !== 'pvp' || t.opponentIds.length > 1 || !(character.opponents ?? []).some((o) => o.id === last.id)) return setup;
  return { ...setup, target: { ...t, opponentIds: [last.id] } };
}
