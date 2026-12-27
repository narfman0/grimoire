<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { onMount, onDestroy } from 'svelte';
  import Sheet from '$lib/components/Sheet.svelte';
  import HoverPopup from '$lib/components/HoverPopup.svelte';
  import FeatureChoicesPanel from '$lib/components/FeatureChoicesPanel.svelte';
  import InventoryPicker from '$lib/components/InventoryPicker.svelte';
  import HpBucketBadge from '$lib/components/HpBucketBadge.svelte';
  import SpellManagerModal from '$lib/components/SpellManagerModal.svelte';
  import ActionEconomyPanel from '$lib/components/ActionEconomyPanel.svelte';
  import ActivationsPanel from '$lib/components/ActivationsPanel.svelte';
  import ReceivedBuffsPanel from '$lib/components/ReceivedBuffsPanel.svelte';
  import TogglesPanel, { type ToggleRow } from '$lib/components/TogglesPanel.svelte';
  import SpellSlotsPanel from '$lib/components/SpellSlotsPanel.svelte';
  import ResourcesPanel from '$lib/components/ResourcesPanel.svelte';
  import SpellcastingSummary from '$lib/components/SpellcastingSummary.svelte';
  import IdentityLine, { type IdentityEntry } from '$lib/components/IdentityLine.svelte';
  import {
    carryingCapacity,
    activationPlanChoices,
    claimedFeatCount,
    featuresAndTraits,
    fmtWeight,
    headerInfo,
    inventoryByContainer,
    inventoryRows,
    spellTable,
    totalCarriedWeight,
    type Coin
  } from '$lib/components/sheet/sheet-model';
  import { storableSpells, storeProblem, uniqueBySlug } from '$lib/components/sheet/spell-storage';
  import InventorySummary from '$lib/components/sheet/InventorySummary.svelte';
  import CharacterDetails, { type DetailsPatch } from '$lib/components/sheet/CharacterDetails.svelte';
  import SpellListTable from '$lib/components/sheet/SpellListTable.svelte';
  import FeaturesTraits from '$lib/components/sheet/FeaturesTraits.svelte';
  import { confirmDialog } from '$lib/components/ui/confirm';
  import {
    d20OptionsForAttack,
    d20OptionsForDeathSave,
    poolOptionsForHitDice,
    rollActionDamage,
    rollD20,
    rollPool
  } from '$lib/dice';
  import type { RollResult } from '$lib/dice';
  import { recordRoll } from '$lib/client/dice-log';
  import RollResultChip from '$lib/components/dice/RollResultChip.svelte';
  import {
    derive,
    refreshActivations,
    refreshSpentResourcesOnRest,
    pickRestVariant,
    applyAutoCancelOnStateChange,
    toggleActivation,
    applyActionUse,
    hasResourceBudget,
    type RestKind
  } from '$lib/rules';
  import { originFeatSlug } from '$lib/rules/derive';
  import { longRestHitDiceRecovery } from '$lib/rules/edition';
  import { dropEndedActivationConditions, startBlockReason } from '$lib/rules/activations';
  import { SKILLS } from '$lib/rules/skills';
  import { costLabel, slotForCost } from '$lib/rules/action-cost';
  import { COMMON_CONDITIONS, impliedBy } from '$lib/rules/conditions';
  import { applySheetDamage, planSheetDamage } from '$lib/rules/sheet-damage';
  import {
    previewVitalsOps,
    vitalsDiffOps,
    vitalsLimitsFrom,
    vitalsOf,
    withVitals,
    withoutVitals,
    type VitalsLimits,
    type VitalsOp,
    type VitalsState
  } from '$lib/rules/vitals-ops';
  import { DAMAGE_TYPES, damageResolutionStatsFrom } from '$lib/encounter/damage-resolution';
  import { type Action, type CharacterDocument, type ContentLookup } from '$lib/rules/types';
  import { ContentClosureStore, characterContentFetcher } from '$lib/client/content-closure';
  import {
    PickerOptionsStore,
    characterOptionsFetcher,
    sheetSlugs,
    type PickerKind,
    type PickerStatus as PickerLoadStatus
  } from '$lib/client/picker-options';
  import PickerStatus from '$lib/components/PickerStatus.svelte';
  import { connectCharacter, type ConnectedDoc } from '$lib/realtime/character-channel';
  import { toasts } from '$lib/client/errors';
  import { api } from '$lib/client/api';
  import { encounterUrl } from '$lib/urls';
  import {
    connectEncounter,
    type ConnectedEncounter,
    type EncounterSnapshot,
    type TurnPlan,
    type ParticipantHp
  } from '$lib/realtime/encounter-channel';
  import PortraitPicker from '$lib/components/PortraitPicker.svelte';
  import { serializeDerivedClient } from '$lib/rules/serialize-derived';
  import type { CharacterSheetPageData } from '$lib/server/character-page';

  export let data: CharacterSheetPageData;

  let busy = false;
  let damageInput = 0;
  /** Mundane weapon kinds with a mastery property, one per slug — the
   *  Weapon Mastery picker's options (magic variants match via baseWeapon). */
  $: masteryWeaponOptions = (() => {
    const seen = new Set<string>();
    const out: Array<{ slug: string; name: string; mastery: string }> = [];
    for (const i of itemOptions) {
      if (!i.mastery || i.rarity || seen.has(i.slug)) continue;
      seen.add(i.slug);
      out.push({ slug: i.slug, name: i.name, mastery: i.mastery });
    }
    return out;
  })();
  /** Damage type for the HP box; '' = untyped (no resistance math). */
  let damageTypeInput = '';
  let showPortraitPicker = false;

  async function selectPortrait(url: string) {
    showPortraitPicker = false;
    await patchDocument((d) => { d.portrait = url; });
  }

  // Quick-init state: shown when data.document is null (stub character).
  let initBusy = false;

  async function quickInit() {
    initBusy = true;
    try {
      const minDoc = {
        id: data.character.id,
        name: data.character.name,
        classes: [{ slug: 'fighter', level: 1, hpRolledPerLevel: [10] }],
        species: { kind: 'species' as const, slug: 'human', version: 1 },
        feats: [],
        abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        proficienciesChosen: {},
        inventory: [],
        spells: { known: [], prepared: [] },
        currentHp: 10,
        tempHp: 0 as const,
        hitDiceSpent: {},
        conditions: [],
        modifierToggles: {}
      };
      await api.patch(`/api/characters/${data.character.id}`, { document: minDoc });
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      initBusy = false;
    }
  }

  // Per-character edit panel (rename + ability scores). Both go through the
  // same PATCH /api/characters/:id — name as a top-level field, abilities
  // via a full document write that preserves everything else.
  let editingMeta = false;
  let editName = '';
  let editAbilities: { str: number; dex: number; con: number; int: number; wis: number; cha: number } = {
    str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10
  };
  let editError: string | null = null;
  let healInput = 0;
  let tempHpDraft = data.document?.tempHp ?? 0;
  let restNote: string | null = null;
  /** When true, the hit-dice list is visible inline beneath the Rest row.
   *  Toggled by the Short Rest button; auto-collapses on Long Rest. */
  let restingShort = false;

  // Svelte 4 inline expressions are plain JS — TS `as` casts must live in
  // script-block helpers, not in event handlers.
  function checkboxChecked(e: Event): boolean {
    return (e.target as HTMLInputElement).checked;
  }

  // Surface condition note + modifiers in the hover popup. SRD conditions
  // ship `note` (short prose) and `modifiers` (mechanical effects); some
  // homebrew packs may also ship `description`.
  function conditionMeta(row: { data?: unknown } | undefined): {
    description?: string;
    note?: string;
    modifiers?: Array<{ target: string; mode: string; value: unknown }>;
  } {
    const data = (row?.data ?? {}) as Record<string, unknown>;
    return {
      description: typeof data.description === 'string' ? data.description : undefined,
      note: typeof data.note === 'string' ? data.note : undefined,
      modifiers: Array.isArray(data.modifiers)
        ? (data.modifiers as Array<{ target: string; mode: string; value: unknown }>)
        : undefined
    };
  }

  // ---- realtime sync (M2.3) ----
  // SSE state from the server replaces the SSR snapshot once the stream
  // is open. Client runs derive() locally on every update so the
  // displayed stats reflect live HP/conditions/toggles within one tick.
  let conn: ConnectedDoc | null = null;
  let syncStatus: 'connecting' | 'open' | 'closed' = 'connecting';
  let unsubStatus: (() => void) | undefined;
  let unsubDoc: (() => void) | undefined;
  let unsubUpdatedAt: (() => void) | undefined;
  /** Snapshot from the live SSE stream — null until first message arrives. */
  let liveDoc: CharacterDocument | null = null;

  // ContentLookup over the shipped content closure (only the rows this sheet
  // reads). A miss — an edit reached for content the page wasn't shipped —
  // fetches that group in the background and bumps closureVersion, which
  // re-derives. See $lib/client/content-closure.
  let closureVersion = 0;
  let closureStore: ContentClosureStore | null = null;
  let closureKey = '';
  function closureStoreFor(d: CharacterSheetPageData): ContentClosureStore {
    const payload = { contentMap: d.contentMap, contentGroups: d.contentGroups };
    const key = `${d.character.id}|${d.contentCampaignId ?? ''}`;
    if (closureStore && key === closureKey) {
      closureStore.reset(payload);
      return closureStore;
    }
    closureKey = key;
    return (closureStore = new ContentClosureStore(
      payload,
      characterContentFetcher(d.character.id, d.contentCampaignId),
      () => (closureVersion += 1)
    ));
  }
  function lookupAt(store: ContentClosureStore, _version: number): ContentLookup {
    return store.lookup();
  }
  $: activeClosure = closureStoreFor(data);
  $: contentLookup = lookupAt(activeClosure, closureVersion);

  // Picker option lists. Page data holds only the entries the sheet names;
  // a picker fetches its kind's whole list the first time it opens, cached
  // for this store's life — a new store when the character, campaign or
  // server content generation changes. See $lib/client/picker-options.
  let pickerVersion = 0;
  let pickerStore: PickerOptionsStore | null = null;
  let pickerStoreKey = '';
  function pickerStoreFor(d: CharacterSheetPageData): PickerOptionsStore {
    const base = {
      item: d.itemOptions,
      spell: d.spellOptions,
      feat: d.featOptions,
      subclass: d.subclassOptions,
      background: d.backgroundOptions
    };
    const answered = sheetSlugs(d.document);
    const key = `${d.character.id}|${d.contentCampaignId ?? ''}|${d.contentGeneration}|${d.canWrite}`;
    if (pickerStore && key === pickerStoreKey) {
      pickerStore.reset(base, answered);
      return pickerStore;
    }
    pickerStoreKey = key;
    return (pickerStore = new PickerOptionsStore(
      base,
      answered,
      characterOptionsFetcher(d.character.id, d.contentCampaignId),
      d.canWrite,
      () => (pickerVersion += 1)
    ));
  }
  $: pickers = pickerStoreFor(data);
  function listsAt(store: PickerOptionsStore, _version: number) {
    return {
      item: store.list('item'),
      spell: store.list('spell'),
      feat: store.list('feat'),
      subclass: store.list('subclass'),
      background: store.list('background')
    };
  }
  function statusesAt(
    store: PickerOptionsStore,
    _version: number
  ): Record<PickerKind, PickerLoadStatus> {
    return {
      item: store.status('item'),
      spell: store.status('spell'),
      feat: store.status('feat'),
      subclass: store.status('subclass'),
      background: store.status('background')
    };
  }
  $: pickerLists = listsAt(pickers, pickerVersion);
  $: pickerStatus = statusesAt(pickers, pickerVersion);
  $: itemOptions = pickerLists.item;
  $: spellOptions = pickerLists.spell;
  $: featOptions = pickerLists.feat;
  $: subclassOptions = pickerLists.subclass;
  $: backgroundOptions = pickerLists.background;
  /** A picker opened (or is about to): fetch its whole list once. */
  function wantOptions(kind: PickerKind): void {
    pickers.want(kind);
  }
  // Entries an edit (or a poll) brings onto the sheet that page data didn't
  // name: fetch them, prose included, so their hovers work without a reload.
  $: pickers.describe(sheetSlugs(charDoc, { feat: [originFeat] }));
  /** Action form: fetch when the pointer or focus reaches a picker that is
   *  always on screen (a select inside a pending-choice prompt). */
  function wantsOptions(node: HTMLElement, kind: PickerKind) {
    let current = kind;
    const on = () => wantOptions(current);
    for (const ev of ['pointerenter', 'focusin', 'touchstart'] as const) {
      node.addEventListener(ev, on, { passive: true });
    }
    return {
      update(next: PickerKind) {
        current = next;
      },
      destroy() {
        for (const ev of ['pointerenter', 'focusin', 'touchstart'] as const) {
          node.removeEventListener(ev, on);
        }
      }
    };
  }

  // Vitals ops this tab has sent but the server hasn't confirmed. They are
  // never folded into `liveDoc` (the base the whole-document PATCH writes
  // from), only re-applied on top for display — so a sheet save can't carry
  // an unconfirmed op's effect into the document and then have the op
  // apply a second time. See sendVitals below.
  let pendingVitals: Array<{ opId: string; ops: VitalsOp[] }> = [];
  /** Clamp bounds for the optimistic preview; refreshed from `derived`. The
   *  server re-derives its own when it applies the ops. */
  let sheetLimits: VitalsLimits = vitalsLimitsFrom(
    data.document,
    data.derived as unknown as Parameters<typeof vitalsLimitsFrom>[1]
  );
  function withPending(
    base: CharacterDocument | null,
    pending: Array<{ opId: string; ops: VitalsOp[] }>
  ): CharacterDocument | null {
    if (!base || pending.length === 0) return base;
    const v = previewVitalsOps(
      vitalsOf(base as unknown as Record<string, unknown>),
      sheetLimits,
      pending.flatMap((p) => p.ops)
    );
    return withVitals(base, v);
  }

  // The effective document: live snapshot when available, else the SSR
  // document — plus any unconfirmed vitals ops.
  $: charDoc = withPending((liveDoc ?? data.document) as CharacterDocument | null, pendingVitals);

  // Re-derive when charDoc changes. Initial render uses the server's
  // derived output (data.derived) so first paint isn't blank.
  $: derived = charDoc
    ? serializeDerivedClient(derive(charDoc, contentLookup))
    : data.derived;
  $: if (charDoc && derived) {
    sheetLimits = vitalsLimitsFrom(charDoc, derived as unknown as Parameters<typeof vitalsLimitsFrom>[1]);
  }

  // Map of condition slug → the slug that directly implies it, for conditions
  // that are active only because another condition implies them.
  $: impliedConditions = charDoc ? impliedBy(charDoc.conditions) : new Map<string, string>();

  // Resolve a content row's display name + description for hover tooltips.
  function contentMeta(kind: string, slug: string): { name?: string; description?: string } {
    const row = contentLookup({ kind, slug });
    const cdata = (row?.data ?? {}) as Record<string, unknown>;
    return {
      name: row?.name,
      description: typeof cdata.description === 'string' ? cdata.description : undefined
    };
  }

  // Toggles enriched with their source content's name + description so
  // TogglesPanel can render a feat-style hover for each switch.
  $: toggleRows = (derived?.toggles ?? []).map(
    (t): ToggleRow => {
      const meta = contentMeta(t.sourceContent.kind, t.sourceContent.slug);
      return { ...t, sourceName: meta.name, description: meta.description };
    }
  );

  // The header subtitle (class/species/subclass/background) as hoverable
  // tokens. Each resolves to the content row's name + description.
  $: identityEntries = charDoc ? buildIdentityEntries(charDoc) : [];
  $: header = charDoc ? headerInfo(charDoc, contentLookup) : null;
  function buildIdentityEntries(doc: CharacterDocument): IdentityEntry[] {
    const entries: IdentityEntry[] = [];
    const info = headerInfo(doc, contentLookup);
    doc.classes.forEach((c, i) => {
      const cls = contentMeta('class', c.slug);
      const line = info.classes[i];
      entries.push({
        text: `${line.name} ${c.level}${line.subclassName ? ` (${line.subclassName})` : ''}`,
        sep: i === 0 ? '' : ', ',
        name: cls.name ?? c.slug,
        kindLabel: `Class · level ${c.level}${line.subclassName ? ` · ${line.subclassName}` : ''}`,
        description: cls.description
      });
    });
    const sp = contentMeta('species', doc.species.slug);
    entries.push({
      text: info.species,
      sep: entries.length ? ' · ' : '',
      name: sp.name ?? doc.species.slug,
      kindLabel: doc.subspecies ? `Species · ${info.species}` : 'Species',
      description: sp.description
    });
    if (doc.background) {
      const bg = contentMeta('background', doc.background.slug);
      entries.push({
        text: info.background ?? doc.background.slug,
        sep: ' · ',
        name: bg.name ?? doc.background.slug,
        kindLabel: 'Background',
        description: bg.description
      });
    }
    return entries;
  }

  // Spell-slot levels resolved into rows for SpellSlotsPanel.
  $: spellSlotRows = ((slots) =>
    Object.keys(slots)
      .map(Number)
      .sort((a, b) => a - b)
      .map((level) => ({ level, ...slots[level] })))(derived?.stats.spellSlots ?? {});

  // When this character is a participant in a live encounter, we connect to
  // the encounter SSE channel so the player can broadcast a turn plan (action +
  // target + notes) that the DM sees live on the encounter page.
  let encConn: ConnectedEncounter | null = null;
  let encState: EncounterSnapshot | null = null;
  let unsubEncState: (() => void) | undefined;
  let planActionId = '';
  let planBonusActionId = '';
  let planTargetIds: string[] = [];
  let planBonusTargetIds: string[] = [];
  let planNotes = '';
  let planSubmitting = false;

  // The player can resolve their own plan: optionally declare what they
  // rolled (attack total, damage total, hit/miss), apply HP to a non-PC
  // target via the participant HP API, and append to the encounter's action_log.
  // PC targets aren't auto-damaged here — the target's own sheet is the
  // source of truth for PC HP.
  let resolveOpen = false;
  let resolveAttack: number | null = null;
  let resolveDamage: number | null = null;
  let resolveHit: '' | 'hit' | 'miss' | 'crit' | 'fumble' | 'heal' | 'saved' | 'failed-save' = '';
  /** Per-target save rolls for the multi-target save resolve mode. Keyed by
   *  participant id. Target list is sourced from `planTargetIds`. */
  let targetSaveRolls: Record<string, number | null> = {};
  let resolveNotes = '';
  let resolveSubmitting = false;
  let resolveError: string | null = null;

  onMount(() => {
    conn = connectCharacter({
      characterId: data.character.id,
      seed: data.document,
      seedUpdatedAt: data.character.updatedAt
    });
    unsubStatus = conn.status.subscribe((s) => (syncStatus = s));
    unsubDoc = conn.document.subscribe((d) => (liveDoc = d));
    unsubUpdatedAt = conn.updatedAt.subscribe((ts) => noteServerUpdatedAt(ts));

    if (data.liveEncounter) {
      // Seed the channel with the SSR-loaded plan so the chooser pre-selects
      // the broadcast action on first paint — fixes the refresh-after-pick
      // case where the local store would otherwise wait on SSE for the
      // plan to arrive.
      const seedPlans: Record<string, TurnPlan> = {};
      const ssrPlan = data.liveEncounter.selfPlan;
      if (ssrPlan) seedPlans[data.liveEncounter.selfParticipantId] = ssrPlan;
      encConn = connectEncounter({
        encounterId: data.liveEncounter.id,
        seed: { plans: seedPlans }
      });
      // Pre-fill the draft from the SSR plan immediately so refresh keeps
      // the prior selection without waiting for an SSE round-trip.
      if (ssrPlan && !planActionId && !planBonusActionId) {
        planActionId = ssrPlan.actionId;
        planBonusActionId = ssrPlan.bonusActionId ?? '';
        planTargetIds = ssrPlan.targetParticipantIds ?? [];
        planBonusTargetIds = ssrPlan.bonusTargetParticipantIds ?? [];
        planNotes = ssrPlan.notes;
      }
      unsubEncState = encConn.state.subscribe((s) => {
        encState = s;
        // Plans may also arrive later (another tab broadcasted) — adopt them
        // when the local draft is still empty so we mirror the latest state.
        if (s && data.liveEncounter) {
          const existing = s.plans[data.liveEncounter.selfParticipantId];
          if (existing && !planActionId && !planBonusActionId) {
            planActionId = existing.actionId;
            planBonusActionId = existing.bonusActionId ?? '';
            planTargetIds = existing.targetParticipantIds ?? [];
            planBonusTargetIds = existing.bonusTargetParticipantIds ?? [];
            planNotes = existing.notes;
          }
        }
      });
    }
  });

  onDestroy(() => {
    unsubStatus?.();
    unsubDoc?.();
    unsubUpdatedAt?.();
    conn?.destroy();
    unsubEncState?.();
    encConn?.destroy();
  });

  /** Flat list of actions available from derived. Each row carries display
   *  bits plus a favorite flag (from character.favoriteActionIds) and a
   *  recencyRank (lower = more recently used, per the page-server's
   *  action_log lookup). The list is ordered favorites first, then by
   *  recency, then alphabetical so the planner's picker pre-sorts the
   *  most-likely-next-action to the top. */
  $: favorites = new Set(charDoc?.favoriteActionIds ?? []);
  $: recencyRank = new Map((data.recentActionIds ?? []).map((id, i) => [id, i]));
  $: actionOptions = derived
    ? (derived.actions ?? [])
        .map((a) => {
          const slot = slotForCost(a.cost);
          // Grey out when the action-economy slot is spent OR the action's
          // spendsResource pool holds fewer than resourceCost uses (a Wand
          // of Fireballs sibling activity costing 3 charges with 2 left).
          const unavailable =
            (slot === 'action' && charDoc?.actionUsedThisRound) ||
            (slot === 'bonus' && charDoc?.bonusActionUsedThisRound) ||
            (slot === 'reaction' && charDoc?.reactionUsedThisRound) ||
            !!a.unavailable ||
            !hasResourceBudget(a, derived.resources);
          return {
            id: a.id,
            name: a.name,
            costLabel: costLabel(a.cost),
            attackBonus: a.attackBonus ?? null,
            saveDC: a.saveDC ?? null,
            range: a.range,
            targetMode: a.targetMode,
            targetCount: a.targetCount,
            // Roll-time fields (dice-roller phase 5). The resolve form reads
            // these to prefill and to apply the action's damage modifiers;
            // every one of them was computed by derive() and unread.
            damageRolls: a.damageRolls,
            critThreshold: a.critThreshold,
            critExtraDie: a.critExtraDie,
            damageDieMin: a.damageDieMin,
            damageMaximized: a.damageMaximized,
            damageMaximizedVsObjects: a.damageMaximizedVsObjects,
            damageDiceDoubled: a.damageDiceDoubled,
            damageDiceDoubledVsObjects: a.damageDiceDoubledVsObjects,
            damageRerollAndKeepHigher: a.damageRerollAndKeepHigher,
            isFavorite: favorites.has(a.id),
            recency: recencyRank.has(a.id) ? recencyRank.get(a.id)! : Number.POSITIVE_INFINITY,
            slot,
            unavailable: !!unavailable,
            description: a.description
          };
        })
        .sort((a, b) => {
          if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
          if (a.unavailable !== b.unavailable) return a.unavailable ? 1 : -1;
          if (a.recency !== b.recency) return a.recency - b.recency;
          return a.name.localeCompare(b.name);
        })
    : [];

  /** Action-cost and bonus-cost subsets of actionOptions for the
   *  player-detail action-economy choosers. Ordered same as actionOptions
   *  (favorites → recency → name) so the most-likely-next is on top. */
  /** Startable activations (Rage) as plan choices, after the actions. */
  $: activationOptions = derived
    ? activationPlanChoices(derived.availableActivations ?? [], charDoc?.activations).map((c) => {
        const slot = slotForCost(c.cost as Action['cost']);
        return {
          id: c.id,
          name: c.name,
          costLabel: costLabel(c.cost as Action['cost']),
          slot,
          unavailable:
            c.unavailable ||
            (slot === 'action' && !!charDoc?.actionUsedThisRound) ||
            (slot === 'bonus' && !!charDoc?.bonusActionUsedThisRound)
        };
      })
    : [];
  $: actionChoices = [
    ...actionOptions.filter((a) => a.slot === 'action'),
    ...activationOptions.filter((a) => a.slot === 'action')
  ];
  $: bonusChoices = [
    ...actionOptions.filter((a) => a.slot === 'bonus'),
    ...activationOptions.filter((a) => a.slot === 'bonus')
  ];

  /** The currently-picked or planned action; drives save-vs-attack mode in resolve. */
  $: pickedAction =
    actionOptions.find((a) => a.id === planActionId) ??
    actionOptions.find((a) => a.id === myPlan?.actionId) ??
    null;
  $: isSaveAction = !!pickedAction?.saveDC;

  /** Walking speed in feet — used as the movement budget. Falls back to 30. */
  $: walkSpeed = derived?.stats.speeds.walk ?? 30;
  $: movementUsed = charDoc?.movementUsedThisRound ?? 0;
  $: movementRemaining = Math.max(0, walkSpeed - movementUsed);
  $: actionUsed = charDoc?.actionUsedThisRound === true;
  $: bonusUsed = charDoc?.bonusActionUsedThisRound === true;

  async function toggleFavoriteAction(actionId: string) {
    await patchDocument((d) => {
      const list = new Set(d.favoriteActionIds ?? []);
      if (list.has(actionId)) list.delete(actionId);
      else list.add(actionId);
      d.favoriteActionIds = [...list];
    });
  }

  function submitPlan() {
    broadcastPlan();
  }

  /** Push the current planActionId + planBonusActionId (plus target/notes)
   *  to the encounter channel. Called by the action / bonus-action choosers
   *  on every change so the DM sees intent in real time. If both slots are
   *  empty, clear the plan entirely instead of writing a blank record. */
  function broadcastPlan() {
    if (!encConn || !data.liveEncounter) return;
    const action = planActionId ? actionOptions.find((a) => a.id === planActionId) : null;
    const bonus = planBonusActionId ? actionOptions.find((a) => a.id === planBonusActionId) : null;
    if (!action && !bonus) {
      encConn.clearPlan(data.liveEncounter.selfParticipantId).catch(() => {});
      return;
    }
    planSubmitting = true;
    // plan_json is overwritten whole server-side, so a planned board move
    // (set from the encounter page's battle map) must ride along or a
    // sheet-side action pick silently deletes it.
    const prevPlan = encState?.plans[data.liveEncounter.selfParticipantId];
    const plan: TurnPlan = {
      actionId: action?.id ?? '',
      actionLabel: action ? `${action.name} (${action.costLabel})` : '',
      bonusActionId: bonus?.id,
      bonusActionLabel: bonus ? `${bonus.name} (${bonus.costLabel})` : undefined,
      targetParticipantIds: planTargetIds,
      bonusTargetParticipantIds: planBonusTargetIds.length > 0 ? planBonusTargetIds : undefined,
      notes: planNotes.slice(0, 200),
      ...(prevPlan?.moveTo ? { moveTo: prevPlan.moveTo } : {}),
      ...(prevPlan?.path ? { path: prevPlan.path } : {}),
      updatedAt: Date.now()
    };
    encConn
      .setPlan(data.liveEncounter.selfParticipantId, plan)
      .catch(() => {})
      .finally(() => {
        planSubmitting = false;
      });
  }

  function openResolve() {
    if (!myPlan) return;
    resolveOpen = true;
    resolveRolls = {};
    resolveAttack = null;
    resolveDamage = null;
    resolveHit = '';
    resolveNotes = '';
    resolveError = null;
  }

  function resolveTargetParticipant() {
    const tid = myPlan?.targetParticipantIds?.[0];
    if (!data.liveEncounter || !tid) return null;
    return data.liveEncounter.participants.find((p) => p.id === tid) ?? null;
  }

  /** Apply HP delta + POST one log entry for a single target. Returns ok. */
  async function applyToTarget(
    target: { id: string; kind: string; maxHp: number | null } | null,
    outcome: typeof resolveHit,
    damage: number | null,
    attack: number | null,
    notesText: string,
    round: number,
    selfId: string
  ): Promise<boolean> {
    if (!encConn || !data.liveEncounter || !myPlan) return false;
    let targetHpBefore: number | null = null;
    let targetHpAfter: number | null = null;
    // PC targets used to be skipped here: the participants HP endpoint 400'd
    // on PC rows, so there was no server path to damage one. Phase 8a routes
    // PC vitals into the character document, so a player can now heal (or
    // hit) another PC. Still requires a live HP number to apply a delta to.
    const targetHasLiveHp =
      !!target && typeof encState?.participantHp[target.id]?.currentHp === 'number';
    if (
      target &&
      (target.kind !== 'pc' || targetHasLiveHp) &&
      typeof damage === 'number' &&
      damage > 0 &&
      (outcome === 'hit' ||
        outcome === 'crit' ||
        outcome === 'heal' ||
        outcome === 'saved' ||
        outcome === 'failed-save')
    ) {
      const live = encState?.participantHp[target.id];
      const seed: ParticipantHp = {
        currentHp: live?.currentHp ?? null,
        tempHp: live?.tempHp ?? 0,
        conditions: live?.conditions ?? []
      };
      targetHpBefore = seed.currentHp;
      const effective = outcome === 'saved' ? Math.floor(damage / 2) : damage;
      let next: ParticipantHp;
      if (effective === 0) {
        next = seed;
      } else if (outcome === 'heal') {
        next = encConn.applyHeal(target.id, damage, target.maxHp, seed);
      } else {
        next = encConn.applyDamage(target.id, effective, seed);
      }
      targetHpAfter = next.currentHp;
    }
    try {
      await api.post(`/api/encounters/${data.liveEncounter.id}/log`, {
        participantId: selfId,
        targetParticipantId: target?.id ?? null,
        actionId: myPlan.actionId,
        actionLabel: myPlan.actionLabel,
        round,
        attackRoll: attack,
        damageRoll: damage,
        hit: outcome || null,
        targetHpBefore,
        targetHpAfter,
        notes: notesText.slice(0, 500) || null,
        rollDetail: resolveRollDetail()
      });
      return true;
    } catch {
      // api() already toasted; caller keeps its inline resolve-form hint
      return false;
    }
  }

  /** Rolls made in the resolve form, keyed so each input shows its own. */
  let resolveRolls: Record<string, RollResult> = {};

  /** One line combining whichever rolls were made in-app, persisted on the
   *  log row so the table can see how a number was reached. Null when the
   *  player typed the totals from physical dice. */
  function resolveRollDetail(): string | null {
    const parts: string[] = [];
    if (resolveRolls.attack) parts.push(`atk ${resolveRolls.attack.detail}`);
    if (resolveRolls.damage) parts.push(`dmg ${resolveRolls.damage.detail}`);
    return parts.length > 0 ? parts.join(' · ').slice(0, 300) : null;
  }

  /** Roll the planned action's attack. Consumes the action's critThreshold,
   *  and auto-selects the outcome on a natural crit or fumble so the player
   *  doesn't have to translate the die themselves. */
  function rollPlannedAttack() {
    if (!pickedAction || pickedAction.attackBonus == null) return;
    const result = rollD20(pickedAction.attackBonus, d20OptionsForAttack(pickedAction));
    resolveRolls = { ...resolveRolls, attack: result };
    resolveAttack = result.total;
    recordRoll(`${pickedAction.name} attack`, result);
    if (result.d20?.isCrit) resolveHit = 'crit';
    else if (result.d20?.isFumble) resolveHit = 'fumble';
  }

  /** Roll the planned action's damage. Consumes damageDieMin, damageMaximized,
   *  damageDiceDoubled, damageRerollAndKeepHigher and critExtraDie — none of
   *  which had a consumer before. Crit doubling keys off the outcome the
   *  player has selected. */
  function rollPlannedDamage() {
    if (!pickedAction?.damageRolls?.length) return;
    // Every part: Elven Scorn's 2d6 piercing, Brutal Strike, Divine Fury.
    const result = rollActionDamage(pickedAction, { crit: resolveHit === 'crit' });
    if (!result) return;
    resolveRolls = { ...resolveRolls, damage: result };
    resolveDamage = result.total;
    recordRoll(`${pickedAction.name} damage`, result);
  }

  async function submitResolve() {
    if (!encConn || !data.liveEncounter || !myPlan) return;
    const round = encState?.round ?? 0;
    const selfId = data.liveEncounter.selfParticipantId;
    resolveSubmitting = true;
    resolveError = null;

    try {
      if (isSaveAction && planTargetIds.length > 0 && pickedAction?.saveDC) {
        // Multi-target save: fire one log entry per target with per-target
        // pass/fail derived from save roll vs DC. If a row's save input is
        // blank, fall back to the form's outcome (defaults to failed-save).
        const dc = pickedAction.saveDC.value;
        for (const tid of planTargetIds) {
          const t = data.liveEncounter.participants.find((p) => p.id === tid) ?? null;
          if (!t) continue;
          const saveRoll = targetSaveRolls[tid];
          const perTargetOutcome: typeof resolveHit =
            typeof saveRoll === 'number'
              ? saveRoll >= dc
                ? 'saved'
                : 'failed-save'
              : resolveHit || 'failed-save';
          const ok = await applyToTarget(
            t,
            perTargetOutcome,
            resolveDamage,
            saveRoll ?? null,
            resolveNotes,
            round,
            selfId
          );
          if (!ok) {
            resolveError = `log entry failed for ${t.name}`;
            return;
          }
        }
      } else {
        const target = resolveTargetParticipant();
        const ok = await applyToTarget(
          target ? { id: target.id, kind: target.kind, maxHp: target.maxHp } : null,
          resolveHit,
          resolveDamage,
          resolveAttack,
          resolveNotes,
          round,
          selfId
        );
        if (!ok) {
          resolveError = 'log entry failed';
          return;
        }
      }

      // Consume the action-economy slot the resolved action takes, debit
      // its spendsResource pool (resourceCost units), and apply its grants
      // (temp HP / condition removal / slot restore) — one document write.
      const der = derived;
      const resolvedAction = (der?.actions ?? []).find((a) => a.id === myPlan.actionId);
      const slot = resolvedAction ? slotForCost(resolvedAction.cost) : null;
      if (slot || resolvedAction?.grants || resolvedAction?.spendsResource) {
        let grantResult = { applied: [] as string[], manual: [] as string[] };
        await mutateSheet((d) => {
          if (slot === 'action') d.actionUsedThisRound = true;
          else if (slot === 'bonus') d.bonusActionUsedThisRound = true;
          else if (slot === 'reaction') d.reactionUsedThisRound = true;
          if (der && resolvedAction && (resolvedAction.grants || resolvedAction.spendsResource)) {
            grantResult = applyActionUse(d, resolvedAction, {
              resources: der.resources,
              spellSlots: der.stats.spellSlots,
              activations: der.availableActivations ?? []
            });
          }
        });
        if (resolvedAction) actionUseFeedback(resolvedAction, grantResult);
      }
      // Clear the plan now that the action has been resolved.
      encConn.clearPlan(selfId).catch(() => {});
      planActionId = '';
      planTargetIds = [];
      planBonusTargetIds = [];
      planNotes = '';
      targetSaveRolls = {};
      resolveOpen = false;
    } finally {
      resolveSubmitting = false;
    }
  }

  $: myPlan =
    encState && data.liveEncounter
      ? encState.plans[data.liveEncounter.selfParticipantId] ?? null
      : null;

  $: encActiveName =
    encState && data.liveEncounter
      ? data.liveEncounter.participants.find((p) => p.id === encState!.activeParticipantId)?.name ??
        null
      : null;

  $: isMyTurn =
    encState && data.liveEncounter
      ? encState.activeParticipantId === data.liveEncounter.selfParticipantId
      : false;

  // Rising edge: when the active turn lands on us, reset any reaction that
  // got marked used during the prior round. We only react to transitions to
  // avoid clobbering a manual mark-as-used during the same turn.
  let prevIsMyTurn = false;
  $: {
    if (isMyTurn && !prevIsMyTurn) {
      // Action-economy reset on turn-rise: action, bonus, reaction, movement
      // all replenish at the start of the player's turn. Fire-and-forget so
      // busy state stays untouched for this background reset.
      const needsReset =
        charDoc?.actionUsedThisRound ||
        charDoc?.bonusActionUsedThisRound ||
        charDoc?.reactionUsedThisRound ||
        (charDoc?.movementUsedThisRound ?? 0) > 0;
      if (needsReset) sendVitals([{ op: 'newRound' }]).catch(() => {});
    }
    prevIsMyTurn = isMyTurn;
  }

  $: tempHpDraft = charDoc?.tempHp ?? 0;

  function abilityMod(score: number): number {
    return Math.floor((score - 10) / 2);
  }

  function avgPerHitDie(hitDie: number): number {
    return Math.floor(hitDie / 2) + 1;
  }

  // --- optimistic document mutations ---------------------------------------
  // patchDocument applies the edit to the local document immediately, PATCHes
  // with an optimistic-concurrency token (baseUpdatedAt), and never awaits an
  // invalidateAll — the local state plus the 2s poll keep everything fresh.
  // On a 409 (another tab/DM wrote first) it rebases the updater onto the
  // server's current document and retries once.

  /** Freshest server updatedAt (ms) seen so far — the token sent as
   *  baseUpdatedAt on every document PATCH. Sources: the SSR load, PATCH
   *  responses, and the poll channel's snapshots. */
  let lastKnownUpdatedAt: number = data.character.updatedAt;

  function noteServerUpdatedAt(ts: number | null | undefined) {
    if (typeof ts === 'number' && ts > lastKnownUpdatedAt) lastKnownUpdatedAt = ts;
  }

  type CharacterWriteResponse = {
    document: NonNullable<typeof charDoc> | null;
    updatedAt: number;
  };

  async function parseWriteResponse(res: Response): Promise<CharacterWriteResponse | null> {
    try {
      return (await res.json()) as CharacterWriteResponse;
    } catch {
      return null;
    }
  }

  const MAX_REBASES = 3;

  // --- vitals ops -----------------------------------------------------------
  // HP, temp HP, slots, resources, hit dice, conditions, death saves,
  // concentration, inspiration and the action economy are edited by others
  // too (the party view), so they don't travel as whole-document PATCHes:
  // they go to POST /api/characters/[id]/vitals as ops applied against the
  // stored values, and render optimistically from `pendingVitals` until the
  // server confirms. Two people's edits to the same character commute; no
  // conflict toast.

  /** Freshest vitals updatedAt adopted from an op response — an older
   *  response arriving late must not roll a newer one back. */
  let vitalsAckAt = 0;

  function newOpId(): string {
    return typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
        });
  }

  type VitalsAck = {
    updatedAt: number;
    previousUpdatedAt: number;
    vitals: VitalsState;
    recentOpIds: string[];
  };

  async function sendVitals(ops: VitalsOp[]): Promise<void> {
    if (ops.length === 0) return;
    const opId = newOpId();
    pendingVitals = [...pendingVitals, { opId, ops }];
    const req = fetch(`/api/characters/${data.character.id}/vitals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ opId, ops })
    });
    // Drop polls that started before this op committed: they'd show the
    // pre-op document with the op no longer pending.
    conn?.noteMutation(req);
    let confirmed: Set<string> = new Set([opId]);
    try {
      const res = await req;
      if (res.status === 409) {
        const body = (await res.json().catch(() => null)) as {
          field?: 'currentHp' | 'tempHp';
          actual?: number;
          lastChangedBy?: string | null;
        } | null;
        pendingVitals = pendingVitals.filter((p) => p.opId !== opId);
        if (body?.field && typeof body.actual === 'number') {
          const set = ops.find(
            (o) =>
              (o.op === 'setHp' && body.field === 'currentHp') ||
              (o.op === 'setTempHp' && body.field === 'tempHp')
          ) as { value: number } | undefined;
          const label = body.field === 'currentHp' ? 'HP' : 'temp HP';
          const yes = await confirmDialog({
            title: `${label} changed`,
            message: `${body.lastChangedBy ?? 'Someone'} changed ${label} to ${body.actual}. Set it to ${set?.value ?? '?'} anyway?`,
            confirmLabel: `Set to ${set?.value ?? '?'}`,
            cancelLabel: `Keep ${body.actual}`
          });
          if (yes) {
            await sendVitals(
              ops.map((o) =>
                (o.op === 'setHp' && body.field === 'currentHp') ||
                (o.op === 'setTempHp' && body.field === 'tempHp')
                  ? { ...o, expected: body.actual as number }
                  : o
              )
            );
          }
        } else {
          toasts.add({ type: 'error', message: 'Change not saved — the character could not be updated.' });
        }
        return;
      }
      if (!res.ok) {
        toasts.add({
          type: 'error',
          message: `Failed to save change: ${res.status} ${(await res.text()).slice(0, 200)}`
        });
        return;
      }
      const ack = (await res.json()) as VitalsAck;
      confirmed = new Set([opId, ...(ack.recentOpIds ?? [])]);
      if (ack.updatedAt >= vitalsAckAt) {
        vitalsAckAt = ack.updatedAt;
        const base = liveDoc ?? data.document;
        if (base) liveDoc = withVitals(base, ack.vitals);
        // Our base matched the version this op was applied to, so the
        // merged document *is* the server's — adopt its token. Otherwise
        // leave the token stale: the next PATCH 409s and rebases.
        if (ack.previousUpdatedAt === lastKnownUpdatedAt) lastKnownUpdatedAt = ack.updatedAt;
      }
    } catch (e) {
      toasts.add({ type: 'error', message: `Failed to save change: ${String(e)}` });
    } finally {
      pendingVitals = pendingVitals.filter((p) => !confirmed.has(p.opId));
    }
  }

  /**
   * Run an ordinary document updater, but ship its vitals part as ops and
   * only the rest (if any) as a whole-document PATCH. The PATCH re-runs the
   * updater on the rebased document and then puts that document's own
   * vitals back, so it can never write — or revert — a vitals field.
   *
   * `ops` overrides the computed vitals delta when the caller knows the
   * intent better (damage/heal: absorption is computed by the server).
   */
  async function mutateSheet(
    updater: (doc: NonNullable<typeof charDoc>) => void,
    ops?: VitalsOp[]
  ): Promise<void> {
    const before = charDoc;
    if (!before) return;
    const after = structuredClone(before);
    updater(after);
    const vitalsOps =
      ops ??
      vitalsDiffOps(
        vitalsOf(before as unknown as Record<string, unknown>),
        vitalsOf(after as unknown as Record<string, unknown>),
        sheetLimits
      );
    const restChanged =
      JSON.stringify(withoutVitals(after)) !== JSON.stringify(withoutVitals(before));
    await Promise.all([
      sendVitals(vitalsOps),
      restChanged
        ? patchDocument((d) => {
            const own = vitalsOf(d as unknown as Record<string, unknown>);
            updater(d);
            const back = withVitals(d, own) as unknown as Record<string, unknown>;
            const target = d as unknown as Record<string, unknown>;
            for (const k of Object.keys(target)) if (!(k in back)) delete target[k];
            Object.assign(target, back);
          })
        : Promise.resolve()
    ]);
  }

  /** Mutations serialize through this chain so each clone bases off the
   *  previous mutation's result instead of an interleaved stale snapshot. */
  let mutationChain: Promise<void> = Promise.resolve();
  let mutationsPending = 0;

  function patchDocument(
    updater: (doc: NonNullable<typeof charDoc>) => void,
    /** Session-log hint (rests): lets the server fold the rest's many field
     *  changes into one log entry. Changes nothing about the write. */
    opts: { logReason?: 'short-rest' | 'long-rest' } = {}
  ): Promise<void> {
    mutationsPending++;
    busy = true;
    const run = mutationChain.then(() => runPatch(updater, opts));
    mutationChain = run.catch(() => {});
    return run.finally(() => {
      mutationsPending--;
      if (mutationsPending === 0) busy = false;
    });
  }

  async function runPatch(
    updater: (doc: NonNullable<typeof charDoc>) => void,
    opts: { logReason?: 'short-rest' | 'long-rest' } = {}
  ): Promise<void> {
    // Read the base synchronously from the raw variables — the reactive
    // `charDoc` only recomputes on Svelte's flush, which may not have run
    // yet when a queued mutation starts right after the previous one.
    const prevDoc = liveDoc ?? data.document;
    if (!prevDoc) return;
    const clone = structuredClone(prevDoc);
    updater(clone);
    // Optimistic apply. The channel's stale-poll guard (noteMutation below)
    // keeps in-flight polls from clobbering this while the PATCH runs.
    liveDoc = clone;

    const send = (doc: NonNullable<typeof charDoc>, base: number) => {
      const req = fetch(`/api/characters/${data.character.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ document: doc, baseUpdatedAt: base, ...opts })
      });
      // Tell the polling channel a mutation is in flight so a stale poll
      // snapshot issued before this PATCH can't clobber the result.
      conn?.noteMutation(req);
      return req;
    };

    try {
      let res = await send(clone, lastKnownUpdatedAt);
      // Someone else wrote first (often a party member's vitals op). Rebase:
      // re-apply the updater to the server's current document and retry
      // with its fresh token — up to MAX_REBASES times, since several
      // people tapping the same character mid-fight can each move it.
      for (let attempt = 0; res.status === 409; attempt++) {
        const current = await parseWriteResponse(res);
        if (!current?.document || attempt >= MAX_REBASES) {
          liveDoc = current?.document ?? prevDoc;
          noteServerUpdatedAt(current?.updatedAt);
          toasts.add({ type: 'error', message: 'Edit conflicted with another update — not applied.' });
          return;
        }
        const rebased = structuredClone(current.document);
        updater(rebased);
        noteServerUpdatedAt(current.updatedAt);
        liveDoc = rebased;
        res = await send(rebased, current.updatedAt);
      }
      if (!res.ok) {
        liveDoc = prevDoc;
        toasts.add({
          type: 'error',
          message: `Failed to save change: ${res.status} ${(await res.text()).slice(0, 200)}`
        });
        return;
      }
      const body = await parseWriteResponse(res);
      noteServerUpdatedAt(body?.updatedAt);
      // Adopt the server's echo (it rewrites document.id) as the new base —
      // but keep vitals from a newer op response that overtook this one.
      if (body?.document) {
        const held = liveDoc;
        liveDoc =
          held && vitalsAckAt > body.updatedAt
            ? withVitals(body.document, vitalsOf(held as unknown as Record<string, unknown>))
            : body.document;
      }
    } catch (e) {
      liveDoc = prevDoc;
      toasts.add({ type: 'error', message: `Failed to save change: ${String(e)}` });
    }
  }

  async function applyDamage() {
    if (damageInput <= 0 || !charDoc || !derived) return;
    const amount = damageInput;
    const type = damageTypeInput || null;
    const ctx = {
      stats: damageResolutionStatsFrom(derived.stats),
      triggers: derived.triggers,
      resources: derived.resources,
      availableActivations: derived.availableActivations ?? [],
      equipped: derived.equipped ?? { armorType: null, shield: false }
    };
    const plan = planSheetDamage(charDoc, amount, type, ctx);
    // Reduce-to-zero savers are a choice (RAW "you can drop to 1 instead"),
    // so ask before spending the use.
    let saver = null;
    for (const s of plan.savers) {
      const yes = await confirmDialog({
        title: `Use ${s.name}?`,
        message: s.save
          ? `This hit drops you to 0 HP. Roll a ${s.save.ability.toUpperCase()} save${s.save.dc != null ? ` (DC ${s.save.dc}, +5 per earlier use since your last rest)` : ''}. On a success, ${s.name} leaves you at ${s.setHpTo} HP.`
          : `This hit drops you to 0 HP. ${s.name} leaves you at ${s.setHpTo} HP instead.`,
        confirmLabel: s.save ? `Saved — use ${s.name}` : `Use ${s.name}`,
        cancelLabel: s.save ? 'Failed / drop to 0' : 'Drop to 0'
      });
      if (yes) {
        saver = s;
        break;
      }
    }
    // HP itself travels as a `damage` op (absorption computed against the
    // stored values, so a concurrent hit from the party view still adds
    // up). Everything else the hit causes — a saver's floor and spent use,
    // unconscious, auto-cancelled activations — comes from the same rules
    // module and is split into ops / a sheet write by mutateSheet.
    //
    // The op also routes through an active polymorph form, which the plan
    // doesn't model — so the drop-to-0 consequences apply only when the op
    // itself takes base HP to 0.
    const hpOps = new Set(['adjustHp', 'adjustTempHp', 'adjustFormHp']);
    const beforeVitals = vitalsOf(charDoc as unknown as Record<string, unknown>);
    const hit = previewVitalsOps(beforeVitals, sheetLimits, [{ op: 'damage', amount: plan.amount }]);
    const reallyDrops = plan.dropsToZero && beforeVitals.currentHp > 0 && hit.currentHp === 0;
    let sideOps: VitalsOp[] = [];
    if (reallyDrops) {
      const probe = structuredClone(charDoc);
      applySheetDamage(probe, plan, saver, ctx);
      sideOps = vitalsDiffOps(beforeVitals, vitalsOf(probe as unknown as Record<string, unknown>), sheetLimits).filter(
        (o) => !hpOps.has(o.op)
      );
    }
    await mutateSheet(
      (d) => {
        if (reallyDrops) applySheetDamage(d, plan, saver, ctx);
      },
      [
        { op: 'damage', amount: plan.amount },
        ...(reallyDrops && saver ? [{ op: 'floorHp', value: saver.setHpTo } as VitalsOp] : []),
        ...sideOps
      ]
    );
    damageInput = 0;
    if (plan.amount !== plan.rawAmount) {
      toasts.add({
        type: 'info',
        message: `${plan.rawAmount} ${type} → ${plan.amount} after ${plan.amount < plan.rawAmount ? 'resistance' : 'vulnerability'}`
      });
    }
    if (plan.dropsToZero && !saver && plan.manual.length > 0) {
      toasts.add({ type: 'info', message: `Dropped to 0 — check: ${plan.manual.join(', ')}` });
    }
  }

  async function applyHeal() {
    if (healInput <= 0 || !derived) return;
    // The heal op caps at max HP, clears death saves above 0 and ends the
    // 0-HP knockout (the rules reviveFromZero applied here before).
    await sendVitals([{ op: 'heal', amount: healInput }]);
    healInput = 0;
  }

  async function adjustDeathSave(kind: 'successes' | 'failures', delta: 1 | -1) {
    await sendVitals([{ op: 'deathSave', result: kind === 'successes' ? 'success' : 'failure', delta }]);
  }

  /** Last death-save roll, shown beside the pips. */
  let deathSaveRoll: RollResult | null = null;

  /** Roll a death save and apply the RAW outcome. `deathSaveAdvantage` is
   *  consumed here; it had no runtime effect before.
   *
   *  A natural 20 regains 1 HP (which ends death saves entirely) and a
   *  natural 1 counts as two failures — both key off the natural die, which
   *  is why rollD20 reports it separately from the total. */
  async function rollDeathSave() {
    if (!derived) return;
    const result = rollD20(0, d20OptionsForDeathSave(derived.stats));
    deathSaveRoll = result;
    recordRoll('Death save', result);

    const { natural } = result.d20!;
    await sendVitals(
      natural === 20
        ? [{ op: 'floorHp', value: 1 }, { op: 'clearDeathSaves' }]
        : natural === 1
          ? [{ op: 'deathSave', result: 'failure', delta: 2 }]
          : [{ op: 'deathSave', result: result.total >= 10 ? 'success' : 'failure', delta: 1 }]
    );
  }

  async function toggleHeroicInspiration() {
    await sendVitals([{ op: 'inspiration', on: !charDoc?.heroicInspiration }]);
  }

  /** Hit-dice box: "11d6" total and what's left, per class (the die size
   *  comes from the class row's hitDie). */
  $: hitDiceRows = (charDoc?.classes ?? []).map((c) => {
    const die = (contentLookup({ kind: 'class', slug: c.slug })?.data as { hitDie?: number } | undefined)
      ?.hitDie;
    const spent = charDoc?.hitDiceSpent[c.slug] ?? 0;
    const remaining = Math.max(0, c.level - spent);
    return {
      slug: c.slug,
      total: die ? `${c.level}d${die}` : `${c.level}`,
      remaining: die ? `${remaining}d${die}` : `${remaining}`
    };
  });

  async function setTempHp() {
    const n = Math.max(0, Math.floor(tempHpDraft));
    // Absolute value: compare-and-set against what this sheet shows, so a
    // temp HP grant from the table in the meantime prompts instead of
    // being silently replaced.
    await sendVitals([{ op: 'setTempHp', value: n, expected: charDoc?.tempHp ?? 0 }]);
  }

  async function spendHitDie(classSlug: string) {
    if (!charDoc || !derived) return;
    const cls = charDoc.classes.find((c) => c.slug === classSlug);
    if (!cls) return;
    const spent = charDoc.hitDiceSpent[classSlug] ?? 0;
    if (spent >= cls.level) return;
    // Spend the class's average hit-die roll + CON mod (no random in v0).
    // The pack carries hitDie under the class row's data; we don't have it
    // in the page-server load yet — use avg of d8 fallback for v0.
    const conMod = abilityMod(charDoc.abilityScores.con);
    // Look at the class hitDie (live in class hpRolledPerLevel — every entry
    // after the first uses avg, which is `(hitDie/2)+1`. Reverse-engineer:
    // hitDie ≈ (any-after-first - 1) * 2. Falls back to 8 for a level-1 char.
    const hitDieGuess =
      cls.hpRolledPerLevel.length > 1
        ? (cls.hpRolledPerLevel[1] - 1) * 2
        : cls.hpRolledPerLevel[0];
    // Roll the die rather than awarding its average (dice-roller phase 3).
    // `hitDiceMaximized` (periapt of wound closure) is honoured here — it had
    // no consumer at all before. RAW floors recovery at 1 even with a bad CON.
    const roll = rollPool(`1d${hitDieGuess}`, poolOptionsForHitDice(derived.stats));
    const rolled = roll?.total ?? avgPerHitDie(hitDieGuess);
    const recovery = Math.max(1, rolled + conMod);
    await sendVitals([
      { op: 'spendHitDie', classSlug },
      { op: 'heal', amount: recovery }
    ]);
    if (roll) recordRoll(`Hit die (${classSlug})`, roll);
    restNote = `Spent 1 hit die (${classSlug}); rolled ${roll?.detail ?? rolled} ${
      conMod >= 0 ? '+' : '−'
    } ${Math.abs(conMod)} CON → recovered ${recovery} HP`;
  }

  async function toggleCondition(name: string, on: boolean) {
    const available = derived?.availableActivations ?? [];
    const equipped = derived?.equipped ?? { armorType: null, shield: false };
    await mutateSheet((d) => {
      const has = d.conditions.includes(name);
      if (on && !has) {
        d.conditions.push(name);
        // For stackable conditions, initialise the stack count to 1 when first toggled on.
        if (name === 'exhaustion') {
          if (!d.conditionStacks) d.conditionStacks = {};
          if (!d.conditionStacks[name]) d.conditionStacks[name] = 1;
        }
        // Auto-cancel activations whose autoCancelOn list includes the
        // newly-added condition (Bladesong drops on incapacitated, etc.).
        const before = d.activations;
        const cancelled = applyAutoCancelOnStateChange(d, available, equipped);
        d.activations = cancelled.activations ?? d.activations;
        d.concentrating = cancelled.concentrating ?? null;
        dropEndedActivationConditions(d, before, available);
      } else if (!on && has) {
        d.conditions = d.conditions.filter((c) => c !== name);
        // Clear the stack when condition is removed.
        if (d.conditionStacks) delete d.conditionStacks[name];
      }
    });
  }

  async function setConditionStack(name: string, level: number) {
    await mutateSheet((d) => {
      if (!d.conditionStacks) d.conditionStacks = {};
      d.conditionStacks[name] = Math.max(1, Math.min(10, level));
    });
  }

  async function toggleModifier(id: string, enabled: boolean) {
    await patchDocument((d) => {
      d.modifierToggles[id] = enabled;
    });
  }

  async function handleActivationToggle(
    e: CustomEvent<{ id: string; on: boolean; variant?: string; slot?: number }>
  ) {
    if (!derived) return;
    const available = derived.availableActivations;
    const { id, on, variant, slot } = e.detail;
    const opts: { variant?: string; slot?: number } = {};
    if (variant !== undefined) opts.variant = variant;
    if (slot !== undefined) opts.slot = slot;
    // Uses, on/off and the concentration it moves are vitals — the same
    // `activate` op the party view sends, so a Rage started at the table
    // and one tapped here can't double-spend. Variant / slot picks ride the
    // sheet PATCH (mutateSheet only sends it when they changed).
    const current = available.find((a) => a.id === id);
    if (on && current && current.usesRemaining === 0) return;
    const blockedBy = on && current ? startBlockReason(current, available, charDoc?.activations) : undefined;
    if (blockedBy) {
      toasts.add({ type: 'info', message: `Can't start ${current!.name}: ${blockedBy}` });
      return;
    }
    // A start that draws on a pool (an item's charges) needs enough left;
    // the `activate` op spends it.
    const pool = on && current?.spendsResource ? derived.resources.find((r) => r.id === current.spendsResource) : undefined;
    if (pool && pool.max - pool.used < (current!.resourceCost ?? 1)) {
      toasts.add({ type: 'info', message: `Not enough ${pool.name} left for ${current!.name}` });
      return;
    }
    await mutateSheet(
      (d) => {
        const before = d.activations;
        const result = toggleActivation(d, available, id, on, opts);
        d.activations = result.character.activations ?? {};
        d.concentrating = result.character.concentrating ?? null;
        dropEndedActivationConditions(d, before, available);
      },
      [{ op: 'activate', id, on, spendUse: true }]
    );
  }

  async function handleActivationRestPick(
    e: CustomEvent<{ id: string; variant: string | null }>
  ) {
    if (!derived) return;
    const available = derived.availableActivations;
    const { id, variant } = e.detail;
    await patchDocument((d) => {
      const updated = pickRestVariant(d, available, id, variant);
      d.activations = updated.activations ?? {};
    });
  }

  async function handleAddReceivedBuff(
    e: CustomEvent<{ spellSlug: string; slot?: number }>
  ) {
    const { spellSlug, slot } = e.detail;
    await patchDocument((d) => {
      if (!d.receivedBuffs) d.receivedBuffs = [];
      d.receivedBuffs.push({
        id: `${spellSlug}-${Date.now()}`,
        spellSlug,
        ...(slot !== undefined ? { slot } : {})
      });
    });
  }

  async function handleRemoveReceivedBuff(e: CustomEvent<{ id: string }>) {
    const { id } = e.detail;
    await patchDocument((d) => {
      d.receivedBuffs = (d.receivedBuffs ?? []).filter((b) => b.id !== id);
    });
  }

  async function handleUpdateReceivedBuff(
    e: CustomEvent<{ id: string; patch: Partial<{ slot: number; variant: string; sourceLabel: string }> }>
  ) {
    const { id, patch } = e.detail;
    await patchDocument((d) => {
      const buff = (d.receivedBuffs ?? []).find((b) => b.id === id);
      if (!buff) return;
      Object.assign(buff, patch);
    });
  }

  function openMetaEdit() {
    if (!charDoc) return;
    editName = data.character.name;
    editAbilities = { ...charDoc.abilityScores };
    editError = null;
    editingMeta = true;
  }

  /** Roll 4d6, drop the lowest, for each of the six abilities — the classic
   *  method the sheet has always named but never performed (the "Rolled" HP
   *  option awards averages, and ability scores were type-them-in only).
   *  Fills the edit form; the user still has to Save, and can hand-edit any
   *  score afterwards. */
  function rollAbilityScores() {
    const next = { ...editAbilities };
    for (const ab of ABILITY_KEYS) {
      const result = rollPool('4d6kh3');
      if (!result) continue;
      next[ab] = result.total;
      recordRoll(`${ab.toUpperCase()} (4d6kh3)`, result);
    }
    editAbilities = next;
  }

  async function saveMetaEdit() {
    if (!charDoc) return;
    const trimmed = editName.trim();
    if (!trimmed) {
      editError = 'name is required';
      return;
    }
    // Validate ability scores in a wide-but-sane range so a typo can't
    // wedge derive(). 3..30 covers everything from rolled minimums to
    // monstrous boons.
    for (const ab of ABILITY_KEYS) {
      const v = editAbilities[ab];
      if (!Number.isFinite(v) || v < 3 || v > 30) {
        editError = `${ab.toUpperCase()} must be 3-30`;
        return;
      }
    }
    busy = true;
    try {
      const nextDoc = { ...charDoc, abilityScores: { ...editAbilities } };
      await api.patch(`/api/characters/${data.character.id}`, { name: trimmed, document: nextDoc });
      editingMeta = false;
      await invalidateAll();
    } catch {
      // api() already toasted; stay in edit mode so the user can retry
    } finally {
      busy = false;
    }
  }

  // ---- feats ----
  // Picker key is `pickerId` (slug+author) so two homebrew feats with the
  // same slug from different authors are distinct dropdown entries. The
  // selected option's authorUserId is stamped onto the character document's
  // ContentRef so the engine resolves the right row even after slug
  // collisions arrive.
  let featPickerKey = '';
  let showFeatPicker = false;
  let featPickerSeeded = false;
  $: if (showFeatPicker) wantOptions('feat');
  $: if (showFeatPicker && pickedFeatChoices?.spell) wantOptions('spell');
  $: if (!featPickerSeeded && pickerStatus.feat === 'ready') {
    featPickerSeeded = true;
    if (!featPickerKey) featPickerKey = featOptions[0]?.pickerId ?? '';
  }

  /** Heuristic feat budget. 5e baseline: 1 origin feat at L1 + 1 feat slot at
   *  each ASI level (4/8/12/16/19) where the player chooses feat over ASI.
   *  Fighter gets bonus ASI slots at 6/14; Rogue at 10. We can't tell which
   *  ASI levels were taken as ability bumps vs feats, so this is the *max*
   *  feats the player could plausibly have — they override how many to
   *  actually claim. */
  $: featsClaimed = charDoc ? claimedFeatCount(charDoc, contentLookup) : 0;
  /** The background's origin feat when it applies without a `feats` entry
   *  (background.choices.originFeat) — listed read-only in the Feats panel. */
  $: originFeat = charDoc ? originFeatSlug(charDoc, contentLookup) : undefined;
  $: maxFeats = (() => {
    if (!charDoc) return 0;
    let count = 1; // origin feat from background
    for (const c of charDoc.classes) {
      const asiLevels: number[] = [4, 8, 12, 16, 19];
      if (c.slug === 'fighter') asiLevels.push(6, 14);
      if (c.slug === 'rogue') asiLevels.push(10);
      for (const lvl of asiLevels) {
        if (c.level >= lvl) count += 1;
      }
    }
    return count;
  })();

  /** Resolve an option by (slug, authorUserId). When authorUserId is null/
   *  undefined we prefer the global row, then any homebrew with that slug —
   *  matches how buildContentLookup falls back. */
  function featMeta(slug: string, authorUserId?: string | null) {
    if (authorUserId != null) {
      const exact = featOptions.find((f) => f.slug === slug && f.authorUserId === authorUserId);
      if (exact) return exact;
    }
    return (
      featOptions.find((f) => f.slug === slug && f.authorUserId === null) ??
      featOptions.find((f) => f.slug === slug)
    );
  }
  function featByPickerId(id: string) {
    return featOptions.find((f) => f.pickerId === id);
  }

  // Draft picks for the currently-selected feat. Reset whenever featPickerKey
  // changes so stale picks from a previous feat don't leak in.
  let featDraftAbility = '';
  let featDraftSkillProf = '';
  let featDraftExpertise = '';
  let featDraftSave = '';
  let featDraftLanguage = '';
  let featDraftTool = '';
  let featDraftSpells: string[] = [];
  let featDraftSpellAbility = '';
  let featDraftFeature = '';
  let featDraftFeatures: string[] = [];
  let featDraftAsiMode: 'one' | 'split' = 'one';
  let featDraftAsiSelections: string[] = [''];

  // Inline edit state for already-installed feats with asiBudget.
  let editingAsiKey: string | null = null;
  let editAsiMode: 'one' | 'split' = 'one';
  let editAsiSelections: string[] = [''];

  // Feat rows are addressed by position: a repeatable feat taken twice is
  // two entries with the same slug, each with its own picks.
  function featKey(f: { slug: string; authorUserId?: string | null }, index: number): string {
    return `${index}|${f.slug}|${f.authorUserId ?? ''}`;
  }
  /** The document's feat at `index` if it is still the same feat — a rebase
   *  onto a newer document may have shifted the list. */
  function featAt(
    d: { feats: Array<{ slug: string; authorUserId?: string | null; choices?: Record<string, unknown> }> },
    f: { slug: string; authorUserId?: string | null },
    index: number
  ) {
    const same = (x: { slug: string; authorUserId?: string | null } | undefined) =>
      !!x && x.slug === f.slug && (x.authorUserId ?? null) === (f.authorUserId ?? null);
    if (same(d.feats[index])) return index;
    return d.feats.findIndex(same);
  }

  function openAsiEdit(f: { slug: string; authorUserId?: string | null; choices?: Record<string, unknown> }, index: number) {
    const key = featKey(f, index);
    if (editingAsiKey === key) { editingAsiKey = null; return; }
    const existing = (f.choices?.asis as Array<{ ability: string; bonus: number }> | undefined) ?? [];
    if (existing.length > 1) {
      editAsiMode = 'split';
      editAsiSelections = existing.map((a) => a.ability);
    } else {
      editAsiMode = 'one';
      editAsiSelections = [existing[0]?.ability ?? ''];
    }
    editingAsiKey = key;
  }

  // Phase 4: Persist a feature-pick selection emitted by FeatureChoicesPanel.
  // Subclass-row picks land on character.subclassChoices; everything else
  // lands on character.featureChoices.
  async function onFeaturePick(
    e: CustomEvent<{ featureSlug: string; kind: string; picks: Record<string, unknown> }>
  ) {
    const { featureSlug, kind, picks } = e.detail;
    await patchDocument((d) => {
      if (kind === 'subclass') {
        if (!d.subclassChoices) d.subclassChoices = {};
        d.subclassChoices[featureSlug] = picks;
      } else {
        if (!d.featureChoices) d.featureChoices = {};
        d.featureChoices[featureSlug] = picks;
      }
    });
  }

  async function saveAsiChoices(f: { slug: string; authorUserId?: string | null }, index: number, asiBudget: number) {
    const asis: Array<{ ability: string; bonus: number }> = [];
    if (editAsiMode === 'one') {
      if (editAsiSelections[0]) asis.push({ ability: editAsiSelections[0], bonus: asiBudget });
    } else {
      for (const ab of editAsiSelections) {
        if (ab) asis.push({ ability: ab, bonus: 1 });
      }
    }
    await patchDocument((d) => {
      const at = featAt(d, f, index);
      if (at < 0) return;
      const feat = d.feats[at];
      feat.choices = { ...(feat.choices ?? {}), asis };
    });
    editingAsiKey = null;
  }
  let lastDraftKey = '';
  $: if (featPickerKey !== lastDraftKey) {
    featDraftAbility = '';
    featDraftSkillProf = '';
    featDraftExpertise = '';
    featDraftSave = '';
    featDraftLanguage = '';
    featDraftTool = '';
    featDraftSpells = [];
    featDraftSpellAbility = '';
    featDraftFeature = '';
    featDraftFeatures = [];
    featDraftAsiMode = 'one';
    featDraftAsiSelections = [''];
    lastDraftKey = featPickerKey;
  }
  $: pickedFeatChoices = featByPickerId(featPickerKey)?.choices ?? null;
  $: featFeaturePickCount = (pickedFeatChoices?.feature as { picks?: number } | undefined)?.picks ?? 1;
  $: featFeatureAllowed = (pickedFeatChoices?.feature as { allowedFeatures?: string[] } | undefined)?.allowedFeatures ?? [];
  $: featFeatureCategory = (pickedFeatChoices?.feature as { category?: string } | undefined)?.category ?? 'Feature';
  $: featFeatureReady = !pickedFeatChoices?.feature ||
    (featFeaturePickCount > 1 ? featDraftFeatures.length >= featFeaturePickCount : !!featDraftFeature);
  /** Skill list restricted to "currently proficient" for the expertise input
   *  when the feat says `allowedSkills: 'proficient'`. Falls back to all
   *  skills if derived isn't ready. */
  $: proficientSkills = derived
    ? SKILLS.filter((s) => derived.stats.skills[s]?.proficient)
    : SKILLS;

  async function addFeat() {
    if (!featPickerKey) return;
    const opt = featByPickerId(featPickerKey);
    if (!opt) return;
    const choices: Record<string, unknown> = {};
    if (opt.asiBudget != null) {
      const asis: Array<{ ability: string; bonus: number }> = [];
      if (featDraftAsiMode === 'one') {
        if (featDraftAsiSelections[0]) asis.push({ ability: featDraftAsiSelections[0], bonus: opt.asiBudget });
      } else {
        for (const ab of featDraftAsiSelections) {
          if (ab) asis.push({ ability: ab, bonus: 1 });
        }
      }
      if (asis.length > 0) choices.asis = asis;
    }
    if (opt.choices?.asi && featDraftAbility) {
      choices.asi = { ability: featDraftAbility };
    }
    if (opt.choices?.skillProficiency && featDraftSkillProf) {
      choices.skillProficiency = { skill: featDraftSkillProf };
    }
    if (opt.choices?.expertise && featDraftExpertise) {
      choices.expertise = { skill: featDraftExpertise };
    }
    if (opt.choices?.savingThrow && featDraftSave) {
      choices.savingThrow = { ability: featDraftSave };
    }
    if (opt.choices?.language && featDraftLanguage) {
      choices.language = { language: featDraftLanguage };
    }
    if (opt.choices?.toolProficiency && featDraftTool) {
      choices.toolProficiency = { tool: featDraftTool };
    }
    if (opt.choices?.spell && featDraftSpells.length > 0) {
      choices.spell = { spells: featDraftSpells, ...(featDraftSpellAbility ? { ability: featDraftSpellAbility } : {}) };
    }
    if (opt.choices?.feature) {
      const pickCount = (opt.choices.feature as { picks?: number }).picks ?? 1;
      if (pickCount > 1 && featDraftFeatures.length > 0) {
        choices.feature = { features: featDraftFeatures };
      } else if (pickCount <= 1 && featDraftFeature) {
        choices.feature = { feature: featDraftFeature };
      }
    }
    await patchDocument((d) => {
      // Dedupe per (slug, authorUserId) — Alice's and Bob's "alert" coexist.
      // A repeatable feat (Ability Score Improvement, Elemental Adept) can
      // be taken again; each copy keeps its own picks.
      if (
        !opt.repeatable &&
        d.feats.some((f) => f.slug === opt.slug && (f.authorUserId ?? null) === opt.authorUserId)
      )
        return;
      d.feats.push({
        kind: 'feat',
        slug: opt.slug,
        // Only emit authorUserId when it's a homebrew row; keeps the
        // document shape minimal for SRD/pack content.
        ...(opt.authorUserId ? { authorUserId: opt.authorUserId } : {}),
        ...(Object.keys(choices).length > 0 ? { choices } : {})
      });
    });
    showFeatPicker = false;
    featPickerKey = '';
  }
  async function removeFeat(f: { slug: string; authorUserId?: string | null }, index: number) {
    await patchDocument((d) => {
      const at = featAt(d, f, index);
      if (at >= 0) d.feats.splice(at, 1);
    });
  }

  /** Pick out the player's locked-in choices for an installed feat. Used by
   *  the list display to show "Skill Expert (Dex / Investigation / Perception)". */
  function describeFeatChoices(f: { choices?: Record<string, unknown> }): string {
    const c = f.choices as
      | {
          asis?: Array<{ ability: string; bonus: number }>;
          asi?: { ability?: string };
          skillProficiency?: { skill?: string };
          expertise?: { skill?: string };
          savingThrow?: { ability?: string };
          language?: { language?: string };
          toolProficiency?: { tool?: string };
          spell?: { spells?: string[]; ability?: string };
          feature?: { feature?: string };
        }
      | undefined;
    if (!c) return '';
    const parts: string[] = [];
    if (c.asis?.length) {
      for (const a of c.asis) parts.push(`+${a.bonus} ${a.ability.toUpperCase()}`);
    }
    if (c.asi?.ability) parts.push(`+1 ${c.asi.ability.toUpperCase()}`);
    if (c.savingThrow?.ability) parts.push(`save prof ${c.savingThrow.ability.toUpperCase()}`);
    if (c.skillProficiency?.skill) parts.push(`prof ${c.skillProficiency.skill}`);
    if (c.expertise?.skill) parts.push(`expertise ${c.expertise.skill}`);
    if (c.toolProficiency?.tool) parts.push(`tool ${c.toolProficiency.tool}`);
    if (c.language?.language) parts.push(`language ${c.language.language}`);
    if (c.spell?.spells?.length) parts.push(`spells: ${c.spell.spells.join(', ')}${c.spell.ability ? ` (${c.spell.ability.toUpperCase()})` : ''}`);
    if ((c.feature as { features?: string[] } | undefined)?.features?.length)
      parts.push(`${(c.feature as { features?: string[] }).features!.join(', ')}`);
    else if (c.feature?.feature) parts.push(`feature ${c.feature.feature}`);
    return parts.join(' · ');
  }

  async function adjustResource(id: string, delta: number, max: number) {
    // If this resource has an appliesCondition (e.g. Rage → "rage" condition),
    // consuming a charge (delta > 0) also activates the condition so the
    // engine's appliesWhen-gated modifiers (resistance, rage damage) light
    // up without a second click. Restoring (+1) doesn't auto-drop — the
    // player drops the condition explicitly via the conditions row when
    // rage actually ends.
    const r = derived?.resources.find((x) => x.id === id);
    const cond = delta > 0 ? r?.appliesCondition : undefined;
    await mutateSheet((d) => {
      d.resourcesSpent ??= {};
      const next = Math.max(0, Math.min(max, (d.resourcesSpent[id] ?? 0) + delta));
      d.resourcesSpent[id] = next;
      if (cond && !d.conditions.includes(cond)) d.conditions.push(cond);
    });
  }

  // ResourcesPanel dispatches just the id; look the max up here so the panel
  // stays a dumb presentational component.
  function adjustResourceById(id: string, delta: number) {
    const r = derived?.resources.find((x) => x.id === id);
    if (!r) return;
    return adjustResource(id, delta, r.max);
  }

  // ---- action use: resource debit + grants application ----
  // Clicking Use on a grant-carrying action (Sheet's Actions section) or
  // resolving a planned action applies the action's side effects in ONE
  // document write: debit its spendsResource pool by resourceCost and fold
  // grants.tempHp / removeConditions / restoreSpellSlots into the doc.
  // Confirm-free; the toast lists what changed and what stays manual
  // (dice-formula temp HP has no auto-roll; leveled-spell slot spends
  // stay on the SpellSlotsPanel).
  function actionUseFeedback(
    action: Action,
    result: { applied: string[]; manual: string[] }
  ) {
    if (result.applied.length === 0 && result.manual.length === 0) return;
    const parts = [...result.applied, ...result.manual];
    if (action.sourceContent.kind === 'spell' && !action.spendsResource) {
      parts.push('spend the spell slot on the sheet if this cast used one');
    }
    toasts.add({ type: 'info', message: `${action.name}: ${parts.join('; ')}` });
  }

  async function useActionById(actionId: string) {
    const der = derived;
    const action = der?.actions.find((a) => a.id === actionId);
    if (!action || !der) return;
    if (!hasResourceBudget(action, der.resources)) return;
    let result = { applied: [] as string[], manual: [] as string[] };
    await mutateSheet((d) => {
      result = applyActionUse(d, action, {
        resources: der.resources,
        spellSlots: der.stats.spellSlots,
        activations: der.availableActivations ?? []
      });
    });
    actionUseFeedback(action, result);
  }

  // ---- companions & summons ----
  // `type: 'summon'` activities realize into Actions carrying `summons`
  // (creature slugs + resolved counts). Clicking Summon appends
  // CompanionState entries to charDoc.companions via patchDocument,
  // debiting the action's charge pool / per-activity uses resource when
  // one exists (the same Resources the ResourcesPanel shows). Each row
  // precomputes its resource gate so buttons disable when the pool can't
  // cover the cost.
  $: summonRows = ((derived?.actions ?? []) as Action[])
    .filter((a) => a.summons)
    .map((a) => {
      // chargeCost activities point at the shared pool via spendsResource;
      // uses activities emit a resource whose id equals the action id.
      const res =
        derived?.resources.find((r) => r.id === (a.spendsResource ?? a.id)) ?? null;
      const cost = a.spendsResource ? (a.resourceCost ?? 1) : 1;
      const remaining = res ? res.max - res.used : null;
      const costNote = res
        ? a.spendsResource
          ? `${cost} charge${cost === 1 ? '' : 's'} (${remaining} left)`
          : `${remaining}/${res.max} uses`
        : null;
      return {
        action: a,
        costLabel: costLabel(a.cost),
        res,
        cost,
        insufficient: res != null && (remaining ?? 0) < cost,
        costNote
      };
    });

  /** One-line reading of an open CR summon budget (the 2014 conjure
   *  family). The engine carries the constraint and picks nothing — the
   *  player/DM chooses the stat block and adds it as a companion. */
  function summonBudgetLabel(budget: NonNullable<Action['summons']>['budget']): string {
    if (!budget) return '';
    const lines = budget.options.map((o) => {
      const parts: string[] = [];
      if (o.count != null && o.count > 1) parts.push(`${o.count}×`);
      if (o.crMax != null) parts.push(`CR ≤ ${o.crMax}`);
      if (o.sizeMax) parts.push(`${o.sizeMax} or smaller`);
      if (o.totalCr != null) parts.push(`total CR ≤ ${o.totalCr}`);
      return parts.join(' ') || 'any';
    });
    const bits: string[] = [];
    if (budget.creatureTypes?.length) bits.push(budget.creatureTypes.join(' / '));
    if (lines.length > 0) bits.push(lines.join(' or '));
    if (budget.dmChoice) bits.push("DM's choice");
    if (budget.note) bits.push(budget.note);
    return bits.join(' · ');
  }

  /** Max HP for a monster slug from the shipped content map ({max} /
   *  {average} / bare-number hp shapes). 0 when the row is missing or
   *  shapeless — the companion lands as a 0-HP shell the DM edits. */
  function monsterMaxHp(slug: string): number {
    const row = contentLookup({ kind: 'monster', slug });
    const hp = (row?.data as { hp?: number | { max?: number; average?: number } } | undefined)
      ?.hp;
    if (typeof hp === 'number') return hp;
    if (typeof hp?.max === 'number') return hp.max;
    if (typeof hp?.average === 'number') return hp.average;
    return 0;
  }

  /** Append CompanionState entries for one summon action. `creature` set →
   *  the player picked one entry from a choice-style summon; absent → all
   *  entries are summoned together. Resource debit and companion append
   *  land in a single patch so the write is atomic. */
  async function summonFromAction(
    action: Action,
    creature?: NonNullable<Action['summons']>['creatures'][number]
  ) {
    const summons = action.summons;
    if (!summons) return;
    const picks = creature ? [creature] : summons.creatures;
    const res =
      derived?.resources.find((r) => r.id === (action.spendsResource ?? action.id)) ?? null;
    const cost = action.spendsResource ? (action.resourceCost ?? 1) : 1;
    await mutateSheet((d) => {
      if (res) {
        d.resourcesSpent ??= {};
        d.resourcesSpent[res.id] = Math.min(res.max, (d.resourcesSpent[res.id] ?? 0) + cost);
      }
      d.companions ??= [];
      for (const c of picks) {
        const maxHp = monsterMaxHp(c.slug);
        const base = c.name ?? c.resolvedName ?? c.slug;
        // Number the copies past any same-slug companions already out so
        // repeat summons don't produce duplicate display names.
        const existing = d.companions.filter((x) => x.slug === c.slug).length;
        for (let i = 0; i < c.count; i += 1) {
          const n = existing + i;
          d.companions.push({
            slug: c.slug,
            name: c.count > 1 || n > 0 ? `${base} ${n + 1}` : base,
            sourceContent: action.sourceContent,
            currentHp: maxHp,
            maxHp,
            status: 'summoned'
          });
        }
      }
    });
  }

  let showDismissed = false;
  $: dismissedCount = (charDoc?.companions ?? []).filter((c) => c.status === 'dismissed').length;

  async function setCompanionStatus(index: number, status: 'summoned' | 'dismissed') {
    await patchDocument((d) => {
      const c = d.companions?.[index];
      if (c) c.status = status;
    });
  }

  async function removeCompanion(index: number) {
    await patchDocument((d) => {
      d.companions?.splice(index, 1);
    });
  }

  async function adjustCompanionHp(index: number, delta: number) {
    await patchDocument((d) => {
      const c = d.companions?.[index];
      if (!c) return;
      const ceiling = c.maxHp > 0 ? c.maxHp : Number.POSITIVE_INFINITY;
      c.currentHp = Math.max(0, Math.min(ceiling, c.currentHp + delta));
    });
  }

  // ---- reaction + concentration (M3.6) ----
  async function toggleReaction() {
    await mutateSheet((d) => {
      d.reactionUsedThisRound = !d.reactionUsedThisRound;
    });
  }

  // ---- action-economy slots (M3.7) ----
  async function toggleAction() {
    await mutateSheet((d) => {
      d.actionUsedThisRound = !d.actionUsedThisRound;
    });
  }
  async function toggleBonusAction() {
    await mutateSheet((d) => {
      d.bonusActionUsedThisRound = !d.bonusActionUsedThisRound;
    });
  }
  async function adjustMovement(deltaFt: number) {
    await mutateSheet((d) => {
      const cur = d.movementUsedThisRound ?? 0;
      d.movementUsedThisRound = Math.max(0, cur + deltaFt);
    });
  }
  async function resetMovement() {
    await mutateSheet((d) => {
      d.movementUsedThisRound = 0;
    });
  }

  let concDraft = '';
  $: reactionUsed = charDoc?.reactionUsedThisRound === true;
  async function startConcentration() {
    const label = concDraft.trim();
    if (!label) return;
    const round = encState?.round ?? undefined;
    await mutateSheet((d) => {
      d.concentrating = { label, ...(round != null ? { sinceRound: round } : {}) };
    });
    concDraft = '';
  }
  async function endConcentration() {
    await mutateSheet((d) => {
      d.concentrating = null;
    });
  }

  // ---- inventory ----
  let showInventoryPicker = false;
  $: if (showInventoryPicker) wantOptions('item');

  async function addItem(slug: string) {
    if (!slug) return;
    const opt = itemOptions.find((i) => i.slug === slug);
    if (!opt) return;
    await patchDocument((d) => {
      d.inventory.push({
        contentKind: 'item',
        contentSlug: opt.slug,
        version: 1,
        // Stamp homebrew author so the engine resolves the right row even
        // when a pack and a subscription share a slug. Pack items stay
        // unstamped (authorUserId null).
        ...(opt.authorUserId ? { authorUserId: opt.authorUserId } : {}),
        equipped: false,
        attuned: false
      });
    });
  }

  function onPickerPick(e: CustomEvent<{ slug: string }>) {
    showInventoryPicker = false;
    if (e.detail.slug) addItem(e.detail.slug);
  }

  async function setInventoryFlag(index: number, key: 'equipped' | 'attuned', on: boolean) {
    const available = derived?.availableActivations ?? [];
    await mutateSheet((d) => {
      if (!d.inventory[index]) return;
      d.inventory[index][key] = on;
      // When equipped state changes, re-derive the equipped summary
      // inline so the auto-cancel walk sees the new state. Done with a
      // lightweight scan rather than a full derive() — same logic the
      // engine uses, applied to the patched draft.
      if (key === 'equipped') {
        const eq = recomputeEquippedFromInventory(d, contentLookup);
        const cancelled = applyAutoCancelOnStateChange(d, available, eq);
        d.activations = cancelled.activations ?? d.activations;
        d.concentrating = cancelled.concentrating ?? null;
      }
    });
  }

  // Mirrors the equipped-summary computation in derive.ts: walk the
  // character's equipped inventory, resolve item slugs against the
  // content lookup, classify as armor body slot / shield. Kept inline
  // to avoid a full derive() round-trip from the equip handler.
  function recomputeEquippedFromInventory(
    d: NonNullable<typeof charDoc>,
    lookup: typeof contentLookup
  ): { armorType: 'light' | 'medium' | 'heavy' | null; shield: boolean } {
    let armorType: 'light' | 'medium' | 'heavy' | null = null;
    let shield = false;
    for (const slot of d.inventory) {
      if (!slot.equipped) continue;
      const row = lookup({ kind: slot.contentKind, slug: slot.contentSlug });
      const data = row?.data as { category?: string; armorType?: string } | undefined;
      if (data?.category !== 'armor') continue;
      if (data.armorType === 'shield') shield = true;
      else if (armorType === null) {
        armorType =
          data.armorType === 'medium' || data.armorType === 'heavy' ? data.armorType : 'light';
      }
    }
    return { armorType, shield };
  }

  $: invRows = charDoc ? inventoryRows(charDoc, contentLookup) : [];
  $: carry = carryingCapacity(
    derived?.stats.abilities.str.score ?? 10,
    derived?.stats.size,
    derived?.stats.traits ?? []
  );
  /** Index of the row whose display name is being edited inline. */
  let renamingIndex: number | null = null;
  let renameDraft = '';
  let containerDraft = '';

  async function setQuantity(index: number, raw: number) {
    const q = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 1;
    await patchDocument((d) => {
      const s = d.inventory[index];
      if (!s) return;
      if (q === 1) delete s.quantity;
      else s.quantity = q;
    });
  }

  function startRename(index: number) {
    renamingIndex = index;
    renameDraft = invRows[index]?.name ?? '';
    containerDraft = invRows[index]?.slot.container ?? '';
  }

  async function commitRename(index: number) {
    const name = renameDraft.trim();
    const container = containerDraft.trim();
    renamingIndex = null;
    await patchDocument((d) => {
      const s = d.inventory[index];
      if (!s) return;
      if (container) s.container = container;
      else delete s.container;
      if (s.contentKind === 'custom') {
        if (name) s.name = name; // a custom slot always keeps a name
        return;
      }
      if (name) s.name = name;
      else delete s.name;
    });
  }

  async function addCustomItem(item: { name: string; quantity: number; weight: number | null }) {
    await patchDocument((d) => {
      d.inventory.push({
        contentKind: 'custom',
        contentSlug: item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item',
        name: item.name,
        equipped: false,
        attuned: false,
        ...(item.quantity !== 1 ? { quantity: item.quantity } : {}),
        ...(item.weight != null ? { weight: item.weight } : {})
      });
    });
  }

  async function saveDetails(p: DetailsPatch) {
    await patchDocument((d) => {
      if (Object.keys(p.details).length > 0) d.details = p.details;
      else delete d.details;
      if (p.alignment) d.alignment = p.alignment;
      else delete d.alignment;
      if (p.advancement) d.advancement = p.advancement;
      else delete d.advancement;
    });
  }

  async function setCurrency(coin: Coin, value: number) {
    await patchDocument((d) => {
      d.currency = { ...(d.currency ?? {}), [coin]: value };
    });
  }

  function numberValue(e: Event): number {
    return Number((e.currentTarget as HTMLInputElement).value);
  }

  async function removeInventoryItem(index: number) {
    await patchDocument((d) => {
      d.inventory.splice(index, 1);
    });
  }

  function itemMeta(slug: string) {
    return itemOptions.find((i) => i.slug === slug);
  }

  // ---- item choice slots + spell storage ----
  // Item rows may declare per-inventory-slot player picks (data.choices:
  // spell / baseWeapon) and spell storage (data.spellStorage). Picks and
  // stored spells live on the InventorySlot itself, written through the
  // standard patchDocument path (inventory is part of the document).

  type InvSlot = CharacterDocument['inventory'][number];

  function selectValue(e: Event): string {
    return (e.target as HTMLSelectElement).value;
  }

  function itemRowData(slot: InvSlot): Record<string, unknown> {
    const row = contentLookup({ kind: slot.contentKind, slug: slot.contentSlug });
    return (row?.data ?? {}) as Record<string, unknown>;
  }

  function choiceDecls(slot: InvSlot): Array<{ key: string; decl: Record<string, unknown> }> {
    const decl = itemRowData(slot).choices;
    if (!decl || typeof decl !== 'object') return [];
    return Object.entries(decl as Record<string, unknown>)
      .filter(([, v]) => v != null && typeof v === 'object')
      .map(([key, v]) => ({ key, decl: v as Record<string, unknown> }));
  }

  function choicePick(slot: InvSlot, key: string): string {
    const v = slot.choices?.[key];
    return typeof v === 'string' ? v : '';
  }

  function choiceLabel(key: string, decl: Record<string, unknown>): string {
    return typeof decl.label === 'string' && decl.label ? decl.label : key;
  }

  function hasUnresolvedChoice(slot: InvSlot): boolean {
    return choiceDecls(slot).some((c) => !choicePick(slot, c.key));
  }

  async function setItemChoice(index: number, key: string, value: string) {
    await patchDocument((d) => {
      const s = d.inventory[index];
      if (!s) return;
      const next = { ...(s.choices ?? {}) };
      if (value) next[key] = value;
      else delete next[key];
      s.choices = next;
    });
  }

  /** Spell options narrowed by the declaration: level (maxLevel /
   *  allowedLevels), school, and class list (`allowedClasses` vs the
   *  row's `classes`). A row shipping no class data (some homebrew)
   *  passes the class filter — unknown is not "no class". */
  function spellChoiceOptions(decl: Record<string, unknown>, options: typeof spellOptions) {
    const maxLevel = typeof decl.maxLevel === 'number' ? decl.maxLevel : null;
    const allowedLevels = Array.isArray(decl.allowedLevels)
      ? (decl.allowedLevels as number[])
      : null;
    const allowedSchools = Array.isArray(decl.allowedSchools)
      ? (decl.allowedSchools as string[])
      : null;
    const allowedClasses = Array.isArray(decl.allowedClasses)
      ? (decl.allowedClasses as unknown[]).map((c) => String(c).toLowerCase())
      : null;
    return options.filter((s) => {
      if (maxLevel != null && s.level > maxLevel) return false;
      if (allowedLevels && !allowedLevels.includes(s.level)) return false;
      if (allowedSchools && s.school && !allowedSchools.includes(s.school)) return false;
      if (
        allowedClasses &&
        s.classes.length > 0 &&
        !s.classes.some((c) => allowedClasses.includes(c))
      )
        return false;
      return true;
    });
  }

  /** Corpus weapon rows for a baseWeapon pick. `allowedCategories` is a
   *  loose v1 filter (match on slug / weaponType / name); when it
   *  matches nothing we fall back to every weapon row rather than
   *  presenting an empty picker. */
  function baseWeaponOptions(decl: Record<string, unknown>) {
    const weapons = itemOptions.filter((i) => i.category === 'weapon');
    const cats = Array.isArray(decl.allowedCategories)
      ? (decl.allowedCategories as string[]).map((c) => String(c).toLowerCase())
      : null;
    if (!cats || cats.length === 0) return weapons;
    const matched = weapons.filter((w) =>
      cats.some(
        (c) =>
          w.slug.includes(c) ||
          (w.weaponType ?? '').includes(c) ||
          w.name.toLowerCase().includes(c)
      )
    );
    return matched.length > 0 ? matched : weapons;
  }

  function spellStorageOf(slot: InvSlot): { maxLevels: number } | null {
    const st = itemRowData(slot).spellStorage as { maxLevels?: unknown } | undefined;
    return st && typeof st.maxLevels === 'number' ? { maxLevels: st.maxLevels } : null;
  }

  function storedLevelsTotal(slot: InvSlot): number {
    return (slot.stored ?? []).reduce(
      (acc, st) => acc + (typeof st.level === 'number' && st.level > 0 ? Math.floor(st.level) : 0),
      0
    );
  }

  // Single shared draft for the store-a-spell form (one storage item is
  // the overwhelmingly common case; the form appears under each storage
  // item and writes to the row it belongs to).
  let storeSlug = '';
  let storeLevel = 1;
  let storeDc: number | null = null;
  let storeAtk: number | null = null;
  let storeLabel = '';

  /** Picking a spell starts the stored level at the spell's own. */
  function pickStoredSpell(slug: string) {
    storeSlug = slug;
    storeLevel = spellOptions.find((s) => s.slug === slug)?.level ?? 1;
  }

  /** Why the drafted spell can't go in, or null. */
  function draftProblem(options: typeof spellOptions, slug: string, level: number, free: number): string | null {
    if (!slug) return null;
    return storeProblem(options.find((s) => s.slug === slug)?.level ?? 1, level, free);
  }

  async function addStoredSpell(index: number, free: number) {
    if (!storeSlug || draftProblem(spellOptions, storeSlug, storeLevel, free)) return;
    const entry = {
      slug: storeSlug,
      level: Math.floor(storeLevel),
      ...(storeDc != null ? { dc: storeDc } : {}),
      ...(storeAtk != null ? { attackBonus: storeAtk } : {}),
      ...(storeLabel.trim() ? { label: storeLabel.trim() } : {})
    };
    await patchDocument((d) => {
      const s = d.inventory[index];
      if (!s) return;
      s.stored = [...(s.stored ?? []), entry];
    });
    storeSlug = '';
    storeLevel = 1;
    storeDc = null;
    storeAtk = null;
    storeLabel = '';
  }

  async function removeStoredSpell(index: number, storedIndex: number) {
    await patchDocument((d) => {
      const s = d.inventory[index];
      if (!s?.stored) return;
      s.stored = s.stored.filter((_, j) => j !== storedIndex);
    });
  }

  // ---- spells ----
  let spellManagerOpen = false;
  $: if (spellManagerOpen) wantOptions('spell');

  /** Picker emits the (slug,author) key so two same-slug spells from
   *  different homebrew authors are distinct dropdown entries. We look up
   *  the option by pickerId, dedupe per (slug, author) on the doc, and
   *  stamp authorUserId so the engine resolves the right row even after
   *  slug collisions land. Mirrors the feat add path above. */
  async function addSpell(pickerId: string) {
    const opt = spellOptions.find((s) => s.pickerId === pickerId);
    if (!opt) return;
    await patchDocument((d) => {
      if (
        d.spells.known.some(
          (k) => k.slug === opt.slug && (k.authorUserId ?? null) === opt.authorUserId
        )
      ) return;
      d.spells.known.push({
        kind: 'spell',
        slug: opt.slug,
        version: 1,
        ...(opt.authorUserId ? { authorUserId: opt.authorUserId } : {})
      });
    });
  }

  async function togglePrepared(slug: string, on: boolean) {
    await patchDocument((d) => {
      const has = d.spells.prepared.includes(slug);
      if (on && !has) d.spells.prepared.push(slug);
      else if (!on && has) d.spells.prepared = d.spells.prepared.filter((s) => s !== slug);
    });
  }

  /** Remove by (slug, author) so we don't yank a same-slug spell that
   *  belongs to a different author. `prepared` is a slug-only list, so
   *  drop it only when the last known copy of this slug is gone. */
  async function removeSpell(slug: string, authorUserId: string | null | undefined) {
    await patchDocument((d) => {
      d.spells.known = d.spells.known.filter(
        (s) => !(s.slug === slug && (s.authorUserId ?? null) === (authorUserId ?? null))
      );
      const stillKnown = d.spells.known.some((s) => s.slug === slug);
      if (!stillKnown) {
        d.spells.prepared = d.spells.prepared.filter((s) => s !== slug);
      }
    });
  }

  $: preparedCount = charDoc?.spells.prepared.length ?? 0;

  // ---- level up ----
  const ASI_LEVELS = new Set([4, 8, 12, 16, 19]);
  const SUBCLASS_UNLOCK_LEVEL = 3;
  const ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

  let levelingUp: {
    classSlug: string;
    newLevel: number;
    needsSubclass: boolean;
    subclassSlug: string;
    needsAsi: boolean;
    asiMode: 'two-one' | 'three-ones';
    asiBumps: Array<{ ability: string; bonus: number }>;
  } | null = null;

  $: subclassOptionsForLevelup = (() => {
    const lvl = levelingUp;
    return lvl ? subclassOptions.filter((s) => s.parentClass === lvl.classSlug) : [];
  })();

  function startLevelUp(classSlug: string) {
    if (!charDoc) return;
    const cls = charDoc.classes.find((c) => c.slug === classSlug);
    if (!cls) return;
    const newLevel = cls.level + 1;
    if (newLevel > 20) return;
    // A subclass is needed if the new level is at or past the subclass-unlock
    // threshold AND no subclass is set yet. Catches characters created at L3+
    // without one + the rare "skipped at L3, picking later" case.
    const needsSubclass = newLevel >= SUBCLASS_UNLOCK_LEVEL && !cls.subclass;
    const needsAsi = ASI_LEVELS.has(newLevel);
    if (needsSubclass) wantOptions('subclass');
    const sub = subclassOptions.find((s) => s.parentClass === classSlug);
    levelingUp = {
      classSlug,
      newLevel,
      needsSubclass,
      subclassSlug: cls.subclass ?? sub?.slug ?? '',
      needsAsi,
      asiMode: 'two-one',
      asiBumps: [
        { ability: 'str', bonus: 2 },
        { ability: 'dex', bonus: 1 }
      ]
    };
  }

  // The subclass list may still have been loading when the draft opened:
  // preselect its first entry once it's in, as an already-held list would.
  $: if (
    levelingUp?.needsSubclass &&
    !levelingUp.subclassSlug &&
    pickerStatus.subclass === 'ready' &&
    subclassOptionsForLevelup.length > 0
  ) {
    levelingUp.subclassSlug = subclassOptionsForLevelup[0].slug;
  }

  // Pending-choice prompts are pickers already open on screen: load what
  // they list as soon as they show.
  $: if (charDoc?.classes.some((c) => c.level >= 3 && !c.subclass)) wantOptions('subclass');
  $: if (charDoc && !charDoc.background) wantOptions('background');
  $: if (
    (derived?.pendingFeatureChoices ?? []).some(
      (p: { declarations?: { weaponMasteries?: unknown } }) => p.declarations?.weaponMasteries
    )
  )
    wantOptions('item');

  // Retroactive subclass picker: when an existing L3+ class has no subclass,
  // surface a small inline form on the sheet.
  let subclassFillSlug: Record<string, string> = {};

  async function setSubclassFor(classSlug: string) {
    const choice = subclassFillSlug[classSlug];
    if (!choice) return;
    await patchDocument((d) => {
      const cls = d.classes.find((c) => c.slug === classSlug);
      if (!cls) return;
      cls.subclass = choice;
    });
    restNote = `Set ${classSlug} subclass to ${choice}.`;
  }

  // ---- retroactive background + ASI bump picker ----
  //
  // Creation form doesn't ask for these (deliberately — kept it simple +
  // dodged a reactivity bug). Surface it here when charDoc.background is
  // null. State updates use explicit on:change handlers, NOT reactive `$:`,
  // so the user's dropdown picks aren't blown away by recompute.
  let bgDraftSlug = '';
  let bgDraftMode: 'two-one' | 'three-ones' = 'two-one';
  let bgDraftBumps: Array<{ ability: string; bonus: number }> = [];

  $: bgDraftMeta = backgroundOptions.find((b) => b.slug === bgDraftSlug);

  function makeBgBumps(
    mode: 'two-one' | 'three-ones',
    slug: string
  ): Array<{ ability: string; bonus: number }> {
    const bg = backgroundOptions.find((b) => b.slug === slug);
    const choices = bg?.abilityChoices ?? [];
    if (mode === 'two-one') {
      return [
        { ability: choices[0] ?? 'str', bonus: 2 },
        { ability: choices[1] ?? 'dex', bonus: 1 }
      ];
    }
    return choices.slice(0, 3).map((a) => ({ ability: a, bonus: 1 }));
  }

  function selectBgDraft(e: Event) {
    const slug = (e.target as HTMLSelectElement).value;
    bgDraftSlug = slug;
    bgDraftBumps = makeBgBumps(bgDraftMode, slug);
  }

  function selectBgMode(mode: 'two-one' | 'three-ones') {
    bgDraftMode = mode;
    bgDraftBumps = makeBgBumps(mode, bgDraftSlug);
  }

  async function applyBackground() {
    if (!bgDraftSlug) {
      restNote = 'Pick a background first.';
      return;
    }
    const distinct = new Set(bgDraftBumps.map((b) => b.ability));
    if (distinct.size !== bgDraftBumps.length) {
      restNote = 'Ability bumps must be distinct.';
      return;
    }
    const bumps = bgDraftBumps;
    const slug = bgDraftSlug;
    // A 2024 background's origin feat is recorded explicitly so derive()
    // applies it; derive() never infers it from the background row.
    const originFeat = backgroundOptions.find((b) => b.slug === slug)?.originFeat;
    await patchDocument((d) => {
      d.background = {
        kind: 'background',
        slug,
        version: 1,
        choices: { asis: bumps, ...(originFeat ? { originFeat } : {}) }
      };
    });
    restNote = `Set background to ${slug}.`;
    bgDraftSlug = '';
    bgDraftBumps = [];
  }

  function cancelLevelUp() {
    levelingUp = null;
  }

  $: if (levelingUp) {
    levelingUp.asiBumps =
      levelingUp.asiMode === 'two-one'
        ? [
            { ability: levelingUp.asiBumps[0]?.ability ?? 'str', bonus: 2 },
            { ability: levelingUp.asiBumps[1]?.ability ?? 'dex', bonus: 1 }
          ]
        : [
            { ability: levelingUp.asiBumps[0]?.ability ?? 'str', bonus: 1 },
            { ability: levelingUp.asiBumps[1]?.ability ?? 'dex', bonus: 1 },
            { ability: levelingUp.asiBumps[2]?.ability ?? 'con', bonus: 1 }
          ];
  }

  async function confirmLevelUp() {
    if (!levelingUp || !charDoc) return;
    if (levelingUp.needsSubclass && !levelingUp.subclassSlug) {
      restNote = 'Pick a subclass before confirming the level-up.';
      return;
    }
    if (levelingUp.needsAsi) {
      const distinct = new Set(levelingUp.asiBumps.map((b) => b.ability));
      if (distinct.size !== levelingUp.asiBumps.length) {
        restNote = 'ASI ability bumps must be distinct.';
        return;
      }
    }
    const draft = levelingUp;
    await patchDocument((d) => {
      const cls = d.classes.find((c) => c.slug === draft.classSlug);
      if (!cls) return;
      cls.level = draft.newLevel;
      // HP gain: average of hit-die size + CON mod
      const hitDie =
        cls.hpRolledPerLevel.length > 1
          ? (cls.hpRolledPerLevel[1] - 1) * 2
          : cls.hpRolledPerLevel[0];
      const conMod = abilityMod(d.abilityScores.con);
      const gained = Math.max(1, avgPerHitDie(hitDie) + conMod);
      cls.hpRolledPerLevel.push(avgPerHitDie(hitDie));
      // Subclass
      if (draft.needsSubclass && draft.subclassSlug) {
        cls.subclass = draft.subclassSlug;
      }
      // ASI bumps applied to base abilityScores (they compose downstream).
      if (draft.needsAsi) {
        for (const b of draft.asiBumps) {
          d.abilityScores[b.ability as keyof typeof d.abilityScores] += b.bonus;
        }
      }
      // Bump currentHp by the gained amount (rules text: "gain hit point maximum
      // increase as you level"). currentHp goes up by the same amount.
      d.currentHp += gained;
    });
    restNote = `Leveled ${draft.classSlug} to ${draft.newLevel}.`;
    levelingUp = null;
  }

  /** Reset spent counters for every derived resource refreshed by the
   *  given rest kind. Cadence semantics live in $lib/rules/rest — the
   *  same set used by refreshActivations / refreshResourcesOnRest, so
   *  'day' / 'dawn' resources (item charge pools, 1/day item casts)
   *  come back on a long rest. */
  function resetResourcesByPer(d: NonNullable<typeof charDoc>, restKind: RestKind) {
    if (!derived) return;
    d.resourcesSpent = refreshSpentResourcesOnRest(d.resourcesSpent, derived.resources, restKind);
  }

  /** Clear all `spell-slot/L<n>` entries from resourcesSpent — used on long rest. */
  function resetSpellSlots(d: NonNullable<typeof charDoc>) {
    d.resourcesSpent ??= {};
    for (const key of Object.keys(d.resourcesSpent)) {
      if (key.startsWith('spell-slot/L')) d.resourcesSpent[key] = 0;
    }
  }

  async function shortRest() {
    if (!derived) return;
    const available = derived.availableActivations ?? [];
    await patchDocument((d) => {
      resetResourcesByPer(d, 'short-rest');
      d.actionUsedThisRound = false;
      d.bonusActionUsedThisRound = false;
      d.reactionUsedThisRound = false;
      d.movementUsedThisRound = 0;
      // Refresh per-short-rest activation uses + drop active toggles
      // (rest length is longer than typical activation durations).
      const refreshed = refreshActivations(d, available, 'short-rest');
      d.activations = refreshed.activations ?? {};
      for (const a of available) {
        if (a.duration === 'persistent') continue;
        const state = d.activations[a.id];
        if (state?.active) d.activations[a.id] = { ...state, active: false };
      }
    }, { logReason: 'short-rest' });
    restingShort = true;
    restNote = 'Short rest — short-rest resources restored. Spend hit dice below as needed.';
  }

  async function longRest() {
    // 2024 rules give back every spent Hit Die; 2014 half the total
    // (edition from the background — see $lib/rules/edition).
    const edition = derived?.rulesEdition ?? '2014';
    const ok = await confirmDialog({
      title: 'Take a long rest?',
      message: `Restores HP, ${edition === '2024' ? 'all spent hit dice' : 'half of total hit dice'}, and per-long-rest abilities.`,
      confirmLabel: 'Long rest'
    });
    if (!ok) return;
    if (!derived) return;
    await patchDocument((d) => {
      d.currentHp = derived!.stats.hp.max;
      d.tempHp = 0;
      for (const c of d.classes) {
        const spent = d.hitDiceSpent[c.slug] ?? 0;
        d.hitDiceSpent[c.slug] = Math.max(0, spent - longRestHitDiceRecovery(c.level, edition));
      }
      // Reset per-long-rest resources (covers short-rest / day / dawn
      // cadences too — see restRefreshPeriods) AND spell slots. Drop
      // concentration and restore reaction.
      resetResourcesByPer(d, 'long-rest');
      resetSpellSlots(d);
      d.actionUsedThisRound = false;
      d.bonusActionUsedThisRound = false;
      d.reactionUsedThisRound = false;
      d.movementUsedThisRound = 0;
      d.concentrating = null;
      // Refresh per-rest activation uses + drop all active toggles
      // (long rest covers short, day, and long activation refresh
      // policies).
      const available = derived!.availableActivations ?? [];
      const refreshed = refreshActivations(d, available, 'long-rest');
      d.activations = refreshed.activations ?? {};
      for (const a of available) {
        if (a.duration === 'persistent') continue;
        const state = d.activations[a.id];
        if (state?.active) d.activations[a.id] = { ...state, active: false };
      }
      // Toggles (Reckless, GWM…) are per-turn / per-attack choices — don't
      // reset them on rest. Conditions like "frightened" generally end on a
      // long rest unless the source persists, but we don't track durations
      // yet, so leave them — DM adjudicates.
    }, { logReason: 'long-rest' });
    restingShort = false;
    restNote = 'Long rest complete.';
  }

  // Spell-slot consumption keys (matches derive.ts overlay).
  function slotKey(level: number): string {
    return `spell-slot/L${level}`;
  }
  async function spendSlot(level: number) {
    if (!derived) return;
    const slot = derived.stats.spellSlots[level];
    if (!slot || slot.used >= slot.max) return;
    await mutateSheet((d) => {
      d.resourcesSpent ??= {};
      d.resourcesSpent[slotKey(level)] = Math.min(slot.max, (d.resourcesSpent[slotKey(level)] ?? 0) + 1);
    });
  }
  async function restoreSlot(level: number) {
    if (!derived) return;
    const slot = derived.stats.spellSlots[level];
    if (!slot || slot.used <= 0) return;
    await mutateSheet((d) => {
      d.resourcesSpent ??= {};
      d.resourcesSpent[slotKey(level)] = Math.max(0, (d.resourcesSpent[slotKey(level)] ?? 0) - 1);
    });
  }
</script>

<svelte:head>
  <title>{data.campaign ? `${data.character.name} — ${data.campaign.name}` : data.character.name}</title>
</svelte:head>

<header class="mb-6 flex items-start justify-between gap-4">
  <!-- Portrait -->
  <div class="relative shrink-0">
    <button
      class="group relative h-24 w-16 overflow-hidden rounded border border-slate-700 bg-slate-900 hover:border-emerald-600"
      title="Change portrait"
      on:click={() => (showPortraitPicker = !showPortraitPicker)}
    >
      {#if charDoc?.portrait}
        <img src={charDoc.portrait} alt="portrait" class="h-full w-full object-cover object-top" />
      {:else}
        <span class="flex h-full w-full items-center justify-center text-2xl text-slate-600">🧙</span>
      {/if}
      <span class="absolute inset-0 flex items-end justify-center bg-black/0 pb-1 text-[9px] text-transparent transition-all group-hover:bg-black/50 group-hover:text-white">
        change
      </span>
    </button>
  </div>

  <!-- Name + identity -->
  <div class="min-w-0 flex-1">
    <h1 class="flex flex-wrap items-baseline gap-2 text-2xl font-semibold">
      <span>{data.character.name}</span>
      <span
        class="inline-block h-1.5 w-1.5 rounded-full {syncStatus === 'open'
          ? 'bg-emerald-400'
          : syncStatus === 'connecting'
            ? 'bg-slate-500'
            : 'bg-amber-400'}"
        title={syncStatus === 'open'
          ? 'Live sync connected'
          : syncStatus === 'connecting'
            ? 'Sync connecting…'
            : 'Sync offline (edits still persist via API)'}
        aria-label="Live sync status"
      ></span>
      {#if charDoc && !editingMeta}
        <button
          class="text-xs font-normal text-slate-500 hover:text-emerald-300"
          title="Rename + edit ability scores"
          on:click={openMetaEdit}
        >
          ✎ edit
        </button>
      {/if}
    </h1>
    {#if charDoc}
      <IdentityLine entries={identityEntries} />
      <dl class="mt-1 flex flex-wrap gap-x-5 gap-y-0.5 text-xs" aria-label="Character header">
        <div><dt class="inline text-slate-500">Class &amp; Level</dt> <dd class="inline text-slate-300">{header?.classLevel ?? ''}</dd></div>
        {#if data.ownerUsername}
          <div><dt class="inline text-slate-500">Player</dt> <dd class="inline text-slate-300">{data.ownerUsername}</dd></div>
        {/if}
        <div><dt class="inline text-slate-500">Experience</dt> <dd class="inline text-slate-300">{header?.experience ?? '—'}</dd></div>
      </dl>
    {:else}
      <p class="text-sm text-slate-400">no document yet</p>
    {/if}
  </div>

  {#if data.campaign}
    <a class="shrink-0 text-xs text-slate-400 hover:text-slate-200" href={`/c/${data.campaign.code}`}>
      ← back to {data.campaign.name}
    </a>
  {:else}
    <a class="shrink-0 text-xs text-slate-400 hover:text-slate-200" href="/characters">
      ← all characters
    </a>
  {/if}
</header>

{#if showPortraitPicker && charDoc}
  <div class="mb-6 rounded-lg border border-slate-700 bg-slate-900/60 p-4">
    <div class="mb-3 flex items-center justify-between">
      <h2 class="text-sm font-semibold text-slate-200">Choose portrait</h2>
      <button class="text-xs text-slate-500 hover:text-slate-200" on:click={() => (showPortraitPicker = false)}>✕ close</button>
    </div>
    <PortraitPicker
      characterId={data.character.id}
      currentPortrait={charDoc.portrait}
      on:select={(e) => selectPortrait(e.detail)}
    />
  </div>
{/if}

{#if editingMeta && charDoc}
  <section class="mb-6 rounded-lg border border-emerald-800 bg-emerald-950/20 p-4">
    <h2 class="mb-3 text-sm font-semibold text-emerald-200">Edit character</h2>
    <div class="mb-3">
      <label class="block text-xs">
        <span class="mb-1 block text-slate-400">Name</span>
        <input
          class="w-full max-w-sm rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm"
          bind:value={editName}
          maxlength="120"
        />
      </label>
    </div>
    <div class="mb-3">
      <div class="mb-1 flex items-center gap-2">
        <span class="block text-xs text-slate-400">Ability scores (3-30)</span>
        <button
          class="rounded border border-slate-600 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-emerald-600 hover:text-emerald-200 disabled:opacity-40"
          disabled={busy}
          title="Roll 4d6 drop lowest for each ability"
          on:click={rollAbilityScores}
        >Roll 4d6kh3</button>
      </div>
      <div class="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {#each ABILITY_KEYS as ab}
          <label class="text-xs">
            <span class="block text-center text-[10px] uppercase tracking-wide text-slate-500">{ab}</span>
            <input
              type="number"
              min="3"
              max="30"
              class="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-center font-mono"
              bind:value={editAbilities[ab]}
            />
          </label>
        {/each}
      </div>
    </div>
    <div class="flex items-center gap-2">
      <button
        class="rounded bg-emerald-600 px-3 py-1 text-sm font-medium hover:bg-emerald-500 disabled:opacity-40"
        on:click={saveMetaEdit}
        disabled={busy}
      >
        Save
      </button>
      <button
        class="rounded border border-slate-700 px-3 py-1 text-sm hover:bg-slate-800"
        on:click={() => (editingMeta = false)}
        disabled={busy}
      >
        Cancel
      </button>
      {#if editError}
        <span class="text-xs text-red-300">{editError}</span>
      {/if}
    </div>
    <p class="mt-2 text-[10px] text-slate-500">
      Renames the character + overwrites ability scores. Class / species /
      subclass + level-up are managed elsewhere on the sheet.
    </p>
  </section>
{/if}


{#if charDoc && derived}
  <!-- ===== Plan panel (top of page) =====
       Only surfaced when this character is a participant in a live
       encounter — outside of combat the slots don't mean anything, and the
       chooser would broadcast intent nobody is listening for. Same label
       as the encounter page's per-row Plan section so the two pages
       stay coherent. -->
  {#if data.liveEncounter}
    <section class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4">
      <div class="mb-2 flex items-center justify-between gap-2">
        <h2 class="text-sm font-semibold text-slate-200">Plan</h2>
        <a
          class="rounded border border-emerald-700 bg-emerald-950/30 px-2 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-900/40"
          href={data.campaign
            ? `/c/${data.campaign.code}/encounters/${data.liveEncounter.id}`
            : encounterUrl(
                data.liveEncounter.campaign.dmUsername,
                data.liveEncounter.campaign.slug,
                data.liveEncounter.id
              )}
        >
          ↗ {data.liveEncounter.name}
        </a>
      </div>
      <ActionEconomyPanel
        mode="self"
        {busy}
        actionChoices={actionChoices}
        bonusChoices={bonusChoices}
        plannedActionId={planActionId}
        plannedBonusActionId={planBonusActionId}
        {actionUsed}
        {bonusUsed}
        {reactionUsed}
        {walkSpeed}
        {movementUsed}
        concentrating={charDoc.concentrating ?? null}
        participants={data.liveEncounter.participants}
        selfId={data.liveEncounter.selfParticipantId}
        plannedTargetIds={planTargetIds}
        plannedBonusTargetIds={planBonusTargetIds}
        on:actionPick={(e) => { planActionId = e.detail; planTargetIds = []; broadcastPlan(); }}
        on:bonusPick={(e) => { planBonusActionId = e.detail; planBonusTargetIds = []; broadcastPlan(); }}
        on:targetPick={(e) => { planTargetIds = e.detail; broadcastPlan(); }}
        on:bonusTargetPick={(e) => { planBonusTargetIds = e.detail; broadcastPlan(); }}
        on:toggleActionUsed={toggleAction}
        on:toggleBonusUsed={toggleBonusAction}
        on:toggleReactionUsed={toggleReaction}
        on:movementDelta={(e) => adjustMovement(e.detail)}
        on:movementReset={resetMovement}
        on:concentrationStart={(e) => { concDraft = e.detail; startConcentration(); }}
        on:concentrationEnd={endConcentration}
      />

      <!-- Player-side resolve (dice-roller phase 5).
           openResolve/applyToTarget/submitResolve were written long ago and
           no markup ever called them: the flow was complete and unreachable
           in both pre-de-fork copies of this page. This is that markup. The
           server always allowed it — POST /api/encounters/[id]/log accepts
           player submitters. -->
      {#if myPlan}
        <div class="mt-3 rounded border border-emerald-800 bg-emerald-950/20 p-2 text-xs">
          {#if !resolveOpen}
            <div class="flex items-center gap-2">
              <span class="text-slate-400">Planned:</span>
              <span class="font-semibold text-emerald-200">{myPlan.actionLabel}</span>
              <button
                class="ml-auto rounded bg-emerald-700 px-2 py-0.5 font-medium hover:bg-emerald-600 disabled:opacity-40"
                disabled={busy}
                on:click={openResolve}
              >Resolve…</button>
            </div>
          {:else}
            <div class="mb-2 font-semibold text-emerald-200">Resolve {myPlan.actionLabel}</div>

            <div class="flex flex-wrap items-end gap-2">
              {#if pickedAction?.attackBonus != null}
                <label class="text-[11px]">
                  <span class="block text-slate-400">Attack</span>
                  <span class="flex items-center gap-1">
                    <input
                      type="number"
                      class="w-16 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-center font-mono"
                      bind:value={resolveAttack}
                    />
                    <button
                      class="rounded border border-slate-600 px-1.5 py-0.5 hover:border-emerald-600 hover:text-emerald-200"
                      title="Roll d20 {pickedAction.attackBonus >= 0 ? '+' : ''}{pickedAction.attackBonus}"
                      on:click={rollPlannedAttack}
                    >🎲</button>
                  </span>
                </label>
              {/if}

              {#if pickedAction?.damageRolls?.[0]}
                <label class="text-[11px]">
                  <span class="block text-slate-400">Damage</span>
                  <span class="flex items-center gap-1">
                    <input
                      type="number"
                      class="w-16 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-center font-mono"
                      bind:value={resolveDamage}
                    />
                    <button
                      class="rounded border border-slate-600 px-1.5 py-0.5 hover:border-emerald-600 hover:text-emerald-200"
                      title="Roll {pickedAction.damageRolls.map((r) => `${r.formula} ${r.type}`).join(' + ')}"
                      on:click={rollPlannedDamage}
                    >🎲</button>
                  </span>
                </label>
              {/if}

              <label class="text-[11px]">
                <span class="block text-slate-400">Outcome</span>
                <select
                  class="rounded border border-slate-700 bg-slate-950 px-1 py-0.5"
                  bind:value={resolveHit}
                >
                  <option value="">—</option>
                  <option value="hit">hit</option>
                  <option value="crit">crit</option>
                  <option value="miss">miss</option>
                  <option value="fumble">fumble</option>
                  <option value="saved">saved (½)</option>
                  <option value="failed-save">failed save</option>
                  <option value="heal">heal</option>
                </select>
              </label>

              <label class="min-w-[8rem] flex-1 text-[11px]">
                <span class="block text-slate-400">Notes</span>
                <input
                  class="w-full rounded border border-slate-700 bg-slate-950 px-1 py-0.5"
                  maxlength="500"
                  bind:value={resolveNotes}
                />
              </label>
            </div>

            {#if resolveRolls.attack || resolveRolls.damage}
              <div class="mt-1 space-y-0.5">
                {#if resolveRolls.attack}
                  <RollResultChip result={resolveRolls.attack} label="attack" compact />
                {/if}
                {#if resolveRolls.damage}
                  <RollResultChip result={resolveRolls.damage} label="damage" compact />
                {/if}
              </div>
            {/if}

            {#if isSaveAction && planTargetIds.length > 0 && pickedAction?.saveDC}
              <div class="mt-2">
                <div class="mb-1 text-slate-400">
                  Save DC {pickedAction.saveDC.value}
                  <span class="uppercase">{pickedAction.saveDC.ability}</span>
                  — enter each target's roll
                </div>
                <ul class="grid grid-cols-2 gap-1">
                  {#each planTargetIds as tid (tid)}
                    {@const t = data.liveEncounter?.participants.find((p) => p.id === tid)}
                    {#if t}
                      <li class="flex items-center gap-1 rounded border border-slate-800 px-1 py-0.5">
                        <span class="flex-1 truncate text-slate-300">{t.name}</span>
                        <input
                          type="number"
                          class="w-12 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-center font-mono text-[10px]"
                          placeholder="save"
                          bind:value={targetSaveRolls[tid]}
                        />
                      </li>
                    {/if}
                  {/each}
                </ul>
              </div>
            {/if}

            {#if resolveError}
              <p class="mt-1 text-red-300">{resolveError}</p>
            {/if}

            <div class="mt-2 flex items-center gap-2">
              <button
                class="rounded bg-emerald-600 px-2 py-0.5 font-medium hover:bg-emerald-500 disabled:opacity-40"
                disabled={resolveSubmitting || busy}
                on:click={submitResolve}
              >{resolveSubmitting ? '…' : 'Submit'}</button>
              <button
                class="rounded border border-slate-700 px-2 py-0.5 hover:bg-slate-800"
                disabled={resolveSubmitting}
                on:click={() => (resolveOpen = false)}
              >Cancel</button>
              <span class="text-slate-500">You can type what you rolled instead.</span>
            </div>
          {/if}
        </div>
      {/if}
    </section>
  {/if}

  <!-- Section jump links — the sheet is long; these mirror the D&D
       Beyond PDF's pages (actions, features, equipment, details, spells). -->
  <nav class="sticky top-0 z-10 mb-4 flex flex-wrap gap-2 bg-slate-950/90 py-2 text-xs backdrop-blur" aria-label="Sheet sections">
    {#each [['#sheet-actions', 'Actions'], ['#sheet-spells', 'Spells'], ['#sheet-features', 'Features & Traits'], ['#sheet-inventory', 'Equipment'], ['#sheet-details', 'Details']] as [href, label]}
      <a class="rounded border border-slate-700 px-2 py-0.5 text-slate-300 hover:border-emerald-600 hover:text-emerald-200" {href}>{label}</a>
    {/each}
  </nav>

  <!-- ===== Stats / saves / skills / actions ===== -->
  <Sheet derived={derived} onUseAction={useActionById} useDisabled={busy} {contentLookup} />

  <!-- ===== Edit panel: HP / hit dice / conditions / toggles / rest ===== -->
  <section class="mb-6 grid gap-4 rounded-lg border border-slate-800 bg-slate-900/30 p-4 md:grid-cols-2">
    <!-- HP -->
    <div>
      <div class="mb-2 flex items-center justify-between gap-2">
        <h2 class="text-sm font-semibold text-slate-200">HP</h2>
        <span class="flex flex-wrap items-center gap-1">
          {#each charDoc.classes as cls}
            <button
              class="rounded border border-slate-700 px-1.5 py-0 text-[10px] text-slate-400 hover:border-emerald-600 hover:text-emerald-200 disabled:opacity-40"
              disabled={busy || cls.level >= 20}
              title="Bump {cls.slug} to L{cls.level + 1}"
              on:click={() => startLevelUp(cls.slug)}
            >
              ↑ {cls.slug} L{cls.level}
            </button>
          {/each}
        </span>
      </div>
      <div class="text-3xl font-semibold">
        {charDoc.currentHp} / {derived.stats.hp.max}
        {#if charDoc.tempHp > 0}
          <span class="ml-2 text-base text-emerald-300">+{charDoc.tempHp} temp</span>
        {/if}
      </div>

      <div class="mt-3 flex items-center gap-2 text-sm">
        <input
          type="number"
          min="0"
          class="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono"
          bind:value={damageInput}
        />
        <select
          class="rounded border border-slate-700 bg-slate-950 px-1 py-1 text-xs"
          title="Damage type — applies your resistances, immunities and vulnerabilities"
          bind:value={damageTypeInput}
        >
          <option value="">untyped</option>
          {#each DAMAGE_TYPES as t}
            <option value={t}>{t}</option>
          {/each}
        </select>
        <button class="rounded bg-red-700/70 px-3 py-1 hover:bg-red-700" disabled={busy} on:click={applyDamage}>
          Damage
        </button>
        <input
          type="number"
          min="0"
          class="ml-3 w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono"
          bind:value={healInput}
        />
        <button class="rounded bg-emerald-700/70 px-3 py-1 hover:bg-emerald-700" disabled={busy} on:click={applyHeal}>
          Heal
        </button>
      </div>

      <div class="mt-3 flex items-center gap-2 text-sm">
        <span class="text-slate-400">Temp HP</span>
        <input
          type="number"
          min="0"
          class="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono"
          bind:value={tempHpDraft}
        />
        <button class="rounded border border-slate-600 px-2 py-1 text-xs hover:bg-slate-800" disabled={busy} on:click={setTempHp}>
          Set
        </button>
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-3 text-xs">
        <button
          class="rounded border px-2 py-1 {charDoc.heroicInspiration
            ? 'border-amber-500 bg-amber-900/40 text-amber-200'
            : 'border-slate-700 text-slate-400 hover:border-slate-500'}"
          disabled={busy}
          aria-pressed={charDoc.heroicInspiration === true}
          title="Toggle Heroic Inspiration"
          on:click={toggleHeroicInspiration}
        >
          {charDoc.heroicInspiration ? '★' : '☆'} Heroic Inspiration
        </button>
        <div class="rounded border border-slate-700 px-2 py-1" aria-label="Hit Dice">
          <span class="uppercase tracking-wide text-slate-500">Hit Dice</span>
          {#each hitDiceRows as hd (hd.slug)}
            <span class="ml-2 text-slate-300">
              Total <span class="font-mono">{hd.total}</span>
              · Remaining <span class="font-mono">{hd.remaining}</span>
            </span>
          {/each}
        </div>
      </div>

      {#if charDoc}
        {@const ds = charDoc.deathSaves ?? { successes: 0, failures: 0 }}
        <div class="mt-3 rounded border border-slate-700 bg-slate-950/40 p-2 text-xs" aria-label="Death Saves">
          <div class="mb-1 flex items-center gap-2">
            <span class="font-semibold text-slate-300">Death saves</span>
            <button
              class="rounded border border-slate-600 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-emerald-600 hover:text-emerald-200 disabled:opacity-40"
              disabled={busy || charDoc.currentHp > 0 || ds.successes >= 3 || ds.failures >= 3}
              title="Roll a death saving throw and apply the result"
              on:click={rollDeathSave}
            >Roll</button>
            {#if deathSaveRoll}
              <RollResultChip result={deathSaveRoll} compact />
            {/if}
            {#if ds.successes >= 3}
              <span class="rounded bg-emerald-800/60 px-1.5 py-0.5 text-[10px] text-emerald-300">Stable</span>
            {:else if ds.failures >= 3}
              <span class="rounded bg-red-900/60 px-1.5 py-0.5 text-[10px] text-red-300">Dead</span>
            {/if}
          </div>
          <div class="flex gap-4">
            <div class="flex items-center gap-1">
              <span class="text-slate-400">Success</span>
              {#each [0, 1, 2] as i}
                <button
                  class="h-5 w-5 rounded border text-center text-[11px] {i < ds.successes ? 'border-emerald-500 bg-emerald-800/50 text-emerald-300' : 'border-slate-600 text-slate-600 hover:border-slate-400'}"
                  disabled={busy}
                  title={i < ds.successes ? 'Remove success' : 'Add success'}
                  on:click={() => adjustDeathSave('successes', i < ds.successes ? -1 : 1)}
                >✓</button>
              {/each}
            </div>
            <div class="flex items-center gap-1">
              <span class="text-slate-400">Failure</span>
              {#each [0, 1, 2] as i}
                <button
                  class="h-5 w-5 rounded border text-center text-[11px] {i < ds.failures ? 'border-red-500 bg-red-900/50 text-red-300' : 'border-slate-600 text-slate-600 hover:border-slate-400'}"
                  disabled={busy}
                  title={i < ds.failures ? 'Remove failure' : 'Add failure'}
                  on:click={() => adjustDeathSave('failures', i < ds.failures ? -1 : 1)}
                >✗</button>
              {/each}
            </div>
          </div>
        </div>
      {/if}
    </div>

    <!-- Rests (hit dice surfaces inline when short-resting) -->
    <div>
      <h2 class="mb-2 text-sm font-semibold text-slate-200">Rest</h2>
      <div class="flex gap-2">
        <button
          class="flex-1 rounded border border-slate-600 px-3 py-2 text-sm hover:bg-slate-800"
          disabled={busy}
          on:click={shortRest}
        >
          {restingShort ? 'Short rest — pick hit dice ↓' : 'Short rest'}
        </button>
        <button
          class="flex-1 rounded bg-slate-700 px-3 py-2 text-sm hover:bg-slate-600"
          disabled={busy}
          on:click={longRest}
        >
          Long rest
        </button>
      </div>

      {#if restingShort}
        <div class="mt-3 rounded border border-slate-700 bg-slate-950/40 p-2">
          <div class="mb-1 flex items-baseline justify-between">
            <h3 class="text-xs font-semibold text-slate-300">Hit dice</h3>
            <button
              class="text-xs text-slate-500 hover:text-slate-300"
              on:click={() => (restingShort = false)}
            >
              done
            </button>
          </div>
          <ul class="space-y-1 text-sm">
            {#each charDoc.classes as cls}
              {@const spent = charDoc.hitDiceSpent[cls.slug] ?? 0}
              {@const remaining = cls.level - spent}
              <li class="flex items-center justify-between gap-2">
                <span>
                  <span class="font-mono">{remaining} / {cls.level}</span>
                  <span class="ml-2 capitalize text-slate-400">{cls.slug}</span>
                </span>
                <button
                  class="rounded border border-slate-600 px-2 py-0.5 text-xs hover:bg-slate-800 disabled:opacity-40"
                  disabled={busy || remaining === 0}
                  on:click={() => spendHitDie(cls.slug)}
                >
                  Spend 1
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      {#if restNote}
        <p class="mt-2 text-xs text-slate-400">{restNote}</p>
      {/if}
    </div>
  </section>


  <!-- Conditions + toggles -->
  <section class="mb-6 grid gap-4 rounded-lg border border-slate-800 bg-slate-900/30 p-4 md:grid-cols-2">
    <div>
      <h2 class="mb-2 text-sm font-semibold text-slate-200">Conditions</h2>
      <ul class="flex flex-wrap gap-2 text-sm">
        {#each COMMON_CONDITIONS as cond}
          {@const on = charDoc.conditions.includes(cond)}
          {@const impliedBy = impliedConditions.get(cond)}
          {@const row = contentLookup({ kind: 'condition', slug: cond })}
          {@const cdata = conditionMeta(row)}
          {@const stackLevel = charDoc.conditionStacks?.[cond] ?? 1}
          <li class="flex items-center gap-1">
            <label
              class="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs {on
                ? 'cursor-pointer border-emerald-600 bg-emerald-900/30 text-emerald-200'
                : impliedBy
                  ? 'cursor-default border-slate-600 bg-slate-800/40 text-slate-500 italic'
                  : 'cursor-pointer border-slate-700 text-slate-400 hover:text-slate-200'}"
              title={impliedBy ? `implied by ${impliedBy}` : undefined}
            >
              <input
                type="checkbox"
                class="hidden"
                checked={on}
                on:change={(e) => toggleCondition(cond, checkboxChecked(e))}
                disabled={busy || !!impliedBy}
              />
              <HoverPopup>
                <span class="capitalize">{cond}</span>
                <svelte:fragment slot="popup">
                  <div class="mb-1 font-semibold capitalize text-slate-200">{row?.name ?? cond}</div>
                  {#if impliedBy}
                    <p class="mb-1 text-xs text-amber-400">Implied by <span class="capitalize">{impliedBy}</span></p>
                  {/if}
                  {#if cdata.description}
                    <p class="whitespace-pre-wrap text-slate-300">{cdata.description}</p>
                  {/if}
                  {#if cdata.note}
                    <p class="whitespace-pre-wrap text-slate-300">{cdata.note}</p>
                  {/if}
                  {#if cdata.modifiers && cdata.modifiers.length > 0}
                    <ul class="mt-2 list-disc space-y-0.5 border-t border-slate-800 pt-2 pl-4 text-[11px] text-slate-400">
                      {#each cdata.modifiers as m}
                        <li><span class="font-mono text-slate-500">{m.target}</span> <span class="text-slate-600">{m.mode}</span> {String(m.value)}</li>
                      {/each}
                    </ul>
                  {/if}
                  {#if !row}
                    <p class="text-slate-500">No pack data for this condition.</p>
                  {/if}
                </svelte:fragment>
              </HoverPopup>
            </label>
            {#if on && cond === 'exhaustion'}
              <input
                type="number"
                min="1"
                max="10"
                value={stackLevel}
                class="w-12 rounded border border-emerald-700 bg-slate-950 px-1 py-0.5 text-xs text-emerald-200"
                title="Exhaustion level (1–10)"
                aria-label="Exhaustion level"
                on:change={(e) => { const el = e.currentTarget; setConditionStack('exhaustion', parseInt(el.value, 10)); }}
                disabled={busy}
              />
            {/if}
          </li>
        {/each}
      </ul>
    </div>

    <TogglesPanel
      toggles={toggleRows}
      {busy}
      on:toggle={(e) => toggleModifier(e.detail.id, e.detail.enabled)}
    />
  </section>

  {#if derived.availableActivations.length > 0}
    <ActivationsPanel
      activations={derived.availableActivations}
      {busy}
      concentratingLabel={charDoc.concentrating?.label ?? null}
      on:toggle={handleActivationToggle}
      on:restPick={handleActivationRestPick}
    />
  {/if}

  {#if derived.resources.length > 0}
    <section class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4">
      <ResourcesPanel
        resources={derived.resources}
        {busy}
        on:use={(e) => adjustResourceById(e.detail, 1)}
        on:restore={(e) => adjustResourceById(e.detail, -1)}
      />
    </section>
  {/if}

  <!-- Companions & summons: summon-typed actions + the persisted
       companion roster. Summon appends CompanionState entries (HP from
       the monster row when the content map has it); dismiss keeps the
       entry but hides it from Derived.companions / the tracker. -->
  {#if summonRows.length > 0 || (charDoc.companions?.length ?? 0) > 0}
    <section class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4">
      <h2 class="mb-2 text-sm font-semibold text-slate-200">Companions</h2>

      {#if dismissedCount > 0}
        <button
          class="mb-2 text-xs text-slate-400 hover:text-slate-200"
          aria-expanded={showDismissed}
          on:click={() => (showDismissed = !showDismissed)}
        >
          {showDismissed ? '▾ Hide' : '▸ Show'} {dismissedCount} dismissed
        </button>
      {/if}
      {#if (charDoc.companions?.length ?? 0) > (showDismissed ? 0 : dismissedCount)}
        <ul class="mb-3 divide-y divide-slate-800 rounded border border-slate-800 text-sm">
          {#each charDoc.companions ?? [] as comp, i}
            {#if comp.status !== 'dismissed' || showDismissed}
            <li
              class={`flex items-center gap-2 px-2 py-1 ${comp.status === 'dismissed' ? 'opacity-50' : ''}`}
            >
              <span class="flex-1 text-slate-200">
                {comp.name}
                <span class="ml-1 text-xs text-slate-500">({comp.slug})</span>
                {#if comp.status === 'dismissed'}
                  <span class="ml-1 text-[10px] uppercase tracking-wide text-slate-500">dismissed</span>
                {/if}
              </span>
              <span class="font-mono text-xs text-slate-300">{comp.currentHp} / {comp.maxHp} HP</span>
              {#if comp.status === 'summoned'}
                <button
                  class="rounded border border-slate-700 px-1.5 text-xs hover:bg-slate-800 disabled:opacity-40"
                  disabled={busy}
                  title="−1 HP"
                  on:click={() => adjustCompanionHp(i, -1)}
                >
                  −
                </button>
                <button
                  class="rounded border border-slate-700 px-1.5 text-xs hover:bg-slate-800 disabled:opacity-40"
                  disabled={busy}
                  title="+1 HP"
                  on:click={() => adjustCompanionHp(i, 1)}
                >
                  +
                </button>
                <button
                  class="rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                  disabled={busy}
                  on:click={() => setCompanionStatus(i, 'dismissed')}
                >
                  dismiss
                </button>
              {:else}
                <button
                  class="rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                  disabled={busy}
                  on:click={() => setCompanionStatus(i, 'summoned')}
                >
                  re-summon
                </button>
                <button
                  class="text-xs text-slate-500 hover:text-red-400 disabled:opacity-40"
                  disabled={busy}
                  title="Remove companion"
                  on:click={() => removeCompanion(i)}
                >
                  ×
                </button>
              {/if}
            </li>
            {/if}
          {/each}
        </ul>
      {/if}

      {#each summonRows as row (row.action.id)}
        <div class="mb-2 rounded border border-slate-800 bg-slate-950/40 p-2 text-sm last:mb-0">
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-200">
              {row.action.name}
              <span class="ml-1 text-xs text-slate-500">
                {row.costLabel}{row.costNote ? ` · ${row.costNote}` : ''}
                {#if row.action.summons?.duration}
                  · {row.action.summons.duration.value}
                  {row.action.summons.duration.units}{row.action.summons.duration.value === 1 ? '' : 's'}
                {/if}
              </span>
            </span>
            {#if !row.action.summons?.choice}
              <button
                class="rounded bg-emerald-800 px-2 py-0.5 text-xs hover:bg-emerald-700 disabled:opacity-40"
                disabled={busy || row.insufficient}
                on:click={() => summonFromAction(row.action)}
              >
                Summon
              </button>
            {/if}
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
            {#each row.action.summons?.creatures ?? [] as c (c.slug + (c.name ?? ''))}
              <span class="flex items-center gap-1">
                {c.count > 1 ? `${c.count}× ` : ''}{c.name ?? c.resolvedName ?? c.slug}
                {#if !c.resolvedName}
                  <span class="text-amber-300" title="Monster row not found — summons as a 0-HP shell">?</span>
                {/if}
                {#if row.action.summons?.choice}
                  <button
                    class="rounded bg-emerald-800 px-1.5 py-0.5 text-[10px] hover:bg-emerald-700 disabled:opacity-40"
                    disabled={busy || row.insufficient}
                    on:click={() => summonFromAction(row.action, c)}
                  >
                    Summon
                  </button>
                {/if}
              </span>
            {/each}
          </div>
          {#if row.action.summons?.budget}
            <div class="mt-1 text-xs text-slate-400">
              <span class="text-slate-500">budget:</span>
              {summonBudgetLabel(row.action.summons.budget)}
              <span class="text-slate-600">— pick the stat block, then add it as a companion</span>
            </div>
          {/if}
        </div>
      {/each}
    </section>
  {/if}

  <!-- Spellcasting: header + slots + the spell list -->
  {#if spellSlotRows.length > 0 || charDoc.spells.known.length > 0}
    <section class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4">
      <h2 class="mb-2 text-sm font-semibold text-slate-200">Spellcasting</h2>
      {#if derived.stats.spellcastingAbility}
        <SpellcastingSummary
          ability={derived.stats.spellcastingAbility}
          attackBonus={derived.stats.spellAttackBonus}
          saveDC={derived.stats.spellSaveDC}
          prepared={preparedCount}
          known={charDoc.spells.known.length}
          on:manage={() => (spellManagerOpen = true)}
        />
      {/if}
      <SpellSlotsPanel
        slots={spellSlotRows}
        {busy}
        on:use={(e) => spendSlot(e.detail)}
        on:restore={(e) => restoreSlot(e.detail)}
      />
      <div class="mt-4 border-t border-slate-800 pt-3">
        <SpellListTable
          groups={spellTable(charDoc, derived, contentLookup)}
          className={header?.classes.find((c) => contentLookup({ kind: 'class', slug: c.slug })?.data.spellcasting)?.name ?? header?.classes[0]?.name ?? ''}
          ability={derived.stats.spellcastingAbility}
          saveDC={derived.stats.spellSaveDC}
          attackBonus={derived.stats.spellAttackBonus}
          {busy}
          onTogglePrepared={(slug, on) => togglePrepared(slug, on)}
        />
      </div>
    </section>
  {/if}

  <div use:wantsOptions={'spell'}>
    <ReceivedBuffsPanel
      buffs={charDoc.receivedBuffs ?? []}
      spellOptions={spellOptions.filter(
        (s) => s.buffable || (charDoc?.receivedBuffs ?? []).some((b) => b.spellSlug === s.slug)
      )}
      {busy}
      on:add={handleAddReceivedBuff}
      on:remove={handleRemoveReceivedBuff}
      on:update={handleUpdateReceivedBuff}
    >
      <PickerStatus
        slot="status"
        status={pickerStatus.spell}
        label="spells"
        onRetry={() => wantOptions('spell')}
      />
    </ReceivedBuffsPanel>
  </div>

  <!-- Retroactive subclass pickers for any L3+ class missing one -->
  {#each charDoc.classes.filter((c) => c.level >= 3 && !c.subclass) as cls (cls.slug)}
    {@const opts = subclassOptions.filter((s) => s.parentClass === cls.slug)}
    <section class="mb-6 rounded-lg border border-amber-800 bg-amber-950/30 p-4 text-sm">
      <h2 class="mb-2 text-sm font-semibold text-amber-200">
        {cls.slug} L{cls.level} has no subclass
      </h2>
      {#if pickerStatus.subclass === 'loading' || pickerStatus.subclass === 'error'}
        <PickerStatus
          status={pickerStatus.subclass}
          label="subclasses"
          onRetry={() => wantOptions('subclass')}
        />
      {:else if opts.length === 0}
        <p class="text-amber-100">
          No subclasses loaded for <span class="capitalize">{cls.slug}</span>. Add one to
          <code>$GRIMOIRE_PACKS_DIR</code> or the SRD pack and reload.
        </p>
      {:else}
        <div class="flex gap-2">
          <select
            class="flex-1 rounded border border-amber-700 bg-slate-950 px-2 py-1"
            bind:value={subclassFillSlug[cls.slug]}
          >
            <option value="">— pick subclass —</option>
            {#each opts as opt}
              <option value={opt.slug}>{opt.name} <span class="text-slate-500">({opt.source})</span></option>
            {/each}
          </select>
          <button
            class="rounded bg-amber-700 px-3 py-1 hover:bg-amber-600 disabled:opacity-40"
            disabled={busy || !subclassFillSlug[cls.slug]}
            on:click={() => setSubclassFor(cls.slug)}
          >
            Set
          </button>
        </div>
      {/if}
    </section>
  {/each}

  <!-- Retroactive background picker: surfaces if no background is set yet. -->
  {#if !charDoc.background}
    <section class="mb-6 rounded-lg border border-amber-800 bg-amber-950/30 p-4 text-sm">
      <h2 class="mb-2 text-sm font-semibold text-amber-200">No background set</h2>
      <p class="mb-3 text-xs text-amber-100">
        Pick a background and apply its ability bumps. 2024 PHB grants +2/+1 or +1/+1/+1 across the background's three allowed abilities.
      </p>

      <div class="flex gap-2 mb-3">
        <select
          class="flex-1 rounded border border-amber-700 bg-slate-950 px-2 py-1"
          value={bgDraftSlug}
          on:change={selectBgDraft}
        >
          <option value="">— pick background —</option>
          {#each backgroundOptions as opt}
            <option value={opt.slug}>{opt.name}</option>
          {/each}
        </select>
      </div>
      <PickerStatus
        status={pickerStatus.background}
        label="backgrounds"
        onRetry={() => wantOptions('background')}
      />

      {#if bgDraftMeta}
        <fieldset class="rounded border border-amber-800 bg-slate-950/30 p-3 mb-3">
          <legend class="px-1 text-xs uppercase tracking-wide text-amber-300">
            Bumps ({bgDraftMeta.abilityChoices.length > 0 ? bgDraftMeta.abilityChoices.map((a) => a.toUpperCase()).join(' / ') : 'any ability'})
          </legend>
          <div class="mb-2 flex gap-4 text-xs">
            <label class="flex items-center gap-1">
              <input
                type="radio"
                name="bg-draft-mode"
                checked={bgDraftMode === 'two-one'}
                on:change={() => selectBgMode('two-one')}
              />
              <span>+2 / +1</span>
            </label>
            <label class="flex items-center gap-1">
              <input
                type="radio"
                name="bg-draft-mode"
                checked={bgDraftMode === 'three-ones'}
                on:change={() => selectBgMode('three-ones')}
              />
              <span>+1 / +1 / +1</span>
            </label>
          </div>
          <div class="grid grid-cols-3 gap-2">
            {#each bgDraftBumps as bump, i}
              <label class="text-xs">
                <span class="block text-amber-300">+{bump.bonus} to</span>
                <select
                  class="w-full rounded border border-amber-700 bg-slate-950 px-2 py-1 uppercase"
                  bind:value={bgDraftBumps[i].ability}
                >
                  {#each (bgDraftMeta.abilityChoices.length > 0 ? bgDraftMeta.abilityChoices : ABILITY_KEYS) as a}
                    <option value={a}>{a.toUpperCase()}</option>
                  {/each}
                </select>
              </label>
            {/each}
          </div>
        </fieldset>

        <button
          class="rounded bg-amber-700 px-3 py-1 text-sm hover:bg-amber-600 disabled:opacity-40"
          disabled={busy}
          on:click={applyBackground}
        >
          Apply background
        </button>
      {/if}
    </section>
  {/if}

  <!-- Level-up draft (only when active; trigger icons live in the compact
       row up top). -->
  {#if levelingUp}
    {@const draft = levelingUp}
    <section class="mb-6 rounded-lg border border-emerald-800 bg-emerald-950/20 p-4">
      <h2 class="mb-3 text-sm font-semibold text-emerald-200">
        Leveling up: <span class="capitalize">{draft.classSlug}</span>
        → <span class="font-mono">L{draft.newLevel}</span>
      </h2>
      <div class="space-y-3 text-sm">
        {#if draft.needsSubclass}
          <div class="block">
            <span id="levelup-subclass-label" class="mb-1 block text-xs uppercase tracking-wide text-slate-500">Subclass</span>
            {#if pickerStatus.subclass === 'loading' || pickerStatus.subclass === 'error'}
              <PickerStatus
                status={pickerStatus.subclass}
                label="subclasses"
                onRetry={() => wantOptions('subclass')}
              />
            {:else if subclassOptionsForLevelup.length === 0}
              <p class="text-xs text-amber-200">
                No subclasses loaded for {draft.classSlug}. Add one to
                <code>$GRIMOIRE_PACKS_DIR</code> or the SRD pack and reload.
              </p>
            {:else}
              <select
                class="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1"
                aria-labelledby="levelup-subclass-label"
                bind:value={levelingUp.subclassSlug}
              >
                {#each subclassOptionsForLevelup as opt}
                  <option value={opt.slug}>{opt.name} <span class="text-slate-500">({opt.source})</span></option>
                {/each}
              </select>
            {/if}
          </div>
        {/if}

        {#if draft.needsAsi}
          <fieldset class="rounded border border-slate-700 p-3">
            <legend class="px-1 text-xs uppercase tracking-wide text-slate-500">
              ASI / Feat (ASI for now; feats land later)
            </legend>
            <div class="mb-2 flex gap-4">
              <label class="flex items-center gap-1">
                <input type="radio" bind:group={levelingUp.asiMode} value="two-one" />
                <span>+2 / +1</span>
              </label>
              <label class="flex items-center gap-1">
                <input type="radio" bind:group={levelingUp.asiMode} value="three-ones" />
                <span>+1 / +1 / +1</span>
              </label>
            </div>
            <div class="grid grid-cols-3 gap-2">
              {#each levelingUp.asiBumps as bump, i}
                <label class="text-xs">
                  <span class="block text-slate-500">+{bump.bonus} to</span>
                  <select
                    class="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 uppercase"
                    bind:value={levelingUp.asiBumps[i].ability}
                  >
                    {#each ABILITY_KEYS as ab}
                      <option value={ab}>{ab.toUpperCase()}</option>
                    {/each}
                  </select>
                </label>
              {/each}
            </div>
          </fieldset>
        {/if}

        <div class="flex gap-2">
          <button
            class="rounded bg-emerald-700 px-3 py-1 hover:bg-emerald-600 disabled:opacity-50"
            disabled={busy}
            on:click={confirmLevelUp}
          >
            Confirm
          </button>
          <button class="rounded border border-slate-600 px-3 py-1 hover:bg-slate-800" disabled={busy} on:click={cancelLevelUp}>
            Cancel
          </button>
        </div>
      </div>
    </section>
  {/if}

  <FeaturesTraits sections={featuresAndTraits(charDoc, derived, contentLookup)} />

  <!-- Feats -->
  <section class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4">
    <div class="mb-3 flex items-baseline justify-between">
      <h2 class="text-sm font-semibold text-slate-200">
        Feats
        <span class="ml-1 text-xs text-slate-500">
          {featsClaimed} / {maxFeats} expected
          {#if featsClaimed > maxFeats}
            <span class="text-amber-300">· over budget — DM check</span>
          {:else if featsClaimed < maxFeats}
            <span class="text-slate-600">· {maxFeats - featsClaimed} slot(s) free</span>
          {/if}
        </span>
      </h2>
      <button
        class="rounded border border-slate-700 px-2 py-0.5 text-xs hover:bg-slate-800"
        on:click={() => (showFeatPicker = !showFeatPicker)}
      >
        {showFeatPicker ? '− cancel' : '+ add feat'}
      </button>
    </div>

    {#if featsClaimed === 0 && !showFeatPicker}
      <p class="text-xs text-slate-500">
        No feats yet. 5e gives 1 at L1 (origin feat from background) plus 1 at
        each ASI level you choose feat over the +2/+1 bump.
      </p>
    {:else if featsClaimed > 0}
      <ul class="mb-3 divide-y divide-slate-800 rounded border border-slate-800">
        {#if originFeat}
          {@const meta = featMeta(originFeat, null)}
          <li class="text-xs" data-testid="origin-feat-row">
            <div class="flex items-center gap-2 px-2 py-1">
              <span class="flex-1 text-slate-200">
                {meta?.name ?? originFeat}
                {#if !meta}
                  <span class="ml-1 rounded border border-amber-800/60 bg-amber-950/40 px-1 text-[9px] uppercase tracking-wide text-amber-300">missing</span>
                {/if}
                {#if meta?.category}<span class="ml-1 text-slate-600">· {meta.category}</span>{/if}
                {#if meta?.source}<span class="ml-1 text-[10px] text-slate-600">({meta.source})</span>{/if}
              </span>
              <span class="text-[10px] text-slate-500" title="Granted by your background (background.choices.originFeat)">from background</span>
            </div>
          </li>
        {/if}
        {#each charDoc.feats as f, fi (featKey(f, fi))}
          {@const meta = featMeta(f.slug, f.authorUserId)}
          {@const expandedKey = `feat-expand-${fi}-${f.slug}-${f.authorUserId ?? ''}`}
          <li class="text-xs">
            <div class="flex items-center gap-2 px-2 py-1">
              <button
                class="flex-1 text-left text-slate-200 hover:text-slate-100"
                title={meta?.description ? 'Click to expand mechanic; hover for quick view' : ''}
                on:click={() => {
                  const el = globalThis.document.getElementById(expandedKey);
                  if (el) el.hidden = !el.hidden;
                }}
              >
                <HoverPopup>
                  <span>
                    {meta?.name ?? f.slug}
                    {#if !meta}
                      <span class="ml-1 rounded border border-amber-800/60 bg-amber-950/40 px-1 text-[9px] uppercase tracking-wide text-amber-300">missing</span>
                    {:else if meta.isSubscribed}
                      <span class="ml-1 rounded border border-sky-800/60 bg-sky-950/40 px-1 text-[9px] uppercase tracking-wide text-sky-300">subscribed</span>
                    {:else if meta.isHomebrew}
                      <span class="ml-1 rounded border border-indigo-800/60 bg-indigo-950/40 px-1 text-[9px] uppercase tracking-wide text-indigo-300">homebrew</span>
                    {/if}
                    {#if f.gainedAt}<span class="ml-1 text-slate-400" title="Where this feat was taken">· {f.gainedAt}</span>{/if}
                    {#if meta?.category}<span class="ml-1 text-slate-600" title="The feat's category in the rules, not where it was taken">· {meta.category} feat</span>{/if}
                    {#if describeFeatChoices(f)}
                      <span class="ml-1 text-[10px] text-emerald-300/80">{describeFeatChoices(f)}</span>
                    {/if}
                    {#if meta?.source}<span class="ml-1 text-[10px] text-slate-600">({meta.source})</span>{/if}
                    {#if meta?.description}
                      <span class="ml-1 text-[10px] text-slate-600">▾</span>
                    {/if}
                  </span>
                  <svelte:fragment slot="popup">
                    <div class="mb-1 font-semibold text-slate-200">{meta?.name ?? f.slug}</div>
                    {#if meta?.category}<div class="text-slate-400">{meta.category}</div>{/if}
                    {#if meta?.prerequisite}
                      <div><span class="text-slate-500">Prerequisite:</span> {meta.prerequisite}</div>
                    {/if}
                    {#if describeFeatChoices(f)}
                      <div class="text-emerald-300/80">{describeFeatChoices(f)}</div>
                    {/if}
                    {#if meta?.description}
                      <p class="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap border-t border-slate-800 pt-2 text-slate-300">{meta.description}</p>
                    {/if}
                    <div class="mt-1 text-[10px] text-slate-600">{meta?.source ?? ''}</div>
                  </svelte:fragment>
                </HoverPopup>
              </button>
              {#if meta?.asiBudget != null}
                {@const asiKey = featKey(f, fi)}
                <button
                  class="text-[10px] text-slate-400 hover:text-indigo-300"
                  disabled={busy}
                  title="Configure ability bumps"
                  on:click={() => openAsiEdit(f, fi)}
                >
                  {editingAsiKey === asiKey ? '▴' : '▾'}
                </button>
              {/if}
              <button
                class="text-[10px] text-slate-500 hover:text-red-400"
                disabled={busy}
                title="Remove feat"
                on:click={() => removeFeat(f, fi)}
              >
                ×
              </button>
            </div>

            {#if meta?.asiBudget != null && editingAsiKey === featKey(f, fi)}
              {@const asiBudget = meta.asiBudget}
              {@const asiAllowed = meta.abilityChoices?.length ? meta.abilityChoices : ABILITY_KEYS}
              <div class="border-t border-slate-800/60 bg-slate-950/40 px-3 py-2">
                <div class="mb-2 flex gap-4 text-[11px]">
                  <label class="flex items-center gap-1">
                    <input
                      type="radio"
                      bind:group={editAsiMode}
                      value="one"
                      on:change={() => { editAsiSelections = [editAsiSelections[0] ?? '']; }}
                    />
                    +{asiBudget} to one ability
                  </label>
                  {#if asiBudget >= 2}
                    <label class="flex items-center gap-1">
                      <input
                        type="radio"
                        bind:group={editAsiMode}
                        value="split"
                        on:change={() => {
                          editAsiSelections = Array.from({ length: asiBudget }, (_, i) => editAsiSelections[i] ?? '');
                        }}
                      />
                      +1 to {asiBudget} abilities
                    </label>
                  {/if}
                </div>
                <div class="flex flex-wrap gap-2">
                  {#each editAsiSelections as _, i}
                    <select
                      class="rounded border border-slate-700 bg-slate-950 px-2 py-1 uppercase text-xs"
                      bind:value={editAsiSelections[i]}
                    >
                      <option value="">—</option>
                      {#each asiAllowed as ab}
                        <option value={ab}>{ab.toUpperCase()}</option>
                      {/each}
                    </select>
                  {/each}
                </div>
                <div class="mt-2 flex gap-2">
                  <button
                    class="rounded bg-indigo-700 px-3 py-1 text-[11px] hover:bg-indigo-600 disabled:opacity-40"
                    disabled={busy || (() => {
                      const filled = editAsiSelections.filter(Boolean);
                      const required = editAsiMode === 'one' ? 1 : asiBudget;
                      return filled.length < required || new Set(filled).size < required;
                    })()}
                    on:click={() => saveAsiChoices(f, fi, asiBudget)}
                  >
                    Save
                  </button>
                  <button
                    class="rounded border border-slate-600 px-3 py-1 text-[11px] hover:bg-slate-800"
                    on:click={() => (editingAsiKey = null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            {/if}

            {#if meta?.description}
              <div id={expandedKey} hidden class="border-t border-slate-800/60 bg-slate-950/40 px-3 py-2">
                {#if meta.prerequisite}
                  <p class="mb-1 text-[10px] text-amber-400/80">Prerequisite: {meta.prerequisite}</p>
                {/if}
                <p class="text-[11px] leading-relaxed text-slate-400">{meta.description}</p>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    {#if showFeatPicker}
      <div class="border-t border-slate-800 pt-3 text-xs">
        <PickerStatus status={pickerStatus.feat} label="feats" onRetry={() => wantOptions('feat')} />
        <div class="flex gap-2">
          <select
            class="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1"
            bind:value={featPickerKey}
          >
            <option value="">— pick a feat —</option>
            {#each featOptions as opt}
              {@const taken =
                !opt.repeatable &&
                charDoc.feats.some(
                  (f) => f.slug === opt.slug && (f.authorUserId ?? null) === opt.authorUserId
                )}
              <option value={opt.pickerId} disabled={taken}>
                {opt.name}{#if opt.category} ({opt.category}){/if} — {opt.source}{#if opt.isSubscribed} · subscribed{:else if opt.isHomebrew} · homebrew{/if}{#if taken} · already taken{/if}
              </option>
            {/each}
          </select>
          <button
            class="rounded bg-emerald-600 px-3 py-1 text-xs hover:bg-emerald-500 disabled:opacity-40"
            disabled={busy ||
              !featPickerKey ||
              (() => {
                const opt = featByPickerId(featPickerKey);
                return opt
                  ? !opt.repeatable &&
                      charDoc.feats.some(
                        (f) => f.slug === opt.slug && (f.authorUserId ?? null) === opt.authorUserId
                      )
                  : true;
              })() ||
              (!!pickedFeatChoices?.asi && !featDraftAbility) ||
              (!!pickedFeatChoices?.skillProficiency && !featDraftSkillProf) ||
              (!!pickedFeatChoices?.expertise && !featDraftExpertise) ||
              (!!pickedFeatChoices?.savingThrow && !featDraftSave) ||
              (!!pickedFeatChoices?.language && !featDraftLanguage) ||
              (!!pickedFeatChoices?.toolProficiency && !featDraftTool) ||
              !featFeatureReady ||
              (!!pickedFeatChoices?.spell &&
                pickedFeatChoices.spell.picks != null &&
                featDraftSpells.length !== pickedFeatChoices.spell.picks) ||
              (() => {
                const opt = featByPickerId(featPickerKey);
                if (!opt?.asiBudget) return false;
                const required = featDraftAsiMode === 'one' ? 1 : opt.asiBudget;
                const filled = featDraftAsiSelections.filter(Boolean);
                return filled.length < required || new Set(filled).size < required;
              })()}
            on:click={addFeat}
          >
            Add
          </button>
        </div>

        {#if featByPickerId(featPickerKey)?.asiBudget != null}
          {@const asiOpt = featByPickerId(featPickerKey)}
          {@const asiBudget = asiOpt?.asiBudget ?? 2}
          {@const asiAllowed = asiOpt?.abilityChoices?.length ? asiOpt.abilityChoices : ABILITY_KEYS}
          <div class="mt-2 rounded border border-indigo-900/40 bg-slate-950/40 p-2">
            <p class="mb-2 text-[10px] uppercase tracking-wide text-slate-500">
              Ability Score Improvement (+{asiBudget} total)
            </p>
            <div class="mb-2 flex gap-4 text-xs">
              <label class="flex items-center gap-1">
                <input
                  type="radio"
                  bind:group={featDraftAsiMode}
                  value="one"
                  on:change={() => { featDraftAsiSelections = ['']; }}
                />
                +{asiBudget} to one ability
              </label>
              {#if asiBudget >= 2}
                <label class="flex items-center gap-1">
                  <input
                    type="radio"
                    bind:group={featDraftAsiMode}
                    value="split"
                    on:change={() => { featDraftAsiSelections = Array.from({ length: asiBudget }, () => ''); }}
                  />
                  +1 to {asiBudget} abilities
                </label>
              {/if}
            </div>
            <div class="flex flex-wrap gap-2">
              {#each featDraftAsiSelections as _, i}
                <select
                  class="rounded border border-slate-700 bg-slate-950 px-2 py-1 uppercase"
                  bind:value={featDraftAsiSelections[i]}
                >
                  <option value="">—</option>
                  {#each asiAllowed as ab}
                    <option value={ab}>{ab.toUpperCase()}</option>
                  {/each}
                </select>
              {/each}
            </div>
          </div>
        {/if}

        {#if pickedFeatChoices}
          <div class="mt-2 rounded border border-indigo-900/40 bg-slate-950/40 p-2">
            <p class="mb-2 text-[10px] uppercase tracking-wide text-slate-500">
              This feat wants you to pick:
            </p>
            <div class="flex flex-wrap items-end gap-2">
              {#if pickedFeatChoices.asi}
                <label class="text-xs">
                  <span class="block text-slate-400">
                    +{pickedFeatChoices.asi.bonus ?? 1} to ability
                  </span>
                  <select
                    class="rounded border border-slate-700 bg-slate-950 px-2 py-1 uppercase"
                    bind:value={featDraftAbility}
                  >
                    <option value="">—</option>
                    {#each pickedFeatChoices.asi.allowedAbilities ?? ['str', 'dex', 'con', 'int', 'wis', 'cha'] as ab}
                      <option value={ab}>{ab.toUpperCase()}</option>
                    {/each}
                  </select>
                </label>
              {/if}
              {#if pickedFeatChoices.skillProficiency}
                <label class="text-xs">
                  <span class="block text-slate-400">Skill proficiency</span>
                  <select
                    class="rounded border border-slate-700 bg-slate-950 px-2 py-1 capitalize"
                    bind:value={featDraftSkillProf}
                  >
                    <option value="">—</option>
                    {#each (Array.isArray(pickedFeatChoices.skillProficiency.allowedSkills) ? pickedFeatChoices.skillProficiency.allowedSkills : SKILLS) as s}
                      <option value={s}>
                        {s}{#if derived?.stats.skills[s]?.proficient} (already proficient){/if}
                      </option>
                    {/each}
                  </select>
                </label>
              {/if}
              {#if pickedFeatChoices.expertise}
                <label class="text-xs">
                  <span class="block text-slate-400">Expertise</span>
                  <select
                    class="rounded border border-slate-700 bg-slate-950 px-2 py-1 capitalize"
                    bind:value={featDraftExpertise}
                  >
                    <option value="">—</option>
                    {#each (pickedFeatChoices.expertise.allowedSkills === 'proficient'
                      ? proficientSkills
                      : pickedFeatChoices.expertise.allowedSkills ?? SKILLS) as s}
                      <option value={s}>{s}</option>
                    {/each}
                  </select>
                </label>
              {/if}
              {#if pickedFeatChoices.savingThrow}
                <label class="text-xs">
                  <span class="block text-slate-400">Save proficiency</span>
                  <select
                    class="rounded border border-slate-700 bg-slate-950 px-2 py-1 uppercase"
                    bind:value={featDraftSave}
                  >
                    <option value="">—</option>
                    {#each pickedFeatChoices.savingThrow.allowedAbilities ?? ['str', 'dex', 'con', 'int', 'wis', 'cha'] as ab}
                      <option value={ab}>{ab.toUpperCase()}</option>
                    {/each}
                  </select>
                </label>
              {/if}
              {#if pickedFeatChoices.language}
                <label class="text-xs">
                  <span class="block text-slate-400">Language</span>
                  {#if pickedFeatChoices.language.allowedLanguages}
                    <select
                      class="rounded border border-slate-700 bg-slate-950 px-2 py-1 capitalize"
                      bind:value={featDraftLanguage}
                    >
                      <option value="">—</option>
                      {#each pickedFeatChoices.language.allowedLanguages as lang}
                        <option value={lang}>{lang}</option>
                      {/each}
                    </select>
                  {:else}
                    <input
                      class="w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1"
                      placeholder="e.g. draconic"
                      bind:value={featDraftLanguage}
                    />
                  {/if}
                </label>
              {/if}
              {#if pickedFeatChoices.toolProficiency}
                <label class="text-xs">
                  <span class="block text-slate-400">Tool proficiency</span>
                  {#if pickedFeatChoices.toolProficiency.allowedTools}
                    <select
                      class="rounded border border-slate-700 bg-slate-950 px-2 py-1 capitalize"
                      bind:value={featDraftTool}
                    >
                      <option value="">—</option>
                      {#each pickedFeatChoices.toolProficiency.allowedTools as tool}
                        <option value={tool}>{tool}</option>
                      {/each}
                    </select>
                  {:else}
                    <input
                      class="w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1"
                      placeholder="e.g. thieves-tools"
                      bind:value={featDraftTool}
                    />
                  {/if}
                </label>
              {/if}
              {#if pickedFeatChoices.feature}
                <div class="text-xs">
                  <span class="block text-slate-400 mb-1">
                    {featFeatureCategory}{#if featFeaturePickCount > 1} — pick {featFeaturePickCount}{/if}
                  </span>
                  {#if featFeaturePickCount > 1}
                    <ul class="grid grid-cols-2 gap-1">
                      {#each featFeatureAllowed as fslug}
                        {@const checked = featDraftFeatures.includes(fslug)}
                        {@const atCap = featDraftFeatures.length >= featFeaturePickCount && !checked}
                        <li>
                          <label class="flex items-center gap-1">
                            <input
                              type="checkbox"
                              {checked}
                              disabled={atCap}
                              on:change={(e) => {
                                if (checkboxChecked(e)) {
                                  if (!featDraftFeatures.includes(fslug)) featDraftFeatures = [...featDraftFeatures, fslug];
                                } else {
                                  featDraftFeatures = featDraftFeatures.filter((s) => s !== fslug);
                                }
                              }}
                            />
                            <span class={atCap ? 'text-slate-600' : 'text-slate-300'}>{fslug}</span>
                          </label>
                        </li>
                      {/each}
                    </ul>
                  {:else}
                    <select
                      class="rounded border border-slate-700 bg-slate-950 px-2 py-1"
                      bind:value={featDraftFeature}
                    >
                      <option value="">—</option>
                      {#each featFeatureAllowed as fslug}
                        <option value={fslug}>{fslug}</option>
                      {/each}
                    </select>
                  {/if}
                </div>
              {/if}
            </div>
            {#if pickedFeatChoices.spell}
              <div class="mt-2 border-t border-slate-800 pt-2">
                <span class="text-[10px] uppercase tracking-wide text-slate-500">
                  Spells{#if pickedFeatChoices.spell.picks} — pick {pickedFeatChoices.spell.picks}{/if}
                </span>
                {#if pickedFeatChoices.spell.allowedSpells && pickedFeatChoices.spell.allowedSpells.length > 0}
                  <ul class="mt-1 grid grid-cols-2 gap-1">
                    {#each pickedFeatChoices.spell.allowedSpells as slug}
                      {@const checked = featDraftSpells.includes(slug)}
                      {@const max = pickedFeatChoices.spell.picks}
                      {@const atCap = max != null && featDraftSpells.length >= max && !checked}
                      <li>
                        <label class="flex items-center gap-1">
                          <input
                            type="checkbox"
                            {checked}
                            disabled={atCap}
                            on:change={(e) => {
                              if (checkboxChecked(e)) {
                                if (!featDraftSpells.includes(slug)) featDraftSpells = [...featDraftSpells, slug];
                              } else {
                                featDraftSpells = featDraftSpells.filter((s) => s !== slug);
                              }
                            }}
                          />
                          <span class={atCap ? 'text-slate-600' : 'text-slate-300'}>{slug}</span>
                        </label>
                      </li>
                    {/each}
                  </ul>
                {:else}
                  {@const max = pickedFeatChoices.spell.picks ?? 1}
                  <PickerStatus status={pickerStatus.spell} label="spells" onRetry={() => wantOptions('spell')} />
                  <ul class="mt-1 grid max-h-56 grid-cols-2 gap-1 overflow-y-auto" aria-label="Feat spells">
                    {#each uniqueBySlug(spellChoiceOptions(pickedFeatChoices.spell, spellOptions)) as opt (opt.slug)}
                      {@const checked = featDraftSpells.includes(opt.slug)}
                      {@const atCap = featDraftSpells.length >= max && !checked}
                      <li>
                        <label class="flex items-center gap-1">
                          <input
                            type="checkbox"
                            {checked}
                            disabled={atCap}
                            on:change={(e) => {
                              featDraftSpells = checkboxChecked(e)
                                ? [...featDraftSpells.filter((s) => s !== opt.slug), opt.slug]
                                : featDraftSpells.filter((s) => s !== opt.slug);
                            }}
                          />
                          <span class={atCap ? 'text-slate-600' : 'text-slate-300'}>{opt.name} (L{opt.level})</span>
                        </label>
                      </li>
                    {/each}
                  </ul>
                {/if}
                <label class="mt-2 flex items-center gap-2">
                  <span class="text-[10px] uppercase tracking-wide text-slate-500">Casting ability</span>
                  <select
                    class="rounded border border-slate-700 bg-slate-950 px-2 py-1 uppercase"
                    bind:value={featDraftSpellAbility}
                  >
                    <option value="">class default</option>
                    {#each ['int', 'wis', 'cha'] as ab}
                      <option value={ab}>{ab}</option>
                    {/each}
                  </select>
                </label>
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </section>

  <!-- Feature Choices -->
  {#if derived && derived.pendingFeatureChoices && derived.pendingFeatureChoices.length > 0}
    {@const unresolvedCount = derived.pendingFeatureChoices.filter((p) => p.unresolved).length}
    <section class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4">
      <div class="mb-3 flex items-baseline justify-between">
        <h2 class="text-sm font-semibold text-slate-200">
          Feature Choices
          {#if unresolvedCount > 0}
            <span class="ml-1 rounded border border-amber-800/60 bg-amber-950/40 px-1 text-[9px] uppercase tracking-wide text-amber-300">
              {unresolvedCount} unresolved
            </span>
          {/if}
        </h2>
      </div>
      <PickerStatus status={pickerStatus.item} label="weapons" onRetry={() => wantOptions('item')} />
      <FeatureChoicesPanel
        pendingChoices={derived.pendingFeatureChoices}
        stats={derived.stats}
        weaponOptions={masteryWeaponOptions}
        {busy}
        on:pick={onFeaturePick}
      />
    </section>
  {/if}

  <!-- Inventory -->
  <section id="sheet-inventory" class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4" aria-label="Equipment">
    <h2 class="mb-3 text-sm font-semibold text-slate-200">Equipment</h2>

    <InventorySummary
      currency={charDoc.currency ?? {}}
      weightCarried={totalCarriedWeight(invRows)}
      encumbered={carry.encumbered}
      pushDragLift={carry.pushDragLift}
      rows={invRows}
      attunementMax={derived.stats.attunementMax ?? 3}
      {busy}
      onCurrency={setCurrency}
      onAddCustom={addCustomItem}
    />

    {#if charDoc.inventory.length > 0}
      <div class="grid grid-cols-[1fr_4rem_5rem_15rem] gap-3 border-b border-slate-800 pb-1 text-[11px] uppercase tracking-wide text-slate-500">
        <span>Name</span><span class="text-center">Qty</span><span class="text-right">Weight</span><span></span>
      </div>
      <ul class="mb-3 divide-y divide-slate-800" aria-label="Inventory">
        {#each inventoryByContainer(invRows) as { row, heading } (row.index)}
          {@const slot = row.slot}
          {@const i = row.index}
          {@const meta = slot.contentKind === 'custom' ? undefined : itemMeta(slot.contentSlug)}
          {#if heading}
            <li class="pt-3 pb-1 text-xs font-semibold text-emerald-300/80" data-testid="inventory-container">
              In {heading.name} <span class="font-normal text-slate-500">({heading.count})</span>
            </li>
          {/if}
          <li class="py-2 text-sm" data-testid="inventory-row">
            <div class="grid grid-cols-[1fr_4rem_5rem_15rem] items-center gap-3 {row?.quantity === 0 ? 'opacity-50' : ''}">
            <div class="min-w-0">
              {#if renamingIndex === i}
                <form class="flex flex-wrap gap-1" on:submit|preventDefault={() => commitRename(i)}>
                  <!-- svelte-ignore a11y-autofocus -->
                  <input
                    class="w-full rounded border border-slate-600 bg-slate-950 px-1 py-0.5 text-sm"
                    maxlength="200"
                    placeholder={row?.baseName ?? ''}
                    aria-label="Display name"
                    autofocus
                    bind:value={renameDraft}
                  />
                  <input
                    class="min-w-0 flex-1 rounded border border-slate-600 bg-slate-950 px-1 py-0.5 text-xs"
                    maxlength="200"
                    placeholder="Kept in (e.g. Backpack)"
                    aria-label="Container"
                    bind:value={containerDraft}
                  />
                  <button type="submit" class="text-xs text-emerald-300">save</button>
                  <button type="button" class="text-xs text-slate-500" on:click={() => (renamingIndex = null)}>cancel</button>
                </form>
              {:else}
              <HoverPopup>
                <span class="font-medium">{row?.name ?? meta?.name ?? slot.contentSlug}</span>
                <svelte:fragment slot="popup">
                  <div class="mb-1 font-semibold text-slate-200">{meta?.name ?? slot.contentSlug}</div>
                  <div class="text-slate-400">
                    {meta?.category ?? 'item'}
                    {#if meta?.weaponType} · {meta.weaponType}{/if}
                    {#if meta?.armorType} · {meta.armorType}{/if}
                    {#if meta?.rarity} · {meta.rarity}{/if}
                  </div>
                  {#if meta?.damage && meta.damage.length > 0}
                    <div>
                      <span class="text-slate-500">Damage:</span>
                      {meta.damage.map((d) => `${d.dice} ${d.type}`).join(' + ')}
                    </div>
                  {/if}
                  {#if meta?.ac != null}
                    <div>
                      <span class="text-slate-500">AC:</span>
                      {typeof meta.ac === 'number' ? meta.ac : meta.ac.value ?? '?'}
                      {#if typeof meta.ac !== 'number' && meta.ac.calc} ({meta.ac.calc}){/if}
                    </div>
                  {/if}
                  {#if meta?.range && (meta.range.value != null || meta.range.long != null)}
                    <div>
                      <span class="text-slate-500">Range:</span>
                      {meta.range.value ?? '?'}{#if meta.range.long}/{meta.range.long}{/if}
                      {#if meta.range.units} {meta.range.units}{/if}
                    </div>
                  {/if}
                  {#if meta?.properties && meta.properties.length > 0}
                    <div><span class="text-slate-500">Properties:</span> {meta.properties.join(', ')}</div>
                  {/if}
                  {#if meta?.charges && meta.charges.max != null}
                    <div>
                      <span class="text-slate-500">Charges:</span>
                      {meta.charges.max}{#if meta.charges.per} / {meta.charges.per}{/if}
                    </div>
                  {/if}
                  {#if meta?.weight != null}
                    <div><span class="text-slate-500">Weight:</span> {meta.weight} lb</div>
                  {/if}
                  {#if meta?.cost}
                    <div>
                      <span class="text-slate-500">Cost:</span>
                      {#if typeof meta.cost === 'string'}
                        {meta.cost}
                      {:else if typeof meta.cost === 'number'}
                        {meta.cost} gp
                      {:else if meta.cost.value != null}
                        {meta.cost.value}{#if meta.cost.unit} {meta.cost.unit}{:else} gp{/if}
                      {/if}
                    </div>
                  {/if}
                  {#if meta?.requiresAttunement}
                    <div class="text-amber-300">Requires attunement</div>
                  {/if}
                  {#if meta?.description}
                    <p class="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap border-t border-slate-800 pt-2 text-slate-300">{meta.description}</p>
                  {/if}
                  <div class="mt-1 text-[10px] text-slate-600">{meta?.source ?? ''}</div>
                </svelte:fragment>
              </HoverPopup>
              <button
                class="ml-1 text-[10px] text-slate-500 hover:text-emerald-300"
                title="Rename (display name)"
                disabled={busy}
                on:click={() => startRename(i)}
              >✎</button>
              {/if}
              {#if row?.baseName}
                <span class="ml-1 text-[10px] text-slate-500">({row.baseName})</span>
              {/if}
              {#if row?.quantity === 0}
                <span class="ml-1 rounded border border-slate-700 px-1 text-[9px] uppercase tracking-wide text-slate-400" title="Quantity 0">none left</span>
              {/if}
              {#if row?.custom}
                <span class="ml-1 rounded border border-slate-700 px-1 text-[9px] uppercase tracking-wide text-slate-400">custom</span>
              {/if}
              {#if meta?.kindHint}
                <span class="ml-2 text-xs text-slate-500">{meta.kindHint}</span>
              {/if}
              {#if slot.equipped && hasUnresolvedChoice(slot)}
                <span class="ml-2 rounded border border-amber-800/60 bg-amber-950/40 px-1 text-[9px] uppercase tracking-wide text-amber-300">needs choice</span>
              {/if}
            </div>
            <input
              type="number"
              min="0"
              class="w-16 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-center font-mono text-xs"
              value={row?.quantity ?? 1}
              disabled={busy}
              aria-label="Quantity"
              on:change={(e) => setQuantity(i, numberValue(e))}
            />
            <span class="text-right font-mono text-xs text-slate-300">{fmtWeight(row?.totalWeight ?? null)}</span>
            <div class="flex items-center justify-end gap-2">
            {#if !row?.custom}
            <label class="flex items-center gap-1 text-xs text-slate-400">
              <input
                type="checkbox"
                checked={slot.equipped}
                disabled={busy}
                on:change={(e) => setInventoryFlag(i, 'equipped', checkboxChecked(e))}
              />
              equipped
            </label>
            {/if}
            {#if meta?.requiresAttunement || row?.requiresAttunement}
            <label class="flex items-center gap-1 text-xs text-slate-400">
              <input
                type="checkbox"
                checked={slot.attuned}
                disabled={busy}
                on:change={(e) => setInventoryFlag(i, 'attuned', checkboxChecked(e))}
              />
              attuned
            </label>
            {/if}
            <button
              class="rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-400 hover:border-red-700 hover:bg-red-950/30 hover:text-red-300 disabled:opacity-40"
              disabled={busy}
              title="Remove from inventory"
              on:click={() => removeInventoryItem(i)}
            >
              remove
            </button>
            </div>
            </div>

            <!-- A campaign's own item says so on its row (AGENTS.md: other
                 rows' prose stays out of the sheet). -->
            {#if itemRowData(slot).showDescription === true && meta?.description}
              <details open class="mt-1 pl-3 text-xs text-slate-400" data-testid="item-description">
                <summary class="cursor-pointer text-[10px] uppercase tracking-wide text-slate-500">Description</summary>
                <p class="mt-1 max-w-prose whitespace-pre-wrap leading-relaxed">{meta.description}</p>
              </details>
            {/if}

            <!-- Item choice slots (parametric spell / base weapon) -->
            {#if slot.equipped && choiceDecls(slot).length > 0}
              <div class="mt-2 flex flex-col gap-1 pl-3">
                {#each choiceDecls(slot) as c (c.key)}
                  {#if c.key === 'spell'}
                    <label class="flex items-center gap-2 text-xs text-slate-400">
                      <span class="capitalize">{choiceLabel(c.key, c.decl)}:</span>
                      <select
                        class="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs"
                        value={choicePick(slot, 'spell')}
                        disabled={busy}
                        use:wantsOptions={'spell'}
                        on:change={(e) => setItemChoice(i, 'spell', selectValue(e))}
                      >
                        <option value="">— pick a spell —</option>
                        {#each spellChoiceOptions(c.decl, spellOptions) as opt (opt.pickerId)}
                          <option value={opt.slug}>
                            {opt.name} (L{opt.level}{opt.school ? `, ${opt.school}` : ''})
                          </option>
                        {/each}
                      </select>
                      <PickerStatus status={pickerStatus.spell} label="spells" onRetry={() => wantOptions('spell')} />
                    </label>
                  {:else if c.key === 'baseWeapon'}
                    <label class="flex items-center gap-2 text-xs text-slate-400">
                      <span class="capitalize">{choiceLabel(c.key, c.decl)}:</span>
                      <select
                        class="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs"
                        value={choicePick(slot, 'baseWeapon')}
                        disabled={busy}
                        use:wantsOptions={'item'}
                        on:change={(e) => setItemChoice(i, 'baseWeapon', selectValue(e))}
                      >
                        <option value="">— pick a base weapon —</option>
                        {#each baseWeaponOptions(c.decl) as opt (opt.pickerId)}
                          <option value={opt.slug}>
                            {opt.name}{opt.weaponType ? ` (${opt.weaponType})` : ''}
                          </option>
                        {/each}
                      </select>
                      <PickerStatus status={pickerStatus.item} label="weapons" onRetry={() => wantOptions('item')} />
                    </label>
                  {:else}
                    <span class="text-xs text-slate-500">
                      {choiceLabel(c.key, c.decl)}: {choicePick(slot, c.key) || 'unset'}
                    </span>
                  {/if}
                {/each}
              </div>
            {/if}

            <!-- Spell storage (Ring of Spell Storing) -->
            {#if slot.equipped && spellStorageOf(slot)}
              {@const storage = spellStorageOf(slot)}
              {@const total = storedLevelsTotal(slot)}
              {@const free = Math.max(0, (storage?.maxLevels ?? 0) - total)}
              {@const problem = draftProblem(spellOptions, storeSlug, storeLevel, free)}
              <div class="mt-2 pl-3">
                <div class="text-xs text-slate-400">
                  Stored spells
                  <span class="ml-1 font-mono {total > (storage?.maxLevels ?? 0) ? 'text-amber-300' : 'text-slate-500'}">
                    {total}/{storage?.maxLevels} levels
                  </span>
                </div>
                {#if (slot.stored ?? []).length > 0}
                  <ul class="mt-1 space-y-0.5">
                    {#each slot.stored ?? [] as st, si}
                      <li class="flex items-center gap-2 text-xs text-slate-300">
                        <span>
                          {contentLookup({ kind: 'spell', slug: st.slug })?.name ?? st.slug}
                          <span class="text-slate-500">
                            · L{st.level}{st.dc != null ? ` · DC ${st.dc}` : ''}{st.attackBonus != null ? ` · +${st.attackBonus} atk` : ''}{st.label ? ` · ${st.label}` : ''}
                          </span>
                        </span>
                        <button
                          class="text-[10px] text-slate-500 hover:text-red-400"
                          disabled={busy}
                          title="Remove stored spell"
                          on:click={() => removeStoredSpell(i, si)}
                        >
                          ×
                        </button>
                      </li>
                    {/each}
                  </ul>
                {/if}
                <div class="mt-1 flex flex-wrap items-center gap-1 text-xs">
                  <select
                    class="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs"
                    value={storeSlug}
                    disabled={busy || free === 0}
                    aria-label="Spell to store"
                    use:wantsOptions={'spell'}
                    on:change={(e) => pickStoredSpell(selectValue(e))}
                  >
                    <option value="">{free === 0 ? '— full —' : '— store a spell —'}</option>
                    {#each storableSpells(spellOptions, free) as opt (opt.slug)}
                      <option value={opt.slug}>{opt.name} (L{opt.level})</option>
                    {/each}
                  </select>
                  <label class="flex items-center gap-1 text-slate-500">
                    lvl
                    <input
                      class="w-12 rounded border border-slate-700 bg-slate-950 px-1 py-0.5"
                      type="number" min="1" max={Math.min(9, free)} aria-label="Stored level" bind:value={storeLevel} disabled={busy}
                    />
                  </label>
                  <label class="flex items-center gap-1 text-slate-500">
                    DC
                    <input
                      class="w-14 rounded border border-slate-700 bg-slate-950 px-1 py-0.5"
                      type="number" min="1" placeholder="own" bind:value={storeDc} disabled={busy}
                    />
                  </label>
                  <label class="flex items-center gap-1 text-slate-500">
                    atk
                    <input
                      class="w-14 rounded border border-slate-700 bg-slate-950 px-1 py-0.5"
                      type="number" placeholder="own" bind:value={storeAtk} disabled={busy}
                    />
                  </label>
                  <input
                    class="w-28 rounded border border-slate-700 bg-slate-950 px-1 py-0.5"
                    type="text" placeholder="stored by…" bind:value={storeLabel} disabled={busy}
                  />
                  <button
                    class="rounded bg-emerald-700 px-2 py-0.5 text-xs hover:bg-emerald-600 disabled:opacity-50"
                    disabled={busy || !storeSlug || !!problem}
                    on:click={() => addStoredSpell(i, free)}
                  >
                    Store
                  </button>
                  {#if problem}<span class="text-amber-300">{problem}</span>{/if}
                </div>
                <PickerStatus status={pickerStatus.spell} label="spells" onRetry={() => wantOptions('spell')} />
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    <button
      class="flex items-center gap-1.5 rounded border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:border-slate-500 hover:text-slate-100 disabled:opacity-50"
      disabled={busy}
      on:click={() => (showInventoryPicker = true)}
    >
      <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/>
      </svg>
      Add item…
    </button>
  </section>

  <CharacterDetails
    details={charDoc.details ?? {}}
    alignment={charDoc.alignment}
    advancement={charDoc.advancement}
    {busy}
    onSave={saveDetails}
  />

  {#if showInventoryPicker}
    {@const itemsPending = pickerStatus.item === 'loading' || pickerStatus.item === 'error'}
    <InventoryPicker
      items={itemsPending ? [] : itemOptions}
      loading={itemsPending}
      disabled={busy}
      on:pick={onPickerPick}
    >
      <PickerStatus slot="status" status={pickerStatus.item} label="items" onRetry={() => wantOptions('item')} />
    </InventoryPicker>
  {/if}

  <SpellManagerModal
    bind:open={spellManagerOpen}
    document={charDoc}
    {derived}
    spellOptions={spellOptions}
    {busy}
    onAddSpell={(pickerId) => addSpell(pickerId)}
    onRemoveSpell={(slug, authorUserId) => removeSpell(slug, authorUserId)}
    onTogglePrepared={(slug, prepared) => togglePrepared(slug, prepared)}
    onClose={() => (spellManagerOpen = false)}
  >
    <PickerStatus slot="status" status={pickerStatus.spell} label="spells" onRetry={() => wantOptions('spell')} />
  </SpellManagerModal>

{:else}
  <section class="rounded-lg border border-amber-800 bg-amber-950/30 p-6 text-sm">
    <h2 class="text-base font-semibold text-amber-200">Set up this character</h2>
    <p class="mt-2 text-amber-100">This character has no sheet yet.</p>
    <div class="mt-4 flex flex-wrap items-center gap-3">
      <button
        class="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium hover:bg-emerald-500 disabled:opacity-40"
        disabled={initBusy}
        on:click={quickInit}
      >
        {initBusy ? '…' : 'Start with a blank sheet'}
      </button>
    </div>
    <p class="mt-3 text-xs text-amber-300/70">
      Creates a level&nbsp;1 fighter (human, all scores&nbsp;10, 10&nbsp;HP). You can change everything
      on the sheet afterward.
    </p>
  </section>
{/if}
