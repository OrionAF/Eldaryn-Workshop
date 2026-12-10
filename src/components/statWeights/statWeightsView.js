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
export const scaleAxis = (scale) => (scale === 'percent' ? 'Change vs this preset (%)' : scale === 'points' ? 'Change in the chance (points)' : 'Change vs this preset');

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

/** The visually hidden sentence of a row. */
export function rowSentence(r, f) {
  const head = r.measurable ? `rank ${r.rank}` : 'no clear effect';
  return `${r.label} ${r.unit}: ${f(r.est)}, likely range ${f(r.lo)} to ${f(r.hi)}, ${head}`;
}
