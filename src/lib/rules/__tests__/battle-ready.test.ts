// Battle Ready (2014 Battle Smith): attack and damage rolls with magic
// weapons may use Intelligence instead of Strength or Dexterity. Two engine
// pieces make it expressible:
//   - `weapon.magic` in the action-modifier predicate context (an item row
//     with a rarity, `magic: true`, or an attunement requirement);
//   - `attack.ability` with mode UPGRADE, which switches only when the new
//     ability's modifier is higher.
// The synthetic feature below is the shape the Battle Ready row should
// carry; mundane weapons and a higher DEX are left alone.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

function weaponActivity(slug: string, ranged: boolean) {
  return [
    {
      id: `${slug}-attack`,
      type: 'attack',
      name: `${slug} Attack`,
      cost: 'action',
      attack: {
        ability: ranged ? 'dex' : 'str',
        classification: 'weapon',
        range: ranged ? 'ranged' : 'melee',
        damage: [{ dice: '1d8', type: 'piercing' }]
      }
    }
  ];
}

const RAW_ROWS: Array<Omit<ContentRow, 'source'>> = [
  {
    kind: 'class',
    slug: 'artificer',
    version: 1,
    name: 'Artificer',
    data: {
      hitDie: 8,
      saves: ['con', 'int'],
      weaponProficiencies: ['simple', 'martial'],
      features: [{ slug: 'battle-ready', level: 3 }]
    }
  },
  {
    kind: 'feature',
    slug: 'battle-ready',
    version: 1,
    name: 'Battle Ready',
    data: {
      ownerKind: 'class',
      ownerSlug: 'artificer',
      minLevel: 3,
      modifiers: [
        {
          kind: 'action-modifier',
          id: 'battle-ready-int',
          name: 'Battle Ready',
          appliesTo: {
            activityType: 'attack',
            predicates: [{ 'weapon.magic': true }, { 'attack.classification': 'weapon' }]
          },
          effects: [{ target: 'attack.ability', mode: 'UPGRADE', value: 'int' }]
        }
      ]
    }
  },
  { kind: 'species', slug: 'person', version: 1, name: 'Person', data: { size: 'small', speed: { walk: 25 } } },
  {
    kind: 'item',
    slug: 'light-crossbow',
    version: 1,
    name: 'Light Crossbow',
    data: { category: 'weapon', weaponType: 'simple-ranged', properties: ['ammunition'], activities: weaponActivity('light-crossbow', true) }
  },
  {
    kind: 'item',
    slug: 'humming-crossbow',
    version: 1,
    name: 'Humming Crossbow',
    data: {
      category: 'weapon',
      rarity: 'uncommon',
      weaponType: 'simple-ranged',
      properties: ['ammunition'],
      activities: weaponActivity('humming-crossbow', true)
    }
  },
  {
    kind: 'item',
    slug: 'attuned-hammer',
    version: 1,
    name: 'Attuned Hammer',
    data: {
      category: 'weapon',
      requiresAttunement: true,
      weaponType: 'martial-melee',
      properties: [],
      activities: weaponActivity('attuned-hammer', false)
    }
  }
];

const MAP = new Map(RAW_ROWS.map((r) => [`${r.kind}/${r.slug}`, { ...r, source: 'test' } as ContentRow]));
const lookup: ContentLookup = (ref) => MAP.get(`${ref.kind}/${ref.slug}`);

function smith(level: number, scores: Partial<CharacterDocument['abilityScores']> = {}): CharacterDocument {
  return {
    id: 'probe',
    name: 'Probe',
    classes: [{ slug: 'artificer', level, hpRolledPerLevel: [8, ...Array(level - 1).fill(5)] }],
    species: { kind: 'species', slug: 'person' },
    feats: [],
    abilityScores: { str: 10, dex: 14, con: 14, int: 18, wis: 10, cha: 8, ...scores },
    proficienciesChosen: {},
    inventory: ['light-crossbow', 'humming-crossbow', 'attuned-hammer'].map((slug) => ({
      contentKind: 'item',
      contentSlug: slug,
      quantity: 1,
      equipped: true,
      attuned: true
    })),
    spells: { known: [], prepared: [] },
    currentHp: 40,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {}
  };
}

function attack(doc: CharacterDocument, slug: string) {
  const a = derive(doc, lookup).actions.find((x) => x.id.endsWith(`${slug}-attack`));
  return { bonus: a?.attackBonus, ability: a?.attackAbility, damage: a?.damageRolls?.[0]?.formula };
}

describe('Battle Ready', () => {
  it('uses INT for a magic weapon (rarity) when it is higher', () => {
    // Level 11: PB 4, INT +4 → +8, DEX would be +6.
    expect(attack(smith(11), 'humming-crossbow')).toEqual({ bonus: 8, ability: 'int', damage: '1d8+4' });
  });

  it('counts an attunement item as magic', () => {
    expect(attack(smith(11), 'attuned-hammer')).toMatchObject({ bonus: 8, ability: 'int' });
  });

  it('leaves a mundane weapon on its own ability', () => {
    expect(attack(smith(11), 'light-crossbow')).toEqual({ bonus: 6, ability: 'dex', damage: '1d8+2' });
  });

  it('keeps DEX when DEX is higher', () => {
    expect(attack(smith(11, { dex: 20, int: 16 }), 'humming-crossbow')).toMatchObject({ bonus: 9, ability: 'dex' });
  });

  it('needs the feature', () => {
    expect(attack(smith(2), 'humming-crossbow')).toMatchObject({ ability: 'dex' });
  });
});
