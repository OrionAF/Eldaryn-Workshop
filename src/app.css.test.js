// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, 'app.css'), 'utf8');
const html = readFileSync(join(here, '..', 'index.html'), 'utf8');
const fontDir = join(here, 'assets', 'fonts');

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const outsideRoot = stripComments(css).replace(/:root(\[data-realm='oblivion'\])?\s*\{[^}]*\}/g, '');

describe('app.css tokens', () => {
  it('has no hex colour outside a :root block', () => {
    expect(outsideRoot.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
  });

  it('defines the three font roles, and numbers take tabular figures', () => {
    expect(css).toMatch(/--font-display:\s*'Grenze'/);
    expect(css).toMatch(/--font-ui:\s*'Geist'/);
    expect(css).toMatch(/--font-data:\s*'Geist'/);
    expect(css).toMatch(/\.num[^{]*\{[^}]*var\(--font-data\)[^}]*tabular-nums/);
  });

  it('defines the micro label and no longer carries the pre-redesign button, rank-control or subheading classes', () => {
    expect(css).toContain('.micro-label');
    for (const c of ['.btn-gold', '.btn-ghost', '.btn-danger', '.rank-controls', '.subheading'])
      expect(css).not.toContain(c);
  });
});

describe('self-hosted fonts', () => {
  const FILES = ['geist-variable.woff2', 'grenze-latin-700-normal.woff2', 'grenze-latin-ext-700-normal.woff2'];
  it('ships exactly the woff2 files it declares, each with font-display swap, plus an OFL text per family', () => {
    expect(existsSync(fontDir)).toBe(true);
    expect(readdirSync(fontDir).filter((f) => f.endsWith('.woff2')).sort()).toEqual(FILES);
    for (const f of FILES) expect(css).toContain(`assets/fonts/${f}`);
    const faces = css.match(/@font-face\s*\{[^}]*assets\/fonts[^}]*\}/g) ?? [];
    expect(faces).toHaveLength(FILES.length);
    for (const face of faces) expect(face).toContain('font-display: swap');
    expect(readdirSync(fontDir).filter((f) => f.startsWith('OFL-')).sort()).toEqual(['OFL-Geist.txt', 'OFL-Grenze.txt']);
  });

  it('declares size-adjust fallbacks', () => {
    expect(stripComments(css).match(/@font-face[^}]*[^-]size-adjust:/g)).toHaveLength(2);
  });

  it('index.html loads no remote fonts', () => {
    expect(html).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });
});

describe('text token contrast', () => {
  const tok = (n) => css.match(new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})`))[1];
  const lum = (hex) => {
    const c = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  it('text-ink/soft/muted reach 4.5:1 on every surface', () => {
    for (const t of ['text-ink', 'text-soft', 'text-muted'])
      for (const s of [0, 1, 2, 3, 4])
        expect(ratio(tok(t), tok(`surface-${s}`)), `${t} on surface-${s}`).toBeGreaterThanOrEqual(4.5);
  });

  it('the lit text and the filled action stay readable under both realms\' light', () => {
    const block = (sel) => css.match(new RegExp(`${sel}\\s*\\{([^}]*)\\}`))[1];
    for (const sel of [':root', ":root\\[data-realm='oblivion'\\]"]) {
      const t = (n) => block(sel).match(new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})`))[1];
      for (const lit of ['accent-200', 'accent-400']) expect(ratio(t(lit), tok('surface-4')), `${lit} ${sel}`).toBeGreaterThanOrEqual(4.5);
      for (const fill of ['accent-300', 'accent-500', 'accent-600']) expect(ratio(t('on-accent'), t(fill)), `on ${fill} ${sel}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('rarity text on raised ground reaches 4.5:1 on the lightest surface', () => {
    for (const r of ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic', 'ancient', 'divine', 'eternal', 'oblivion'])
      expect(ratio(tok(`rarity-${r}-fg-on-raised`), tok('surface-4')), r).toBeGreaterThanOrEqual(4.5);
  });
});
