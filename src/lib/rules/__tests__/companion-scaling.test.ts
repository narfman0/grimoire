// Owner-scaled companions. A Beast Master's primal companion and a Battle
// Smith's Steel Defender have statblocks written in terms of their
// controller (ranger / artificer level, WIS / INT modifier, Proficiency
// Bonus, spell attack). derive() used the monster row's static block, so
// they showed AC/HP 0 or the row's placeholders. The scaling declaration
// lives on the row (`ownerScaling`) and/or the companion entry
// (`scaling`, entry keys win). Rows here are synthetic.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import type { CharacterDocument, CompanionState, ContentLookup, ContentRow } from '../types';

const RAW_ROWS: Array<Omit<ContentRow, 'source'>> = [
  {
    kind: 'class',
    slug: 'ranger',
    version: 1,
    name: 'Ranger',
    data: { hitDie: 10, saves: ['str', 'dex'], spellcasting: { ability: 'wis', progression: 'half' } }
  },
  {
    kind: 'class',
    slug: 'artificer',
    version: 1,
    name: 'Artificer',
    data: { hitDie: 8, saves: ['con', 'int'], spellcasting: { ability: 'int', progression: 'half' } }
  },
  { kind: 'species', slug: 'person', version: 1, name: 'Person', data: { size: 'medium', speed: { walk: 30 } } },
  {
    kind: 'monster',
    slug: 'land-beast',
    version: 1,
    name: 'Land Beast',
    data: {
      size: 'medium',
      type: 'beast',
      ac: null,
      hp: { max: 0 },
      speed: { walk: 40, climb: 40 },
      abilityScores: { str: 14, dex: 14, con: 15, int: 8, wis: 14, cha: 11 },
      actions: [{ name: 'Strike', type: 'attack', range: 'melee', reach: 5, damage: [{ dice: '1d8', type: 'piercing' }] }],
      ownerScaling: {
        ac: '13 + wisMod',
        maxHp: '5 + 5 * rangerLevel',
        attackBonus: 'spellAttack',
        damageBonus: '2 + wisMod'
      }
    }
  },
  {
    kind: 'monster',
    slug: 'defender',
    version: 1,
    name: 'Defender',
    data: {
      size: 'medium',
      type: 'construct',
      ac: 15,
      hp: { max: 0 },
      speed: { walk: 40 },
      abilityScores: { str: 14, dex: 12, con: 14, int: 4, wis: 10, cha: 6 },
      actions: [{ name: 'Rend', type: 'attack', range: 'melee', reach: 5, damage: [{ dice: '1d8 + PB', type: 'force' }] }]
    }
  }
];

const MAP = new Map(RAW_ROWS.map((r) => [`${r.kind}/${r.slug}`, { ...r, source: 'test' } as ContentRow]));
const lookup: ContentLookup = (ref) => MAP.get(`${ref.kind}/${ref.slug}`);

function owner(cls: string, level: number, companion: CompanionState): CharacterDocument {
  return {
    id: 'probe',
    name: 'Probe',
    classes: [{ slug: cls, level, hpRolledPerLevel: [10, ...Array(level - 1).fill(6)] }],
    species: { kind: 'species', slug: 'person' },
    feats: [],
    abilityScores: { str: 12, dex: 16, con: 14, int: 18, wis: 16, cha: 8 },
    proficienciesChosen: {},
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 60,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    companions: [companion]
  };
}

const BEAST: CompanionState = {
  slug: 'land-beast',
  name: 'Greymane',
  sourceContent: { kind: 'subclass', slug: 'beast-master' },
  currentHp: 999,
  maxHp: 0,
  status: 'summoned'
};

const DEFENDER: CompanionState = {
  slug: 'defender',
  name: 'Bolt',
  sourceContent: { kind: 'subclass', slug: 'battle-smith' },
  currentHp: 20,
  maxHp: 0,
  status: 'summoned',
  scaling: {
    maxHp: '2 + intMod + 5 * artificerLevel',
    attackBonus: 'spellAttack',
    saveProficiencies: ['dex', 'con'],
    skillProficiencies: ['athletics', 'perception']
  }
};

describe('owner-scaled companions', () => {
  it('scales a primal companion from the row’s ownerScaling (ranger 11, WIS +3, PB 4)', () => {
    const d = derive(owner('ranger', 11, BEAST), lookup);
    const c = d.companions![0];
    expect(c.statblock.ac).toBe(16);
    expect(c.maxHp).toBe(60);
    expect(c.statblock.maxHp).toBe(60);
    expect(c.currentHp).toBe(60); // clamped to the derived maximum
    expect(c.statblock.proficiencyBonus).toBe(4);
    expect(c.statblock.actions[0]).toMatchObject({ attackBonus: d.stats.spellAttackBonus, damage: [{ dice: '1d8 + 5', type: 'piercing' }] });
    expect(d.stats.spellAttackBonus).toBe(7);
  });

  it('tracks the owner’s level', () => {
    const c = derive(owner('ranger', 5, BEAST), lookup).companions![0];
    expect(c.maxHp).toBe(30);
    expect(c.statblock.proficiencyBonus).toBe(3);
  });

  it('scales a Steel Defender from the entry’s scaling (artificer 11, INT +4, PB 4)', () => {
    const d = derive(owner('artificer', 11, DEFENDER), lookup);
    const c = d.companions![0];
    expect(c.statblock.ac).toBe(15); // the row's own AC stays
    expect(c.maxHp).toBe(61);
    expect(c.currentHp).toBe(20);
    expect(c.statblock.saves).toMatchObject({ dex: 5, con: 6, str: 2 });
    expect(c.statblock.skills).toMatchObject({ athletics: 6, perception: 4 });
    expect(c.statblock.actions[0]).toMatchObject({ attackBonus: 8, damage: [{ dice: '1d8 + 4', type: 'force' }] });
  });

  it('leaves an unscaled companion as the row and document say', () => {
    const plain = { ...DEFENDER, scaling: undefined, maxHp: 30 };
    const c = derive(owner('artificer', 11, plain), lookup).companions![0];
    expect(c.maxHp).toBe(30);
    expect(c.statblock.actions[0].damage![0].dice).toBe('1d8 + PB');
  });
});
