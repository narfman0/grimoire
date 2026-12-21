// 2024 Polearm Master Pole Strike used best-of STR/DEX and ignored the
// wielded weapon's magic bonus. It's an attack with the other end of the
// weapon you're wielding: Strength (quarterstaff, spear, heavy reach
// weapon) plus that weapon's +N. Sentinel's Halt rides Opportunity Attacks
// only, so it is off by default instead of tagging every melee hit.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import * as ogila from './fixtures/orc-zealot-barbarian';
import type { CharacterDocument, InventorySlot } from '../types';

const lookup = ogila.makeLookup(loadAllPacks({ srdWins: true }));

function pam(inventory: InventorySlot[], str = 12, dex = 18): CharacterDocument {
  return {
    id: 'pam',
    name: 'Pam',
    classes: [{ slug: 'fighter', level: 4, hpRolledPerLevel: [10, 6, 6, 6] }],
    species: { kind: 'species', slug: 'human', version: 1 },
    feats: [
      { kind: 'feat', slug: 'polearm-master', version: 1, choices: { asi: { ability: 'str' } } },
      { kind: 'feat', slug: 'sentinel', version: 1, choices: { asi: { ability: 'dex' } } }
    ],
    abilityScores: { str, dex, con: 14, int: 8, wis: 10, cha: 10 },
    proficienciesChosen: { skills: [] },
    inventory,
    spells: { known: [], prepared: [] },
    currentHp: 30,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {}
  };
}
const slot = (slug: string, equipped = true): InventorySlot => ({
  contentKind: 'item',
  contentSlug: slug,
  version: 1,
  equipped,
  attuned: equipped
});
const pole = (c: CharacterDocument) =>
  derive(c, lookup).actions.find((a) => a.id === 'feat/polearm-master/pam-pole-strike')!;

describe('2024 Polearm Master Pole Strike', () => {
  it('uses Strength even when Dexterity is higher', () => {
    const a = pole(pam([slot('spear')])); // STR 13, DEX 19
    expect(a.attackAbility).toBe('str');
    expect(a.attackBonus).toBe(3); // +1 STR, +2 PB
  });

  it('carries the wielded polearm’s magic bonus only while it is equipped', () => {
    expect(pole(ogila.CHARACTER)).toMatchObject({ attackBonus: 10, damageRolls: [{ formula: '1d4+6', type: 'bludgeoning' }] });
    const stowed: CharacterDocument = {
      ...ogila.CHARACTER,
      inventory: ogila.CHARACTER.inventory.map((s) =>
        s.contentSlug === 'elven-scorn' ? { ...s, equipped: false } : s
      )
    };
    expect(pole(stowed)).toMatchObject({ attackBonus: 9, damageRolls: [{ formula: '1d4+5', type: 'bludgeoning' }] });
  });

  it('Sentinel Halt is an off-by-default Opportunity Attack toggle', () => {
    const d = derive(pam([slot('spear')]), lookup);
    const spear = d.actions.find((a) => a.sourceContent.slug === 'spear')!;
    expect(spear.appliedModifiers.map((m) => m.modifierId)).not.toContain('sentinel-halt');
    expect(d.toggles.find((t) => t.id === 'sentinel-halt')).toMatchObject({ currentlyEnabled: false });
  });
});
