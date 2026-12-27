// Regressions from the December 2026 sheet report on Dratheous (Eldritch
// Knight 12, Magic Initiate: Druid, Dueling, a +1 quarterstaff).

import { beforeAll, describe, expect, it } from 'vitest';
import { featuresAndTraits, inventoryByContainer, inventoryRows, spellTable, weaponAttackRows } from '$lib/components/sheet/sheet-model';
import { FeatChoicesSchema } from '$lib/server/content/schemas';
import { CharacterDocument as CharacterDocumentSchema } from '$lib/server/api/schemas';
import * as eldritch from './fixtures/goliath-eldritch-knight-fighter';
import { applyUpcast } from '../upcast';
import { derive } from '../derive';
import { applyVitalsOps, vitalsLimitsFrom, vitalsOf } from '../vitals-ops';
import { loadAllPacks } from './setup/load-packs';
import type { CharacterDocument, ContentLookup, ContentRow } from '../types';

let packs: Map<string, ContentRow>;
let lookup: ContentLookup;
const put = (row: Partial<ContentRow> & { kind: string; slug: string; data: Record<string, unknown> }) =>
  packs.set(`${row.kind}/${row.slug}`, { version: 1, name: row.slug, source: 'test', ...row } as ContentRow);

beforeAll(() => {
  packs = loadAllPacks({ srdWins: true });
  lookup = eldritch.makeLookup(packs);
});

const doc = (over: Partial<CharacterDocument> = {}): CharacterDocument => ({ ...eldritch.CHARACTER, ...over });
const on = (id: string, variant?: string) => ({ activations: { [id]: { active: true, ...(variant ? { variant } : {}) } } });

describe('versatile weapons', () => {
  it('adds the two-handed line, without Dueling', () => {
    const colossus = weaponAttackRows(derive(doc(), lookup), lookup).find((r) => r.name === 'Colossus')!;
    expect(colossus.damage).toBe('1d6+8 Bludgeoning');
    expect(colossus.versatile).toBe('1d8+6 Bludgeoning'); // 5 STR + 1 magic
    const javelin = weaponAttackRows(derive(doc(), lookup), lookup).find((r) => r.name === 'Javelin')!;
    expect(javelin.versatile).toBeUndefined();
  });
});

describe('Shillelagh as an activation', () => {
  it('offers only clubs and quarterstaffs', () => {
    const act = derive(doc(), lookup).availableActivations.find((a) => a.id === 'shillelagh-active')!;
    expect(act).toMatchObject({ active: false, cost: 'bonus', duration: '1 minute' });
    expect(act.variants?.map((v) => v.id)).toEqual(['colossus']);
  });

  it("while on, the weapon's own attack carries it and the separate line goes", () => {
    const d = derive(doc(on('shillelagh-active', 'colossus')), lookup);
    const rows = weaponAttackRows(d, lookup);
    const colossus = rows.find((r) => r.name === 'Colossus')!;
    expect(colossus).toMatchObject({ hit: '+10', damage: '1d12+8 Bludgeoning', imbuedBy: 'Shillelagh' });
    expect(colossus.notes).toContain('Magical, Bludgeoning or Force');
    expect(colossus.versatile).toBeUndefined();
    expect(rows.some((r) => r.name.startsWith('Shillelagh Using'))).toBe(false);
    const spell = spellTable(doc(on('shillelagh-active', 'colossus')), d, lookup)
      .flatMap((g) => g.rows)
      .find((r) => r.slug === 'shillelagh')!;
    expect(spell).toMatchObject({ saveAtk: '+10', effect: '1d12+8 Bludgeoning' });
  });

  it('imbues one weapon only', () => {
    const inventory = eldritch.CHARACTER.inventory.map((s) =>
      s.contentSlug === 'quarterstaff' ? { ...s, equipped: true } : s
    );
    const attacks = (over: Partial<CharacterDocument>) =>
      weaponAttackRows(derive(doc({ inventory, ...over }), lookup), lookup);
    const rows = attacks(on('shillelagh-active', 'quarterstaff'));
    expect(rows.find((r) => r.name === 'Quarterstaff')!.damage).toMatch(/^1d12/);
    expect(rows.find((r) => r.name === 'Colossus')!.damage).toBe('1d6+8 Bludgeoning');
  });
});

describe("a feat's own casting ability", () => {
  it('Magic Initiate (WIS) heals with WIS while the class casts with INT', () => {
    const d = derive(doc(), lookup);
    const word = d.actions.find((a) => a.sourceContent.slug === 'healing-word')!;
    expect(word).toMatchObject({ healing: '2d4+1', castingAbility: 'wis' });
    expect(applyUpcast(word, 2).healing).toBe('4d4+1');
    expect(d.stats.spellcastingAbility).toBe('int');
    const row = spellTable(doc(), d, lookup).flatMap((g) => g.rows).find((r) => r.slug === 'healing-word')!;
    expect(row.effect).toBe('2d4+1 Healing');
  });

  it('moves save DC and attack by the difference in modifiers', () => {
    put({
      kind: 'spell',
      slug: 'test-save',
      data: { level: 0, activities: [{ id: 'c', type: 'save', name: 'Test', cost: 'action', save: { ability: 'dex' }, damage: { parts: [{ dice: '1d6', type: 'fire' }] } }] }
    });
    const feats = eldritch.CHARACTER.feats.map((f) =>
      f.slug === 'magic-initiate' ? { ...f, choices: { spell: { spells: ['test-save'], ability: 'wis' } } } : f
    );
    const d = derive(doc({ feats }), lookup);
    expect(d.stats.spellSaveDC).toBe(16);
    const row = spellTable(doc({ feats }), d, lookup).flatMap((g) => g.rows).find((r) => r.slug === 'test-save')!;
    expect(row).toMatchObject({ saveAtk: 'DEX 13', effect: '1d6 Fire' });
  });

  it('gives the level 1 pick its free cast when the feat declares one', () => {
    const feat = packs.get('feat/magic-initiate')!;
    const before = feat.data;
    feat.data = { ...before, choices: { spell: { picks: 3, freeCast: { per: 'long-rest', uses: 1 } } } };
    try {
      const d = derive(doc(), lookup);
      expect(d.resources.filter((r) => r.id.startsWith('free-cast/magic-initiate/'))).toEqual([
        expect.objectContaining({ id: 'free-cast/magic-initiate/healing-word', max: 1, per: 'long-rest' })
      ]);
      const row = spellTable(doc(), d, lookup).flatMap((g) => g.rows).find((r) => r.slug === 'healing-word')!;
      expect(row.notes.startsWith('1 / Long Rest')).toBe(true);
    } finally {
      feat.data = before;
    }
  });
});

describe('content gaps', () => {
  it("lists a spell without a content row under its own heading, not as a cantrip", () => {
    const spells = {
      known: [...eldritch.CHARACTER.spells.known, { kind: 'spell', slug: 'no-such-spell' }],
      prepared: eldritch.CHARACTER.spells.prepared
    };
    const groups = spellTable(doc({ spells }), derive(doc({ spells }), lookup), lookup);
    expect(groups[0]).toMatchObject({ level: -1, label: 'Not found (missing content)' });
    expect(groups[0].rows.map((r) => r.slug)).toContain('no-such-spell');
    expect(groups.find((g) => g.level === 0)!.rows.map((r) => r.slug)).not.toContain('no-such-spell');
  });

  it("does not hand a subclass another subclass's feature that shares its slug", () => {
    put({ kind: 'subclass', slug: 'war-magic', data: { parentClass: 'fighter', subclassFeatures: [{ name: 'War Magic', level: 2 }] } });
    put({
      kind: 'feature',
      slug: 'war-magic',
      data: { ownerKind: 'subclass', ownerSlug: 'eldritch-knight', activities: [{ id: 'war-magic', type: 'utility', name: 'War Magic', cost: 'free' }] }
    });
    const classes = [{ ...eldritch.CHARACTER.classes[0], subclass: 'war-magic' }];
    expect(derive(doc({ classes }), lookup).actions.some((a) => a.sourceContent.slug === 'war-magic')).toBe(false);
  });

  it('loads optional features and lists them', () => {
    put({
      kind: 'feature',
      slug: 'test-circle',
      name: 'Test Circle',
      data: { activities: [{ id: 'start', type: 'utility', name: 'Start a Circle', cost: 'action' }] }
    });
    const d = doc({ optionalFeatures: [{ kind: 'feature', slug: 'test-circle' }] });
    const derived = derive(d, lookup);
    expect(derived.actions.some((a) => a.name === 'Start a Circle')).toBe(true);
    const section = featuresAndTraits(d, derived, lookup).find((s) => s.key === 'optional')!;
    expect(section.entries.map((e) => e.name)).toEqual(['Test Circle']);
  });
});

describe('containers', () => {
  it('groups items under the container they are in, loose ones first', () => {
    const slot = (name: string, container?: string) => ({
      contentKind: 'custom', contentSlug: name, name, equipped: false, attuned: false, ...(container ? { container } : {})
    });
    const inventory = [slot('rope', 'Backpack'), slot('sword'), slot('gem', 'Pouch'), slot('oil', 'Backpack')];
    const parsed = CharacterDocumentSchema.parse(doc({ inventory }));
    const shown = inventoryByContainer(inventoryRows(parsed as CharacterDocument, lookup));
    expect(shown.map((s) => [s.row.name, s.row.index, s.heading])).toEqual([
      ['sword', 1, null],
      ['rope', 0, { name: 'Backpack', count: 2 }],
      ['oil', 3, null],
      ['gem', 2, { name: 'Pouch', count: 1 }]
    ]);
  });
});

describe('what the API keeps', () => {
  it('a document keeps enemies, optional features and where a feat was taken', () => {
    const d = doc({ optionalFeatures: [{ kind: 'feature', slug: 'x' }], details: { enemies: 'King Camden' } });
    const parsed = CharacterDocumentSchema.parse(d);
    expect(parsed.details?.enemies).toBe('King Camden');
    expect(parsed.optionalFeatures).toEqual([{ kind: 'feature', slug: 'x' }]);
    expect(parsed.feats.find((f) => f.slug === 'lucky')?.gainedAt).toBe('Fighter 12');
  });

  it("an imported feat keeps its spell pick's limits", () => {
    const spell = { label: 'Druid cantrip', allowedLevels: [0], allowedClasses: ['druid'], freeCast: { per: 'long-rest', uses: 1 } };
    expect(FeatChoicesSchema.parse({ spell }).spell).toEqual(spell);
  });
});

describe('activations that draw on a pool', () => {
  const withWrath = () => {
    put({
      kind: 'item',
      slug: 'colossus',
      name: 'Colossus',
      data: {
        ...packs.get('item/colossus')!.data,
        charges: { max: 6, recharge: { amount: '1d6', per: 'dawn' } },
        activations: [{ id: 'wrath', name: 'Wrath', condition: 'wrath', spendsResource: 'item/colossus/charges', resourceCost: 2 }]
      }
    });
    return derive(doc(), lookup);
  };

  it('starting one spends it, undo gives it back, and too little refuses', () => {
    const derived = withWrath();
    const limits = vitalsLimitsFrom(doc(), derived);
    const state = vitalsOf(doc({ resourcesSpent: {} }) as unknown as Record<string, unknown>);
    const start = applyVitalsOps(state, limits, [{ op: 'activate', id: 'wrath', on: true, spendUse: true }]);
    expect(start.state.resourcesSpent['item/colossus/charges']).toBe(2);
    const undone = applyVitalsOps(start.state, limits, start.undo);
    expect(undone.state.resourcesSpent['item/colossus/charges'] ?? 0).toBe(0);
    expect(undone.state.activations.wrath?.active ?? false).toBe(false);
    const low = vitalsOf(doc({ resourcesSpent: { 'item/colossus/charges': 5 } }) as unknown as Record<string, unknown>);
    expect(() => applyVitalsOps(low, limits, [{ op: 'activate', id: 'wrath', on: true, spendUse: true }])).toThrow(/not enough/);
  });
});
