// Two check bonuses the D&D Beyond parity run found missing:
//   - 2014 Jack of All Trades adds half the Proficiency Bonus to
//     initiative (a Dexterity check that doesn't use the bonus); the 2024
//     feature needs a skill, so it doesn't. D&D Beyond: a 2014 bard 11
//     with DEX +3 shows +5; a 2024 bard 11 shows only its DEX modifier.
//   - 2024 Divine Order: Thaumaturge adds the Wisdom modifier (minimum +1)
//     to Arcana and Religion checks. The synthetic row below is the shape
//     the SRD row should carry (`skill.<slug>` ADD `max(1, wisMod)`).

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

const RAW_ROWS: Array<Omit<ContentRow, 'source'>> = [
  {
    kind: 'class',
    slug: 'bard',
    version: 1,
    name: 'Bard',
    data: { hitDie: 8, saves: ['dex', 'cha'], features: [{ slug: 'jack-of-all-trades', level: 2 }] }
  },
  {
    kind: 'feature',
    slug: 'jack-of-all-trades',
    version: 1,
    name: 'Jack of All Trades',
    data: {
      ownerKind: 'class',
      ownerSlug: 'bard',
      minLevel: 2,
      modifiers: [{ kind: 'stat-modifier', target: 'skill.half-proficiency-bonus', mode: 'OVERRIDE', value: true }]
    }
  },
  {
    kind: 'class',
    slug: 'cleric',
    version: 1,
    name: 'Cleric',
    data: { hitDie: 8, saves: ['wis', 'cha'], features: [{ slug: 'thaumaturge', level: 1 }] }
  },
  {
    kind: 'feature',
    slug: 'thaumaturge',
    version: 1,
    name: 'Divine Order: Thaumaturge',
    data: {
      ownerKind: 'class',
      ownerSlug: 'cleric',
      minLevel: 1,
      modifiers: [
        { kind: 'stat-modifier', target: 'skill.arcana', mode: 'ADD', value: 'max(1, wisMod)' },
        { kind: 'stat-modifier', target: 'skill.religion', mode: 'ADD', value: 'max(1, wisMod)' }
      ]
    }
  },
  {
    kind: 'feat',
    slug: 'alert-2024',
    version: 1,
    name: 'Alert',
    data: { modifiers: [{ kind: 'stat-modifier', target: 'initiative', mode: 'ADD', value: 'proficiencyBonus' }] }
  },
  { kind: 'species', slug: 'person', version: 1, name: 'Person', data: { size: 'medium', speed: { walk: 30 } } },
  { kind: 'background', slug: 'bg-2024', version: 1, name: 'BG 2024', data: { abilityChoices: ['dex', 'cha'] } },
  { kind: 'background', slug: 'bg-2014', version: 1, name: 'BG 2014', data: {} }
];

const MAP = new Map(RAW_ROWS.map((r) => [`${r.kind}/${r.slug}`, { ...r, source: 'test' } as ContentRow]));
const lookup: ContentLookup = (ref) => MAP.get(`${ref.kind}/${ref.slug}`);

function pc(cls: string, level: number, background: string, extra: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'probe',
    name: 'Probe',
    classes: [{ slug: cls, level, hpRolledPerLevel: [8, ...Array(level - 1).fill(5)] }],
    species: { kind: 'species', slug: 'person' },
    background: { kind: 'background', slug: background },
    feats: [],
    abilityScores: { str: 10, dex: 16, con: 12, int: 8, wis: 20, cha: 20 },
    proficienciesChosen: {},
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 30,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    ...extra
  };
}

describe('2014 Jack of All Trades on initiative', () => {
  it('adds half proficiency for a 2014 bard (DEX +3, PB 4 → +5)', () => {
    expect(derive(pc('bard', 11, 'bg-2014'), lookup).stats.initiative).toBe(5);
  });

  it('does not for a 2024 bard', () => {
    expect(derive(pc('bard', 11, 'bg-2024'), lookup).stats.initiative).toBe(3);
  });

  it('does not stack with a feature that already adds the Proficiency Bonus', () => {
    const d = derive(pc('bard', 11, 'bg-2014', { feats: [{ kind: 'feat', slug: 'alert-2024' }] }), lookup);
    expect(d.stats.initiative).toBe(7);
  });

  it('needs the feature (bard level 2)', () => {
    expect(derive(pc('bard', 1, 'bg-2014'), lookup).stats.initiative).toBe(3);
  });
});

describe('Divine Order: Thaumaturge', () => {
  it('adds the WIS modifier to Arcana and Religion', () => {
    const d = derive(pc('cleric', 11, 'bg-2024'), lookup);
    // INT 8 (−1), WIS 20 (+5), not proficient.
    expect(d.stats.skills.arcana.bonus).toBe(4);
    expect(d.stats.skills.religion.bonus).toBe(4);
    expect(d.stats.skills.history.bonus).toBe(-1);
  });

  it('is at least +1', () => {
    const doc = pc('cleric', 11, 'bg-2024');
    doc.abilityScores.wis = 8;
    expect(derive(doc, lookup).stats.skills.arcana.bonus).toBe(0);
  });
});
