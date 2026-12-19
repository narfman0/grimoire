import { describe, it, expect } from 'vitest';
import { derive } from '$lib/rules/derive';
import { loadAllPacks } from '$lib/rules/__tests__/setup/load-packs';
import * as ray from '$lib/rules/__tests__/fixtures/tortle-chronurgy-wizard';
import {
  advancementLabel,
  carryingCapacity,
  featuresAndTraits,
  fmtWeight,
  headerInfo,
  inventoryRows,
  totalCarriedWeight
} from './sheet-model';

const PACKS = loadAllPacks();
const lookup = ray.makeLookup(PACKS);
const derived = derive(ray.CHARACTER, lookup);

describe('sheet-model (Ray)', () => {
  it('header: display names and milestone advancement', () => {
    const h = headerInfo(ray.CHARACTER, lookup);
    expect(h.classLevel).toBe('Wizard 11');
    expect(h.classes[0].subclassName).toBe('Chronurgy Magic');
    expect(h.species).toBe('Tortle');
    expect(h.background).toBe('Custom Background');
    expect(h.experience).toBe('(Milestone)');
    expect(advancementLabel({ advancement: { mode: 'xp', xp: 6500 } })).toBe('6,500 XP');
    expect(advancementLabel({})).toBeNull();
  });

  it('inventory: name overrides, quantities, weight overrides and custom slots', () => {
    const rows = inventoryRows(ray.CHARACTER, lookup);
    expect(rows).toHaveLength(ray.CHARACTER.inventory.length);
    const knock = rows.find((r) => r.slot.contentSlug === 'scroll-of-knock')!;
    expect(knock.name).toBe('spell scroll of knock');
    const rations = rows.find((r) => r.slot.contentSlug === 'rations')!;
    expect(rations.quantity).toBe(10);
    expect(fmtWeight(rations.totalWeight)).toBe('20 lb.');
    const amulet = rows.find((r) => r.slot.contentSlug === 'amulet-of-health')!;
    expect(fmtWeight(amulet.totalWeight)).toBe('--'); // weight zeroed on the slot
    const custom = rows.find((r) => r.custom)!;
    expect(custom.name).toBe('scrolls');
    expect(custom.missing).toBe(false);
    expect(fmtWeight(rows.find((r) => r.slot.contentSlug === 'potion-of-healing')!.totalWeight)).toBe('0.5 lb.');
    expect(totalCarriedWeight(rows)).toBe(151);
  });

  it('carrying capacity scales with STR and size', () => {
    expect(carryingCapacity(6, 'medium')).toEqual({ encumbered: 90, pushDragLift: 180 });
    expect(carryingCapacity(6, 'large')).toEqual({ encumbered: 180, pushDragLift: 360 });
    expect(carryingCapacity(10, 'tiny')).toEqual({ encumbered: 75, pushDragLift: 150 });
  });

  it('features & traits: class/subclass/species/feats with uses, costs and choices', () => {
    const sections = featuresAndTraits(ray.CHARACTER, derived, lookup);
    const byTitle = new Map(sections.map((s) => [s.title, s]));
    const wizard = byTitle.get('Wizard Features')!;
    const names = wizard.entries.map((e) => e.name);
    expect(names).toContain('Arcane Recovery');
    expect(names).toContain('Chronurgy Magic');
    expect(names).not.toContain('Spell Mastery'); // level 18
    const stasis = wizard.entries.find((e) => e.name === 'Momentary Stasis')!;
    expect(stasis.level).toBe(6);
    expect(stasis.badges).toEqual(['5 / Long Rest', '1 Action']);
    const abeyance = wizard.entries.find((e) => e.name === 'Arcane Abeyance')!;
    expect(abeyance.badges).toEqual(['1 / Short Rest', 'Special']);
    const shift = wizard.entries.find((e) => e.name === 'Chronal Shift')!;
    expect(shift.badges).toEqual(['2 / Long Rest', '1 Reaction']);
    const scholar = wizard.entries.find((e) => e.key.endsWith(':scholar'))!;
    expect(scholar.choices).toEqual(['Expertise: Arcana']);

    const species = byTitle.get('Tortle Species Traits')!;
    const shell = species.entries.find((e) => e.name === 'Shell Defense')!;
    expect(shell.badges).toEqual(['Withdraw: 1 Action', 'Emerge: 1 Bonus Action']);
    expect(species.entries.find((e) => e.name === 'Choices')!.choices).toEqual(['Skill: Survival']);

    const feats = byTitle.get('Feats')!;
    const adept = feats.entries.find((e) => e.name === 'Metamagic Adept')!;
    expect(adept.choices).toEqual(['Extended Spell', 'Twinned Spell']);
    expect(adept.badges).toContain('Sorcery Points (Metamagic Adept): 2 / Long Rest');
    const expert = feats.entries.find((e) => e.key.startsWith('feat:skill-expert'))!;
    expect(expert.choices).toEqual(['+1 INT', 'Skill: Acrobatics', 'Expertise: Arcana']);
  });
});
