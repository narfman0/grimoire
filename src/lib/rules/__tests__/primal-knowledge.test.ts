// 2024 Primal Knowledge: while raging, Acrobatics, Intimidation,
// Perception, Stealth and Survival checks can be made as Strength checks.
// Modelled as `skill.ability-option.<skill>` = 'str' gated on the rage
// condition; the skill cell uses whichever ability is better.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

const PACKS = loadAllPacks({ srdWins: true });
const lookup: ContentLookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);

function barbarian(patch: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'primal-knowledge',
    name: 'Knower',
    classes: [{ slug: 'barbarian', level: 3, hpRolledPerLevel: [12, 7, 7] }],
    species: { kind: 'species', slug: 'human', version: 1 },
    feats: [],
    // STR +4, DEX +2, WIS +0, CHA -1
    abilityScores: { str: 18, dex: 14, con: 14, int: 8, wis: 10, cha: 8 },
    proficienciesChosen: { skills: ['intimidation', 'perception'] },
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 30,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    featureChoices: { 'primal-knowledge': { skillProficiency: { skill: 'survival' } } },
    ...patch
  };
}

describe('Primal Knowledge (2024)', () => {
  it('uses the normal abilities when not raging', () => {
    const sk = derive(barbarian(), lookup).stats.skills;
    expect([sk.intimidation.ability, sk.intimidation.bonus]).toEqual(['cha', 1]); // -1 + PB 2
    expect([sk.perception.ability, sk.perception.bonus]).toEqual(['wis', 2]);
    expect([sk.survival.ability, sk.survival.bonus, sk.survival.proficient]).toEqual(['wis', 2, true]);
    expect([sk.stealth.ability, sk.stealth.bonus]).toEqual(['dex', 2]);
  });

  it('makes the five skills Strength checks (with Rage Advantage) while raging', () => {
    const sk = derive(barbarian({ conditions: ['rage'] }), lookup).stats.skills;
    for (const s of ['acrobatics', 'intimidation', 'perception', 'stealth', 'survival']) {
      expect(sk[s].ability).toBe('str');
      expect(sk[s].advantage).toBe(true);
    }
    expect(sk.intimidation.bonus).toBe(6); // STR 4 + PB 2
    expect(sk.perception.bonus).toBe(6);
    expect(sk.survival.bonus).toBe(6);
    expect(sk.acrobatics.bonus).toBe(4); // not proficient
    expect(sk.stealth.bonus).toBe(4);
    // Other skills keep their ability.
    expect([sk.insight.ability, sk.insight.advantage]).toEqual(['wis', false]);
  });

  it('keeps the skill own ability when it is better than the alternate', () => {
    const row: ContentRow = {
      kind: 'feat',
      slug: 'test-alt-ability',
      version: 1,
      name: 'Alt',
      source: 'test',
      data: {
        modifiers: [{ kind: 'stat-modifier', target: 'skill.ability-option.stealth', mode: 'OVERRIDE', value: 'str' }]
      }
    };
    const doc = barbarian({
      abilityScores: { str: 10, dex: 18, con: 14, int: 8, wis: 10, cha: 8 },
      feats: [{ kind: 'feat', slug: row.slug }]
    });
    const sk = derive(doc, (ref) => (ref.slug === row.slug ? row : lookup(ref))).stats.skills;
    expect([sk.stealth.ability, sk.stealth.bonus]).toEqual(['dex', 4]);
  });
});
