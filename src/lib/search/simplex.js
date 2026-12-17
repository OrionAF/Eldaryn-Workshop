/**
 * simplex.js - a small dense dual simplex: minimise c·x with A·x >= b, x >= 0 and every c >= 0.
 *
 * With c >= 0 the all-slack basis is dual feasible, so no first phase is needed. Rows are
 * `{ coef: Map|Array of [column, value], rhs }`. Ties in the ratio test go to the larger pivot.
 * Returns `{ status: 'optimal' | 'infeasible' | 'limit', x, value }`.
 */
const EPS = 1e-9;

/**
 * Factors for rows and columns that bring the coefficients near 1 (geometric mean of the smallest and largest, a few
 * rounds), then every row's largest to 1. Without it, coefficients a million times apart cost the pivots their precision.
 */
function scaling(rows, n) {
  const row = new Float64Array(rows.length).fill(1);
  const col = new Float64Array(n).fill(1);
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);
  const ofRow = (i, f) => {
    let a = Infinity;
    let b = 0;
    for (const [j, v] of rows[i].coef) { const x = Math.abs(v) * col[j]; if (x > 0) { a = Math.min(a, x); b = Math.max(b, x); } }
    row[i] = b > 0 ? f(a, b) : 1;
  };
  for (let pass = 0; pass < 4; pass++) {
    lo.fill(Infinity);
    hi.fill(0);
    for (let i = 0; i < rows.length; i++) {
      ofRow(i, (a, b) => 1 / Math.sqrt(a * b));
      for (const [j, v] of rows[i].coef) { const x = Math.abs(v) * row[i]; if (x > 0) { lo[j] = Math.min(lo[j], x); hi[j] = Math.max(hi[j], x); } }
    }
    for (let j = 0; j < n; j++) if (hi[j] > 0) col[j] = 1 / Math.sqrt(lo[j] * hi[j]);
  }
  for (let i = 0; i < rows.length; i++) ofRow(i, (a, b) => 1 / b);
  return { row, col };
}

export function solveMin(costs, rows, { maxIterations = 20000 } = {}) {
  const n = costs.length;
  const m = rows.length;
  const w = n + m + 1; // structural, slack, rhs
  const t = [];
  const scale = scaling(rows, n);
  const basis = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const row = new Float64Array(w);
    // -A·x + s = -b, scaled
    const k = scale.row[i];
    for (const [j, v] of rows[i].coef) row[j] -= v * k * scale.col[j];
    row[n + i] = 1;
    row[w - 1] = -rows[i].rhs * k;
    t.push(row);
    basis[i] = n + i;
  }
  const d = new Float64Array(w); // reduced costs; d[w - 1] = -objective
  for (let j = 0; j < n; j++) d[j] = costs[j] * scale.col[j];

  for (let it = 0; it < maxIterations; it++) {
    let r = -1;
    let worst = -1e-7;
    for (let i = 0; i < m; i++) if (t[i][w - 1] < worst) { worst = t[i][w - 1]; r = i; }
    if (r < 0) {
      const x = new Float64Array(n);
      for (let i = 0; i < m; i++) if (basis[i] < n) x[basis[i]] = Math.max(0, t[i][w - 1]) * scale.col[basis[i]];
      let value = 0;
      for (let j = 0; j < n; j++) value += costs[j] * x[j];
      return { status: 'optimal', x, value, iterations: it };
    }
    const pr = t[r];
    let c = -1;
    let best = Infinity;
    for (let j = 0; j < w - 1; j++) {
      if (pr[j] >= -EPS) continue;
      const q = d[j] / -pr[j];
      if (q < best - 1e-12 || (q < best + 1e-12 && c >= 0 && pr[j] < pr[c])) { best = q; c = j; }
    }
    if (c < 0) return { status: 'infeasible', x: null, value: Infinity, iterations: it };
    const inv = 1 / pr[c];
    const nz = [];
    for (let j = 0; j < w; j++) {
      if (pr[j] !== 0) {
        pr[j] *= inv;
        if (Math.abs(pr[j]) < 1e-13) pr[j] = 0;
        else nz.push(j);
      }
    }
    for (let i = 0; i < m; i++) {
      const f = i === r ? 0 : t[i][c];
      if (f === 0) continue;
      const row = t[i];
      for (const j of nz) row[j] -= f * pr[j];
      row[c] = 0;
    }
    const f = d[c];
    if (f !== 0) {
      for (const j of nz) d[j] -= f * pr[j];
      d[c] = 0;
      for (let j = 0; j < w - 1; j++) if (d[j] < 0) d[j] = 0; // rounding only: dual feasibility holds
    }
    basis[r] = c;
  }
  return { status: 'limit', x: null, value: NaN, iterations: maxIterations };
}
