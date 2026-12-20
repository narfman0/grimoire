// Weapon cantrips (`data.weaponCantrip` on a spell row): riders on weapon
// attacks (Booming Blade) and die-replacing variants (Shillelagh).

import { describe, it, expect, beforeAll } from 'vitest';
import { derive } from '../derive';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

let PACKS: Map<string, ContentRow>;
let lookup: ContentLookup;

// Booming-Blade-shaped rider cantrip (mechanics only).
const RIDER_CANTRIP: ContentRow = {
  kind: 'spell',
  slug: 'test-booming',
  version: 1,
  name: 'Test Booming',
  source: 'test',
  data: {
    level: 0,
    castingTime: 'action',
    components: ['s', 'm'],
    duration: '1 round',
    activities: [
      {
        id: 'test-booming-cast',
        type: 'attack',
        name: 'Cast Test Booming',
        cost: 'action',
        attack: { ability: 'spell', classification: 'spell', range: 'melee' }
      }
    ],
    weaponCantrip: {
      weapons: 'melee',
      riders: [
        { label: 'on hit', dice: '0', type: 'thunder', scalesWithCharacterLevel: { at5: '1d8', at11: '2d8', at17: '3d8' } },
        { label: 'if it moves', dice: '1d8', type: 'thunder', scalesWithCharacterLevel: { at5: '2d8', at11: '3d8', at17: '4d8' } }
      ]
    }
  }
};

// Magic-Initiate-shaped feat: three spell picks.
const PICK_FEAT: ContentRow = {
  kind: 'feat',
  slug: 'test-initiate',
  version: 1,
  name: 'Test Initiate',
  source: 'test',
  data: { choices: { spell: { picks: 3 } } }
};

beforeAll(() => {
  PACKS = loadAllPacks();
  PACKS.set('spell/test-booming', RIDER_CANTRIP);
  PACKS.set('feat/test-initiate', PICK_FEAT);
  lookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);
});

const slot = (slug: string, equipped = true) => ({
  contentKind: 'item' as const,
  contentSlug: slug,
  version: 1,
  equipped,
  attuned: false
});

function doc(over: Partial<CharacterDocument>): CharacterDocument {
  return {
    id: 'weapon-cantrips',
    name: 'Caster',
    classes: [{ slug: 'wizard', level: 12, hpRolledPerLevel: [6, ...Array(11).fill(4)] }],
    species: { kind: 'species', slug: 'human' },
    feats: [],
    abilityScores: { str: 16, dex: 14, con: 14, int: 16, wis: 10, cha: 8 },
    proficienciesChosen: { skills: [] },
    inventory: [slot('quarterstaff'), slot('longbow')],
    spells: {
      known: [{ kind: 'spell', slug: 'test-booming', version: 1 }],
      prepared: ['test-booming']
    },
    currentHp: 10,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {},
    ...over
  };
}

describe('weapon cantrip riders (Booming Blade)', () => {
  const riders = (level: number) => {
    const d = derive(
      doc({ classes: [{ slug: 'wizard', level, hpRolledPerLevel: [6, ...Array(level - 1).fill(4)] }] }),
      lookup
    );
    return {
      staff: d.actions.find((a) => a.sourceContent.slug === 'quarterstaff')!.cantripRiders,
      bow: d.actions.find((a) => a.sourceContent.slug === 'longbow')!.cantripRiders
    };
  };

  it('scales with character level and drops a rider that has no dice yet', () => {
    expect(riders(4).staff).toEqual([
      { spell: { kind: 'spell', slug: 'test-booming' }, name: 'Test Booming', damage: [{ formula: '1d8', type: 'thunder', label: 'if it moves' }] }
    ]);
    expect(riders(5).staff?.[0].damage.map((d) => d.formula)).toEqual(['1d8', '2d8']);
    expect(riders(12).staff?.[0].damage.map((d) => d.formula)).toEqual(['2d8', '3d8']);
  });

  it('rides melee weapon attacks only', () => {
    expect(riders(12).bow).toBeUndefined();
  });

  it('needs the cantrip: no riders when it is not known', () => {
    const d = derive(doc({ spells: { known: [], prepared: [] } }), lookup);
    expect(d.actions.find((a) => a.sourceContent.slug === 'quarterstaff')!.cantripRiders).toBeUndefined();
  });
});

describe('weapon cantrip variants (Shillelagh)', () => {
  const withShillelagh = (over: Partial<CharacterDocument> = {}) =>
    derive(
      doc({
        feats: [
          { kind: 'feat', slug: 'test-initiate', version: 1, choices: { spell: { spells: ['shillelagh', 'guidance', 'healing-word'] } } }
        ],
        ...over
      }),
      lookup
    );

  it('emits "Shillelagh Using <weapon>" with the level-scaled die and the weapon bonuses', () => {
    const d = withShillelagh();
    const staff = d.actions.find((a) => a.id === 'item/quarterstaff/quarterstaff-attack')!;
    const via = d.actions.find((a) => a.id === 'spell/shillelagh/via/item/quarterstaff/quarterstaff-attack')!;
    expect(via.name).toBe('Shillelagh Using Quarterstaff');
    expect(via.attackBonus).toBe(staff.attackBonus);
    expect(staff.damageRolls?.[0].formula).toBe('1d6+3');
    expect(via.damageRolls?.[0]).toEqual({ formula: '1d12+3', type: 'bludgeoning' }); // level 12 → d12
    expect(via.viaWeapon).toMatchObject({ slug: 'quarterstaff', name: 'Quarterstaff' });
    // Only clubs and quarterstaffs.
    expect(d.actions.some((a) => a.id.startsWith('spell/shillelagh/via/item/longbow'))).toBe(false);
  });

  it('uses the spellcasting ability when it is higher than the weapon ability', () => {
    // STR 10 (+0) vs INT 18 (+4): +4 to hit and damage on the variant.
    const d = withShillelagh({ abilityScores: { str: 10, dex: 10, con: 14, int: 18, wis: 10, cha: 8 } });
    const staff = d.actions.find((a) => a.id === 'item/quarterstaff/quarterstaff-attack')!;
    const via = d.actions.find((a) => a.id === 'spell/shillelagh/via/item/quarterstaff/quarterstaff-attack')!;
    expect(via.attackBonus).toBe(staff.attackBonus! + 4);
    expect(via.damageRolls?.[0].formula).toBe('1d12+4');
    expect(via.attackAbility).toBe('int');
  });
});
