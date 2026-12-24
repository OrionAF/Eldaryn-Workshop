import { describe, it, expect } from 'vitest';
import { dropSignature, duelSignature, fortressDuelSignature, floorScanSignature, restoredJobSignature } from './jobSignatures.js';
import { cloneAsOpponent } from '../features/duel.js';
import { fixtureCharacter } from '../build/fixtures.js';
import { normaliseCharacter } from '../model/index.js';

const char = (over = {}) => ({ id: 'c1', equipment: { weapon: 1 }, presets: [{ id: 'p1' }], drop: null, dropCheck: null, ...over });
const find = (c) => (id) => (c && c.id === id ? c : null);

describe('restoredJobSignature', () => {
  const mk = (c, tool = 'drop', extra = {}) => ({ tool, request: {}, signature: dropSignature(c), ...extra });

  it('matches the live signature while nothing changed, differs once the character changed', () => {
    const c = char();
    const job = mk(c);
    expect(restoredJobSignature(job, find(c))).toBe(job.signature);
    expect(restoredJobSignature(job, find(char({ equipment: { weapon: 2 } })))).not.toBe(job.signature);
  });

  it('is null (stale) when the character is gone', () => {
    expect(restoredJobSignature(mk(char()), find(null))).toBeNull();
  });

  it('a bag job recomputes with its saved entry keys', () => {
    const c = char();
    const job = { tool: 'drop-bag', request: {}, meta: { extra: '3|a,b' }, signature: dropSignature(c, '3|a,b') };
    expect(restoredJobSignature(job, find(c))).toBe(job.signature);
  });

  it('an optimiser or oblivion job whose preset is gone is null', () => {
    const c = char({ presets: [] });
    expect(restoredJobSignature({ tool: 'optimiser', request: { meta: { presetId: 'p1' } }, signature: dropSignature(char()) }, find(c))).toBeNull();
    expect(floorScanSignature(c, { presetId: 'p1' })).toBeNull();
  });

  it('an unknown tool keeps its saved signature', () => {
    const job = mk(char(), 'mystery');
    expect(restoredJobSignature(job, find(char()))).toBe(job.signature);
  });
});

describe('dropSignature', () => {
  it('moves with everything a verdict reads: build choices and opponents, not only gear and presets', () => {
    const c = normaliseCharacter(fixtureCharacter('WARRIOR'));
    const edit = (fn) => { const n = JSON.parse(JSON.stringify(c)); fn(n); return n; };
    const sig = dropSignature(c);
    expect(dropSignature(edit(() => {}))).toBe(sig);
    expect(dropSignature(edit((n) => { n.relics = { ...n.relics, edited: 1 }; }))).not.toBe(sig);
    expect(dropSignature(edit((n) => { n.opponents = [{ id: 'o' }]; }))).not.toBe(sig);
    expect(dropSignature(edit((n) => { n.drop = { slot: 'HEAD' }; }))).not.toBe(sig);
    expect(dropSignature(edit((n) => { n.dropCheck = { profiles: [] }; }))).not.toBe(sig);
  });
});

describe('fortressDuelSignature', () => {
  const c = normaliseCharacter(fixtureCharacter('WARRIOR'));
  const find1 = (id) => (id === c.id ? c : null);

  it('covers the preset, the fortress and N; stars, the shield and kills are not part of a run', () => {
    const sig = fortressDuelSignature(c, 'p1', 'TOP', 3000);
    expect(sig).toBeTruthy();
    expect(fortressDuelSignature(c, 'p1', 'CORE', 3000)).not.toBe(sig);
    expect(fortressDuelSignature(c, 'p1', 'TOP', 12000)).not.toBe(sig);
    expect(fortressDuelSignature(c, 'gone', 'TOP', 3000)).toBeNull();
    expect(fortressDuelSignature(null, 'p1', 'TOP', 3000)).toBeNull();
  });

  it('a restored boss job recomputes from its boss, not from an opponent', () => {
    const sig = fortressDuelSignature(c, 'p1', 'BOTTOM', 3000);
    const meta = { presetId: 'p1', n: 3000, seat: 'attacker', boss: { kind: 'fortressBoss', group: 'BOTTOM', stars: 4, aliveDefenders: 3, server: null, kills: 2 } };
    expect(restoredJobSignature({ tool: 'duel', request: { meta }, signature: sig }, find1)).toBe(sig);
  });
});

describe('duelSignature', () => {
  const raw = fixtureCharacter('WARRIOR');
  const c = normaliseCharacter({ ...raw, opponents: [{ ...cloneAsOpponent(raw, 'p1', 'WARRIOR_TANK', 'Tanky'), id: 'opp-a' }] });
  const inRealm = (activeRealm, edit = () => {}) => {
    const next = JSON.parse(JSON.stringify(c));
    next.oblivion.activeRealm = activeRealm;
    edit(next);
    return next;
  };
  const sig = (ch, realm) => duelSignature(ch, 'p1', 'opp-a', 'both', 200, realm);

  it('follows the gear of the realm the run used, not the realm the character is in', () => {
    expect(sig(c, 'oblivion')).not.toBe(sig(c, 'base'));
    expect(sig(inRealm('oblivion'), 'base')).toBe(sig(c, 'base'));
    const noRift = inRealm('base', (n) => { n.equipment.oblivion.items = {}; });
    expect(sig(noRift, 'base')).toBe(sig(c, 'base'));
    expect(sig(noRift, 'oblivion')).not.toBe(sig(c, 'oblivion'));
  });

  it('a restored job recomputes in its own realm; one saved without a realm fought with base gear', () => {
    const meta = { presetId: 'p1', opponentId: 'opp-a', seat: 'both', n: 200 };
    const here = inRealm('oblivion');
    const restored = (m) => restoredJobSignature({ tool: 'duel', request: { meta: m }, signature: sig(c, m.realm) }, find(here));
    expect(restored({ ...meta, realm: 'oblivion' })).toBe(sig(c, 'oblivion'));
    expect(restored(meta)).toBe(sig(c, 'base'));
  });
});
