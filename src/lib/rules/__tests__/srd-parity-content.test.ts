// SRD 5.2 rows added or fixed bringing the party's D&D Beyond characters to
// parity (phase 2, content batch): the equipment chapter, Resilient's save
// proficiency, the Bard's level 6-20 features and Bardic Inspiration uses,
// and the Rogue's martial Finesse/Light weapons. Characters are synthetic.

import { describe, it, expect, beforeAll } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

let PACKS: Map<string, ContentRow>;
let lookup: ContentLookup;

beforeAll(() => {
  PACKS = loadAllPacks({ srdWins: true });
  lookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);
});

function pc(over: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'srd-parity',
    name: 'Parity',
    classes: [{ slug: 'fighter', level: 1, hpRolledPerLevel: [10] }],
    species: { kind: 'species', slug: 'human' },
    feats: [],
    abilityScores: { str: 14, dex: 16, con: 14, int: 10, wis: 12, cha: 8 },
    proficienciesChosen: {},
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 10,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    ...over
  };
}

function equipped(slug: string) {
  return { contentKind: 'item' as const, contentSlug: slug, version: 1, equipped: true, attuned: false };
}

const SRD_WEAPONS = [
  'club', 'dagger', 'greatclub', 'handaxe', 'javelin', 'light-hammer', 'mace', 'quarterstaff', 'sickle', 'spear',
  'dart', 'light-crossbow', 'shortbow', 'sling',
  'battleaxe', 'flail', 'glaive', 'greataxe', 'greatsword', 'halberd', 'lance', 'longsword', 'maul', 'morningstar',
  'pike', 'rapier', 'scimitar', 'shortsword', 'trident', 'warhammer', 'war-pick', 'whip',
  'blowgun', 'hand-crossbow', 'heavy-crossbow', 'longbow', 'musket', 'pistol'
];

describe('SRD equipment', () => {
  // Regression: the SRD pack had 19 of the 38 weapons, so Mace, Handaxe,
  // Flail, Warhammer, Light Hammer… resolved to nothing.
  it('has every simple and martial weapon, each with an attack and a mastery', () => {
    for (const slug of SRD_WEAPONS) {
      const row = PACKS.get(`item/${slug}`);
      expect(row?.source, slug).toBe('srd-5.2');
      expect(row!.data.category, slug).toBe('weapon');
      expect(typeof row!.data.mastery, slug).toBe('string');
      const acts = row!.data.activities as Array<{ type: string }>;
      expect(acts.some((a) => a.type === 'attack'), slug).toBe(true);
    }
  });

  it('a Mace attacks for 1d6 bludgeoning + STR', () => {
    const d = derive(pc({ inventory: [equipped('mace')] }), lookup);
    const mace = d.actions.find((a) => a.sourceContent.slug === 'mace')!;
    expect(mace.attackBonus).toBe(4); // STR +2, PB +2
    expect(mace.damageRolls?.[0]).toEqual({ formula: '1d6+2', type: 'bludgeoning' });
  });

  it('a Warhammer is versatile (1d10) with the Push mastery', () => {
    const row = PACKS.get('item/warhammer')!;
    expect(row.data).toMatchObject({ versatileDamage: '1d10', mastery: 'push', weaponType: 'martial-melee' });
  });

  it('Scale Mail is medium armor (14 + DEX, max 2)', () => {
    const d = derive(pc({ inventory: [equipped('scale-mail')] }), lookup);
    expect(d.stats.ac).toBe(16);
  });

  it('has ammunition, quiver, tools, gaming sets and instruments', () => {
    for (const slug of ['arrows', 'bolts', 'sling-bullets', 'quiver', 'tent', 'healers-kit', 'map-or-scroll-case']) {
      expect(PACKS.get(`item/${slug}`)?.source, slug).toBe('srd-5.2');
    }
    expect(PACKS.get('item/calligraphers-supplies')!.data).toMatchObject({ category: 'tool', toolType: 'artisan' });
    expect(PACKS.get('item/three-dragon-ante')!.data).toMatchObject({ toolType: 'gaming-set' });
    expect(PACKS.get('item/lute')!.data).toMatchObject({ toolType: 'musical-instrument' });
  });

  it('Holy Water is a thrown DEX save at DC 8 + DEX + PB for 2d8 radiant', () => {
    const d = derive(pc({ inventory: [equipped('holy-water')] }), lookup);
    const throwIt = d.actions.find((a) => a.sourceContent.slug === 'holy-water')!;
    expect(throwIt.saveDC).toEqual({ ability: 'dex', value: 13 }); // 8 + 3 + 2
    expect(throwIt.damageRolls?.[0]).toEqual({ formula: '2d8', type: 'radiant' });
  });
});

describe('Resilient (SRD 5.2)', () => {
  // Regression: the row declared only the +1, so the save proficiency was
  // never granted (Ray'Quasar's CON save +4 vs +8).
  it('grants proficiency in the chosen saving throw', () => {
    const base = derive(pc({ classes: [{ slug: 'wizard', level: 4, hpRolledPerLevel: [6, 4, 4, 4] }] }), lookup);
    const d = derive(
      pc({
        classes: [{ slug: 'wizard', level: 4, hpRolledPerLevel: [6, 4, 4, 4] }],
        feats: [{ kind: 'feat', slug: 'resilient', version: 1, choices: { asi: { ability: 'con' }, savingThrow: { ability: 'con' } } }]
      }),
      lookup
    );
    expect(base.stats.saves.con.proficient).toBe(false);
    expect(d.stats.abilities.con.score).toBe(15);
    expect(d.stats.saves.con.proficient).toBe(true);
    expect(d.stats.saves.con.bonus).toBe(4); // +2 CON, +2 PB
  });
});

describe('Bard (SRD 5.2)', () => {
  function bard(level: number, over: Partial<CharacterDocument> = {}): CharacterDocument {
    return pc({
      classes: [{ slug: 'bard', level, hpRolledPerLevel: [8, ...Array(level - 1).fill(5)] }],
      abilityScores: { str: 8, dex: 14, con: 12, int: 10, wis: 10, cha: 20 },
      proficienciesChosen: { skills: ['acrobatics', 'intimidation', 'performance', 'persuasion'] },
      ...over
    });
  }

  // Regression: the class table stopped at level 5, so the level-9
  // Expertise didn't exist (Freya: acrobatics 8 vs 12).
  it('gains a second Expertise at level 9', () => {
    const picks = { 'expertise-bard-9': { expertises: [{ skill: 'acrobatics' }, { skill: 'intimidation' }] } };
    const at8 = derive(bard(8, { featureChoices: picks }), lookup);
    const at9 = derive(bard(9, { featureChoices: picks }), lookup);
    expect(at8.stats.skills.acrobatics.expertise).toBe(false);
    expect(at9.stats.skills.acrobatics.expertise).toBe(true);
    expect(at9.stats.skills.intimidation.bonus).toBe(13); // CHA +5, 2 × PB 4
  });

  // Regression: uses were the Proficiency Bonus (4 at level 11); the rule
  // is the Charisma modifier (5 at CHA 20).
  it('has Charisma-modifier uses of Bardic Inspiration', () => {
    const d = derive(bard(3), lookup);
    const bi = d.resources.find((r) => r.id === 'feature/bardic-inspiration/bardic-inspiration')!;
    expect(bi.max).toBe(5);
  });
});

describe('Font of Inspiration (SRD 5.2)', () => {
  // Regression: Font of Inspiration added a second, short-rest pool next to
  // Bardic Inspiration's long-rest one; it now switches the one pool.
  it('leaves one Bardic Inspiration pool that recharges on a Short Rest', () => {
    const d = derive(
      pc({
        classes: [{ slug: 'bard', level: 11, hpRolledPerLevel: [8, ...Array(10).fill(5)] }],
        abilityScores: { str: 8, dex: 14, con: 12, int: 10, wis: 10, cha: 20 }
      }),
      lookup
    );
    const pools = d.resources.filter((r) => /inspiration/i.test(r.name));
    expect(pools).toHaveLength(1);
    expect(pools[0]).toMatchObject({ id: 'feature/bardic-inspiration/bardic-inspiration', max: 5, per: 'short-rest' });
  });
});

describe('Divine Order: Thaumaturge (SRD 5.2)', () => {
  // Regression: Thaumaturge offered a skill pick and no Wisdom bonus
  // (Deric: Arcana 3 vs 8, Religion -1 vs 4).
  it('adds the Wisdom modifier (min +1) to Arcana and Religion, with no skill pick', () => {
    const row = PACKS.get('feature/divine-order-thaumaturge')!;
    expect((row.data.choices as Record<string, unknown>).skillProficiencies).toBeUndefined();
    const cleric = (wis: number) =>
      derive(
        pc({
          classes: [{ slug: 'cleric', level: 1, hpRolledPerLevel: [8] }],
          abilityScores: { str: 10, dex: 10, con: 10, int: 8, wis, cha: 10 },
          featureChoices: { 'divine-order': { feature: { feature: 'divine-order-thaumaturge' } } }
        }),
        lookup
      ).stats.skills;
    const hi = cleric(20);
    expect(hi.arcana.bonus).toBe(-1 + 5);
    expect(hi.religion.bonus).toBe(-1 + 5);
    expect(hi.history.bonus).toBe(-1);
    expect(cleric(8).arcana.bonus).toBe(-1 + 1);
  });
});

describe('Cleric levels 6-20 (SRD 5.2)', () => {
  const cleric = (level: number, option?: string) =>
    pc({
      classes: [{ slug: 'cleric', level, hpRolledPerLevel: [8, ...Array(level - 1).fill(5)] }],
      abilityScores: { str: 14, dex: 10, con: 12, int: 10, wis: 18, cha: 10 },
      inventory: [equipped('mace')],
      ...(option ? { featureChoices: { 'blessed-strikes-cleric': { modifierFromChoice: { option } } } } : {})
    });

  // Regression: the class table stopped at level 5, so an 11th-level
  // cleric (Deric) had no Blessed Strikes and no slot for its pick.
  it('has Blessed Strikes at 7 and Divine Intervention at 10', () => {
    const table = (PACKS.get('class/cleric')!.data.features as Array<{ level: number; slug: string }>).map(
      (f) => `${f.level}:${f.slug}`
    );
    expect(table).toEqual(expect.arrayContaining(['7:blessed-strikes-cleric', '10:divine-intervention']));
    const menu = (PACKS.get('feature/blessed-strikes-cleric')!.data.choices as { modifierFromChoice: { options: Array<{ id: string }> } })
      .modifierFromChoice.options.map((o) => o.id);
    expect(menu).toEqual(['divine-strike', 'potent-spellcasting']);
  });

  it('Divine Strike adds 1d8 radiant to a weapon hit, 2d8 from level 14', () => {
    const rows = (lvl: number) =>
      derive(cleric(lvl, 'divine-strike'), lookup).actions.find((a) => a.sourceContent.slug === 'mace')!.damageRolls;
    expect(rows(11)).toEqual(expect.arrayContaining([expect.objectContaining({ formula: '1d8', type: 'radiant' })]));
    expect(rows(14)).toEqual(expect.arrayContaining([expect.objectContaining({ formula: '2d8', type: 'radiant' })]));
    const none = derive(cleric(11), lookup).actions.find((a) => a.sourceContent.slug === 'mace')!.damageRolls;
    expect(none?.some((r) => r.type === 'radiant')).toBe(false);
  });

  // Kribwynn's Divine Soul affinity (Good) needs a slot to land in.
  it('Divine Magic offers the five Divine Soul affinities', () => {
    const menu = (PACKS.get('feature/divine-magic')!.data.choices as { modifierFromChoice: { options: Array<{ id: string }> } })
      .modifierFromChoice.options.map((o) => o.id);
    expect(menu).toEqual(['good', 'evil', 'law', 'chaos', 'neutrality']);
  });
});

describe('class kits by edition and multiclass proficiencies (SRD 5.2)', () => {
  const kit = (classes: CharacterDocument['classes'], rulesEdition?: '2014' | '2024') =>
    derive(pc({ classes, ...(rulesEdition ? { rulesEdition } : {}) }), lookup).stats;

  // Regression: a 2014 bard (Filius) had no rapier, longsword, hand
  // crossbow or shortsword proficiency.
  it('a 2014 bard keeps the 2014 weapon list; a 2024 bard does not', () => {
    const b14 = kit([{ slug: 'bard', level: 1, hpRolledPerLevel: [8] }], '2014');
    expect(b14.weaponProficiencies).toEqual(expect.arrayContaining(['rapier', 'longsword', 'hand-crossbow', 'shortsword']));
    const b24 = kit([{ slug: 'bard', level: 1, hpRolledPerLevel: [8] }], '2024');
    expect(b24.weaponProficiencies).not.toContain('rapier');
  });

  it('a 2014 wizard has the 2014 short weapon list, not every simple weapon', () => {
    const w = kit([{ slug: 'wizard', level: 1, hpRolledPerLevel: [6] }], '2014');
    expect([...w.weaponProficiencies].sort()).toEqual(['dagger', 'dart', 'light-crossbow', 'quarterstaff', 'sling']);
  });

  // Regression: no class row declared multiclassProficiencies, so a
  // multiclass entry granted no armor or weapons at all.
  it('a fighter multiclass grants light/medium armor, shields and martial weapons; a sorcerer none', () => {
    const s = kit([
      { slug: 'wizard', level: 3, hpRolledPerLevel: [6, 4, 4] },
      { slug: 'fighter', level: 1, hpRolledPerLevel: [6] }
    ]);
    expect(s.armorProficiencies).toEqual(expect.arrayContaining(['light', 'medium', 'shield']));
    expect(s.armorProficiencies).not.toContain('heavy');
    expect(s.weaponProficiencies).toEqual(expect.arrayContaining(['simple', 'martial']));
    const r = kit([
      { slug: 'rogue', level: 3, hpRolledPerLevel: [8, 5, 5] },
      { slug: 'sorcerer', level: 1, hpRolledPerLevel: [4] }
    ]);
    expect(r.armorProficiencies).toEqual(['light']);
  });
});

describe('Rogue (SRD 5.2) weapon proficiency', () => {
  // Regression: the martial Finesse/Light subset was a tag the engine
  // doesn't read, so a rogue's Rapier lost the proficiency bonus (Lando +4
  // vs +8).
  it('is proficient with the rapier', () => {
    const d = derive(
      pc({ classes: [{ slug: 'rogue', level: 5, hpRolledPerLevel: [8, 5, 5, 5, 5] }], inventory: [equipped('rapier')] }),
      lookup
    );
    const rapier = d.actions.find((a) => a.sourceContent.slug === 'rapier')!;
    expect(rapier.attackBonus).toBe(6); // DEX +3, PB +3
  });
});
