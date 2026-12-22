import { describe, it, expect, beforeAll } from 'vitest';
import { derive } from '$lib/rules/derive';
import { loadAllPacks } from '$lib/rules/__tests__/setup/load-packs';
import * as chronurgy from '$lib/rules/__tests__/fixtures/tortle-chronurgy-wizard';
import * as zealot from '$lib/rules/__tests__/fixtures/half-orc-zealot-barbarian';
import type { ContentRow } from '$lib/rules/types';
import { dumpShape } from '../shape';

let PACKS: Map<string, ContentRow>;
beforeAll(() => {
  PACKS = loadAllPacks();
});

// Ray's numbers are party.test.ts's (the D&D Beyond sheet's).
describe('dumpShape', () => {
  it('flattens Ray (Wizard 11) to the sheet numbers', () => {
    const lookup = chronurgy.makeLookup(PACKS);
    const out = dumpShape(chronurgy.CHARACTER, derive(chronurgy.CHARACTER, lookup), lookup);

    expect(out).toMatchObject({
      level: 11,
      classes: [{ slug: 'wizard', level: 11, subclass: 'chronurgy-magic' }],
      ac: 17,
      maxHp: 90,
      initiative: 6,
      proficiencyBonus: 4,
      speeds: { walk: 30 },
      spellcasting: [{ source: 'wizard', ability: 'int', dc: 17, attack: 9 }],
      spellSlots: { '1': 4, '2': 3, '3': 3, '4': 3, '5': 2, '6': 1 }
    });
    expect(out.name).toBe(chronurgy.CHARACTER.name);
    expect(out.abilities.int).toEqual({ score: 20, mod: 5 });
    expect(out.abilities.con).toEqual({ score: 19, mod: 4 });
    expect(Object.keys(out.abilities)).toEqual(['str', 'dex', 'con', 'int', 'wis', 'cha']);
    expect(out.saves.int).toBe(9);
    expect(out.skills.arcana).toBe(13);
    expect(out.skills.investigation).toBe(9);
    expect(Object.keys(out.skills)).toEqual([...Object.keys(out.skills)].sort());
    expect(out.passives).toEqual({ perception: 10, investigation: 19, insight: 10 });

    expect(out.attacks).toContainEqual({ name: 'Fire Bolt', toHit: 9, damage: '3d10 fire' });
    expect(out.attacks).toContainEqual({ name: 'Quarterstaff', toHit: 2, damage: '1d6-2 bludgeoning' });
    expect(out.attacks.find((a) => a.name === 'Dagger')).toBeUndefined();

    expect(out.resources).toContainEqual({ id: 'feature/momentary-stasis/momentary-stasis', name: 'Momentary Stasis', max: 5 });
    expect(out.resources.map((r) => r.id)).toEqual(out.resources.map((r) => r.id).sort());
    expect(out.features).toEqual([...out.features].sort((a, b) => a.localeCompare(b)));
    expect(out.features).toContain('Arcane Recovery');
    expect(out.features).not.toContain('Chronurgy Magic');
    expect(out.warnings?.some((w) => w.startsWith('prepared-spells-over-limit:'))).toBe(true);
    // Plain JSON: survives a round trip unchanged.
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });

  it('gives a non-caster no spellcasting, no slots and no warnings key when clean', () => {
    const lookup = zealot.makeLookup(PACKS);
    const d = derive(zealot.CHARACTER, lookup);
    const out = dumpShape(zealot.CHARACTER, d, lookup);
    expect(out).toMatchObject({ level: 3, ac: 13, maxHp: 32, proficiencyBonus: 2 });
    expect(out.abilities.str).toEqual({ score: 17, mod: 3 });
    expect(out.spellcasting).toEqual([]);
    expect(out.spellSlots).toEqual({});
    if (d.validations.length === 0) expect(out).not.toHaveProperty('warnings');
  });
});
