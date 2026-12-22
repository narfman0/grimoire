// Weapon-proficiency categories. Two regressions from the D&D Beyond
// parity run:
//   - The 2024 Rogue's `martial-finesse-or-light` token matched nothing, so
//     a rogue's rapier attacked without proficiency (Lando +4 vs +8).
//   - A 2014 Bard resolves to the SRD 5.2 bard row (simple weapons only);
//     the row's `byEdition["2014"]` overlay now carries the 2014 kit
//     (hand crossbow, longsword, rapier, shortsword).

import { describe, it, expect } from 'vitest';
import { derive, weaponProficiencyCovers } from '../derive';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

function weapon(slug: string, weaponType: string, properties: string[]): Omit<ContentRow, 'source'> {
  return {
    kind: 'item',
    slug,
    version: 1,
    name: slug,
    data: {
      category: 'weapon',
      weaponType,
      properties,
      activities: [
        {
          id: `${slug}-attack`,
          type: 'attack',
          name: `${slug} Attack`,
          cost: 'action',
          attack: {
            ability: weaponType.endsWith('ranged') ? 'dex' : 'best-of:str,dex',
            classification: 'weapon',
            range: weaponType.endsWith('ranged') ? 'ranged' : 'melee',
            damage: [{ dice: '1d8', type: 'piercing' }]
          }
        }
      ]
    }
  };
}

const RAW_ROWS: Array<Omit<ContentRow, 'source'>> = [
  {
    kind: 'class',
    slug: 'rogue',
    version: 1,
    name: 'Rogue',
    data: { hitDie: 8, saves: ['dex', 'int'], weaponProficiencies: ['simple', 'martial-finesse-or-light'] }
  },
  {
    kind: 'class',
    slug: 'bard',
    version: 1,
    name: 'Bard',
    data: {
      hitDie: 8,
      saves: ['dex', 'cha'],
      weaponProficiencies: ['simple'],
      byEdition: {
        '2014': { weaponProficiencies: ['simple', 'hand-crossbows', 'longswords', 'rapiers', 'shortswords'] }
      }
    }
  },
  { kind: 'species', slug: 'person', version: 1, name: 'Person', data: { size: 'medium', speed: { walk: 30 } } },
  // 2024-shaped background (abilityChoices) vs 2014-shaped (none).
  { kind: 'background', slug: 'bg-2024', version: 1, name: 'BG 2024', data: { abilityChoices: ['dex', 'cha'] } },
  { kind: 'background', slug: 'bg-2014', version: 1, name: 'BG 2014', data: {} },
  weapon('rapier', 'martial-melee', ['finesse']),
  weapon('scimitar', 'martial-melee', ['finesse', 'light']),
  weapon('longsword', 'martial-melee', ['versatile']),
  weapon('greatsword', 'martial-melee', ['heavy', 'two-handed']),
  weapon('hand-crossbow', 'martial-ranged', ['ammunition', 'light', 'loading']),
  weapon('dagger', 'simple-melee', ['finesse', 'light', 'thrown'])
];

const MAP = new Map(RAW_ROWS.map((r) => [`${r.kind}/${r.slug}`, { ...r, source: 'test' } as ContentRow]));
const lookup: ContentLookup = (ref) => MAP.get(`${ref.kind}/${ref.slug}`);

const WEAPONS = ['rapier', 'scimitar', 'longsword', 'greatsword', 'hand-crossbow', 'dagger'];

function character(cls: string, background: string): CharacterDocument {
  return {
    id: 'probe',
    name: 'Probe',
    classes: [{ slug: cls, level: 5, hpRolledPerLevel: [8, 5, 5, 5, 5] }],
    species: { kind: 'species', slug: 'person' },
    background: { kind: 'background', slug: background },
    feats: [],
    abilityScores: { str: 10, dex: 16, con: 12, int: 10, wis: 10, cha: 14 },
    proficienciesChosen: {},
    inventory: WEAPONS.map((slug) => ({ contentKind: 'item', contentSlug: slug, quantity: 1, equipped: true, attuned: false })),
    spells: { known: [], prepared: [] },
    currentHp: 30,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {}
  };
}

/** weapon slug → attack bonus (STR +0, DEX +3; proficiency +3 at level 5). */
function toHit(doc: CharacterDocument): Record<string, number | undefined> {
  const d = derive(doc, lookup);
  return Object.fromEntries(
    WEAPONS.map((w) => [w, d.actions.find((a) => a.id.endsWith(`${w}-attack`))?.attackBonus])
  );
}

describe('weapon proficiency categories', () => {
  it('2024 rogue: martial weapons with Finesse or Light', () => {
    expect(toHit(character('rogue', 'bg-2024'))).toEqual({
      rapier: 6,
      scimitar: 6,
      longsword: 0,
      greatsword: 0,
      'hand-crossbow': 6,
      dagger: 6
    });
  });

  it('2024 bard: simple weapons only', () => {
    expect(toHit(character('bard', 'bg-2024'))).toEqual({
      rapier: 3,
      scimitar: 3,
      longsword: 0,
      greatsword: 0,
      'hand-crossbow': 3,
      dagger: 6
    });
  });

  it('2014 bard: the byEdition overlay adds hand crossbow, longsword, rapier, shortsword', () => {
    const d = derive(character('bard', 'bg-2014'), lookup);
    expect(d.stats.weaponProficiencies).toContain('rapiers');
    expect(toHit(character('bard', 'bg-2014'))).toEqual({
      rapier: 6,
      scimitar: 3,
      longsword: 3,
      greatsword: 0,
      'hand-crossbow': 6,
      dagger: 6
    });
  });

  it('matches tokens by category, weaponType, property rule and name', () => {
    const rapier = { slugs: ['rapier'], weaponType: 'martial-melee', properties: ['finesse'] };
    expect(weaponProficiencyCovers(['martial-finesse-or-light'], rapier)).toBe(true);
    expect(weaponProficiencyCovers(['martial-light-finesse'], rapier)).toBe(false);
    expect(weaponProficiencyCovers(['rapier'], rapier)).toBe(true);
    expect(weaponProficiencyCovers(['martial-melee'], rapier)).toBe(true);
    expect(weaponProficiencyCovers(['simple'], rapier)).toBe(false);
    // A magic variant answers to its base weapon's name.
    expect(weaponProficiencyCovers(['rapiers'], { ...rapier, slugs: ['sun-blade-rapier', 'rapier'] })).toBe(true);
  });
});
