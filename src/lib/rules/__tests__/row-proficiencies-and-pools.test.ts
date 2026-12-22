// Regressions found reconciling a Tortle Chronurgy wizard's sheet with its
// D&D Beyond export:
//
//   1. Class rows' `armorProficiencies` / `weaponProficiencies` /
//      `toolProficiencies` and species / background `languages` arrays were
//      never read — a wizard had no weapon proficiencies and a tortle
//      didn't speak Common.
//   2. Use-counted activation declarations without a toggle `condition`
//      (Momentary Stasis, Arcane Abeyance) were dropped by the activation
//      walk and never became a resource.
//   3. The `resource.<pool>` stat-modifier target (Metamagic Adept's +2
//      sorcery points) had no consumer at all.
//   4. A menu pick recorded in the feature-pick shape
//      (`choices.feature.features`) on a row that declares the menu as
//      `modifierFromChoice` was silently dropped.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

const RAW_ROWS: Array<Omit<ContentRow, 'source'>> = [
  {
    kind: 'class',
    slug: 'wizard',
    version: 1,
    name: 'Wizard',
    data: {
      hitDie: 6,
      saves: ['int', 'wis'],
      armorProficiencies: [],
      weaponProficiencies: ['simple'],
      toolProficiencies: []
    }
  },
  {
    kind: 'class',
    slug: 'fighter',
    version: 1,
    name: 'Fighter',
    data: {
      hitDie: 10,
      saves: ['str', 'con'],
      armorProficiencies: ['light', 'medium', 'heavy', 'shield'],
      weaponProficiencies: ['simple', 'martial'],
      toolProficiencies: [],
      multiclassProficiencies: { armorProficiencies: ['light', 'medium', 'shield'], weaponProficiencies: ['martial'] }
    }
  },
  {
    kind: 'subclass',
    slug: 'chrono',
    version: 1,
    name: 'Chrono',
    data: { parentClass: 'wizard', features: [{ slug: 'stasis', level: 6 }, { slug: 'abeyance', level: 10 }] }
  },
  {
    kind: 'feature',
    slug: 'stasis',
    version: 1,
    name: 'Stasis',
    data: {
      ownerKind: 'subclass',
      ownerSlug: 'chrono',
      minLevel: 6,
      activations: [
        { id: 'stasis', name: 'Stasis', cost: 'action', uses: { max: 'max(1, intMod)', per: 'long-rest' } }
      ]
    }
  },
  {
    kind: 'feature',
    slug: 'abeyance',
    version: 1,
    name: 'Abeyance',
    data: {
      ownerKind: 'subclass',
      ownerSlug: 'chrono',
      minLevel: 10,
      activations: [{ id: 'abeyance', name: 'Abeyance', cost: 'special', uses: { max: 1, per: 'short-rest' } }]
    }
  },
  {
    kind: 'species',
    slug: 'shellfolk',
    version: 1,
    name: 'Shellfolk',
    data: { size: 'medium', speed: { walk: 30 }, languages: ['common'] }
  },
  {
    kind: 'background',
    slug: 'scribe',
    version: 1,
    name: 'Scribe',
    data: { languages: { count: 1, from: 'any' }, toolProficiencies: ['calligraphers-supplies'] }
  },
  {
    kind: 'feat',
    slug: 'adept',
    version: 1,
    name: 'Adept',
    data: {
      modifiers: [{ kind: 'stat-modifier', target: 'resource.sorcery-points', mode: 'ADD', value: 2 }],
      choices: {
        modifierFromChoice: {
          picks: 2,
          options: ['extended-spell', 'twinned-spell', 'quickened-spell'].map((id) => ({
            id,
            label: id,
            modifiers: [
              {
                kind: 'action-modifier',
                id: `adept-${id}`,
                name: `Adept: ${id}`,
                defaultEnabled: false,
                appliesTo: { activityType: 'cast' },
                effects: [{ target: `tag.metamagic.${id}`, mode: 'OVERRIDE', value: true }]
              }
            ]
          }))
        }
      }
    }
  },
  {
    kind: 'feature',
    slug: 'font',
    version: 1,
    name: 'Font',
    data: {
      activities: [
        { id: 'sorcery-points', name: 'Sorcery Points', type: 'utility', cost: 'free', uses: { max: 3, per: 'long-rest' } }
      ]
    }
  },
  {
    kind: 'feat',
    slug: 'font-feat',
    version: 1,
    name: 'Font Feat',
    data: { features: ['font'] }
  }
];

const ROWS: ContentRow[] = RAW_ROWS.map((r) => ({ ...r, source: 'test' }));
const MAP = new Map(ROWS.map((r) => [`${r.kind}/${r.slug}`, r]));
const lookup: ContentLookup = (ref) => MAP.get(`${ref.kind}/${ref.slug}`);

function wizard(level: number, extra: Partial<CharacterDocument> = {}): CharacterDocument {
  return {
    id: 'probe',
    name: 'Probe',
    classes: [{ slug: 'wizard', level, subclass: 'chrono', hpRolledPerLevel: [6, ...Array(level - 1).fill(4)] }],
    species: { kind: 'species', slug: 'shellfolk' },
    background: { kind: 'background', slug: 'scribe' },
    feats: [],
    abilityScores: { str: 6, dex: 12, con: 14, int: 20, wis: 10, cha: 9 },
    proficienciesChosen: { languages: ['draconic'] },
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 40,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    ...extra
  };
}

describe('row-level proficiencies and languages', () => {
  it("grants the starting class's weapon proficiencies", () => {
    const d = derive(wizard(11), lookup);
    expect(d.stats.weaponProficiencies).toEqual(['simple']);
    expect(d.stats.armorProficiencies).toEqual([]);
  });

  it('merges species languages with chosen ones', () => {
    const d = derive(wizard(11), lookup);
    expect(d.stats.languages).toEqual(['common', 'draconic']);
  });

  it('ignores a non-array languages declaration but reads background tools', () => {
    const d = derive(wizard(11), lookup);
    expect(d.stats.tools).toContain('calligraphers-supplies');
  });

  it('grants only multiclassProficiencies for a secondary class', () => {
    const c = wizard(5);
    c.classes.push({ slug: 'fighter', level: 1, hpRolledPerLevel: [6] });
    const d = derive(c, lookup);
    expect(d.stats.weaponProficiencies).toEqual(['martial', 'simple']);
    expect(d.stats.armorProficiencies).toEqual(['light', 'medium', 'shield']);
  });

  // Multiclassing never grants the new class's saving throws (Lando, a
  // Rogue 10 / Sorcerer 1, showed CON and CHA proficient).
  it('takes saving throws from the starting class only', () => {
    const c = wizard(5);
    c.classes.push({ slug: 'fighter', level: 1, hpRolledPerLevel: [6] });
    const d = derive(c, lookup);
    const proficient = (Object.keys(d.stats.saves) as Array<keyof typeof d.stats.saves>)
      .filter((ab) => d.stats.saves[ab].proficient)
      .sort();
    expect(proficient).toEqual(['int', 'wis']);
  });
});

describe('condition-less use-counted activations become resources', () => {
  it('emits Stasis with max = INT mod and Abeyance 1 / short rest at level 10+', () => {
    const d = derive(wizard(11), lookup);
    const stasis = d.resources.find((r) => r.id === 'feature/stasis/stasis');
    expect(stasis).toMatchObject({ max: 5, used: 0, per: 'long-rest', cost: 'action' });
    const abeyance = d.resources.find((r) => r.id === 'feature/abeyance/abeyance');
    expect(abeyance).toMatchObject({ max: 1, per: 'short-rest', cost: 'special' });
  });

  it('respects feature minLevel and spent counts', () => {
    const d = derive(wizard(6, { resourcesSpent: { 'feature/stasis/stasis': 2 } }), lookup);
    expect(d.resources.find((r) => r.id === 'feature/stasis/stasis')).toMatchObject({ used: 2 });
    expect(d.resources.find((r) => r.id === 'feature/abeyance/abeyance')).toBeUndefined();
  });

  it('floors the formula at 1 with a low INT', () => {
    const c = wizard(6);
    c.abilityScores.int = 8;
    const d = derive(c, lookup);
    expect(d.resources.find((r) => r.id === 'feature/stasis/stasis')?.max).toBe(1);
  });
});

describe('resource.<pool> grants', () => {
  it('creates a standalone pool named after its source when none exists', () => {
    const d = derive(wizard(11, { feats: [{ kind: 'feat', slug: 'adept' }] }), lookup);
    const pool = d.resources.find((r) => r.id === 'feat/adept/resource/sorcery-points');
    expect(pool).toMatchObject({ name: 'Sorcery Points (Adept)', max: 2, per: 'long-rest' });
  });

  it('raises an existing pool of the same id instead', () => {
    const d = derive(
      wizard(11, { feats: [{ kind: 'feat', slug: 'font-feat' }, { kind: 'feat', slug: 'adept' }] }),
      lookup
    );
    expect(d.resources.find((r) => r.id === 'feature/font/sorcery-points')?.max).toBe(5);
    expect(d.resources.find((r) => r.id === 'feat/adept/resource/sorcery-points')).toBeUndefined();
  });
});

describe('modifierFromChoice picks recorded in the feature-pick shape', () => {
  it('synthesizes the picked options', () => {
    const d = derive(
      wizard(11, {
        feats: [
          { kind: 'feat', slug: 'adept', choices: { feature: { features: ['extended-spell', 'twinned-spell'] } } }
        ]
      }),
      lookup
    );
    const ids = d.toggles.map((t) => t.id).sort();
    expect(ids).toEqual(['adept-extended-spell', 'adept-twinned-spell']);
  });
});

describe('custom (free-text) inventory slots', () => {
  it('are skipped by derive with no content-missing warning, even when equipped', () => {
    const d = derive(
      wizard(11, {
        inventory: [
          { contentKind: 'custom', contentSlug: 'scrolls', name: 'scrolls', equipped: true, attuned: false },
          { contentKind: 'custom', contentSlug: 'lucky-coin', name: 'Lucky coin', equipped: false, attuned: false, quantity: 3 }
        ]
      }),
      lookup
    );
    expect(d.validations.filter((v) => v.code === 'content-missing')).toEqual([]);
  });
});
