// Dratheous — Goliath Eldritch Knight Fighter 12, mirroring his D&D Beyond
// export (Fighter 12, 2024 rules). Base STR 17: Polearm Master, Shield
// Master and Mage Slayer each add +1 (→ 20). Dueling is the Fighting Style
// pick; Lucky is the level-12 feat. Headband of Intellect sets INT 19.
//
// HP: rolled 10 + 6 × 11 = 76, + CON mod 4 × 12 = 124.
// AC: Plate 18 + Shield 2 = 20 (the Splint is carried, not worn).
// Carried weight with the item rows' weights and the slot overrides: 250 lb.
// Weapon notes: Booming Blade 2d8 / 3d8 thunder riders on Colossus and the
// Javelins; Shillelagh (Magic Initiate) turns Colossus into 1d12+8.

import type { CharacterDocument } from '$lib/rules/types';

export const CHARACTER: CharacterDocument = {
  id: 'fixture-eldritch-knight',
  name: 'Dratheous',
  alignment: 'lawful-neutral',
  classes: [
    {
      slug: 'fighter',
      level: 12,
      subclass: 'eldritch-knight',
      hpRolledPerLevel: [10, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6]
    }
  ],
  species: {
    kind: 'species',
    slug: 'goliath',
    version: 2
  },
  background: {
    kind: 'background',
    slug: 'custom-background',
    version: 1
  },
  feats: [
    {
      kind: 'feat',
      slug: 'polearm-master',
      version: 1,
      choices: {
        asi: {
          ability: 'str'
        }
      }
    },
    {
      kind: 'feat',
      slug: 'shield-master',
      version: 1,
      choices: {
        asi: {
          ability: 'str'
        }
      }
    },
    {
      kind: 'feat',
      slug: 'mage-slayer',
      version: 1,
      choices: {
        asi: {
          ability: 'str'
        }
      }
    },
    {
      kind: 'feat',
      slug: 'magic-initiate',
      version: 1,
      choices: {
        spell: {
          spells: ['shillelagh', 'guidance', 'healing-word'],
          ability: 'wis'
        }
      }
    },
    {
      kind: 'feat',
      slug: 'lucky',
      version: 1,
      gainedAt: 'Fighter 12'
    }
  ],
  abilityScores: {
    str: 17,
    dex: 16,
    con: 18,
    int: 19,
    wis: 12,
    cha: 10
  },
  proficienciesChosen: {
    skills: ['arcana', 'athletics', 'perception', 'stealth'],
    languages: ['elvish'],
    tools: ['carpenters-tools', 'smiths-tools']
  },
  inventory: [
    {
      contentKind: 'item',
      contentSlug: 'headband-of-intellect',
      version: 1,
      equipped: true,
      attuned: true
    },
    {
      contentKind: 'item',
      contentSlug: 'potion-of-climbing',
      version: 1,
      equipped: false,
      attuned: false,
      weight: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'ring-of-spell-storing',
      version: 1,
      equipped: true,
      attuned: true
    },
    {
      contentKind: 'item',
      contentSlug: 'clockwork-amulet',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-blade-ward',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Scroll of Blade Ward - Cantrip'
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-shield',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 0,
      name: 'Scroll of Shield'
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-absorb-elements',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 0,
      name: 'Scroll of Absorb Elements'
    },
    {
      contentKind: 'item',
      contentSlug: 'potion-of-growth',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'potion-of-catspeed',
      version: 1,
      equipped: false,
      attuned: false,
      weight: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'colossus',
      version: 1,
      equipped: true,
      attuned: true,
      charges: 6
    },
    {
      contentKind: 'item',
      contentSlug: 'shield',
      version: 1,
      equipped: true,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'splint',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Splint'
    },
    {
      contentKind: 'item',
      contentSlug: 'plate',
      version: 1,
      equipped: true,
      attuned: false,
      name: 'Plate'
    },
    {
      contentKind: 'item',
      contentSlug: 'javelin',
      version: 1,
      equipped: true,
      attuned: false,
      quantity: 10
    },
    {
      contentKind: 'item',
      contentSlug: 'longbow',
      version: 1,
      equipped: true,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'potion-of-healing',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 2
    },
    {
      contentKind: 'item',
      contentSlug: 'torch',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'backpack',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'smiths-tools',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'carpenters-tools',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'custom',
      contentSlug: 'sack-of-dried-herbs',
      name: 'sack of dried herbs',
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'quarterstaff',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'pike',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'oil-flask',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 2,
      name: 'Oil'
    },
    {
      contentKind: 'item',
      contentSlug: 'rations',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 10,
      name: 'Rations'
    },
    {
      contentKind: 'item',
      contentSlug: 'rope-hemp',
      version: 1,
      equipped: false,
      attuned: false,
      weight: 5,
      name: 'Rope'
    },
    {
      contentKind: 'item',
      contentSlug: 'tinderbox',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'torch',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 10
    },
    {
      contentKind: 'item',
      contentSlug: 'waterskin',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'caltrops',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 20,
      weight: 0.1,
      name: 'Caltrops'
    },
    {
      contentKind: 'item',
      contentSlug: 'crowbar',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'custom',
      contentSlug: 'sack-of-dried-herbs-2',
      name: 'sack of dried herbs',
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'broken-humunculus',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'cauldron-of-plenty',
      version: 1,
      equipped: false,
      attuned: false,
      weight: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'mantle-of-the-bear-lord',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'custom',
      contentSlug: 'evidence-against-naerth-maxildanarr',
      name: 'Evidence against Naerth Maxildanarr: leather-bound ledger, surveillance dossiers, intimidation records, payment records',
      equipped: false,
      attuned: false
    }
  ],
  spells: {
    known: [
      {
        kind: 'spell',
        slug: 'booming-blade',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'mind-sliver',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'lightning-lure',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'shield',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'longstrider',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'expeditious-retreat',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'absorb-elements',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'enlargereduce',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'blindnessdeafness',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'death-armor',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'mirror-image',
        version: 1
      }
    ],
    prepared: [
      'booming-blade',
      'mind-sliver',
      'lightning-lure',
      'shield',
      'longstrider',
      'expeditious-retreat',
      'absorb-elements',
      'enlargereduce',
      'blindnessdeafness',
      'death-armor',
      'mirror-image'
    ]
  },
  currentHp: 124,
  tempHp: 0,
  hitDiceSpent: {},
  conditions: [],
  modifierToggles: {},
  featureChoices: {
    'fighting-style-fighter': {
      feature: {
        feature: 'fighting-style-dueling'
      }
    },
    'giant-ancestry': {
      feature: {
        feature: 'giant-ancestry-hill'
      }
    },
    'weapon-mastery-fighter': {
      weaponMasteries: [
        {
          weapon: 'battleaxe'
        },
        {
          weapon: 'longbow'
        },
        {
          weapon: 'quarterstaff'
        },
        {
          weapon: 'trident'
        },
        {
          weapon: 'pike'
        }
      ]
    }
  },
  heroicInspiration: false,
  // His D&D Beyond export is all PHB-2024 rules on a 2014-shape custom
  // background, so the background alone would read as 2014.
  rulesEdition: '2024',
  advancement: {
    mode: 'milestone'
  },
  currency: {
    cp: 0,
    sp: 0,
    ep: 0,
    gp: 1,
    pp: 0
  },
  details: {
    gender: 'Male',
    age: '176',
    size: 'Medium',
    height: '7\'10"',
    weight: '328',
    faith: 'Hiatea',
    skin: 'Pale',
    eyes: 'Blue',
    hair: 'White',
    personalityTraits: 'Lawful Neutral',
    ideals: 'I shall restore Hartsvale to its rightful ruler',
    bonds: 'Freya Songheart',
    flaws: 'I will do anything my lord commands',
    backstory: 'Dratheous means "Blessed of Draunn" A primordial titan trapped beneath the Greypeak Mountains',
    alliesAndOrganizations: '=== Allies === \n\nFreya Songheart - The orphaned halfling turned squire and confidante.  \n\nThe Dozen Daughters of Dratheous: \n\nJrobina \nCraigette \n Mattithica \n Chrisallinna \nChris \nMattithica \n7. Sajeeya (Sa-Gee-uh) \n8.  \n9.  \n10.   \n11.  \n12.',
    additionalNotes: 'Have you ever woken up from a dream...one where you\'re one thing, and now that you\'re awake it takes you a moment to realize that\'s not who you really are? For me that dream lasted a century and a half. \n\nI don\'t trust the druid. What kind of elven druid never frolics?! She doesn\'t flounce, she doesn\'t pirouette, caper, prance or cavort. It\'s damn suspicious.  \n\nScribe Spell Scroll  \n\nspell scroll materials 75gp \n\nScroll of Shield 0/8 \n\nScroll of Absorb elements 8/8 \n\nMake a scroll of Divine Favor \n\n- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -  \n\nNotes: \n\nAfter the first attack you give the enemy disadvantage on saves. replace the next attack with Mind Sliver to reduce their save by 1d4'
  }
};
