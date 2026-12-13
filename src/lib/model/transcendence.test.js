import { describe, it, expect } from 'vitest';
import { defaultTranscendence, normaliseTranscendence } from './transcendence.js';

describe('transcendence.ichorEarned', () => {
  const norm = (ichorEarned) => normaliseTranscendence({ class: 'WARRIOR', transcendence: { presets: [], activePresetId: 'default', ichorEarned } }, { class: 'WARRIOR' }).transcendence.ichorEarned;

  it('is unknown by default', () => {
    expect(defaultTranscendence().transcendence.ichorEarned).toBeNull();
    expect(normaliseTranscendence({ class: 'WARRIOR' }, { class: 'WARRIOR' }).transcendence.ichorEarned).toBeNull();
  });

  it('keeps a whole number from 0 and drops anything else', () => {
    expect(norm(150)).toBe(150);
    expect(norm(0)).toBe(0);
    for (const bad of [-1, 1.5, '150', NaN, Infinity, null, undefined, {}]) expect(norm(bad)).toBeNull();
  });
});
