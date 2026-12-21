// Ogila — Orc Path of the Zealot Barbarian 12, converted to the 2024 rules
// from her D&D Beyond export (Barbarian 12, built on 2014 rules: Custom
// Lineage, Tasha's Primal Knowledge, Xanathar's Zealot, 2014 feats). The PDF
// is the source for who she is (level, base scores, gear, currency, details);
// every rule is the 2024 / SRD 5.2 version.
//
// Abilities: base STR 16 / DEX 16 / CON 14 / INT 12 / WIS 13 / CHA 13.
// Wildspacer (2024 shape) +2 STR / +1 DEX, Great Weapon Master +1 STR,
// Polearm Master +1 STR, Sentinel +1 DEX → STR 20, DEX 18. Tough is the
// background's origin feat, recorded as background.choices.originFeat, so it
// is not listed in `feats`.
//
// HP: average per level 12 + 11 × 7 = 89, + CON 2 × 12 = 113, + Tough 24 = 137.
// AC: Unarmored Defense 10 + DEX 4 + CON 2 = 16, + Lunar Dragon Raiment 1
// = 17. The PDF's 19 counts a Shield; owner's decision: she doesn't use it
// (it stays in her pack, unequipped).
// Carried weight: 158 lb. ("GWM Elven Scorn" was a weightless D&D Beyond
// custom row and is dropped; "GWM Maul" weighs 10 lb. and stays as a custom
// slot for the weight.)

import type { CharacterDocument } from '$lib/rules/types';

export const CHARACTER: CharacterDocument = {
  id: 'fixture-orc-zealot',
  name: 'Ogila',
  alignment: 'chaotic-good',
  classes: [
    {
      slug: 'barbarian',
      level: 12,
      subclass: 'path-of-the-zealot',
      hpRolledPerLevel: [12, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7]
    }
  ],
  species: { kind: 'species', slug: 'orc', version: 1 },
  background: {
    kind: 'background',
    slug: 'wildspacer',
    version: 2,
    choices: {
      asis: [
        { ability: 'str', bonus: 2 },
        { ability: 'dex', bonus: 1 }
      ],
      originFeat: 'tough'
    }
  },
  feats: [
    { kind: 'feat', slug: 'great-weapon-master', version: 1, choices: { asi: { ability: 'str' } } },
    { kind: 'feat', slug: 'polearm-master', version: 1, choices: { asi: { ability: 'str' } } },
    { kind: 'feat', slug: 'sentinel', version: 1, choices: { asi: { ability: 'dex' } } }
  ],
  abilityScores: { str: 16, dex: 16, con: 14, int: 12, wis: 13, cha: 13 },
  proficienciesChosen: {
    skills: ['perception', 'intimidation'],
    languages: ['undercommon']
  },
  inventory: [
    { contentKind: 'item', contentSlug: 'bag-of-holding', version: 1, equipped: false, attuned: false },
    { contentKind: 'item', contentSlug: 'lunar-dragon-raiment', version: 1, equipped: true, attuned: true },
    { contentKind: 'item', contentSlug: 'elven-scorn', version: 1, equipped: true, attuned: true },
    // Owner: Ogila doesn't use the shield (two-handed halberd); carried.
    { contentKind: 'item', contentSlug: 'shield', version: 1, equipped: false, attuned: false },
    { contentKind: 'item', contentSlug: 'javelin', version: 1, equipped: true, attuned: false, quantity: 4 },
    { contentKind: 'item', contentSlug: 'spear', version: 1, equipped: false, attuned: false },
    { contentKind: 'item', contentSlug: 'halberd', version: 1, equipped: false, attuned: false },
    { contentKind: 'item', contentSlug: 'maul', version: 1, equipped: false, attuned: false },
    {
      contentKind: 'custom',
      contentSlug: 'gwm-maul',
      name: 'GWM Maul',
      equipped: false,
      attuned: false,
      weight: 10
    },
    { contentKind: 'item', contentSlug: 'pike', version: 1, equipped: false, attuned: false },
    { contentKind: 'item', contentSlug: 'backpack', version: 1, equipped: false, attuned: false },
    {
      contentKind: 'item',
      contentSlug: 'clothes-travelers',
      version: 1,
      equipped: false,
      attuned: false
    },
    { contentKind: 'item', contentSlug: 'grappling-hook', version: 1, equipped: false, attuned: false },
    { contentKind: 'item', contentSlug: 'pouch', version: 1, equipped: false, attuned: false },
    {
      contentKind: 'item',
      contentSlug: 'rope-hemp',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Rope, Hempen (50 feet)'
    },
    { contentKind: 'item', contentSlug: 'bedroll', version: 1, equipped: false, attuned: false },
    { contentKind: 'item', contentSlug: 'mess-kit', version: 1, equipped: false, attuned: false },
    {
      contentKind: 'item',
      contentSlug: 'rations',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 10,
      name: 'Rations (1 day)'
    },
    {
      contentKind: 'item',
      contentSlug: 'rope-hemp',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Rope, Hempen (50 feet)'
    },
    { contentKind: 'item', contentSlug: 'tinderbox', version: 1, equipped: false, attuned: false },
    { contentKind: 'item', contentSlug: 'torch', version: 1, equipped: false, attuned: false, quantity: 8 },
    { contentKind: 'item', contentSlug: 'waterskin', version: 1, equipped: false, attuned: false }
  ],
  spells: { known: [], prepared: [] },
  currentHp: 137,
  tempHp: 0,
  hitDiceSpent: {},
  conditions: [],
  modifierToggles: {},
  featureChoices: {
    'primal-knowledge': { skillProficiency: { skill: 'nature' } },
    'divine-fury': { modifierFromChoice: { option: 'radiant' } },
    'weapon-mastery': {
      weaponMasteries: [{ weapon: 'halberd' }, { weapon: 'pike' }, { weapon: 'maul' }, { weapon: 'spear' }]
    }
  },
  activations: {},
  resourcesSpent: {},
  heroicInspiration: false,
  advancement: { mode: 'milestone' },
  currency: { cp: 0, sp: 0, ep: 0, gp: 80, pp: 0 },
  details: {
    gender: 'Female',
    age: '36',
    size: 'Medium',
    height: '6',
    weight: '200',
    skin: 'Green',
    eyes: 'Purple',
    hair: 'Brown',
    personalityTraits: 'I can stare down a hell hound without flinching. \nI have a crude sense of humor.',
    ideals: 'Independence. When people follow orders blindly, they embrace a kind of tyranny. (Chaotic)',
    bonds: 'Those who fight beside me are those worth dying for. \nI fight for those who cannot fight for',
    flaws: 'I have little respect for anyone who is not a proven warrior.'
  }
};
