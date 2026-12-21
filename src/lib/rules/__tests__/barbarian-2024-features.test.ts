// The SRD 5.2 barbarian class table and feature rows follow the 2024
// rules: Instinctive Pounce at L7, no second Primal Knowledge skill at L10
// (that was Tasha's 2014 optional feature), Feral Instinct without the
// 2014 surprise clause, and Brutal Strike with the 2024 Forceful Blow /
// Hamstring Blow and its extra 1d10 of the weapon's type.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup } from '../types';

const PACKS = loadAllPacks({ srdWins: true });
const lookup: ContentLookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);

function barbarian(level: number, patch: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'barbarian-2024',
    name: 'Barb',
    classes: [{ slug: 'barbarian', level, hpRolledPerLevel: [12, ...Array(level - 1).fill(7)] }],
    species: { kind: 'species', slug: 'human', version: 1 },
    feats: [],
    abilityScores: { str: 18, dex: 14, con: 14, int: 8, wis: 10, cha: 10 },
    proficienciesChosen: { skills: [] },
    inventory: [{ contentKind: 'item', contentSlug: 'greataxe', version: 1, equipped: true, attuned: false }],
    spells: { known: [], prepared: [] },
    currentHp: 100,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    featureChoices: { 'primal-knowledge': { skillProficiency: { skill: 'nature' } } },
    ...patch
  };
}

describe('2024 barbarian features', () => {
  it('asks for one Primal Knowledge skill, not a second one at L10', () => {
    const d = derive(barbarian(12), lookup);
    const slugs = d.pendingFeatureChoices.map((p) => p.featureSlug);
    expect(slugs).toContain('primal-knowledge');
    expect(slugs).not.toContain('primal-knowledge-l10');
    expect(lookup({ kind: 'feature', slug: 'primal-knowledge-l10' })).toBeUndefined();
  });

  it('gains Instinctive Pounce at L7', () => {
    expect(derive(barbarian(6), lookup).stats.traits).not.toContain('instinctive-pounce');
    expect(derive(barbarian(7), lookup).stats.traits).toContain('instinctive-pounce');
  });

  it('Feral Instinct is initiative Advantage only', () => {
    const d = derive(barbarian(7), lookup);
    expect(d.stats.initiativeAdvantage).toBe(true);
    expect(d.stats.traits).not.toContain('feral-instinct-act-when-surprised');
  });

  it('Brutal Strike is an off-by-default toggle adding 1d10 of the weapon type', () => {
    const off = derive(barbarian(9), lookup);
    expect(off.toggles.find((t) => t.id === 'brutal-strike')).toMatchObject({ currentlyEnabled: false });
    expect(off.actions.find((a) => a.sourceContent.slug === 'greataxe')!.damageRolls).toHaveLength(1);
    // The 2014-shaped standalone "Brutal Strike" attack with no attack data is gone.
    expect(off.actions.some((a) => a.id === 'feature/brutal-strike/brutal-strike')).toBe(false);

    // Brutal Strike exists only on a Reckless Attack turn: on its own the
    // toggle adds nothing (it used to add the 1d10 regardless).
    const alone = derive(barbarian(9, { modifierToggles: { 'brutal-strike': true } }), lookup);
    expect(alone.actions.find((a) => a.sourceContent.slug === 'greataxe')!.damageRolls).toHaveLength(1);

    const on = derive(
      barbarian(9, { modifierToggles: { 'reckless-attack-toggle': true, 'brutal-strike': true } }),
      lookup
    );
    expect(on.actions.find((a) => a.sourceContent.slug === 'greataxe')!.damageRolls).toEqual([
      { formula: '1d12+4', type: 'slashing' },
      { formula: '1d10', type: 'slashing' }
    ]);
    const row = lookup({ kind: 'feature', slug: 'brutal-strike' })!;
    const text = String(row.data.description);
    expect(text).toContain('pushed 15 feet');
    expect(text).toContain('reduced by 15 feet');
    expect(text).not.toMatch(/Prone|halved/);
  });

  it('Improved Brutal Strike: Staggering / Sundering Blow at L13, 2d10 at L17', () => {
    const toggles = { 'reckless-attack-toggle': true, 'brutal-strike': true };
    const extra = (level: number) =>
      derive(barbarian(level, { modifierToggles: toggles }), lookup).actions.find(
        (a) => a.sourceContent.slug === 'greataxe'
      )!.damageRolls![1];
    expect(derive(barbarian(12), lookup).stats.traits).not.toContain('improved-brutal-strike');
    expect(derive(barbarian(13), lookup).stats.traits).toContain('improved-brutal-strike');
    expect(extra(13)).toEqual({ formula: '1d10', type: 'slashing' });
    expect(derive(barbarian(16), lookup).stats.traits).not.toContain('improved-brutal-strike-two-effects');
    expect(derive(barbarian(17), lookup).stats.traits).toContain('improved-brutal-strike-two-effects');
    expect(extra(17)).toEqual({ formula: '2d10', type: 'slashing' });
  });
});
