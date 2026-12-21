// An attunement weapon that isn't attuned vanished from the attacks table:
// the requiresAttunement rule gated every activity, including the attack.
// It is still a weapon — Elven Scorn unattuned is a plain halberd (1d10
// slashing, no +1, no 2d6 piercing), keeping its properties and mastery.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { weaponAttackRows } from '$lib/components/sheet/sheet-model';
import { loadAllPacks } from './setup/load-packs';
import * as ogila from './fixtures/orc-zealot-barbarian';
import type { CharacterDocument } from '../types';

const lookup = ogila.makeLookup(loadAllPacks({ srdWins: true }));
const unattuned: CharacterDocument = {
  ...ogila.CHARACTER,
  inventory: ogila.CHARACTER.inventory.map((s) => (s.contentSlug === 'elven-scorn' ? { ...s, attuned: false } : s))
};

describe('unattuned attunement weapon', () => {
  it('attacks as its base weapon', () => {
    const d = derive(unattuned, lookup);
    const scorn = d.actions.filter((a) => a.sourceContent.slug === 'elven-scorn' && a.attackBonus != null);
    expect(scorn).toHaveLength(1);
    // +5 STR +4 PB, no +1; 1d10 +5 STR +4 Heavy Weapon Mastery, no +1 / 2d6.
    expect(scorn[0]).toMatchObject({
      attackBonus: 9,
      damageRolls: [{ formula: '1d10+9', type: 'slashing' }],
      weaponMastery: 'cleave'
    });
    const row = weaponAttackRows(d, lookup).find((r) => r.name === 'Elven Scorn');
    expect(row).toMatchObject({ hit: '+9', damage: '1d10+9 Slashing' });
  });

  it('attuned, it keeps its own attack', () => {
    const d = derive(ogila.CHARACTER, lookup);
    expect(d.actions.find((a) => a.sourceContent.slug === 'elven-scorn')!.damageRolls).toEqual([
      { formula: '1d10+10', type: 'slashing' },
      { formula: '2d6', type: 'piercing' }
    ]);
  });
});
