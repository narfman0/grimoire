// SRD 5.2 weapons table: Halberd, Pike and Spear were missing from the
// in-repo SRD pack, so they only resolved to the imported
// players-handbook-2014 rows. They are SRD 5.2 (CC-BY) weapons with
// mastery properties; the SRD rows now win in production.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup } from '../types';

const PACKS = loadAllPacks({ srdWins: true });
const lookup: ContentLookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);

function wielder(slug: string): CharacterDocument {
  return {
    id: 'polearms',
    name: 'Wielder',
    classes: [{ slug: 'fighter', level: 1, hpRolledPerLevel: [10] }],
    species: { kind: 'species', slug: 'human', version: 1 },
    feats: [],
    abilityScores: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 10 },
    proficienciesChosen: { skills: [] },
    inventory: [{ contentKind: 'item', contentSlug: slug, version: 1, equipped: true, attuned: false }],
    spells: { known: [], prepared: [] },
    currentHp: 12,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    featureChoices: { 'weapon-mastery-fighter': { weaponMasteries: [{ weapon: slug }] } }
  };
}

describe('SRD halberd, pike and spear', () => {
  it.each([
    ['halberd', 'srd-5.2', 6, 'cleave', '1d10+3', 'slashing', ['heavy', 'reach', 'two-handed']],
    ['pike', 'srd-5.2', 18, 'push', '1d10+3', 'piercing', ['heavy', 'reach', 'two-handed']],
    ['spear', 'srd-5.2', 3, 'sap', '1d6+3', 'piercing', ['thrown', 'versatile']]
  ])('%s', (slug, source, weight, mastery, formula, type, properties) => {
    const row = lookup({ kind: 'item', slug })!;
    expect(row.source).toBe(source);
    expect(row.data).toMatchObject({ weight, mastery, properties });
    const attack = derive(wielder(slug), lookup).actions.find((a) => a.sourceContent.slug === slug)!;
    expect(attack.attackBonus).toBe(5);
    expect(attack.damageRolls?.[0]).toEqual({ formula, type });
    expect(attack.weaponMastery).toBe(mastery);
  });
});
