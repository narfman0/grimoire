// Bardic Inspiration: uses equal the Charisma modifier (minimum 1), the die
// grows d6 → d8 (5) → d10 (10) → d12 (15), and Font of Inspiration (5)
// makes the same pool recharge on a Short Rest instead of adding a second
// pool. The SRD rows used `proficiencyBonus` (4 at CHA 20 / level 11
// instead of 5) and declared Font as a second resource, so the sheet listed
// Bardic Inspiration twice. These synthetic rows are the shape the pack
// should carry; the test pins what the engine makes of it.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

const DIE_TABLE = [
  ...Array(4).fill('1d6'),
  ...Array(5).fill('1d8'),
  ...Array(5).fill('1d10'),
  ...Array(6).fill('1d12')
];

const RAW_ROWS: Array<Omit<ContentRow, 'source'>> = [
  {
    kind: 'class',
    slug: 'bard',
    version: 1,
    name: 'Bard',
    data: {
      hitDie: 8,
      saves: ['dex', 'cha'],
      features: [
        { slug: 'bardic-inspiration', level: 1 },
        { slug: 'font-of-inspiration', level: 5 }
      ]
    }
  },
  {
    kind: 'feature',
    slug: 'bardic-inspiration',
    version: 1,
    name: 'Bardic Inspiration',
    data: {
      ownerKind: 'class',
      ownerSlug: 'bard',
      minLevel: 1,
      activities: [
        {
          id: 'bardic-inspiration',
          type: 'utility',
          name: 'Bardic Inspiration',
          cost: 'bonus',
          damage: { parts: [{ dice: { perClass: 'bard', table: DIE_TABLE }, type: 'inspiration' }] },
          uses: { max: 'max(1, chaMod)', per: 'long-rest' }
        }
      ]
    }
  },
  {
    kind: 'feature',
    slug: 'font-of-inspiration',
    version: 1,
    name: 'Font of Inspiration',
    data: {
      ownerKind: 'class',
      ownerSlug: 'bard',
      minLevel: 5,
      modifiers: [
        {
          kind: 'stat-modifier',
          target: 'upgrade.bardic-inspiration.activities.bardic-inspiration.uses.per',
          mode: 'OVERRIDE',
          value: 'short-rest'
        }
      ]
    }
  },
  { kind: 'species', slug: 'person', version: 1, name: 'Person', data: { size: 'medium', speed: { walk: 30 } } }
];

const MAP = new Map(RAW_ROWS.map((r) => [`${r.kind}/${r.slug}`, { ...r, source: 'test' } as ContentRow]));
const lookup: ContentLookup = (ref) => MAP.get(`${ref.kind}/${ref.slug}`);

function bard(level: number, cha: number): CharacterDocument {
  return {
    id: 'probe',
    name: 'Probe',
    classes: [{ slug: 'bard', level, hpRolledPerLevel: [8, ...Array(level - 1).fill(5)] }],
    species: { kind: 'species', slug: 'person' },
    feats: [],
    abilityScores: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha },
    proficienciesChosen: {},
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 30,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {}
  };
}

function inspiration(level: number, cha: number) {
  const d = derive(bard(level, cha), lookup);
  const pools = d.resources.filter((r) => /inspiration/i.test(r.name));
  const action = d.actions.find((a) => a.id.endsWith('bardic-inspiration'));
  return { pools, action };
}

describe('Bardic Inspiration', () => {
  it('uses = CHA modifier: 5 at CHA 20, one pool after Font of Inspiration', () => {
    const { pools } = inspiration(11, 20);
    expect(pools).toHaveLength(1);
    expect(pools[0]).toMatchObject({ id: 'feature/bardic-inspiration/bardic-inspiration', max: 5, per: 'short-rest' });
  });

  it('is a long-rest pool before level 5', () => {
    const { pools } = inspiration(4, 16);
    expect(pools).toHaveLength(1);
    expect(pools[0]).toMatchObject({ max: 3, per: 'long-rest' });
  });

  it('has at least one use with a low Charisma', () => {
    expect(inspiration(1, 8).pools[0].max).toBe(1);
  });

  it.each([
    [1, '1d6'],
    [4, '1d6'],
    [5, '1d8'],
    [9, '1d8'],
    [10, '1d10'],
    [14, '1d10'],
    [15, '1d12'],
    [20, '1d12']
  ])('level %i die is %s', (level, die) => {
    expect(JSON.stringify(inspiration(level, 16).action)).toContain(`"${die}"`);
  });
});
