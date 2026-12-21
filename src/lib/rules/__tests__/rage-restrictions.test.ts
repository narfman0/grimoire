// 2024 Rage restrictions: it can't start in Heavy armor (or while
// Incapacitated — its own auto-cancel list), starting it ends
// Concentration, spells can't be cast while it lasts, and Fast Movement
// needs you out of Heavy armor. Before, Rage started anywhere, left
// `concentrating` alone, the raiment's Ray of Frost stayed usable, and
// Fast Movement applied in plate.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { toggleActivation } from '../activations';
import { applyVitalsOps, vitalsLimitsFrom, vitalsOf, VitalsOpError } from '../vitals-ops';
import { loadAllPacks } from './setup/load-packs';
import * as ogila from './fixtures/orc-zealot-barbarian';
import type { CharacterDocument, ContentLookup } from '../types';

const PACKS = loadAllPacks({ srdWins: true });
const lookup: ContentLookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);

function barbarian(level: number, patch: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'rage-restrictions',
    name: 'Barb',
    classes: [{ slug: 'barbarian', level, hpRolledPerLevel: [12, ...Array(level - 1).fill(7)] }],
    species: { kind: 'species', slug: 'human', version: 1 },
    feats: [],
    abilityScores: { str: 18, dex: 14, con: 14, int: 8, wis: 10, cha: 10 },
    proficienciesChosen: { skills: [] },
    inventory: [{ contentKind: 'item', contentSlug: 'greataxe', version: 1, equipped: true, attuned: false }],
    spells: { known: [], prepared: [] },
    currentHp: 50,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    featureChoices: { 'primal-knowledge': { skillProficiency: { skill: 'nature' } } },
    ...patch
  };
}
const PLATE = { contentKind: 'item' as const, contentSlug: 'plate', version: 1, equipped: true, attuned: false };

function startRage(doc: CharacterDocument) {
  const d = derive(doc, lookup);
  const byToggle = toggleActivation(doc, d.availableActivations, 'rage', true);
  const limits = vitalsLimitsFrom(doc, d);
  let byOp: ReturnType<typeof applyVitalsOps> | VitalsOpError;
  try {
    byOp = applyVitalsOps(vitalsOf(doc as unknown as Record<string, unknown>), limits, [
      { op: 'activate', id: 'rage', on: true, spendUse: true }
    ]);
  } catch (err) {
    byOp = err as VitalsOpError;
  }
  return { d, byToggle, byOp };
}

describe('2024 Rage restrictions', () => {
  it('refuses to start in Heavy armor, on the sheet and through the vitals op', () => {
    const { d, byToggle, byOp } = startRage(barbarian(5, { inventory: [PLATE] }));
    expect(d.availableActivations.find((a) => a.id === 'rage')?.blocked).toBe('wearing heavy armor');
    expect(byToggle.outcome).toBe('blocked');
    expect(byOp).toBeInstanceOf(VitalsOpError);
    expect((byOp as VitalsOpError).code).toBe('blocked');
  });

  it('refuses to start while Incapacitated', () => {
    const { byToggle } = startRage(barbarian(5, { conditions: ['incapacitated'] }));
    expect(byToggle.outcome).toBe('blocked');
  });

  it('ends Concentration when it starts', () => {
    const { byToggle, byOp } = startRage(barbarian(5, { concentrating: { label: 'Bless' } }));
    expect(byToggle.outcome).toBe('activated');
    expect(byToggle.character.concentrating).toBeNull();
    expect(byOp).not.toBeInstanceOf(VitalsOpError);
    expect((byOp as ReturnType<typeof applyVitalsOps>).state.concentrating).toBeNull();
  });

  it('flags spell actions unavailable while raging (the raiment’s Ray of Frost)', () => {
    const calm = derive(ogila.CHARACTER, lookup);
    const ray = (dd: typeof calm) => dd.actions.find((a) => a.type === 'cast-spell' && a.sourceContent.slug === 'lunar-dragon-raiment');
    expect(ray(calm)).toBeDefined();
    expect(ray(calm)!.unavailable).toBeUndefined();
    const raging = derive({ ...ogila.CHARACTER, activations: { rage: { active: true, usesRemaining: 4 } } }, lookup);
    expect(ray(raging)!.unavailable).toBe("can't cast spells during Rage");
    // Weapon attacks are untouched.
    expect(raging.actions.find((a) => a.sourceContent.slug === 'elven-scorn')!.unavailable).toBeUndefined();
  });

  it('Fast Movement needs you out of Heavy armor', () => {
    expect(derive(barbarian(5), lookup).stats.speeds.walk).toBe(40);
    expect(derive(barbarian(5, { inventory: [PLATE] }), lookup).stats.speeds.walk).toBe(30);
  });
});
