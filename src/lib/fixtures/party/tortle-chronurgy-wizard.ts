// Ray'Quasar — Tortle Chronurgy Magic Wizard 11, mirroring his D&D Beyond
// export (and the document his live sheet carries). Tortle is the Monsters
// of the Multiverse version: no ability score increase (abilityScores are
// the sheet values), natural armor 17, claws, shell defense and one nature
// skill (Survival). Amulet of Health sets CON 19; Skill Expert adds +1 INT
// (19 → 20) and Arcana expertise.
//
// HP: rolled 6 + 10 × 4 = 46, + CON mod 4 × 11 = 90.
// Carried weight with the item rows' weights and the slot overrides: 151 lb.

import type { CharacterDocument } from '$lib/rules/types';

export const CHARACTER: CharacterDocument = {
  id: 'fixture-chronurgy',
  name: "Ray'Quasar",
  alignment: 'neutral-good',
  classes: [
    {
      slug: 'wizard',
      level: 11,
      subclass: 'chronurgy-magic',
      hpRolledPerLevel: [6, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4]
    }
  ],
  species: {
    kind: 'species',
    slug: 'tortle',
    version: 1,
    choices: {
      skillProficiency: {
        skill: 'survival'
      }
    }
  },
  background: {
    kind: 'background',
    slug: 'custom-background',
    version: 1
  },
  feats: [
    {
      kind: 'feat',
      slug: 'skill-expert',
      version: 1,
      choices: {
        asi: {
          ability: 'int'
        },
        skillProficiency: {
          skill: 'acrobatics'
        },
        expertise: {
          skill: 'arcana'
        }
      }
    },
    {
      kind: 'feat',
      slug: 'metamagic-adept',
      version: 1,
      choices: {
        feature: {
          features: ['extended-spell', 'twinned-spell']
        }
      }
    }
  ],
  abilityScores: {
    str: 6,
    dex: 12,
    con: 19,
    int: 19,
    wis: 10,
    cha: 9
  },
  proficienciesChosen: {
    skills: ['arcana', 'history', 'investigation', 'religion', 'stealth'],
    languages: ['draconic', 'dwarvish', 'elvish']
  },
  inventory: [
    {
      contentKind: 'item',
      contentSlug: 'amulet-of-health',
      version: 1,
      equipped: true,
      attuned: true,
      weight: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'pole-of-collapsing',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'potion-of-healing',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'driftglobe',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'liquid-arcana',
      version: 1,
      equipped: false,
      attuned: false,
      weight: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'dramus-wand-of-noises',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'paradox-engine',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'mizzium-apparatus',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'spellbook-loot',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Spellbook [loot]',
      weight: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-knock',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'spell scroll of knock'
    },
    {
      contentKind: 'custom',
      contentSlug: 'scrolls',
      name: 'scrolls',
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-wall-of-light',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Scroll of wall of light'
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-chain-lightning',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Scroll of chain lightning [copying to spellbook]'
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-major-illusion',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Scroll of major illusion'
    },
    {
      contentKind: 'item',
      contentSlug: 'dagger',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'quarterstaff',
      version: 1,
      equipped: true,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'light-crossbow',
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
      contentSlug: 'spellbook',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'arcane-focus',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'component-pouch',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'bedroll',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'mess-kit',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'rations',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 10
    },
    {
      contentKind: 'item',
      contentSlug: 'rope-hemp',
      version: 1,
      equipped: false,
      attuned: false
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
      contentSlug: 'bedroll',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'mess-kit',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'rations',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 10
    },
    {
      contentKind: 'item',
      contentSlug: 'rope-hemp',
      version: 1,
      equipped: false,
      attuned: false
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
      contentSlug: 'chardalyn-shard',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 3
    },
    {
      contentKind: 'item',
      contentSlug: 'book',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'ink',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'ink-pen',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'parchment',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 10
    },
    {
      contentKind: 'item',
      contentSlug: 'potion-of-healing',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'little-bag-of-sand',
      version: 1,
      equipped: false,
      attuned: false,
      weight: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'small-knife',
      version: 1,
      equipped: false,
      attuned: false,
      weight: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'mizzium-apparatus',
      version: 1,
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'spellbook-loot',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Spellbook [loot]',
      weight: 0
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-knock',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'spell scroll of knock'
    },
    {
      contentKind: 'item',
      contentSlug: 'chardalyn-shard',
      version: 1,
      equipped: false,
      attuned: false,
      quantity: 3
    },
    {
      contentKind: 'custom',
      contentSlug: 'scrolls',
      name: 'scrolls',
      equipped: false,
      attuned: false
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-wall-of-light',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Scroll of wall of light'
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-chain-lightning',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Scroll of chain lightning [copying to spellbook]'
    },
    {
      contentKind: 'item',
      contentSlug: 'scroll-of-major-illusion',
      version: 1,
      equipped: false,
      attuned: false,
      name: 'Scroll of major illusion'
    }
  ],
  spells: {
    known: [
      {
        kind: 'spell',
        slug: 'mind-sliver',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'fire-bolt',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'light',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'mage-hand',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'create-bonfire',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'tensers-floating-disk',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'enlarge-reduce',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'hold-person',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'mind-spike',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'shadow-blade',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'web',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'mirror-image',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'dragons-breath',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'misty-step',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'maximilians-earthen-grasp',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'aganazzars-scorcher',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'scorching-ray',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'fireball',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'slow',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'spirit-shroud',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'pulse-wave',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'blink',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'phantom-steed',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'fly',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'greater-invisibility',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'polymorph',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'dimension-door',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'mordenkainens-private-sanctum',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'bigbys-hand',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'telekinesis',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'temporal-shunt',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'synaptic-static',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'scatter',
        version: 1
      },
      {
        kind: 'spell',
        slug: 'disintegrate',
        version: 1
      }
    ],
    prepared: [
      'mind-sliver',
      'fire-bolt',
      'light',
      'mage-hand',
      'create-bonfire',
      'tensers-floating-disk',
      'enlarge-reduce',
      'hold-person',
      'mind-spike',
      'shadow-blade',
      'web',
      'mirror-image',
      'dragons-breath',
      'misty-step',
      'maximilians-earthen-grasp',
      'aganazzars-scorcher',
      'scorching-ray',
      'fireball',
      'slow',
      'spirit-shroud',
      'pulse-wave',
      'blink',
      'phantom-steed',
      'fly',
      'greater-invisibility',
      'polymorph',
      'dimension-door',
      'mordenkainens-private-sanctum',
      'bigbys-hand',
      'telekinesis',
      'temporal-shunt',
      'synaptic-static',
      'scatter',
      'disintegrate'
    ]
  },
  currentHp: 90,
  tempHp: 0,
  hitDiceSpent: {},
  conditions: [],
  modifierToggles: {},
  featureChoices: {
    scholar: {
      expertise: {
        skill: 'arcana'
      }
    }
  },
  activations: {},
  resourcesSpent: {},
  actionUsedThisRound: false,
  bonusActionUsedThisRound: false,
  reactionUsedThisRound: false,
  movementUsedThisRound: 0,
  concentrating: null,
  advancement: {
    mode: 'milestone'
  },
  heroicInspiration: false,
  currency: {
    cp: 0,
    sp: 7,
    ep: 0,
    gp: 198,
    pp: 14
  },
  details: {
    size: 'Medium',
    alliesAndOrganizations:
      '=== Organizations ===\nCandlekeep and its protectors of secrets.\nThe Shields of Bryn Shander',
    personalityTraits:
      'Solves problems compulsively\nObsessed with study even before the loss - tinkering and experimentation toward understanding and reversing the problem\nProud',
    ideals:
      "Anything can be done or undone if you understand it well enough. Underneath, he suspects that isn't",
    bonds: 'A lost love, whose name is lost to magic, and person lost to our experiment',
    flaws:
      "He will do anything to further understanding or fix his old mistake. He doesn't see this as betraying his",
    backstory:
      "I grew up in the stacks of Candlekeep, where my mentor Cidolfus Orlandu taught me to read time and gravity as one subject. He left to hunt a stolen tome and never came back. I stayed with my work, and with a brilliant peer I loved, though I can't tell you her name now. An experiment on black holes and time went wrong and she was pulled out of the world. I blame myself, and I studied chronurgy to look backward and undo it, even as time magic erased parts of that day. Lately another version of me has appeared, older and scarred, from a place where that day broke the other way. He studies graviturgy, fights more admirably viscerally, and noticed things about Cid that I never did."
  }
};
