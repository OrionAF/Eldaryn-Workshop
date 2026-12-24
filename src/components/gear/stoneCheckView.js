// stoneCheckView.js - what the stone check's result reads as (StoneCheck.svelte and the stone tiles).
// Pure; the numbers and marks come from features/stoneCheck.js.
import { stoneBlock, statLabel } from '../../lib/build/statText.js';
import { clearGain } from '../../lib/features/stoneCheck.js';

export const MARK_LABEL = Object.freeze({ keep: 'Keep', level: 'Level', grind: 'Grind' });

const signed = (x, digits = 1) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(digits)}`;

/** "Q20 Mythic Soulstone: Spell Vamp, Spell Resist". The PVP ratings are left out: they tell no two stones apart. */
export function stoneName(stone) {
  const stats = (stone.stats ?? []).filter((s) => !s.type.startsWith('PVP')).map((s) => statLabel(s.type));
  return `${stoneBlock(stone).head}${stats.length ? `: ${stats.join(', ')}` : ''}`;
}

/** A fight type's value: a win rate, or damage as a share of the player's own best set. */
export const fightValue = (fight, value) => `${value.toFixed(1)}% ${fight.kind === 'pvp' ? 'wins' : 'damage'}`;

/** A change in a fight type: win-rate points, or percent of damage. */
export const changeText = (fight, delta) => (fight.kind === 'pvp' ? `${signed(delta)} pts` : `${signed(delta)}%`);

const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** The clear gains of a levelling step, largest first: [{label, text}]. */
export function gainList(step, fights) {
  return fights.filter((f) => clearGain(step.gains[f.id]) > 0)
    .map((f) => ({ id: f.id, label: f.label, delta: step.gains[f.id].delta, text: changeText(f, step.gains[f.id].delta) }))
    .sort((a, b) => b.delta - a.delta);
}

/** What a levelling step takes: "about 20 Dust", with the Attunement Essence it needs first. */
export function stepCost(step) {
  const dust = step.dust > 0 ? `about ${Math.round(step.dust)} Dust` : '';
  return step.essence ? ['Q100', dust].filter(Boolean).join(', then ') : dust;
}

/**
 * The one line on a stone's tile, and the longer reason behind it.
 * @param {Object} m  one of features/stoneCheck.js stoneMarks
 * @param {Array<{id: string, label: string}>} fights  the result's fights
 * @returns {{mark: string, label: string, text: string, title: string}}
 */
export function markText(m, fights) {
  const label = (id) => fights.find((f) => f.id === id)?.label ?? id;
  const names = list(m.fights.map(label));
  const made = (text, title) => ({ mark: m.mark, label: MARK_LABEL[m.mark], text, title });
  if (m.mark === 'grind') {
    return made(`gives ${m.dust} Dust`, `In no best nine, and even built (Q100, +7) it is clearly worse than what you have in every fight checked. Grinding it gives ${m.dust} Stone Dust.`);
  }
  if (m.held.length) {
    const where = [...(m.held.includes('socketed') ? ['socketed now'] : []), ...m.held.filter((h) => h !== 'socketed').map((h) => `in your set ${h}`)];
    return made(where.join(', '), `No best nine needs this stone, but it is ${list(where)}. Take it out there first if you want to grind it.`);
  }
  if (m.spare.length) {
    const spare = list(m.spare.map(label));
    return made(`spare for ${spare}`, `In no best nine, but once built it is not clearly worse than one of the nine for ${spare}. The check cannot say that you will not miss it.`);
  }
  const when = m.later ? 'once your stones are built' : m.passed ? 'for now: other stones overtake it once built' : '';
  const why = `In the best nine for ${names}${when ? `, ${when}` : ''}.`;
  if (m.mark === 'level') return made(`for ${names}`, `${why} Raising it helps on its own already.`);
  return made(`for ${names}${m.later ? ', once built' : ''}`, `${why}${m.later ? ' Raising it alone does not clearly help yet.' : ''}`);
}
