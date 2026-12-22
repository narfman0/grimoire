// Item bonuses that reach the headline numbers:
//   - `save.all` / `save.bonus.all` add to every saving throw (Cloak and
//     Ring of Protection; 26+ pack rows spell it one way or the other);
//   - `spell.dc.bonus` / `spellcasting.dc.bonus` raise the spell save DC
//     (and with it every spell save action), `attack.bonus.spell` the
//     headline spell attack;
//   - a bound weapon whose own activities aren't attacks (Enspelled
//     Weapon's cast-spell) still swings as its base weapon.

import { describe, it, expect, beforeAll } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import * as zealot from './fixtures/half-orc-zealot-barbarian';
import * as wizard from './fixtures/tortle-chronurgy-wizard';
import type { CharacterDocument, ContentRow, InventorySlot } from '../types';

let PACKS: Map<string, ContentRow>;
beforeAll(() => {
  PACKS = loadAllPacks();
});

function lookupWith(extras: ContentRow[]) {
  const map = new Map(extras.map((r) => [`${r.kind}/${r.slug}`, r]));
  return (ref: { kind: string; slug: string }) => map.get(`${ref.kind}/${ref.slug}`) ?? PACKS.get(`${ref.kind}/${ref.slug}`);
}

function item(slug: string, data: Record<string, unknown>): ContentRow {
  return { kind: 'item', slug, version: 1, name: slug, source: 'test', data };
}

function slot(slug: string, extra: Partial<InventorySlot> = {}): InventorySlot {
  return { contentKind: 'item', contentSlug: slug, version: 1, equipped: true, attuned: true, ...extra };
}

function withItems(c: CharacterDocument, slots: InventorySlot[]): CharacterDocument {
  return { ...c, inventory: [...c.inventory, ...slots] };
}

describe('save.all / save.bonus.all', () => {
  const CLOAK = item('test-cloak', {
    requiresAttunement: true,
    modifiers: [
      { kind: 'stat-modifier', target: 'save.all', mode: 'ADD', value: 1, appliesWhen: { requires: 'equipped:attuned' } }
    ]
  });
  const RING = item('test-ring', {
    requiresAttunement: true,
    modifiers: [
      { kind: 'stat-modifier', target: 'save.bonus.all', mode: 'ADD', value: 1, appliesWhen: { requires: 'equipped:attuned' } }
    ]
  });

  it('adds to every saving throw, and both spellings stack', () => {
    const lookup = lookupWith([CLOAK, RING]);
    const base = derive(zealot.CHARACTER, lookupWith([]));
    const one = derive(withItems(zealot.CHARACTER, [slot('test-cloak')]), lookup);
    const both = derive(withItems(zealot.CHARACTER, [slot('test-cloak'), slot('test-ring')]), lookup);
    for (const ab of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
      expect(one.stats.saves[ab].bonus).toBe(base.stats.saves[ab].bonus + 1);
      expect(both.stats.saves[ab].bonus).toBe(base.stats.saves[ab].bonus + 2);
    }
  });

  it('does nothing when the gate fails (not attuned)', () => {
    const lookup = lookupWith([CLOAK]);
    const base = derive(zealot.CHARACTER, lookupWith([]));
    const d = derive(withItems(zealot.CHARACTER, [slot('test-cloak', { attuned: false })]), lookup);
    expect(d.stats.saves.dex.bonus).toBe(base.stats.saves.dex.bonus);
  });

  it('the SRD Cloak of Protection adds +1 to saves', () => {
    const base = derive(zealot.CHARACTER, lookupWith([]));
    const d = derive(withItems(zealot.CHARACTER, [slot('cloak-of-protection')]), lookupWith([]));
    expect(d.stats.saves.wis.bonus).toBe(base.stats.saves.wis.bonus + 1);
  });
});

describe('item spell DC / spell attack bonuses in the headline numbers', () => {
  const FOCUS = item('test-focus', {
    requiresAttunement: true,
    modifiers: [
      { kind: 'stat-modifier', target: 'spell.dc.bonus', mode: 'ADD', value: 1, appliesWhen: { requires: 'equipped:attuned' } },
      { kind: 'stat-modifier', target: 'attack.bonus.spell', mode: 'ADD', value: 1, appliesWhen: { requires: 'equipped:attuned' } }
    ]
  });
  const CONCERTINA = item('test-concertina', {
    requiresAttunement: true,
    modifiers: [
      { kind: 'stat-modifier', target: 'spellcasting.dc.bonus', mode: 'ADD', value: 2, appliesWhen: { requires: 'equipped:attuned' } }
    ]
  });

  it('raises the spell save DC and spell attack', () => {
    const base = derive(wizard.CHARACTER, lookupWith([]));
    expect(base.stats.spellSaveDC).not.toBeNull();
    const d = derive(withItems(wizard.CHARACTER, [slot('test-focus')]), lookupWith([FOCUS]));
    expect(d.stats.spellSaveDC).toBe(base.stats.spellSaveDC! + 1);
    expect(d.stats.spellAttackBonus).toBe(base.stats.spellAttackBonus! + 1);
  });

  it('spellcasting.dc.bonus counts too, and spell save actions use the raised DC', () => {
    const base = derive(wizard.CHARACTER, lookupWith([]));
    const d = derive(withItems(wizard.CHARACTER, [slot('test-concertina')]), lookupWith([CONCERTINA]));
    expect(d.stats.spellSaveDC).toBe(base.stats.spellSaveDC! + 2);
    expect(d.stats.spellAttackBonus).toBe(base.stats.spellAttackBonus);
    const spellSave = d.actions.find((a) => a.saveDC && a.sourceContent?.kind === 'spell');
    if (spellSave) expect(spellSave.saveDC!.value).toBe(d.stats.spellSaveDC);
  });

  it('an unattuned focus leaves the numbers alone', () => {
    const base = derive(wizard.CHARACTER, lookupWith([]));
    const d = derive(withItems(wizard.CHARACTER, [slot('test-focus', { attuned: false })]), lookupWith([FOCUS]));
    expect(d.stats.spellSaveDC).toBe(base.stats.spellSaveDC);
    expect(d.stats.spellAttackBonus).toBe(base.stats.spellAttackBonus);
  });
});

describe('bound weapon with a cast-spell activity (Enspelled Weapon)', () => {
  const ENSPELLED = item('test-enspelled', {
    category: 'weapon',
    rarity: 'rare',
    requiresAttunement: true,
    charges: 6,
    baseWeaponFromChoice: true,
    choices: { baseWeapon: { label: 'Base weapon' }, spell: { label: 'Bound spell', allowedLevels: [2] } },
    activities: [
      { id: 'test-enspelled-cast', type: 'cast-spell', cost: 'action', chargeCost: 1, spell: { fromChoice: 'spell' } }
    ]
  });

  function zealotWith(s: InventorySlot): CharacterDocument {
    return {
      ...zealot.CHARACTER,
      conditions: [],
      inventory: [...zealot.CHARACTER.inventory.map((x) => ({ ...x, equipped: false })), s]
    };
  }

  it('realizes the base weapon attack next to the cast activity', () => {
    const d = derive(
      zealotWith(slot('test-enspelled', { choices: { baseWeapon: 'halberd', spell: 'misty-step' } })),
      lookupWith([ENSPELLED])
    );
    const attack = d.actions.find((a) => a.id === 'item/test-enspelled/test-enspelled-halberd-attack');
    expect(attack).toBeDefined();
    expect(attack!.type).toBe('attack');
    // Halberd: STR +3, martial proficiency +2, 1d10 slashing.
    expect(attack!.attackBonus).toBe(5);
    expect(attack!.damageRolls?.[0].formula).toMatch(/^1d10\+3$/);
  });

  // Regression: Flux's "Greatsword, +1" and "Maul, +1" are two slots of the
  // one +1 Weapon row; both attacks had the same id (the second shadowed
  // the first) and the sheet named both "+1 Weapon".
  it('two slots of one bound row are two attacks, named by their slots', () => {
    const PLUS1 = item('test-plus-1', {
      category: 'weapon',
      rarity: 'uncommon',
      baseWeaponFromChoice: true,
      choices: { baseWeapon: { label: 'Base weapon' } },
      modifiers: [
        { kind: 'stat-modifier', target: 'attack.bonus', mode: 'ADD', value: 1 },
        { kind: 'stat-modifier', target: 'damage.bonus', mode: 'ADD', value: 1 }
      ]
    });
    const c: CharacterDocument = {
      ...zealot.CHARACTER,
      conditions: [],
      inventory: [
        ...zealot.CHARACTER.inventory.map((x) => ({ ...x, equipped: false })),
        slot('test-plus-1', { attuned: false, name: 'Greatsword, +1', choices: { baseWeapon: 'greatsword' } }),
        slot('test-plus-1', { attuned: false, name: 'Maul, +1', choices: { baseWeapon: 'maul' } })
      ]
    };
    const d = derive(c, lookupWith([PLUS1]));
    const attacks = d.actions.filter((a) => a.sourceContent.slug === 'test-plus-1' && a.type === 'attack');
    expect(attacks.map((a) => a.id).sort()).toEqual([
      'item/test-plus-1/test-plus-1-greatsword-attack',
      'item/test-plus-1/test-plus-1-maul-attack'
    ]);
    expect(Object.fromEntries(attacks.map((a) => [a.itemLabel, a.damageRolls?.[0].type]))).toEqual({
      'Greatsword, +1': 'slashing',
      'Maul, +1': 'bludgeoning'
    });
    // Each slot's +1 reaches its own attack only: STR +3, PB +2, +1 (Flux
    // had +2 on both, one from each slot).
    for (const a of attacks) {
      expect(a.attackBonus, a.itemLabel).toBe(6);
      expect(a.damageRolls?.[0].formula, a.itemLabel).toBe('2d6+4');
    }
  });

  it('adds no attack without a base weapon pick', () => {
    const d = derive(zealotWith(slot('test-enspelled', { choices: { spell: 'misty-step' } })), lookupWith([ENSPELLED]));
    expect(d.actions.some((a) => a.id.startsWith('item/test-enspelled/') && a.type === 'attack')).toBe(false);
  });
});
