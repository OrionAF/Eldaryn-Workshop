// build/effectText.js: what a Godstone effect or a mythic glyph property does, as one line of display text.
// Rules: Game/forge.md §6 and Game/mounts-glyphs.md §11; the numbers come from the catalogue.
import { godstoneEffect, mythicGlyphProperty } from '../game/professions.js';

const at = (v, rarity) => (v != null && typeof v === 'object' ? v[rarity] : v);
const secs = (ms) => `${ms / 1000} s`;

const SPELL_TEXT = {
  echo: ({ chance }) => `${chance}% chance for a damaging spell to hit a second time.`,
  rune: ({ chance, v }) => `${chance}% chance on each damage over time, bleed or poison tick of your spells to hit for ${v}% of your Attack.`,
  quicken: ({ chance, v }) => `${chance}% chance for a spell you cast to start its cooldown ${v}% shorter.`,
  barrier: ({ v }) => `Once per fight, a broken shield comes back with ${v}% of your Health.`,
};
const NEEDS = { spells: 'a damage or debuff spell', dot_spells: 'a damage over time, bleed or poison spell', shield: 'a shield spell' };

const KIND_TEXT = {
  strike: ({ e, chance, v }) => (e.opening
    ? `Your first hit in a fight strikes again for ${v}% of your Attack.`
    : `${chance}% chance per hit to strike again for ${v}% of your Attack${e.belowHpPct ? `, while the target is below ${e.belowHpPct}% HP` : ''}.`),
  reflect: ({ chance, v }) => `${chance}% chance when you are hit to reflect ${v}% of your Attack.`,
  mitigate: ({ chance, v }) => `${chance}% chance when you are hit to take ${v}% less damage.`,
  heal: ({ e, v }) => `Once per fight, heals ${v}% of your Health when you drop below ${e.belowHpPct}% HP.`,
  spell: (x) => SPELL_TEXT[x.e.spell]?.(x) ?? '',
};

/** "20% chance per hit to strike again for 5% of your Attack." for `{effect, rarity}`; '' for an unknown one. */
export function godstoneText(g) {
  const e = godstoneEffect(g?.effect);
  if (!e) return '';
  const text = KIND_TEXT[e.kind]?.({ e, v: at(e.value, g.rarity), chance: at(e.chancePct, g.rarity) }) ?? '';
  return NEEDS[e.requires] ? `${text} Needs ${NEEDS[e.requires]}.` : text;
}

const PROPERTY_TEXT = {
  lingering_shock: ({ v }) => `A paralyze, stun, Fear or Silence you apply lasts ${v}% longer (not Blind or Daze).`,
  predators_feast: ({ v }) => `Lifesteal and Spell Vamp heal ${v}% more while the target is paralyzed, stunned, feared or silenced.`,
  festering_mark: ({ v }) => `Damage over time, bleed and poison ticks deal ${v}% more.`,
  defiance: ({ v, p }) => `Below ${p.param}% HP: +${v}% Attack Speed (Warrior, Sentinel, Wildshape) or +${v}% Spell Damage (Arcanum, Necromancer).`,
  twin_fang: ({ v }) => `A Double Hit can crit, with ${v}% of your Crit Chance.`,
  riposte: ({ v }) => `After you block or dodge, ${v}% chance that your next landed hit is a sure crit.`,
  momentum: ({ v, p }) => `Each crit in a row adds +${v}% Crit Damage to the next one, up to ${p.param} times. A hit that does not crit resets it.`,
  spiked_fury: ({ v }) => `Thorns can crit, with ${v}% of your Crit Chance.`,
  shatter: ({ v, p, cap }) => `A broken shield hits the target for ${v}% of the shield, up to ${cap}% of its Health, once every ${secs(p.cooldownMs)}.`,
  crushing_weight: ({ v }) => `Stagger has a ${v}% chance to add 2 stacks instead of 1.`,
  pack_hunt: ({ v }) => `+${v}% Attack while the target is feared.`,
  undying_servant: ({ v, p }) => `A killing blow leaves your minion at 1 HP and unharmable for ${secs(v)}, once every ${secs(p.cooldownMs)}.`,
  death_pact: ({ v, cap }) => `A killed minion hits the target for ${v}% of the minion's Health, up to ${cap}% of the target's.`,
  dread_harvest: ({ v }) => `Spells and damage over time deal ${v}% more to a feared target.`,
};
// A gate binds its own class only: Momentum needs the Wildshape spec on a Mystic and nothing on the others.
const GATE_TEXT = {
  MYSTIC_MAGE: ['MYSTIC', 'the Arcanum spec'],
  MYSTIC_DRUID: ['MYSTIC', 'the Wildshape spec'],
  URSINE: ['MYSTIC', 'the bear form'],
  LUPINE: ['MYSTIC', 'the wolf form'],
  NECROMANCER_DEATHLORD: ['NECROMANCER', 'the Deathlord spec'],
  NECROMANCER_DOOMWEAVER: ['NECROMANCER', 'the Doomweaver spec'],
};

/** What a property does at a glyph rarity ('Rare' or 'Epic'), with the spec or form it needs; '' when unknown. */
export function propertyText(property, rarity, cls = null) {
  const p = mythicGlyphProperty(property);
  if (!p) return '';
  const r = String(rarity).toUpperCase();
  const text = PROPERTY_TEXT[p.id]?.({ p, v: p.value[r], cap: p.capPctTargetMaxHp?.[r] }) ?? '';
  const [gateClass, gate] = GATE_TEXT[p.gate] ?? [];
  return gate && (!cls || cls === gateClass) ? `${text} Only in ${gate}${cls || p.classes.length === 1 ? '' : ' as a Mystic'}.` : text;
}
