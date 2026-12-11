// statWeightsView.js - display rows of a stat-weights result (features/statWeights.js runStatWeights output).
// Every number is on the result's own scale: percent of the preset's value on the goal, points of a rate, or
// the goal's raw unit. Colour comes from `measurable`, never from the sign alone.
import { formatStatValue } from '../gear/gearFormat.js';

const MINUS = '−';
const signed = (x, digits, suffix) => {
  if (x == null || !Number.isFinite(x)) return 'n/a';
  const s = `${Math.abs(x).toFixed(digits)}${suffix}`;
  return x > 0 ? `+${s}` : x < 0 && Number(Math.abs(x).toFixed(digits)) !== 0 ? `${MINUS}${s}` : s;
};

/** Number formatting of one result: percent of the preset's own value, points of a rate, else the goal's unit. */
export function scaleFormat(scale, unit = '') {
  if (scale === 'percent') return (v) => signed(v, 2, '%');
  if (scale === 'points') return (v) => signed(v, 2, ' pts');
  return (v) => signed(v, 2, unit ? ` ${unit}` : '');
}

/** What the axis measures, for the column title. */
export const scaleAxis = (scale, measure) => (measure === 'margin' ? 'Change in the health margin (points)' : scale === 'percent' ? 'Change vs this preset (%)' : scale === 'points' ? 'Change in the chance (points)' : 'Change vs this preset');

const toneOf = (p) => (!p?.measurable ? 'side' : p.est > 0 ? 'up' : 'down');

/**
 * Rows for the forest table: the one-roll point is the interval mark, the later roll counts are plain cells.
 * @param {{stats: Array<Object>}} result
 */
export function weightRows(result) {
  return (result?.stats ?? []).map((s) => {
    const [one, ...more] = s.points;
    return {
      key: s.key,
      label: s.label,
      unit: formatStatValue(s.type, s.roll),
      est: one?.est ?? null, lo: one?.lo ?? null, hi: one?.hi ?? null,
      measurable: !!one?.measurable,
      tone: toneOf(one),
      more: more.map((p) => ({ rolls: p.rolls, est: p.est, measurable: p.measurable, tone: toneOf(p) })),
      flattens: s.flattens,
      rank: s.rank,
    };
  });
}

const pct = (p) => `${Math.round(p * 100)}%`;
/**
 * A PVP result's opponents by bucket, for the summary above the table.
 * @returns {Array<{id: string, label: string, note: string, opponents: Array<{id: string, name: string, text: string}>}>}
 */
export function bucketSummary(result, labels) {
  const note = { contested: 'A stone roll can change who wins: the ranking and the stone scores come from these.', reach: 'Measured by how close the fight ends, since one roll cannot win it yet.', beaten: 'Not fought again: nothing left to win.' };
  return ['contested', 'reach', 'beaten'].map((id) => ({
    id, label: labels[id], note: note[id],
    opponents: (result?.opponents ?? []).filter((o) => o.bucket === id).map((o) => ({ id: o.id, name: o.name, text: pct(o.winRate) })),
  })).filter((b) => b.opponents.length);
}

/** The picker's label of one view of a PVP result. */
export function viewLabel(v) {
  const how = v.measure === 'margin' ? 'health margin' : 'win rate';
  return v.kind === 'bucket' ? `${v.label}: ${v.opponents.length} ${v.opponents.length === 1 ? 'opponent' : 'opponents'} (${how})` : `${v.label} (${how})`;
}

/** What the preset scores on a view before any roll, as text. */
export function viewBase(v) {
  if (v.measure !== 'margin') return `wins ${(v.base.est * 100).toFixed(1)}% of these duels`;
  const m = v.base.est * 100;
  return m < 0 ? `ends these duels ${Math.abs(m).toFixed(1)} points of health behind` : `ends these duels ${m.toFixed(1)} points of health ahead`;
}

/** The visually hidden sentence of a row. */
export function rowSentence(r, f) {
  const head = r.measurable ? `rank ${r.rank}` : 'no clear effect';
  return `${r.label} ${r.unit}: ${f(r.est)}, likely range ${f(r.lo)} to ${f(r.hi)}, ${head}`;
}
