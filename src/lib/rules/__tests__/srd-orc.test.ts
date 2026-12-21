// SRD 5.2 / 2024 Orc: Adrenaline Rush, Darkvision 120 ft., Relentless
// Endurance. Powerful Build was a 2014 (Volo's / Monsters of the
// Multiverse) orc trait; the 2024 orc doesn't have it, so carrying
// capacity is the plain Medium STR × 15. Adrenaline Rush's temp HP was
// authored as `grantsTempHp`, which nothing reads; it is `grants.tempHp`.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { carryingCapacity } from '$lib/components/sheet/sheet-model';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup } from '../types';

const PACKS = loadAllPacks({ srdWins: true });
const lookup: ContentLookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);

const ORC: CharacterDocument = {
  id: 'srd-orc',
  name: 'Orc',
  classes: [{ slug: 'fighter', level: 5, hpRolledPerLevel: [10, 6, 6, 6, 6] }],
  species: { kind: 'species', slug: 'orc', version: 1 },
  feats: [],
  abilityScores: { str: 20, dex: 10, con: 14, int: 8, wis: 10, cha: 10 },
  proficienciesChosen: { skills: [] },
  inventory: [],
  spells: { known: [], prepared: [] },
  currentHp: 44,
  tempHp: 0,
  hitDiceSpent: {},
  conditions: [],
  modifierToggles: {}
};

describe('SRD 5.2 Orc', () => {
  it('has the three 2024 traits and no Powerful Build', () => {
    const d = derive(ORC, lookup);
    expect(d.stats.senses.darkvision).toBe(120);
    expect(d.resources.find((r) => r.id === 'feature/adrenaline-rush/adrenaline-rush-dash')).toMatchObject({
      max: 3,
      per: 'short-rest'
    });
    // Adrenaline Rush: Dash as a Bonus Action and gain temp HP = PB.
    expect(d.actions.find((a) => a.id === 'feature/adrenaline-rush/adrenaline-rush-dash')).toMatchObject({
      cost: 'bonus',
      grants: { tempHp: 3 }
    });
    expect(d.triggers.find((t) => t.id === 'relentless-endurance')?.limit).toEqual({ per: 'long-rest', uses: 1 });
    expect(d.stats.traits).not.toContain('powerful-build');
    expect(carryingCapacity(d.stats.abilities.str.score, d.stats.size, d.stats.traits)).toEqual({
      encumbered: 300,
      pushDragLift: 600
    });
  });
});
