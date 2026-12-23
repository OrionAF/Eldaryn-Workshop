// JSDoc typedefs: the contract between the parallel engine slices (rebuild-plan §2.3, §3).
// No runtime code. Units follow Game/stats.md §1.3: Attack Speed, Crit Damage and Minion Attack
// Speed are multipliers (1.0 = 100%); every other stat is percent points.

/** @typedef {'WARRIOR'|'SENTINEL'|'MYSTIC'|'NECROMANCER'} PlayerClass */

/**
 * SecondaryStatType enum names (stats.md §1.2, L665656-665713).
 * @typedef {'ATTACK_SPEED'|'DOUBLE_HIT'|'CRIT_CHANCE'|'CRIT_DAMAGE'|'HP_REGEN'|'LIFESTEAL'|'HEALTH_PERCENT'|'ATTACK_PERCENT'|'DAMAGE_REDUCTION'|'BLOCK_CHANCE'|'MISS_CHANCE'|'BLIND_CHANCE'|'PARALYZE_CHANCE'|'PENETRATION'|'PVP_ATTACK'|'PVP_DEFENSE'|'SPELL_DAMAGE'|'SPELL_RESIST'|'SPELL_CRIT_CHANCE'|'SPELL_VAMP'|'DISRUPTION_CHANCE'|'FEAR_CHANCE'|'MINION_ATTACK'|'MINION_HEALTH'|'MINION_CRIT_CHANCE'|'MINION_LIFESTEAL'|'SOUL_LINK'|'MINION_ATTACK_SPEED'|'MINION_PENETRATION'|'OBLIVION_POWER'} SecondaryStatType
 */

/**
 * @typedef {Object} SecondaryStat
 * @property {SecondaryStatType} type
 * @property {number} value
 */

/**
 * Equipment item (a1). Gear: 9 base slots (Oblivion: 12).
 * @typedef {Object} Item
 * @property {string} [rarity]
 * @property {number|null} [itemLevel]
 * @property {number|null} [quality]
 * @property {{attack: number, hp: number}} primaryStats
 * @property {SecondaryStat[]} secondaryStats
 * @property {{type: 'FLAME'|'EARTHEN'|'DARK', value: number}|null} [conduit]
 * @property {{effect: string, rarity: string}} [godstone]  the Godstone of the Weapon or Offhand slot it is worn in (Game/forge.md §6)
 * @property {ForgePieces} [upgrades]  the gem, seal and kits that work on it (engine/sources/forge.js)
 */

/**
 * Gem, seal and enhancement kits of one item or slot (model/forge.js); keys are absent when empty.
 * @typedef {Object} ForgePieces
 * @property {{rarity: string, stats: string[]}} [gem]
 * @property {{rarity: string, stat: string}} [seal]
 * @property {{p0?: string, p1?: string, p2?: string}} [kits]  kit rarity per secondary
 */

/**
 * Enchant stone. `stats[].value` is the rolled value before amplify.
 * @typedef {Object} Stone
 * @property {string} id
 * @property {string} type
 * @property {number|string} quality
 * @property {number} amplifyLevel  0..10
 * @property {number|null} oblivionLevel  1..7, or null
 * @property {SecondaryStat[]} stats
 * @property {boolean} [activated]  absent counts as active; any falsy value is skipped (Game/stones.md §1)
 */

/**
 * a0, the base stats (`player.baseStats`).
 * @typedef {Object} BaseStats
 * @property {number} attack
 * @property {number} hp
 * @property {number} attackSpeed  multiplier
 * @property {number} critChance
 * @property {number} critDamage   multiplier
 */

/**
 * a2 talents and a9 transcendence: the `...Flat` / `...Percent` set (L1216223-1216387).
 * Every `...Flat` holds percent points except attackSpeedFlat / minionAttackSpeedFlat
 * (multiplier delta); critDamageFlat is divided by 100 when added.
 * @typedef {Object} TalentBonuses
 * @property {number} attackPercent
 * @property {number} hpPercent
 * @property {number} attackSpeedFlat
 * @property {number} critChanceFlat
 * @property {number} critDamageFlat
 * @property {number} hpRegenFlat
 * @property {number} lifestealFlat
 * @property {number} damageReductionFlat
 * @property {number} blockChanceFlat
 * @property {number} missChanceFlat
 * @property {number} blindChanceFlat
 * @property {number} paralyzeChanceFlat
 * @property {number} penetrationFlat
 * @property {number} spellDamageFlat
 * @property {number} spellResistFlat
 * @property {number} spellCritChanceFlat
 * @property {number} spellVampFlat
 * @property {number} disruptionChanceFlat
 * @property {number} fearChanceFlat
 * @property {number} soulLinkFlat
 * @property {number} minionAttackPercent
 * @property {number} minionHealthPercent
 * @property {number} minionCritChanceFlat
 * @property {number} minionLifestealFlat
 * @property {number} minionAttackSpeedFlat
 * @property {number} dominionFlat
 */
/** @typedef {TalentBonuses} TranscendenceBonuses  (a9, same field set incl. dominionFlat) */

/**
 * a3 pet bonuses (L1221760). Aggregated additively as stored.
 * @typedef {Object} PetBonuses
 * @property {number} flatAttack
 * @property {number} flatHp
 * @property {number} attackSpeed
 * @property {number} doubleHit
 * @property {number} critChance
 * @property {number} critDamage
 * @property {number} hpRegen
 * @property {number} lifesteal
 * @property {number} healthPercent
 * @property {number} attackPercent
 * @property {number} damageReduction
 * @property {number} blockChance
 * @property {number} missChance
 * @property {number} blindChance
 * @property {number} paralyzeChance
 * @property {number} penetration
 * @property {number} spellDamage
 * @property {number} spellResist
 * @property {number} spellCritChance
 * @property {number} spellVamp
 * @property {number} disruptionChance
 * @property {number} fearChance
 * @property {number} minionAttack
 * @property {number} minionHealth
 * @property {number} minionCritChance
 * @property {number} minionLifesteal
 * @property {number} soulLink
 * @property {number} minionAttackSpeed
 * @property {number} minionPenetration  since 3.0.2
 */

/**
 * a5 stone bonuses (L1216578-1216670): the pet set plus PVP ratings and Oblivion Power.
 * @typedef {PetBonuses & {pvpAttack: number, pvpDefense: number, oblivionPower: number}} StoneBonuses
 */

/**
 * a4 sigil bonuses (L1216476-1216501).
 * @typedef {Object} SigilBonuses
 * @property {number} flatAttack
 * @property {number} flatHp
 * @property {number} attackPercent
 * @property {number} hpPercent
 * @property {number} attackSpeed
 * @property {number} missChance
 * @property {number} hpRegen
 * @property {number} spellDamage
 */

/**
 * a6 awakening bonuses (L1216503-1216574): `...Flat` set, no minion or dominion fields.
 * Spell fields are nullable in the client and count as 0.
 * @typedef {Object} AwakeningBonuses
 * @property {number} attackPercent
 * @property {number} hpPercent
 * @property {number} attackSpeedFlat
 * @property {number} critChanceFlat
 * @property {number} critDamageFlat
 * @property {number} hpRegenFlat
 * @property {number} lifestealFlat
 * @property {number} damageReductionFlat
 * @property {number} blockChanceFlat
 * @property {number} missChanceFlat
 * @property {number} blindChanceFlat
 * @property {number} paralyzeChanceFlat
 * @property {number} penetrationFlat
 * @property {number|null} spellDamageFlat
 * @property {number|null} spellResistFlat
 * @property {number|null} spellCritChanceFlat
 * @property {number|null} spellVampFlat
 * @property {number|null} minionHealthPercent  since 2.7.4 (Radiant Necromancer)
 * @property {number|null} soulLinkFlat  since 2.7.4 (Radiant Necromancer)
 * @property {number|null} minionPenetrationFlat  since 3.0.2 (Shadow Necromancer)
 */

/** @typedef {StoneBonuses} UnusedBonuses  (a7: never populated by the client; pass undefined) */

/**
 * a8 fortress bonuses (L1216756-1216799).
 * @typedef {Object} FortressBonuses
 * @property {number} attackPercent
 * @property {number} hpPercent
 * @property {number} attackSpeed
 * @property {number} damageReduction
 * @property {number} critChance
 * @property {number} critDamage
 * @property {number} hpRegen
 * @property {number} lifesteal
 * @property {number} blockChance
 * @property {number} missChance
 * @property {number} blindChance
 * @property {number} penetration
 * @property {number} pvpAttack
 * @property {number} pvpDefense
 */

/**
 * a10 mount bonuses (L1216801-1216883): no flat Attack/HP, no PVP. Both hpPercent and
 * healthPercent feed the HP% bucket.
 * @typedef {Object} MountBonuses
 * @property {{property: string, rarity: string}} [mythicGlyph]  the socketed mythic glyph's property
 * @property {number} attackPercent
 * @property {number} hpPercent
 * @property {number} healthPercent
 * @property {number} attackSpeed
 * @property {number} critChance
 * @property {number} critDamage
 * @property {number} hpRegen
 * @property {number} lifesteal
 * @property {number} damageReduction
 * @property {number} blockChance
 * @property {number} missChance
 * @property {number} blindChance
 * @property {number} paralyzeChance
 * @property {number} penetration
 * @property {number} doubleHit
 * @property {number} spellDamage
 * @property {number} spellResist
 * @property {number} spellCritChance
 * @property {number} spellVamp
 * @property {number} disruptionChance
 * @property {number} fearChance
 * @property {number} minionAttack
 * @property {number} minionHealth
 * @property {number} minionCritChance
 * @property {number} minionLifesteal
 * @property {number} minionAttackSpeed
 * @property {number} minionPenetration  since 3.0.2
 * @property {number} soulLink
 */

/**
 * Output of calculateTotalStats (stats.md §3.4); keys are the `computedKey` names in stats.json.
 * Attack/HP are floored; Attack Speed / Crit Damage totals are multipliers to 2 dp.
 * `raw*` is present only when the raw value exceeds the soft cap.
 * @typedef {Object} ComputedStats
 * @property {import('./core/godstones.js').GodstoneProc[]} [godstoneStrike]  fight effects, absent when there are none
 * @property {import('./core/godstones.js').GodstoneProc[]} [godstoneGuard]
 * @property {import('./core/godstones.js').GodstoneProc[]} [godstoneSpell]
 * @property {import('./core/mythicGlyph.js').MythicProc} [mythicGlyph]
 * @property {number} [stanceDazeChance]
 * @property {number} [stanceDazeDurationMs]
 * @property {number} [stanceDazePenFactor]
 * @property {number} [stanceShieldBashChance]
 * @property {number} [stanceShieldBashStunMs]
 * @property {number} totalAttack
 * @property {number} totalHp
 * @property {number} totalAttackSpeed
 * @property {number} totalDoubleHit
 * @property {number} totalCritChance
 * @property {number} totalCritDamage
 * @property {number} totalHpRegen
 * @property {number} totalLifesteal
 * @property {number} totalHealthPercent
 * @property {number} totalAttackPercent
 * @property {number} totalDamageReduction
 * @property {number} totalBlockChance
 * @property {number} totalMissChance
 * @property {number} totalBlindChance
 * @property {number} totalParalyzeChance
 * @property {number} totalPenetration
 * @property {number} totalPvpAttack
 * @property {number} totalPvpDefense
 * @property {number} totalSpellDamage
 * @property {number} totalSpellResist
 * @property {number} totalSpellCritChance
 * @property {number} totalSpellVamp
 * @property {number} totalDisruptionChance
 * @property {string} [disruptionEffect]
 * @property {number} totalMinionAttack
 * @property {number} totalMinionHealth
 * @property {number} totalMinionCritChance
 * @property {number} totalMinionLifesteal
 * @property {number} totalSoulLink
 * @property {number} totalMinionAttackSpeed
 * @property {number} totalMinionPenetration  since 3.0.2
 * @property {number} totalDominion
 * @property {number} totalOblivionPower
 * @property {number} totalFlameConduit
 * @property {number} totalEarthenConduit
 * @property {number} totalDarkConduit
 * @property {number} [rawAttackSpeed]
 * @property {number} [rawDoubleHit]
 * @property {number} [rawCritChance]
 * @property {number} [rawCritDamage]
 * @property {number} [rawHpRegen]
 * @property {number} [rawLifesteal]
 * @property {number} [rawDamageReduction]
 * @property {number} [rawBlockChance]
 * @property {number} [rawMissChance]
 * @property {number} [rawBlindChance]
 * @property {number} [rawParalyzeChance]
 * @property {number} [rawPenetration]
 * @property {number} [rawSpellResist]
 * @property {number} [rawSpellCritChance]
 * @property {number} [rawSpellVamp]
 * @property {number} [rawDisruptionChance]
 * @property {number} [rawMinionHealth]
 * @property {number} [rawMinionCritChance]
 * @property {number} [rawMinionLifesteal]
 * @property {number} [rawSoulLink]
 * @property {number} [rawMinionPenetration]
 */

/**
 * Engine combatant, built by build/fighter.js (rebuild-plan §2.2).
 * @typedef {Object} Fighter
 * @property {ComputedStats} stats  effective sheet (user sheet, else computed + residual)
 * @property {PlayerClass} class
 * @property {string|null} spec  SpecKey, e.g. 'WARRIOR_TANK'
 * @property {Array<{species: string, level: number}>} sigils  equipped, with level
 * @property {{species: string, level: number}|null} [utility]
 * @property {{species: string, level: number}|null} [ancient]
 * @property {Object<string, string>} [conditions]  species -> conditionId
 * @property {Array<{glyphType: string, rarity: string}>} [glyphMods]  major glyphs on the ridden mount
 *   whose sigil is equipped (inert ones are left out); input of engine/core/glyphMods.js
 * @property {number} [altarTier]  sigil altar tier (character.sigils.altarTier)
 * @property {number} [level]  character level
 * @property {'BEAR'|'WOLF'|null} [formKind]  the equipped Form sigil's form (Mystic Druid), else null
 * @property {Object|null} [formConfig]  that sigil's `spell` object from sigils.json (the same one
 *   calculateTotalStats received), else null
 * @property {'base'|'oblivion'} [realm]
 * @property {string} [presetId]
 * @property {'sheet'|'computed'} [source]  where `stats` came from (build/stats.js)
 *   (C1a produces every field of Fighter; `conditions` always names every equipped species,
 *   defaulting to ON_COOLDOWN, and is all ON_COOLDOWN below character level 54.)
 */

/**
 * PVE mob/boss description fed to simulatePve.
 * @typedef {Object} MobSpec
 * @property {string} [id]
 * @property {'campaign'|'dungeon'|'raid'|'oblivion'|'worldBoss'} [mode]  content the mob comes from,
 *   stamped by engine/pve/enemies.js
 * @property {number} hp
 * @property {number} attack
 * @property {number} attackSpeed  multiplier
 * @property {number} [critChance]
 * @property {number} [critDamage]
 * @property {number} [damageReduction]
 * @property {number} [blockChance]
 * @property {number} [missChance]
 * @property {number} [penetration]
 * @property {Object<string, number>} [stats]  numeric entity fields to set on the enemy (spellResist, ...)
 * @property {Object} [affinity]  World Boss affinity record: engine/pve/fight.js adds its hit-back
 * @property {number} [fightDurationMs]  default maxMs of simulatePve (World Boss: 60000 / 300000)
 * @property {number} [instability]  Oblivion floor strain, read when simulatePve gets `oblivion: {power}`
 */

/**
 * Produced by engine/pve/fight.js simulatePve. With several mobs: `won` = all defeated, the damage and
 * time are summed, `enemyHpLeft` includes the mobs not reached, `hpLeft` is the player's final HP.
 * @typedef {Object} PveResult
 * @property {boolean} won  every mob died
 * @property {number} timeMs  timestamp the run ended (inter-mob gaps and summon windows included)
 * @property {number} damageDealt  enemy HP lost (swings, spells, DoTs, minion, thorns; no overkill)
 * @property {number} damageTaken  incoming swing damage after DR and shield, plus Oblivion strain damage
 * @property {number} hpLeft  player HP at the end
 * @property {number} enemyHpLeft
 * @property {number} mobsDefeated
 * @property {boolean} timedOut  a cap or the window ended the run with the player alive
 * @property {string} mode  the PVE_MODES key used
 * @property {Array<Object>} [log]  event log, only when options.log is true
 */

/**
 * @typedef {Object} DuelResult
 * @property {'attacker'|'defender'|'draw'} winner
 * @property {number} timeMs
 * @property {number} attackerHpLeft
 * @property {number} defenderHpLeft
 * @property {Array<Object>} [log]  event log, only when options.log is true
 */

export {};
