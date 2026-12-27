// Zod schemas — single source of truth for request validation AND OpenAPI spec.
// Imported by route handlers (to validate) and by ./spec.ts (to register).

import { z } from 'zod';
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { SCOPE_NAMES } from '$lib/server/auth/token-scopes';

extendZodWithOpenApi(z);

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const Uuid = z.string().uuid().openapi({ example: '8a2f0b6e-1c4d-4f2a-9b3e-7d0e2c1b5a48' });

export const CampaignCode = z
  .string()
  .length(6)
  .regex(/^[2-9A-HJ-NP-Z]{6}$/, 'Crockford-style base32, no 0/O/1/I/L')
  .openapi({ example: 'ABCDEF', description: '6-char shareable campaign code.' });

export const DisplayName = z.string().trim().min(1).max(64);
export const CharacterName = z.string().trim().min(1).max(100);
export const CampaignName = z.string().trim().min(1).max(100);

// Timestamps cross the wire as unix-ms integers (matches drizzle `integer({ mode: 'timestamp_ms' })`).
export const TimestampMs = z.number().int().nonnegative();

// ---------------------------------------------------------------------------
// Pagination — shared limit/offset query params for collection endpoints.
// Generous defaults: collections stay "effectively unpaginated" for normal
// data volumes, but the response is bounded for pathological ones. Routes
// extend this via `.extend(PaginationQuery.shape)`.
// ---------------------------------------------------------------------------

export const PaginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).default(0)
});

// ---------------------------------------------------------------------------
// Error envelope (RFC 7807-ish, kept simple)
// ---------------------------------------------------------------------------

export const ErrorResponse = z
  .object({
    message: z.string(),
    code: z.string().optional(),
    requestId: z.string().optional()
  })
  .openapi('Error');

// ---------------------------------------------------------------------------
// Campaign
// ---------------------------------------------------------------------------

export const Campaign = z
  .object({
    id: Uuid,
    code: CampaignCode,
    name: CampaignName
  })
  .openapi('Campaign');

export const CreateCampaignRequest = z
  .object({
    name: CampaignName
  })
  .openapi('CreateCampaignRequest');

/** Per-campaign table permissions. All allow-by-default; the DM sends only
 *  the keys they want to change and omitted keys keep their current value.
 *  See $lib/server/auth/campaign-permissions for what each one gates — and
 *  note none of them can hand a player control of non-PC participants. */
export const CampaignPermissionsPatch = z
  .object({
    actForOthers: z.boolean().optional(),
    editOthersVitals: z.boolean().optional(),
    planForOthers: z.boolean().optional()
  })
  .openapi('CampaignPermissionsPatch');

export const UpdateCampaignRequest = z
  .object({
    name: CampaignName.optional(),
    permissions: CampaignPermissionsPatch.optional()
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'at least one field required' })
  .openapi('UpdateCampaignRequest');

export const CreateCampaignResponse = z
  .object({
    id: Uuid,
    code: CampaignCode
  })
  .openapi('CreateCampaignResponse');

// Join no longer accepts a body — the user's identity comes from their
// session, and their username doubles as the display name (Option A).
export const JoinCampaignRequest = z.object({}).openapi('JoinCampaignRequest');

// ---------------------------------------------------------------------------
// Character
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// CharacterDocument — full rules-engine input persisted alongside metadata.
// Mirrors `src/lib/rules/types.ts` CharacterDocument.
// ---------------------------------------------------------------------------

const AbilityScores = z.object({
  str: z.number().int(),
  dex: z.number().int(),
  con: z.number().int(),
  int: z.number().int(),
  wis: z.number().int(),
  cha: z.number().int()
});

const ContentRefSchema = z.object({
  kind: z.string(),
  slug: z.string(),
  version: z.number().int().positive().optional(),
  /** Homebrew author disambiguator — mirrors ContentRef.authorUserId in
   *  src/lib/rules/types.ts. Missing from the schema meant Zod stripped
   *  the stamp on every PATCH, so same-slug homebrew resolution silently
   *  degraded to the fallback path. */
  authorUserId: z.string().nullable().optional(),
  choices: z.record(z.string(), z.unknown()).optional(),
  /** Mirrors ContentRef.gainedAt ("Fighter 12"). */
  gainedAt: z.string().max(60).optional()
});

const ClassEntrySchema = z.object({
  slug: z.string(),
  level: z.number().int().min(1).max(20),
  subclass: z.string().optional(),
  hpRolledPerLevel: z.array(z.number().int().nonnegative())
});

const InventorySlotSchema = z.object({
  contentKind: z.string(),
  contentSlug: z.string(),
  version: z.number().int().positive().optional(),
  /** Homebrew author stamp — mirrors InventorySlot.authorUserId. Same
   *  Zod-strip hazard as ContentRefSchema.authorUserId above. */
  authorUserId: z.string().nullable().optional(),
  equipped: z.boolean(),
  attuned: z.boolean(),
  charges: z.number().int().nonnegative().optional(),
  slot: z.string().optional(),
  /** Player picks for the item row's `data.choices` slots — per-inventory-
   *  slot state (two copies of a Spell Scroll hold different spells).
   *  Mirrors InventorySlot.choices in src/lib/rules/types.ts. */
  choices: z.record(z.string(), z.unknown()).optional(),
  /** Spells held by a spell-storage item (Ring of Spell Storing). Mirrors
   *  InventorySlot.stored / StoredSpell in src/lib/rules/types.ts. */
  stored: z
    .array(
      z.object({
        slug: z.string(),
        level: z.number().int().min(0).max(9),
        dc: z.number().int().positive().optional(),
        attackBonus: z.number().int().optional(),
        label: z.string().optional()
      })
    )
    .optional(),
  /** Stack size (default 1). Mirrors InventorySlot.quantity. */
  quantity: z.number().int().nonnegative().optional(),
  /** Display-name override; the only name a `custom` slot has. */
  name: z.string().max(200).optional(),
  /** Per-unit weight override in lb (else the item row's data.weight). */
  weight: z.number().nonnegative().optional(),
  /** Mirrors InventorySlot.container. */
  container: z.string().max(200).optional()
});

const DetailText = z.string().max(20000).optional();

export const CharacterDocument = z
  .object({
    id: z.string(),
    name: z.string().min(1),
    alignment: z.string().optional(),
    classes: z.array(ClassEntrySchema).min(1),
    species: ContentRefSchema,
    subspecies: ContentRefSchema.optional(),
    background: ContentRefSchema.optional(),
    feats: z.array(ContentRefSchema),
    abilityScores: AbilityScores,
    proficienciesChosen: z.object({
      skills: z.array(z.string()).optional(),
      tools: z.array(z.string()).optional(),
      languages: z.array(z.string()).optional()
    }),
    inventory: z.array(InventorySlotSchema),
    spells: z.object({
      known: z.array(ContentRefSchema),
      prepared: z.array(z.string())
    }),
    currentHp: z.number().int().nonnegative(),
    tempHp: z.number().int().nonnegative(),
    hitDiceSpent: z.record(z.string(), z.number().int().nonnegative()),
    /** Death saving throw state — only meaningful when currentHp === 0. */
    deathSaves: z
      .object({
        successes: z.number().int().min(0).max(3),
        failures: z.number().int().min(0).max(3)
      })
      .optional(),
    conditions: z.array(z.string()),
    /** Stacking level for conditions that accumulate (e.g. exhaustion 1–10). */
    conditionStacks: z.record(z.string(), z.number().int().positive()).optional(),
    /** Round-scoped durations overlaid on `conditions`. The flat list above
     *  stays the source of truth for "is this condition on"; an entry here
     *  only records the round the DM expects it to lapse in, which raises a
     *  DM-confirmed expiry prompt at the start of that character's turn.
     *  See $lib/encounter/condition-timers. */
    conditionTimers: z
      .array(
        z.object({
          condition: z.string().min(1).max(60),
          untilRound: z.number().int().nonnegative()
        })
      )
      .max(40)
      .optional(),
    modifierToggles: z.record(z.string(), z.boolean()),
    /** Player picks for subclass-feature menus (Acolyte of Nature, Aspect
     *  of the Wilds, Battle Master maneuvers, Primal Order, etc.). Keyed
     *  by the feature row's slug. Engine reads via resolveChoicePicks in
     *  derive.ts; without this entry the picks were silently stripped on
     *  every PATCH. */
    featureChoices: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    /** Player picks declared on the subclass row itself (rare — most
     *  subclass picks live on the per-level feature row instead). */
    subclassChoices: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    /** Optional rules no class, species or feat grants. Mirrors
     *  CharacterDocument.optionalFeatures. */
    optionalFeatures: z.array(ContentRefSchema).max(50).optional(),
    /** Per-activation player state. Keyed by activation id from
     *  data.activations[].id on the source row. */
    activations: z
      .record(
        z.string(),
        z.object({
          active: z.boolean(),
          usesRemaining: z.number().int().nonnegative().optional(),
          variant: z.string().optional(),
          slot: z.number().int().min(1).max(9).optional(),
          activatedAtRound: z.number().int().nonnegative().optional()
        })
      )
      .optional(),
    receivedBuffs: z
      .array(
        z.object({
          id: z.string(),
          spellSlug: z.string(),
          slot: z.number().int().min(1).max(9).optional(),
          variant: z.string().optional(),
          sourceLabel: z.string().optional()
        })
      )
      .optional(),
    resourcesSpent: z.record(z.string(), z.number().int().nonnegative()).optional(),
    /** Per-turn action-economy slots — auto-reset on turn-rise + rest. */
    actionUsedThisRound: z.boolean().optional(),
    bonusActionUsedThisRound: z.boolean().optional(),
    reactionUsedThisRound: z.boolean().optional(),
    movementUsedThisRound: z.number().int().nonnegative().optional(),
    /** Active concentration target — free-text label for v0. */
    concentrating: z
      .object({
        label: z.string(),
        sinceRound: z.number().int().nonnegative().optional()
      })
      .nullable()
      .optional(),
    /** Action ids the player has pinned in the planner picker. */
    favoriteActionIds: z.array(z.string()).optional(),
    /** Currently-active polymorph form (Wild Shape, Polymorph, …). Mirrors
     *  PolymorphFormState in src/lib/rules/types.ts. Null/absent = base form. */
    polymorphForm: z
      .object({
        slug: z.string(),
        sourceContent: z.object({ kind: z.string(), slug: z.string() }),
        currentHp: z.number().int().nonnegative(),
        maxHp: z.number().int().nonnegative(),
        roundsRemaining: z.number().int().nonnegative().optional(),
        formSaveSource: z.enum(['base', 'form']).optional()
      })
      .nullable()
      .optional(),
    /** Companions the PC controls (familiar, Beast Master beast, drake, …).
     *  Mirrors CompanionState in src/lib/rules/types.ts. */
    companions: z
      .array(
        z.object({
          slug: z.string(),
          name: z.string(),
          sourceContent: z.object({ kind: z.string(), slug: z.string() }),
          currentHp: z.number().int().nonnegative(),
          maxHp: z.number().int().nonnegative(),
          status: z.enum(['summoned', 'dismissed']),
          sharesInitiative: z.boolean().optional(),
          /** This companion carries the rider — see Derived.mountEffects. */
          isMount: z.boolean().optional(),
          /** Owner-scaled statistics — CompanionScaling in rules/types.ts.
           *  Values are evaluateValue shapes (numbers, token strings,
           *  `{ perClass, table }` objects), so they stay `unknown`. */
          scaling: z
            .object({
              ac: z.unknown().optional(),
              maxHp: z.unknown().optional(),
              proficiencyBonus: z.unknown().optional(),
              attackBonus: z.unknown().optional(),
              damageBonus: z.unknown().optional(),
              saveDC: z.unknown().optional(),
              saveProficiencies: z.array(z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha'])).optional(),
              skillProficiencies: z.array(z.string()).optional()
            })
            .optional()
        })
      )
      .optional(),
    /** Portrait image URL — either a pre-generated gallery path (/portraits/*)
     *  or an uploaded portrait served via /api/portraits/[id]. */
    portrait: z.string().url().or(z.string().startsWith('/')).optional(),
    /** Advancement mode — the header's EXPERIENCE POINTS box. */
    advancement: z
      .object({
        mode: z.enum(['milestone', 'xp']),
        xp: z.number().int().nonnegative().optional()
      })
      .optional(),
    heroicInspiration: z.boolean().optional(),
    rulesEdition: z.enum(['2014', '2024']).optional(),
    currency: z
      .object({
        cp: z.number().int().nonnegative().optional(),
        sp: z.number().int().nonnegative().optional(),
        ep: z.number().int().nonnegative().optional(),
        gp: z.number().int().nonnegative().optional(),
        pp: z.number().int().nonnegative().optional()
      })
      .optional(),
    /** Free-text character details (appearance, backstory, personality…). */
    details: z
      .object({
        gender: DetailText,
        age: DetailText,
        size: DetailText,
        height: DetailText,
        weight: DetailText,
        faith: DetailText,
        skin: DetailText,
        eyes: DetailText,
        hair: DetailText,
        appearance: DetailText,
        backstory: DetailText,
        personalityTraits: DetailText,
        ideals: DetailText,
        bonds: DetailText,
        flaws: DetailText,
        alliesAndOrganizations: DetailText,
        enemies: DetailText,
        additionalNotes: DetailText
      })
      .optional()
  })
  .openapi('CharacterDocument');

/** Wire shape produced by serializeCharacter() in src/lib/server/serializers.ts. */
export const Character = z
  .object({
    id: Uuid,
    campaignId: Uuid.nullable(),
    ownerUserId: Uuid.nullable(),
    name: CharacterName,
    document: CharacterDocument.nullable(),
    updatedAt: TimestampMs
  })
  .openapi('Character');

export const CharacterList = z
  .object({
    characters: z.array(Character),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative()
  })
  .openapi('CharacterList');

export const CreateCharacterRequest = z
  .object({
    campaignCode: CampaignCode.optional(),
    name: CharacterName,
    document: CharacterDocument.optional()
  })
  .openapi('CreateCharacterRequest');

export const CharacterSlug = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9-]+$/, 'lowercase letters, digits, and hyphens only');

export const UpdateCharacterRequest = z
  .object({
    name: CharacterName.optional(),
    slug: CharacterSlug.optional(),
    document: CharacterDocument.optional(),
    /** Optimistic-concurrency token: the character's `updatedAt` (ms since
     *  epoch) the client based its edit on. When present and it no longer
     *  matches the row, the server responds 409 with the current serialized
     *  character so the client can rebase and retry. Omit for plain
     *  last-write-wins (backward compatible). */
    baseUpdatedAt: z.number().int().nonnegative().optional(),
    /** Session-log hint: the server folds the write's many document changes
     *  into one entry, "took a long rest" (the sheet's rest buttons) or
     *  "was synced from D&D Beyond" (the sync script). Purely descriptive:
     *  it changes nothing about what is written. */
    logReason: z.enum(['short-rest', 'long-rest', 'ddb-sync']).optional()
  })
  .refine((v) => v.name !== undefined || v.slug !== undefined || v.document !== undefined, {
    message: 'at least one field required'
  })
  .openapi('UpdateCharacterRequest');

/** Accepts the exact shape returned by GET so callers can download → modify → PUT back. */
export const PutCharacterRequest = z
  .object({
    name: CharacterName,
    document: CharacterDocument,
    // Passthrough fields from the GET response — accepted but not applied.
    id: z.string().optional(),
    campaignId: z.string().nullable().optional(),
    ownerUserId: z.string().nullable().optional(),
    updatedAt: z.number().optional()
  })
  .openapi('PutCharacterRequest');

// ---------------------------------------------------------------------------
// Inferred TS types — handlers import these so the runtime + compile-time
// shape can't drift.
// ---------------------------------------------------------------------------

export type TCampaign = z.infer<typeof Campaign>;
export type TCharacter = z.infer<typeof Character>;
export type TCharacterDocument = z.infer<typeof CharacterDocument>;
export type TCreateCampaignRequest = z.infer<typeof CreateCampaignRequest>;
export type TUpdateCampaignRequest = z.infer<typeof UpdateCampaignRequest>;
export type TCreateCampaignResponse = z.infer<typeof CreateCampaignResponse>;
export type TJoinCampaignRequest = z.infer<typeof JoinCampaignRequest>;
export type TCreateCharacterRequest = z.infer<typeof CreateCharacterRequest>;
export type TUpdateCharacterRequest = z.infer<typeof UpdateCharacterRequest>;
export type TPutCharacterRequest = z.infer<typeof PutCharacterRequest>;

// ---------------------------------------------------------------------------
// Content (public catalog API)
// ---------------------------------------------------------------------------

export const ContentKind = z
  .enum([
    'species',
    'subspecies',
    'class',
    'subclass',
    'background',
    'feat',
    'item',
    'spell',
    'condition',
    'feature',
    'monster'
  ])
  .openapi({ description: 'Content row kind' });

const ContentSlug = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/, 'lowercase alphanumeric with hyphens');

export const ContentSummary = z
  .object({
    kind: ContentKind,
    slug: ContentSlug,
    version: z.number().int().positive(),
    name: z.string(),
    source: z.string()
  })
  .openapi('ContentSummary');

export const ContentRow = ContentSummary.extend({
  data: z.record(z.string(), z.unknown())
}).openapi('ContentRow');

export const ContentList = z
  .object({
    items: z.array(z.union([ContentSummary, ContentRow])),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative()
  })
  .openapi('ContentList');

export const SourceList = z
  .object({
    sources: z.array(z.string())
  })
  .openapi('SourceList');

export type TContentKind = z.infer<typeof ContentKind>;
export type TContentSummary = z.infer<typeof ContentSummary>;
export type TContentRow = z.infer<typeof ContentRow>;

// ---------------------------------------------------------------------------
// Party dashboard — spectator view (/watch/[token]) + table view. Mirrors
// $lib/dashboard/types; always the player lens (see party-dashboard.ts).
// ---------------------------------------------------------------------------

export const SpectatorToken = z
  .string()
  .regex(/^[0-9a-f]{32}$/, '32 lowercase hex chars')
  .openapi({ description: 'Revocable spectator link token.' });

/** Table-view quick HP control: exactly one of damage / heal. */
export const HpDeltaRequest = z
  .object({
    damage: z.number().int().positive().max(9999).optional(),
    heal: z.number().int().positive().max(9999).optional()
  })
  .refine((v) => (v.damage === undefined) !== (v.heal === undefined), {
    message: 'exactly one of damage / heal is required'
  })
  .openapi('HpDeltaRequest');

export const HpDeltaResponse = z
  .object({
    currentHp: z.number().int().nonnegative(),
    tempHp: z.number().int().nonnegative()
  })
  .openapi('HpDeltaResponse');

// ---------------------------------------------------------------------------
// Vitals ops — see $lib/rules/vitals-ops (semantics) and
// $lib/server/vitals/apply (the atomic writer).
// ---------------------------------------------------------------------------

const OpAmount = z.number().int().min(0).max(9999);
const OpDelta = z.number().int().min(-9999).max(9999);
const OpCount = z.number().int().min(1).max(99).optional();
const OpKey = z.string().min(1).max(200);
const ConditionSlug = z.string().trim().min(1).max(64);

export const VitalsOpSchema = z
  .discriminatedUnion('op', [
    z.object({ op: z.literal('damage'), amount: OpAmount }),
    z.object({ op: z.literal('heal'), amount: OpAmount }),
    z.object({ op: z.literal('adjustHp'), delta: OpDelta }),
    z.object({ op: z.literal('adjustTempHp'), delta: OpDelta }),
    z.object({ op: z.literal('adjustFormHp'), delta: OpDelta }),
    z.object({ op: z.literal('setHp'), value: OpAmount, expected: OpAmount }),
    z.object({ op: z.literal('setTempHp'), value: OpAmount, expected: OpAmount }),
    z.object({ op: z.literal('grantTempHp'), amount: OpAmount }),
    z.object({ op: z.literal('floorHp'), value: OpAmount }),
    z.object({ op: z.literal('spend'), key: OpKey, n: OpCount }),
    z.object({ op: z.literal('restore'), key: OpKey, n: OpCount }),
    z.object({ op: z.literal('spendHitDie'), classSlug: OpKey, n: OpCount }),
    z.object({ op: z.literal('restoreHitDie'), classSlug: OpKey, n: OpCount }),
    z.object({ op: z.literal('addCondition'), condition: ConditionSlug }),
    z.object({ op: z.literal('removeCondition'), condition: ConditionSlug }),
    z.object({ op: z.literal('conditionLevel'), condition: ConditionSlug, delta: z.number().int().min(-10).max(10) }),
    z.object({
      op: z.literal('deathSave'),
      result: z.enum(['success', 'failure']),
      delta: z.number().int().min(-3).max(3)
    }),
    z.object({ op: z.literal('clearDeathSaves') }),
    z.object({
      op: z.literal('concentrate'),
      label: z.string().trim().min(1).max(120),
      sinceRound: z.number().int().nonnegative().optional()
    }),
    z.object({ op: z.literal('dropConcentration') }),
    z.object({ op: z.literal('inspiration'), on: z.boolean() }),
    z.object({
      op: z.literal('economy'),
      field: z.enum(['action', 'bonusAction', 'reaction']),
      used: z.boolean()
    }),
    z.object({ op: z.literal('movement'), delta: OpDelta }),
    z.object({ op: z.literal('newRound') }),
    z.object({ op: z.literal('spendActivation'), id: OpKey, n: OpCount }),
    z.object({ op: z.literal('restoreActivation'), id: OpKey, n: OpCount }),
    z.object({ op: z.literal('activate'), id: OpKey, on: z.boolean(), spendUse: z.boolean().optional() })
  ])
  .openapi('VitalsOp', {
    description:
      'One vitals operation. Deltas are applied to the stored value at commit time and never conflict; ' +
      'setHp / setTempHp are compare-and-set against `expected`. Activation ops (Rage…) act on ' +
      '`activations[id]`; `activate` with `spendUse` answers 409 when no uses are left.'
  });

export const VitalsOpsRequest = z
  .object({
    /** Client-generated; a repeat within ~10 minutes returns the first result. */
    opId: Uuid,
    /** Applied in order, all-or-nothing. */
    ops: z.array(VitalsOpSchema).min(1).max(50)
  })
  .openapi('VitalsOpsRequest');

export const VitalsStateSchema = z
  .object({
    currentHp: z.number().int(),
    tempHp: z.number().int(),
    form: z.object({ currentHp: z.number().int(), maxHp: z.number().int() }).nullable(),
    deathSaves: z.object({ successes: z.number().int(), failures: z.number().int() }).nullable(),
    conditions: z.array(z.string()),
    conditionStacks: z.record(z.string(), z.number()),
    resourcesSpent: z.record(z.string(), z.number()),
    hitDiceSpent: z.record(z.string(), z.number()),
    concentrating: z
      .object({ label: z.string(), sinceRound: z.number().int().optional() })
      .nullable(),
    heroicInspiration: z.boolean(),
    economy: z.object({
      action: z.boolean(),
      bonusAction: z.boolean(),
      reaction: z.boolean(),
      movement: z.number()
    }),
    /** `usesRemaining: null` = nothing stored (full). */
    activations: z.record(
      z.string(),
      z.object({ active: z.boolean(), usesRemaining: z.number().int().nullable() })
    )
  })
  .openapi('VitalsState');

export const VitalsLimitsSchema = z
  .object({
    maxHp: z.number().int().nullable(),
    resources: z.record(z.string(), z.number()),
    hitDice: z.record(z.string(), z.number()),
    names: z.record(z.string(), z.string()).optional(),
    activations: z
      .record(
        z.string(),
        z.object({
          name: z.string(),
          usesMax: z.number().int().nullable(),
          concentration: z.boolean().optional(),
          group: z.string().optional(),
          resetsResources: z.array(z.string()).optional(),
          condition: z.string().optional(),
          endsConcentration: z.boolean().optional(),
          requiresActivation: z.string().optional(),
          blocked: z.string().optional(),
          endsAtZeroHp: z.boolean().optional()
        })
      )
      .optional(),
    zeroHpSavers: z
      .array(
        z.object({
          triggerId: z.string(),
          name: z.string(),
          resourceId: z.string().nullable(),
          setHpTo: z.number().int(),
          save: z.object({ ability: z.string(), dc: z.number().int().nullable() }).optional(),
          requiresConditions: z.array(z.string()).optional()
        })
      )
      .optional()
  })
  .openapi('VitalsLimits');

export const VitalsOpsResponse = z
  .object({
    updatedAt: TimestampMs,
    /** characters.updatedAt the ops were applied on top of. */
    previousUpdatedAt: TimestampMs,
    vitals: VitalsStateSchema,
    limits: VitalsLimitsSchema,
    /** Send as a new request (new opId) to undo exactly this change. */
    undo: z.array(VitalsOpSchema),
    summary: z.string(),
    recentOpIds: z.array(z.string())
  })
  .openapi('VitalsOpsResponse');

export const VitalsConflictResponse = z
  .object({
    message: z.string(),
    field: z.enum(['currentHp', 'tempHp']),
    expected: z.number().int(),
    actual: z.number().int(),
    vitals: VitalsStateSchema,
    updatedAt: TimestampMs,
    /** Username of whoever last changed HP, when the session log knows. */
    lastChangedBy: z.string().nullable()
  })
  .openapi('VitalsConflictResponse');

export const SpectatorLink = z
  .object({
    /** Null when the DM hasn't issued a link (or revoked it). */
    token: SpectatorToken.nullable()
  })
  .openapi('SpectatorLink');

const DashboardPartyMemberSchema = z.object({
  id: Uuid,
  name: z.string(),
  portrait: z.string().nullable(),
  classLine: z.string(),
  level: z.number().int().nonnegative(),
  hasSheet: z.boolean(),
  currentHp: z.number().int().nullable(),
  maxHp: z.number().int().nullable(),
  tempHp: z.number().int().nonnegative(),
  ac: z.number().int().nullable(),
  conditions: z.array(z.string()),
  concentrating: z.string().nullable(),
  deathSaves: z
    .object({ successes: z.number().int(), failures: z.number().int() })
    .nullable(),
  spellSlots: z.array(
    z.object({ level: z.number().int(), max: z.number().int(), used: z.number().int() })
  ),
  resources: z.array(
    z.object({ id: z.string(), name: z.string(), current: z.number().int(), max: z.number().int() })
  ),
  inventory: z.array(
    z.object({
      name: z.string(),
      equipped: z.boolean(),
      attuned: z.boolean(),
      charges: z.number().int().nullable()
    })
  ),
  updatedAt: TimestampMs,
  vitals: VitalsStateSchema.nullable(),
  limits: VitalsLimitsSchema.nullable(),
  pools: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      max: z.number().int(),
      group: z.enum(['slot', 'pact', 'class', 'feature', 'activation']),
      level: z.number().int().optional()
    })
  ),
  hitDice: z.array(
    z.object({
      classSlug: z.string(),
      name: z.string(),
      die: z.number().int().nullable(),
      total: z.number().int()
    })
  ),
  speed: z.number().nullable(),
  recentOpIds: z.array(z.string())
});

const DashboardCombatantSchema = z.object({
  id: Uuid,
  name: z.string(),
  kind: z.string(),
  characterId: Uuid.nullable(),
  initiative: z.number().int().nullable(),
  currentHp: z.number().int().nullable(),
  maxHp: z.number().int().nullable(),
  tempHp: z.number().int().nonnegative(),
  hpBucket: z.string(),
  conditions: z.array(z.string()),
  concentrating: z.string().nullable()
});

export const TimelineEntrySchema = z
  .object({
    id: z.string(),
    at: TimestampMs,
    source: z.enum(['combat', 'session']),
    kind: z.string(),
    isPrivate: z.boolean(),
    amendsId: z.string().nullable(),
    amendedById: z.string().nullable(),
    actorName: z.string().nullable(),
    restorable: z.boolean(),
    characterIds: z.array(Uuid),
    summary: z.string(),
    encounterName: z.string().nullable(),
    round: z.number().int().nullable(),
    hpBefore: z.number().int().nullable(),
    hpAfter: z.number().int().nullable(),
    redacted: z.boolean()
  })
  .openapi('TimelineEntry');

// ---------------------------------------------------------------------------
// Session log / campaign timeline — see $lib/server/session-log + timeline.
// ---------------------------------------------------------------------------

export const TimelineQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Only entries about this character. */
  characterId: Uuid.optional(),
  /** Cursor (ms): entries strictly older than this. */
  before: z.coerce.number().int().nonnegative().optional()
});

export const TimelineList = z
  .object({ entries: z.array(TimelineEntrySchema) })
  .openapi('TimelineList');

export const AddLogNoteRequest = z
  .object({
    text: z.string().trim().min(1).max(2000),
    /** DM-only note — never shown to players or spectators. */
    isPrivate: z.boolean().optional().default(false),
    characterId: Uuid.nullable().optional()
  })
  .openapi('AddLogNoteRequest');

export const AmendLogNoteRequest = z
  .object({ text: z.string().trim().min(1).max(2000) })
  .openapi('AmendLogNoteRequest');

export const LogEntryCreated = z.object({ id: Uuid }).openapi('LogEntryCreated');

export const PartyDashboardResponse = z
  .object({
    campaign: z.object({ name: z.string() }),
    permissions: z.object({
      actForOthers: z.boolean(),
      editOthersVitals: z.boolean(),
      planForOthers: z.boolean()
    }),
    party: z.array(DashboardPartyMemberSchema),
    encounter: z
      .object({
        id: Uuid,
        name: z.string(),
        status: z.string(),
        round: z.number().int().nonnegative(),
        activeParticipantId: Uuid.nullable(),
        combatants: z.array(DashboardCombatantSchema)
      })
      .nullable(),
    log: z.array(TimelineEntrySchema)
  })
  .openapi('PartyDashboard');

// ---------------------------------------------------------------------------
// Feedback — players report bugs and ideas from inside the app; the agent
// worker triages and fixes them (docs/feedback-flow.md).
// ---------------------------------------------------------------------------

export const FeedbackKind = z.enum(['bug', 'idea', 'other']);
export const FeedbackStatus = z
  .enum(['new', 'queued', 'working', 'needs-owner', 'ready', 'idea', 'fixed', 'closed'])
  .openapi('FeedbackStatus');

export const FeedbackCreate = z
  .object({
    kind: FeedbackKind,
    message: z.string().trim().min(10).max(4000),
    /** Route id of the page the report was filed from, e.g.
     *  `/c/[code]/encounters/[id]`. Never the real path, which carries join
     *  codes and share tokens. Anything that is not a known route id is
     *  dropped. */
    page: z.string().max(300).optional(),
    /** Browser user agent, for layout and device bugs. */
    userAgent: z.string().max(400).optional(),
    /** The number of one of your own earlier reports that is still broken.
     *  Anything else is refused with 400. */
    followUpOf: z.number().int().positive().optional()
  })
  .openapi('FeedbackCreate');

export const FeedbackCreated = z
  .object({ id: Uuid, number: z.number().int().positive() })
  .openapi('FeedbackCreated');

export const FeedbackEventSchema = z
  .object({
    actor: z.enum(['agent', 'owner']),
    status: FeedbackStatus,
    note: z.string().nullable(),
    createdAt: TimestampMs
  })
  .openapi('FeedbackEvent');

export const FeedbackItem = z
  .object({
    id: Uuid,
    number: z.number().int().positive(),
    kind: FeedbackKind,
    status: FeedbackStatus,
    message: z.string(),
    page: z.string().nullable(),
    userAgent: z.string().nullable(),
    build: z.string().nullable(),
    reporter: z.string().nullable(),
    note: z.string().nullable(),
    duplicateOf: z.number().int().nullable(),
    /** Plain-language message for the reporter; `note` is internal. */
    playerNote: z.string().nullable(),
    followUpOf: z.number().int().nullable(),
    fixCommit: z.string().nullable(),
    branch: z.string().nullable(),
    attempts: z.number().int(),
    createdAt: TimestampMs,
    updatedAt: TimestampMs,
    events: z.array(FeedbackEventSchema).optional()
  })
  .openapi('FeedbackItem');

export const FeedbackList = z.object({ items: z.array(FeedbackItem) }).openapi('FeedbackList');

export const FeedbackUpdate = z
  .object({
    status: FeedbackStatus.optional(),
    /** Only apply the change if the report is in this status now; else 409.
     *  How the worker claims a report without racing the owner. */
    expectStatus: FeedbackStatus.optional(),
    note: z.string().max(20000).optional(),
    /** Shown to the reporter on /me/feedback and in the notification sent
     *  when the report becomes fixed, idea or closed. Null clears it. */
    playerNote: z.string().max(2000).nullable().optional(),
    duplicateOf: z.number().int().positive().nullable().optional(),
    fixCommit: z.string().regex(/^[0-9a-f]{7,40}$/).nullable().optional(),
    branch: z.string().regex(/^[A-Za-z0-9._\/-]{1,100}$/).nullable().optional()
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'expectStatus'), 'nothing to change')
  .openapi('FeedbackUpdate');

/** What a reporter sees of their own reports: the player note, never the
 *  internal `note`. */
export const MyFeedbackItem = z
  .object({
    number: z.number().int().positive(),
    kind: FeedbackKind,
    status: FeedbackStatus,
    message: z.string(),
    playerNote: z.string().nullable(),
    followUpOf: z.number().int().nullable(),
    duplicateOf: z.number().int().nullable(),
    createdAt: TimestampMs,
    updatedAt: TimestampMs
  })
  .openapi('MyFeedbackItem');

export const MyFeedbackList = z.object({ items: z.array(MyFeedbackItem) }).openapi('MyFeedbackList');

/** Who is using the app right now, so the worker can hold a deploy until
 *  nobody is mid-session. In memory: a restart resets it. */
export const FeedbackActivity = z
  .object({
    /** Distinct signed-in users (browser sessions, not API tokens) seen in
     *  the last 15 minutes. */
    activeUsers: z.number().int().nonnegative(),
    /** Distinct encounters whose state was polled in the last 15 minutes. */
    activeEncounters: z.number().int().nonnegative(),
    lastActivityAt: TimestampMs.nullable()
  })
  .openapi('FeedbackActivity');

// ---------------------------------------------------------------------------
// Personal API tokens (auth/api-tokens.ts)
// ---------------------------------------------------------------------------

export const ApiTokenScope = z.enum(SCOPE_NAMES).openapi('ApiTokenScope');

export const ApiTokenCreate = z
  .object({
    name: z.string().trim().min(1).max(60),
    scopes: z.array(ApiTokenScope).min(1).max(10),
    /** Days until the token stops working. Omit for a token that never
     *  expires. */
    expiresInDays: z.number().int().min(1).max(366).optional()
  })
  .openapi('ApiTokenCreate');

export const ApiTokenSchema = z
  .object({
    id: Uuid,
    name: z.string(),
    /** The first characters of the token, to tell tokens apart. */
    prefix: z.string(),
    scopes: z.array(ApiTokenScope),
    createdAt: TimestampMs,
    expiresAt: TimestampMs.nullable(),
    lastUsedAt: TimestampMs.nullable()
  })
  .openapi('ApiToken');

export const ApiTokenList = z.object({ tokens: z.array(ApiTokenSchema) }).openapi('ApiTokenList');

/** The only response that ever carries the token itself. */
export const ApiTokenCreated = ApiTokenSchema.extend({ token: z.string() }).openapi(
  'ApiTokenCreated'
);

// ---------------------------------------------------------------------------
// Character content closure (GET /api/characters/{id}/content)
// ---------------------------------------------------------------------------

export const CharacterContentQuery = z.object({
  /** Comma-separated content groups to fetch, each `kind/slug` (every
   *  author's row for that kind+slug); at most 200. */
  groups: z
    .string()
    .max(8000)
    .regex(/^[a-z0-9-]+\/[^/,\s]+(?:,[a-z0-9-]+\/[^/,\s]+){0,199}$/i)
    .openapi({ example: 'feat/great-weapon-master,item/javelin' }),
  /** Campaign whose content grants scope the lookup (the sheet's campaign).
   *  Omit for owner scope only. */
  campaignId: Uuid.optional()
});

export const ContentRowSchema = z
  .object({
    kind: z.string(),
    slug: z.string(),
    version: z.number().int(),
    source: z.string(),
    name: z.string(),
    data: z.record(z.string(), z.unknown())
  })
  .openapi('ContentRow');

export const CharacterOptionsQuery = z.object({
  kind: z.enum(['item', 'spell', 'feat', 'subclass', 'background']),
  /** Comma-separated slugs: only those entries (every visible author's
   *  row of each), with their description prose. Any viewer of the sheet
   *  may ask for these. Omit for the whole list — editors only, no prose. */
  slugs: z
    .string()
    .max(8000)
    .regex(/^[^,\s]+(?:,[^,\s]+){0,199}$/)
    .optional()
    .openapi({ example: 'great-weapon-master,alert' }),
  /** Campaign whose pack grants scope the list (the sheet's campaign).
   *  Omit for owner scope only. */
  campaignId: Uuid.optional()
});

export const CharacterOptionsResponse = z
  .object({
    kind: z.string(),
    /** Picker entries in display order. Shape depends on `kind`; each has
     *  slug, name, source, pickerId (`slug|author`), authorUserId,
     *  isHomebrew, isSubscribed, plus kind-specific mechanical fields. */
    options: z.array(z.record(z.string(), z.unknown()))
  })
  .openapi('CharacterOptions');

export const CharacterContentResponse = z
  .object({
    /** Rows keyed `kind/slug/author` (`_` = global), in resolution order. */
    contentMap: z.record(z.string(), ContentRowSchema),
    /** The groups this response holds completely, empty ones included. */
    contentGroups: z.array(z.string())
  })
  .openapi('CharacterContent');

/** GET /api/campaigns/[code]/monsters/[slug] — one monster row in the DM's
 *  campaign scope (the encounter picker's preview). */
export const CampaignMonsterParams = z.object({
  code: CampaignCode,
  slug: z.string().min(1).max(128).regex(/^[^/\s]+$/)
});

export const CampaignMonsterQuery = z.object({
  /** The row's author (`authorUserId` from the picker list). Omit for the
   *  global (pack/SRD) row. */
  author: Uuid.optional()
});
