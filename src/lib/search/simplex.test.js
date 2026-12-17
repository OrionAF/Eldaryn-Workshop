import { describe, expect, it } from 'vitest';
import { solveMin } from './simplex.js';

const dense = (a, b) => ({ coef: a.map((v, j) => [j, v]).filter(([, v]) => v), rhs: b });

describe('solveMin', () => {
  it('solves the textbook diet problem', () => {
    // min 2x + 3y, x + y >= 4, x + 3y >= 6
    const r = solveMin([2, 3], [dense([1, 1], 4), dense([1, 3], 6)]);
    expect(r.status).toBe('optimal');
    expect(r.x[0]).toBeCloseTo(3);
    expect(r.x[1]).toBeCloseTo(1);
  });

  it('handles equalities written as two rows', () => {
    const r = solveMin([1, 2], [dense([1, 1], 5), dense([-1, -1], -5), dense([-1, 0], -2)]);
    expect([...r.x].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([2, 3]);
  });

  it('says so when nothing fits', () => {
    expect(solveMin([1], [dense([1], 5), dense([-1], -2)]).status).not.toBe('optimal');
  });

  it('matches a brute-force search over vertices on small random problems', () => {
    let seed = 3;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let t = 0; t < 40; t++) {
      const c = [1 + rnd() * 5, 1 + rnd() * 5];
      const rows = Array.from({ length: 4 }, () => [rnd() * 4, rnd() * 4, 1 + rnd() * 9]);
      const r = solveMin(c, rows.map(([a, b, d]) => dense([a, b], d)));
      const lines = [...rows, [1, 0, 0], [0, 1, 0]];
      let best = Infinity;
      for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
        const [a, b, d] = lines[i];
        const [e, f, g] = lines[j];
        const det = a * f - b * e;
        if (Math.abs(det) < 1e-9) continue;
        const x = (d * f - b * g) / det;
        const y = (a * g - d * e) / det;
        if (x < -1e-7 || y < -1e-7 || rows.some(([p, q, s]) => p * x + q * y < s - 1e-7)) continue;
        best = Math.min(best, c[0] * x + c[1] * y);
      }
      expect(c[0] * r.x[0] + c[1] * r.x[1]).toBeCloseTo(best, 5);
    }
  });
});

it('keeps its precision when coefficients are millions apart', () => {
  // the diet problem below in units a million times larger for x and smaller for the second row
  const r = solveMin([2e6, 3], [{ coef: [[0, 1e6], [1, 1]], rhs: 4 }, { coef: [[0, 1], [1, 3e-6]], rhs: 6e-6 }]);
  expect(r.status).toBe('optimal');
  expect(r.x[0] * 1e6).toBeCloseTo(3, 6);
  expect(r.x[1]).toBeCloseTo(1, 6);
});
