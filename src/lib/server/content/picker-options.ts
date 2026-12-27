// Option lists for the character sheet's content pickers (feats, items,
// spells, subclasses, backgrounds).
//
// The sheet's page data carries only the options the sheet itself names
// (hover text for owned feats, items, spells); a picker fetches its whole
// list from GET /api/characters/[id]/options the first time it opens, and
// the sheet fetches entries for slugs an edit brings onto the sheet. Both
// paths build rows here, so they can't drift.
//
// Visibility — the same rule for every kind: pack rows + the character
// owner's own homebrew + every author the owner subscribes to + the packs
// the campaign's DM shares with it. Mirrors buildContentLookup so a picker
// can't show a slug the engine won't resolve.

import { and, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import { campaignPackGrantScope, packGrantFilter } from './lookup';

export const PICKER_KINDS = ['item', 'spell', 'feat', 'subclass', 'background'] as const;
export type PickerKind = (typeof PICKER_KINDS)[number];

interface HomebrewBadge {
  isHomebrew: boolean;
  isSubscribed: boolean;
  authorUserId: string | null;
}

interface OptionBase extends HomebrewBadge {
  slug: string;
  name: string;
  source: string;
  /** Unique picker key — slug+author so two homebrews with the same slug
   *  from different authors are distinct dropdown entries. */
  pickerId: string;
}

export interface ItemOption extends OptionBase {
  category: string;
  kindHint: string;
  requiresAttunement: boolean;
  weaponType: string | null;
  armorType: string | null;
  weight: number | null;
  cost: { value?: number; unit?: string } | string | number | null;
  damage: Array<{ dice: string; type: string }> | null;
  properties: string[];
  ac: number | { value?: number; calc?: string } | null;
  range: { value?: number; long?: number; units?: string } | null;
  rarity: string;
  charges: { max?: number; per?: string } | null;
  /** Weapon Mastery property (cleave, push, …) — feeds the mastery picker. */
  mastery: string | null;
  /** Prose — shipped only for entries the sheet names (see `described`). */
  description?: string;
}

export interface SpellOption extends OptionBase {
  level: number;
  school: string;
  castingTime: string;
  range: { value?: number; units?: string } | string | null;
  components: string[];
  duration: string | { value?: number; units?: string; concentration?: boolean } | null;
  concentration: boolean;
  ritual: boolean;
  buffable: boolean;
  classes: string[];
  attackKind: string | null;
  save: { ability: string; calc: string; value: number | null } | null;
  damage: Array<{ dice: string; type: string }> | null;
  description?: string;
}

export interface FeatOption extends OptionBase {
  category: string;
  prerequisite: string;
  /** The feat can be taken more than once (each copy keeps its picks). */
  repeatable: boolean;
  abilityChoices: string[];
  asiBudget: number | null;
  choices: {
    asi?: { bonus?: number; allowedAbilities?: string[] };
    skillProficiency?: { allowedSkills?: string[] };
    expertise?: { allowedSkills?: string[] | 'proficient' };
    savingThrow?: { allowedAbilities?: string[] };
    language?: { allowedLanguages?: string[] };
    toolProficiency?: { allowedTools?: string[] };
    /** Also the item spell-choice keys (allowedLevels, allowedClasses, …). */
    spell?: { picks?: number; level?: number; allowedSpells?: string[]; [key: string]: unknown };
    feature?: { allowedFeatures?: string[]; category?: string };
  } | null;
  description?: string;
}

export interface SubclassOption extends OptionBase {
  parentClass: string;
}

export interface BackgroundOption extends OptionBase {
  abilityChoices: string[];
  /** 2024 origin feat: the picker records it on the document
   *  (background.choices.originFeat) — derive() never infers it. */
  originFeat?: string;
}

export interface PickerOptionsByKind {
  item: ItemOption;
  spell: SpellOption;
  feat: FeatOption;
  subclass: SubclassOption;
  background: BackgroundOption;
}

export type PickerOption = PickerOptionsByKind[PickerKind];

/** The page-data keys the sheet reads each list from. */
export const PICKER_LIST_KEYS = {
  item: 'itemOptions',
  spell: 'spellOptions',
  feat: 'featOptions',
  subclass: 'subclassOptions',
  background: 'backgroundOptions'
} as const satisfies Record<PickerKind, string>;

export interface PickerScope {
  /** The character's owner — whose homebrew and subscriptions are visible. */
  ownerUserId: string | null;
  /** The campaign whose pack grants apply (the one the sheet is viewed in). */
  campaignId?: string;
}

/** Resolved once per request: the owner filter every kind's query shares. */
export interface ResolvedPickerScope {
  ownerUserId: string | null;
  filter: SQL;
}

export async function resolvePickerScope(scope: PickerScope): Promise<ResolvedPickerScope> {
  const owner = scope.ownerUserId;
  const subscribed = owner
    ? await db
        .select({ authorUserId: schema.homebrewSubscriptions.authorUserId })
        .from(schema.homebrewSubscriptions)
        .where(eq(schema.homebrewSubscriptions.userId, owner))
    : [];
  const subscribedAuthorIds = [...new Set(subscribed.map((r) => r.authorUserId))];
  const packScope = scope.campaignId ? await campaignPackGrantScope(scope.campaignId) : null;
  const clauses: SQL[] = [isNull(schema.content.ownerUserId)];
  if (owner) clauses.push(eq(schema.content.ownerUserId, owner));
  if (subscribedAuthorIds.length > 0) {
    clauses.push(inArray(schema.content.ownerUserId, subscribedAuthorIds));
  }
  if (packScope) clauses.push(packGrantFilter(packScope));
  return { ownerUserId: owner, filter: or(...clauses) as SQL };
}

export interface PickerQuery {
  /** Only these slugs (every visible author's row of each). Omit for the
   *  whole list. */
  slugs?: Iterable<string>;
  /** Ship `description` prose. The pickers never render it; the sheet's
   *  hovers for entries it names do. */
  described: boolean;
}

/** One kind's options, sorted the way its picker lists them. */
export async function pickerOptions<K extends PickerKind>(
  scope: ResolvedPickerScope,
  kind: K,
  query: PickerQuery
): Promise<Array<PickerOptionsByKind[K]>> {
  const slugs = query.slugs ? [...new Set(query.slugs)] : null;
  if (slugs && slugs.length === 0) return [];
  const where = [eq(schema.content.kind, kind), scope.filter];
  // SQLite caps bound parameters; a sheet names far fewer strings than
  // that, but fall back to an in-memory filter rather than fail.
  const SLUG_PARAM_MAX = 5000;
  if (slugs && slugs.length <= SLUG_PARAM_MAX) where.push(inArray(schema.content.slug, slugs));
  let rows = await db
    .select({
      slug: schema.content.slug,
      name: schema.content.name,
      source: schema.content.source,
      data: schema.content.data,
      ownerUserId: schema.content.ownerUserId
    })
    .from(schema.content)
    .where(and(...where));
  if (slugs && slugs.length > SLUG_PARAM_MAX) {
    const wanted = new Set(slugs);
    rows = rows.filter((r) => wanted.has(r.slug));
  }
  const build = BUILDERS[kind] as unknown as Builder<PickerOptionsByKind[K]>;
  const out = rows.map((r) => {
    const opt = build(JSON.parse(r.data as string), r.slug, query.described);
    return {
      slug: r.slug,
      name: r.name,
      source: r.source,
      ...opt,
      pickerId: `${r.slug}|${r.ownerUserId ?? ''}`,
      ...homebrewBadge(r.ownerUserId, scope.ownerUserId)
    } as PickerOptionsByKind[K];
  });
  return out.sort(SORTS[kind] as (a: PickerOptionsByKind[K], b: PickerOptionsByKind[K]) => number);
}

function homebrewBadge(ownerUserId: string | null, characterOwner: string | null): HomebrewBadge {
  if (ownerUserId === null) return { isHomebrew: false, isSubscribed: false, authorUserId: null };
  return {
    isHomebrew: true,
    isSubscribed: ownerUserId !== characterOwner,
    authorUserId: ownerUserId
  };
}

type Builder<T> = (
  data: Record<string, unknown>,
  slug: string,
  described: boolean
) => Omit<T, keyof OptionBase>;

function prose(data: { description?: unknown }, described: boolean): { description?: string } {
  if (!described) return {};
  return { description: typeof data.description === 'string' ? data.description : '' };
}

const BUILDERS: { [K in PickerKind]: Builder<PickerOptionsByKind[K]> } = {
  item(raw, _slug, described) {
    const data = raw as {
      category?: string;
      weaponType?: string;
      armorType?: string;
      requiresAttunement?: boolean | object;
      weight?: number;
      cost?: { value?: number; unit?: string } | string | number;
      damage?: Array<{ dice: string; type: string }> | string;
      damageType?: string;
      properties?: string[];
      ac?: number | { value?: number; calc?: string };
      range?: { value?: number; long?: number; units?: string };
      rarity?: string;
      charges?: { max?: number; per?: string };
      description?: string;
      mastery?: string;
    };
    // Homebrew weapons sometimes serialize damage as a single dice string
    // with `damageType` alongside (the rules-engine attack shape) instead
    // of the canonical `Array<{dice, type}>` the picker/template expects.
    // Normalize so downstream code can rely on one shape.
    const damage: Array<{ dice: string; type: string }> | null = Array.isArray(data.damage)
      ? data.damage
      : typeof data.damage === 'string' && data.damage.length > 0
        ? [{ dice: data.damage, type: data.damageType ?? '' }]
        : null;
    return {
      category: data.category ?? 'other',
      kindHint: data.weaponType ?? data.armorType ?? data.category ?? '',
      requiresAttunement: data.requiresAttunement === true,
      weaponType: data.weaponType ?? null,
      armorType: data.armorType ?? null,
      weight: typeof data.weight === 'number' ? data.weight : null,
      cost: data.cost ?? null,
      damage,
      properties: data.properties ?? [],
      ac: data.ac ?? null,
      range: data.range ?? null,
      rarity: data.rarity ?? '',
      charges: data.charges ?? null,
      mastery: typeof data.mastery === 'string' ? data.mastery : null,
      ...prose(data, described)
    };
  },
  spell(raw, _slug, described) {
    const data = raw as {
      level?: number;
      school?: string;
      castingTime?: string;
      range?: { value?: number; units?: string } | string;
      components?: string[];
      duration?: string | { value?: number; units?: string; concentration?: boolean };
      concentration?: boolean;
      ritual?: boolean;
      description?: string;
      classes?: string[];
      modifiers?: unknown[];
      activations?: unknown[];
      activities?: Array<{
        attack?: { ability?: string; range?: string };
        save?: { ability?: string; dc?: { calc?: string; value?: number } };
        damage?: { parts?: Array<{ dice: string; type: string }> };
      }>;
    };
    const act = data.activities?.[0];
    return {
      level: data.level ?? 0,
      school: data.school ?? '',
      castingTime: data.castingTime ?? '',
      range: data.range ?? null,
      components: data.components ?? [],
      duration: data.duration ?? null,
      concentration:
        data.concentration === true ||
        (typeof data.duration === 'object' && data.duration?.concentration === true),
      ritual: data.ritual === true,
      // Received buffs only take effect through the spell's modifiers[]
      // or activations[] (see derive's receivedBuffs pass); attack-only
      // spells would be inert entries in the Received Buffs picker.
      buffable:
        (Array.isArray(data.modifiers) && data.modifiers.length > 0) ||
        (Array.isArray(data.activations) && data.activations.length > 0),
      // Class spell lists — the item spell-choice picker filters on a
      // declaration's `allowedClasses` against these. Empty when the row
      // ships no class data (some homebrew) — consumers must treat that
      // as "unknown", not "no class".
      classes: Array.isArray(data.classes)
        ? data.classes.filter((c): c is string => typeof c === 'string').map((c) => c.toLowerCase())
        : [],
      attackKind: act?.attack ? `${act.attack.range ?? ''} attack` : null,
      save: act?.save?.ability
        ? { ability: act.save.ability, calc: act.save.dc?.calc ?? '', value: act.save.dc?.value ?? null }
        : null,
      // Damage dice shown in the popup come from the first activity's
      // damage block (mechanical numbers, no flavor). Save / attack same.
      damage: act?.damage?.parts ?? null,
      ...prose(data, described)
    };
  },
  feat(raw, _slug, described) {
    const data = raw as {
      category?: string;
      prerequisite?: string;
      abilityChoices?: string[];
      asiBudget?: number;
      choices?: FeatOption['choices'];
      repeatable?: boolean;
      description?: string;
    };
    return {
      category: data.category ?? '',
      prerequisite: data.prerequisite ?? '',
      repeatable: data.repeatable === true,
      abilityChoices: data.abilityChoices ?? [],
      asiBudget: data.asiBudget ?? null,
      choices: data.choices ?? null,
      ...prose(data, described)
    };
  },
  subclass(raw) {
    const data = raw as { parentClass?: string };
    return { parentClass: data.parentClass ?? '' };
  },
  background(raw) {
    const d = raw as { abilityChoices?: string[]; originFeat?: unknown };
    return {
      abilityChoices: d.abilityChoices ?? [],
      ...(typeof d.originFeat === 'string' && d.originFeat ? { originFeat: d.originFeat } : {})
    };
  }
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
const SORTS: { [K in PickerKind]: (a: PickerOptionsByKind[K], b: PickerOptionsByKind[K]) => number } = {
  item: byName,
  spell: (a, b) => a.level - b.level || a.name.localeCompare(b.name),
  feat: byName,
  subclass: byName,
  background: byName
};
