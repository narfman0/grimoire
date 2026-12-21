// 2024 Rage (SRD 5.2): one expended use returns on a Short Rest, all of
// them on a Long Rest; Advantage on Strength checks and saves; Rage Damage
// on any attack using Strength (thrown weapons included, not just melee);
// lasts up to 10 minutes and ends on Incapacitated or Heavy armor.
// Reckless Attack likewise covers every attack roll using Strength.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { refreshActivations } from '../activations';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup } from '../types';

const PACKS = loadAllPacks({ srdWins: true });
const lookup: ContentLookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);

function barbarian(patch: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'rage-2024',
    name: 'Rager',
    classes: [{ slug: 'barbarian', level: 12, hpRolledPerLevel: [12, ...Array(11).fill(7)] }],
    species: { kind: 'species', slug: 'human', version: 1 },
    feats: [],
    abilityScores: { str: 18, dex: 14, con: 14, int: 8, wis: 10, cha: 10 },
    proficienciesChosen: { skills: [] },
    inventory: [
      { contentKind: 'item', contentSlug: 'greataxe', version: 1, equipped: true, attuned: false },
      { contentKind: 'item', contentSlug: 'javelin', version: 1, equipped: true, attuned: false, quantity: 4 }
    ],
    spells: { known: [], prepared: [] },
    currentHp: 100,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    ...patch
  };
}

const raging = (patch: Partial<CharacterDocument> = {}) =>
  barbarian({ activations: { rage: { active: true, usesRemaining: 4 } }, ...patch });

describe('2024 Rage', () => {
  it('declares 5 uses at L12 that recover one per Short Rest and last up to 10 minutes', () => {
    const rage = derive(barbarian(), lookup).availableActivations.find((a) => a.id === 'rage')!;
    expect(rage).toMatchObject({ usesMax: 5, refreshOn: 'long-rest', shortRestRecovery: 1, duration: '10 minutes' });
    expect(rage.autoCancelOn).toEqual(
      expect.arrayContaining(['incapacitated', 'unconscious', { wearing: 'armor.heavy' }])
    );
  });

  it('a Short Rest gives back one use, a Long Rest all of them', () => {
    const doc = barbarian({ activations: { rage: { active: false, usesRemaining: 2 } } });
    const available = derive(doc, lookup).availableActivations;
    expect(refreshActivations(doc, available, 'short-rest').activations?.rage.usesRemaining).toBe(3);
    expect(refreshActivations(doc, available, 'long-rest').activations?.rage.usesRemaining).toBe(5);
    const full = barbarian({ activations: { rage: { active: false, usesRemaining: 5 } } });
    expect(refreshActivations(full, available, 'short-rest')).toBe(full);
  });

  it('has 6 uses at L20 (the 2014 unlimited rages are gone)', () => {
    const doc = barbarian({
      classes: [{ slug: 'barbarian', level: 20, hpRolledPerLevel: [12, ...Array(19).fill(7)] }]
    });
    expect(derive(doc, lookup).availableActivations.find((a) => a.id === 'rage')?.usesMax).toBe(6);
  });

  it('grants Advantage on Strength saves and checks only while raging', () => {
    const calm = derive(barbarian(), lookup).stats;
    expect(calm.saves.str.advantage).toBe(false);
    expect(calm.skills.athletics.advantage).toBe(false);
    const hot = derive(raging(), lookup).stats;
    expect(hot.saves.str.advantage).toBe(true);
    expect(hot.skills.athletics.advantage).toBe(true);
    expect(hot.abilityCheckAdvantage.str).toBe('advantage');
  });

  it('adds Rage Damage to thrown Strength weapons as well as melee', () => {
    const d = derive(raging(), lookup);
    const axe = d.actions.find((a) => a.sourceContent.slug === 'greataxe')!;
    const javelin = d.actions.find((a) => a.sourceContent.slug === 'javelin')!;
    expect(axe.damageRolls?.[0]).toEqual({ formula: '1d12+7', type: 'slashing' });
    expect(javelin.damageRolls?.[0]).toEqual({ formula: '1d6+7', type: 'piercing' });
    expect(javelin.appliedModifiers.map((m) => m.modifierId)).toContain('rage-melee-damage');
  });

  it('Reckless Attack applies to every Strength attack roll, javelins included', () => {
    const d = derive(barbarian({ modifierToggles: { 'reckless-attack-toggle': true } }), lookup);
    for (const slug of ['greataxe', 'javelin']) {
      const ids = d.actions.find((a) => a.sourceContent.slug === slug)!.appliedModifiers.map((m) => m.modifierId);
      expect(ids).toContain('reckless-attack-toggle');
    }
  });
});
