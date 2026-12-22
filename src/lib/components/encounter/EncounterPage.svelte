<script lang="ts">
  import { browser } from '$app/environment';
  import { goto, invalidateAll } from '$app/navigation';
  import { onDestroy, onMount } from 'svelte';
  import { api } from '$lib/client/api';
  import { confirmDialog } from '$lib/components/ui/confirm';
  import ParticipantRowCard from '$lib/components/ParticipantRowCard.svelte';
  import PlanPanel from '$lib/components/PlanPanel.svelte';
  import MonsterStatblockView from '$lib/components/MonsterStatblockView.svelte';
  import ActionLogSection from './ActionLogSection.svelte';
  import AddParticipantModal from './AddParticipantModal.svelte';
  import ConcentrationSavePrompt from './ConcentrationSavePrompt.svelte';
  import EncounterHeader from './EncounterHeader.svelte';
  import EncounterDifficultyPanel, {
    type DifficultyReadout
  } from './EncounterDifficultyPanel.svelte';
  import TurnControls from './TurnControls.svelte';
  import { rollD20 } from '$lib/dice';
  import ConcentrationEditor from './ConcentrationEditor.svelte';
  import ConditionChips from './ConditionChips.svelte';
  import HpAdjustRow from './HpAdjustRow.svelte';
  import MonsterEditForm from './MonsterEditForm.svelte';
  import PcStatsCard from './PcStatsCard.svelte';
  import LegendaryActionTracker from './LegendaryActionTracker.svelte';
  import YourTurnBanner from './YourTurnBanner.svelte';
  import NpcSpellSlotTracker from './NpcSpellSlotTracker.svelte';
  import RevealControls from './RevealControls.svelte';
  import ReactionPromptQueue from './ReactionPromptQueue.svelte';
  import ResolvePanel, { type StrikeDraft } from './ResolvePanel.svelte';
  import { hpBucket } from '$lib/realtime/reveals';
  import {
    coverBetween,
    decodeBoard,
    distanceFt,
    pathTo,
    reachableCells,
    type AoeShape,
    type Grid
  } from '$lib/board/geometry';
  import { coverEffect } from '$lib/board/aoe';
  import { impliedSetup, stripImpliedMovement } from '$lib/board/implied';
  import {
    oaProvokers,
    planSuppressesOa,
    type ThreatenedBy
  } from '$lib/board/opportunity';
  import type { Cell } from '$lib/board/types';
  import type { AbilityKey } from '$lib/rules/types';
  import {
    suggestLegendary,
    suggestTurn,
    type RankedPlan,
    type SuggestActor,
    type SuggestCombatant
  } from '$lib/board/suggest-turn';
  import {
    actionAoe,
    matchAoeAction,
    suggestActionsFrom,
    suggestLegendaryActionsFrom
  } from '$lib/encounter/suggest-input';
  import SuggestTurnPanel from './SuggestTurnPanel.svelte';
  import { impliedBy } from '$lib/rules/conditions';
  import { costLabel, slotForCost } from '$lib/rules/action-cost';
  import {
    actionAvailability,
    resourceSuffix,
    withLiveResources,
    type SpentPools
  } from '$lib/encounter/action-availability';
  import {
    isViewersTurn,
    notifyState,
    shouldNotifyTurn,
    type NotificationPermissionLike
  } from '$lib/encounter/turn-notify';
  import {
    EMPTY_ECONOMY,
    economyIsClear,
    legendaryUsedForRound,
    normalizeEconomy,
    resetTurnEconomy,
    setSpellSlotMax,
    setSpellSlotUsed,
    spellSlotsOf,
    type CombatEconomy
  } from '$lib/realtime/economy';
  import { applyDamageDelta, applyHealDelta } from '$lib/rules/hp';
  import {
    conditionsForParticipant,
    toggleArrayValue,
    patchPcWithMirror
  } from '$lib/encounter/conditions';
  import {
    clearTimer,
    expiryPromptsForTurn,
    normalizeTimers,
    promptKey,
    pruneTimers,
    setTimer,
    timersForParticipant,
    type ConditionExpiryPrompt,
    type ConditionTimer
  } from '$lib/encounter/condition-timers';
  import BoardPanel, { type BoardWireShape } from './BoardPanel.svelte';
  import type { TokenBadge } from '$lib/components/board/BoardCanvas.svelte';
  import { liveEncounterRound } from '$lib/client/encounter-round';
  import { saveForAction } from '$lib/encounter/save-prose';
  import ConditionExpiryPromptCard from './ConditionExpiryPrompt.svelte';
  import LegendaryPromptCard from './LegendaryPromptCard.svelte';
  import OpportunityPromptCard from './OpportunityPromptCard.svelte';
  import { lairReminderForTurn } from '$lib/encounter/lair';
  import { applyReorderPatches, reorderInitiative } from '$lib/encounter/reorder';
  import { initiativeCompare } from '$lib/realtime/participants';
  import LairActionReminder from './LairActionReminder.svelte';
  import type { LiveParticipant } from '$lib/realtime/participants';
  import {
    connectEncounter,
    type ConnectedEncounter,
    type EncounterSnapshot,
    type ParticipantHp,
    type TurnPlan
  } from '$lib/realtime/encounter-channel';
  import {
    applyHpAndLog,
    revertPriorHpChange,
    effectiveDamage,
    firedEventsForResolution,
    downgradeCritForTarget,
    resolvedActionId,
    ADHOC_ACTION_ID,
    reactionPromptsForResolution,
    concentrationChecksForResolution,
    type ConcentrationCheck,
    type HitOutcome,
    type ResolveTarget,
    type TargetResolution
  } from '$lib/realtime/resolve';
  import type { EncounterPageData } from '$lib/server/encounter-page';
  import {
    classifyDamageSourceKind,
    damageResolutionStatsFrom,
    narrowIncomingDamage
  } from '$lib/encounter/damage-resolution';
  import type { IncomingDamageResolution } from '$lib/realtime/encounter-channel';

  export let data: EncounterPageData;
  /** Campaign code — the dungeon-instance API is code-scoped. */
  export let campaignCode: string | null = null;
  /** Route-specific link targets — the two encounter routes differ only in
   *  URL scheme (/c/[code]/... vs /campaigns/[dmUsername]/[slug]/...). */
  export let encountersHref: string;
  /** Sheet link for a PC participant's character; undefined renders no link. */
  export let sheetHref: (characterId: string) => string | undefined;
  /** Link to a sibling encounter in this campaign — used to land on the clone. */
  export let encounterHref: (encounterId: string) => string;

  let busy = false;

  // Live encounter state — SSE channel layered on top of the SSR seed so
  // the chooser, HP widgets, and plan badges render correctly on first
  // paint without waiting for the stream to catch up.
  let conn: ConnectedEncounter | null = null;
  let liveState: EncounterSnapshot | null = null;
  let connStatus: 'connecting' | 'open' | 'closed' = 'connecting';

  onMount(() => {
    const seedPlans: Record<string, TurnPlan> = {};
    for (const [pid, plan] of Object.entries(data.participantPlans ?? {})) {
      if (plan && typeof plan === 'object') seedPlans[pid] = plan as TurnPlan;
    }
    // Non-PC combat state (legendary counter, NPC spell slots) rides
    // plan_json.combat — the same home the poll projects from — so seeding
    // it here means a reload paints the real tally instead of an empty one
    // for the ~2s until the first poll lands. PCs seed from
    // data.participantPcEconomy via `economyFor`.
    const seedEconomy: Record<string, CombatEconomy> = {};
    for (const [pid, cs] of Object.entries(data.participantCombatState ?? {})) {
      if (cs?.combat) seedEconomy[pid] = normalizeEconomy(cs.combat);
    }
    const seedHp: Record<string, ParticipantHp> = {};
    for (const p of data.participants) {
      const stats = data.participantPcStats?.[p.id];
      const conditions = (p.conditions ?? []) as string[];
      const concentrating =
        p.kind === 'pc'
          ? data.participantPcConcentrating?.[p.id] ?? null
          : data.participantNonPcConcentrating?.[p.id] ?? null;
      // Condition timers seed from the character document (PCs) or the
      // participant's combat_state_json (everyone else) — the same two
      // homes the poll projects from, so first paint agrees with the first
      // poll. (They rode plan_json before migration 0009.)
      const conditionTimers =
        p.kind === 'pc'
          ? (data.participantPcConditionTimers?.[p.id] ?? [])
          : normalizeTimers(data.participantCombatState?.[p.id]?.conditionTimers);
      seedHp[p.id] = {
        currentHp: stats ? stats.hp.current : p.currentHp,
        tempHp: stats ? stats.hp.temp : (p.tempHp ?? 0),
        conditions,
        conditionTimers: pruneTimers(conditionTimers, conditions),
        concentrating
      };
    }
    conn = connectEncounter({
      encounterId: data.encounter.id,
      seed: {
        round: data.encounter.round,
        status: data.encounter.status as EncounterSnapshot['status'],
        activeParticipantId: data.encounter.activeParticipantId,
        plans: seedPlans,
        participantHp: seedHp,
        participantEconomy: seedEconomy
      }
    });
    const unsubState = conn.state.subscribe((v) => (liveState = v));
    const unsubStatus = conn.status.subscribe((s) => {
      connStatus = s;
      // Refresh SSR-only fields (party makeup, monster picker options) on
      // reconnect so they don't drift from server truth.
      if (s === 'open') invalidateAll().catch(() => {});
    });
    return () => {
      unsubState();
      unsubStatus();
    };
  });

  onDestroy(() => {
    conn?.destroy();
    conn = null;
    liveEncounterRound.set(null);
  });

  // Effective values: SSE snapshot when available, fall back to SSR seed.
  $: liveRound = liveState?.round ?? data.encounter.round;
  // Publish the live round for the layout's dice tray, which stamps shared
  // rolls with it. Its own `$page.data` copy is the SSR value and rounds
  // advance without re-running the load, so a round-4 share logged as round 1.
  $: liveEncounterRound.set({ encounterId: data.encounter.id, round: liveRound });
  $: liveActive = liveState?.activeParticipantId ?? data.encounter.activeParticipantId;
  $: liveStatus = liveState?.status ?? data.encounter.status;
  $: livePlans = liveState?.plans ?? {};
  /** DM lair markers. Projected by the poll since migration 0009 moved the
   *  marker off plan_json — reading it from the plan would now miss it. */
  // The channel store exists (with empty maps) from the first synchronous
  // frame, so a bare `liveState?.x ?? seed` never reaches the SSR seed.
  // `participants === null` is the "no poll yet" signal — same guard
  // liveBoardVersion uses.
  $: liveLair =
    liveState && liveState.participants !== null
      ? liveState.participantLair
      : data.participantLair ?? {};
  $: liveHpMap = liveState?.participantHp ?? {};

  // --- live participant list ----------------------------------------------
  // For players, the poll snapshot is authoritative for membership, order,
  // names, and reveal flags; the SSR rows are authoritative for heavy
  // per-participant data (statblocks, derived PC stats). Merge: walk the
  // poll list in its (server-sorted) order, graft each entry's lightweight
  // fields onto its SSR row. A poll entry with no SSR row (a monster added
  // or unhidden since page load) renders as a minimal row until the
  // invalidate below refreshes page data. Rows the poll dropped (removed or
  // freshly hidden) disappear immediately.
  //
  // The DM keeps rendering straight SSR data: every list mutation a DM can
  // make flows through api() + invalidateAll on this page, and overlaying a
  // ≤2s-stale poll list would briefly snap their own reveal/initiative
  // edits back. Cross-tab DM freshness rides the invalidate trigger below.
  type SsrParticipant = EncounterPageData['participants'][number];

  function synthParticipant(e: LiveParticipant): SsrParticipant {
    return {
      id: e.id,
      encounterId: data.encounter.id,
      characterId: e.characterId,
      name: e.name,
      kind: e.kind,
      statblockSlug: null,
      statblockJson: null,
      statblockActions: [],
      statblock: null,
      initiative: e.initiative,
      dexScore: 10,
      currentHp: null,
      maxHp: null,
      tempHp: 0,
      conditions: [],
      sortOrder: e.sortOrder,
      reveals: e.reveals,
      hpBucket: 'unknown',
      placeholderName: e.placeholderName
    } as SsrParticipant;
  }

  function mergeParticipants(
    ssrRows: EncounterPageData['participants'],
    live: LiveParticipant[] | null
  ): EncounterPageData['participants'] {
    if (!live) return ssrRows;
    const ssrById = new Map(ssrRows.map((p) => [p.id, p]));
    return live.map((e) => {
      const ssr = ssrById.get(e.id);
      return ssr
        ? {
            ...ssr,
            name: e.name,
            placeholderName: e.placeholderName,
            initiative: e.initiative,
            sortOrder: e.sortOrder,
            reveals: e.reveals
          }
        : synthParticipant(e);
    });
  }

  $: liveParticipants =
    data.role === 'dm'
      ? data.participants
      : mergeParticipants(data.participants, liveState?.participants ?? null);

  // Poll-driven page-data refresh: when the poll surfaces a row we have no
  // heavy data for — a brand-new participant, an unhidden ambush, or (for
  // players) a combat/vitals reveal flip that unlocks statblock data the
  // SSR pass redacted away — re-run the load functions once. Signature-
  // guarded so a transiently inconsistent server can't loop invalidateAll.
  let lastRefreshSig = '';
  $: if (liveState?.participants) {
    const needsHeavyData = liveState.participants.filter((e) => {
      const ssr = data.participants.find((p) => p.id === e.id);
      if (!ssr) return true;
      return (
        data.role !== 'dm' &&
        e.kind !== 'pc' &&
        ((e.reveals.combat && !ssr.reveals.combat) || (e.reveals.vitals && !ssr.reveals.vitals))
      );
    });
    const sig = needsHeavyData
      .map((e) => `${e.id}:${e.reveals.combat ? 1 : 0}${e.reveals.vitals ? 1 : 0}`)
      .join(',');
    if (needsHeavyData.length > 0 && sig !== lastRefreshSig) {
      lastRefreshSig = sig;
      invalidateAll().catch(() => {});
    }
  }

  // ---- battle board -------------------------------------------------------
  //
  // Positions ride the poll (role-redacted server-side); the SSR map seeds
  // the first paint. Token visuals derive from the same live maps the row
  // cards use. The BoardPanel owns the board wire state + DM paint tools;
  // moves come back as events and go through the channel's setPosition.
  // The panel owns the board wire (attach/paint/refetch); this mirror keeps
  // the page's geometry consumers (resolve warnings, turn suggestions) on
  // the live copy instead of the SSR snapshot.
  let liveBoardWire: BoardWireShape | null = data.board ?? null;

  // Same first-poll guard as liveLair: the SSR positions seed paints the
  // tokens on hydration; the poll takes over once it has actually landed.
  $: livePositions =
    liveState && liveState.participants !== null
      ? liveState.positions
      : data.participantPositions ?? {};
  /** Dungeon block: poll once it has landed, SSR seed before that (the
   *  channel store exists with nulls from the first synchronous frame). */
  $: liveDungeon =
    liveState && liveState.participants !== null ? liveState.dungeon : data.dungeon ?? null;
  /** The floor the panel's dispatched surface belongs to (0 on quick
   *  boards). Geometry consumers — warnings, cover, OA, the optimizer —
   *  only reason about tokens on this floor: two creatures at (3, 4) on
   *  different floors are 3-D neighbours, not adjacent. */
  $: surfaceFloor = liveBoardWire?.floorIdx ?? 0;
  /** A participant's position, only when it is on the dispatched surface. */
  function positionOnSurface(pid: string): { x: number; y: number; sizeCells: number } | null {
    const pos = livePositions[pid];
    if (!pos) return null;
    return (pos.floor ?? 0) === surfaceFloor ? pos : null;
  }
  $: liveBoardVersion =
    liveState && liveState.participants !== null
      ? liveState.boardVersion
      : data.board?.version ?? null;

  const TOKEN_COLORS: Record<string, string> = {
    pc: '#065f46', // emerald-800
    npc: '#7c2d12', // orange-900
    monster: '#7f1d1d' // red-900
  };
  const BUCKET_RING: Record<string, string | null> = {
    healthy: '#34d399',
    wounded: '#fbbf24',
    bloodied: '#f97316',
    critical: '#ef4444',
    defeated: '#475569',
    unknown: null
  };
  function initialsOf(name: string): string {
    const parts = name.trim().split(/\s+/);
    return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
  }
  function canMoveToken(p: { kind: string }): boolean {
    // The server enforces ownership/policy; the UI is permissive for PCs
    // (permissive-by-default table policy) and DM-only for everything else.
    return data.role === 'dm' || p.kind === 'pc';
  }
  /** Status dots for a token: how many conditions it's carrying, and whether
   *  it's concentrating. Gated on the same visibility the row card uses — a
   *  hidden monster's dots would tell players it's stunned before they know
   *  it's there. */
  function badgesFor(p: {
    id: string;
    kind: string;
    conditions?: string[];
    reveals?: { vitals?: boolean };
  }): TokenBadge[] {
    if (!(data.role === 'dm' || p.kind === 'pc' || p.reveals?.vitals)) return [];
    const live = liveHpMap[p.id];
    const conditions = live?.conditions ?? p.conditions ?? [];
    const badges: TokenBadge[] = [];
    if (conditions.length > 0) {
      badges.push({
        color: '#fbbf24',
        glyph: conditions.length <= 9 ? String(conditions.length) : '+',
        title: conditions.join(', ')
      });
    }
    if (live?.concentrating) {
      const label =
        typeof live.concentrating === 'object' && live.concentrating
          ? live.concentrating.label
          : '';
      badges.push({
        color: '#c4b5fd',
        glyph: 'C',
        title: label ? `concentrating on ${label}` : 'concentrating'
      });
    }
    return badges;
  }

  $: boardTokens = liveParticipants
    .filter((p) => livePositions[p.id])
    .map((p) => {
      const pos = livePositions[p.id];
      const hp = liveHpMap[p.id];
      const cur = hp?.currentHp ?? p.currentHp;
      const max = p.maxHp;
      const name = p.placeholderName ?? p.name;
      const badges = badgesFor(p);
      const notes = badges.map((b) => b.title).filter(Boolean);
      return {
        id: p.id,
        x: pos.x,
        y: pos.y,
        sizeCells: pos.sizeCells,
        label: initialsOf(name),
        title: notes.length > 0 ? `${name} — ${notes.join(' · ')}` : name,
        color: TOKEN_COLORS[p.kind] ?? TOKEN_COLORS.monster,
        // Prefer the server-computed band — the poll's, then the SSR row's:
        // a player looking at an unrevealed monster receives only that, so
        // bucketing the (redacted, null) numbers here would blank the ring.
        ring: BUCKET_RING[hp?.hpBucket ?? p.hpBucket ?? hpBucket(cur, max)] ?? null,
        active: p.id === liveActive,
        selected: p.id === selectedId,
        badges,
        draggable: canMoveToken(p),
        team: p.kind === 'pc' ? 'pc' : 'foe',
        // Longest melee reach, for the threat overlay — the board panel has
        // no statblocks or PC actions of its own to derive it from.
        reachFt: meleeReachFt(p),
        // Dungeon floor; the panel filters to its viewed floor.
        floor: pos.floor ?? 0
      };
    });
  $: unplacedTokens = liveParticipants
    .filter((p) => !livePositions[p.id] && canMoveToken(p))
    .map((p) => ({ id: p.id, label: p.placeholderName ?? p.name }));

  /** Token footprint by creature size, applied once at first placement. */
  const SIZE_CELLS: Record<string, number> = { large: 2, huge: 3, gargantuan: 4 };
  async function onMoveToken(
    e: CustomEvent<{ id: string; x: number; y: number; floor?: number }>
  ) {
    const { id, x, y } = e.detail;
    const floor = e.detail.floor ?? 0;
    if (!conn) return;
    const p = liveParticipants.find((q) => q.id === id);
    const cur = livePositions[id];
    let sizeCells = cur?.sizeCells;
    if (data.role === 'dm' && p && !cur) {
      const size = SIZE_CELLS[(p.statblock?.size ?? '').toLowerCase()];
      if (size && size > 1) {
        // Awaited, not fired alongside: the position route bounds-checks the
        // footprint against the *stored* size, so an Ogre dropped near the
        // right edge used to 400 or not depending on which request landed
        // first. Carrying the size into the optimistic entry below also stops
        // the token drawing 1×1 until the next poll.
        try {
          await api.patch(`/api/encounters/${data.encounter.id}/participants/${id}`, {
            sizeCells: size
          });
          sizeCells = size;
        } catch {
          // api() already toasted; place at 1×1 rather than not at all
        }
      }
    }
    // A drag is a move like any other: if it leaves an enemy's reach, the
    // enemy gets asked. First placement (no prior position) never provokes.
    if (cur) raiseOaPrompts(id, { x: cur.x, y: cur.y }, { x, y }, null, livePlans[id] ?? null);
    conn
      .setPosition(id, { x, y, floor, ...(sizeCells ? { sizeCells } : {}) })
      .catch(() => {});
  }

  function speedFtOf(p: {
    id: string;
    kind: string;
    characterId: string | null;
    statblock?: { speeds?: Record<string, number> } | null;
  }): number {
    const cs = p.characterId ? data.participantPcStats?.[p.id] : undefined;
    const speeds =
      p.kind === 'pc' ? (cs?.speeds ?? { walk: 30 }) : (p.statblock?.speeds ?? { walk: 30 });
    return speeds.walk ?? speeds.fly ?? speeds.swim ?? 30;
  }

  $: boardSelected = ((): {
    id: string;
    speedFt: number;
    kind: string;
    plannable: boolean;
    moveTo: { x: number; y: number } | null;
    attackRangeFt: number | null;
  } | null => {
    if (!selectedId) return null;
    const p = liveParticipants.find((q) => q.id === selectedId);
    if (!p || !livePositions[p.id]) return null;
    const plannedAction = livePlans[p.id]?.actionLabel;
    return {
      id: p.id,
      speedFt: speedFtOf(p),
      kind: p.kind,
      // The server enforces who may actually write the plan; the UI arms
      // click-to-plan for the DM and for PC rows (permissive table policy).
      plannable: data.role === 'dm' || p.kind === 'pc',
      moveTo: livePlans[p.id]?.moveTo ?? null,
      // Range of the planned action, so the board can highlight who it
      // reaches from the planned destination. PC-aware via actionRangeFt.
      attackRangeFt: plannedAction ? actionRangeFt(p, plannedAction) : null
    };
  })();

  /** Rebuild a full TurnPlan from the previous one with movement patched
   *  in/out. Everything else (intent, targets, extras) rides along. */
  function planWithMove(
    prev: TurnPlan | undefined,
    move: { moveTo: { x: number; y: number }; path?: Array<{ x: number; y: number }> } | null
  ): TurnPlan {
    const base: TurnPlan = {
      actionId: prev?.actionId ?? '',
      actionLabel: prev?.actionLabel ?? '',
      ...(prev?.bonusActionId ? { bonusActionId: prev.bonusActionId } : {}),
      ...(prev?.bonusActionLabel ? { bonusActionLabel: prev.bonusActionLabel } : {}),
      targetParticipantIds: prev?.targetParticipantIds ?? [],
      ...(prev?.bonusTargetParticipantIds
        ? { bonusTargetParticipantIds: prev.bonusTargetParticipantIds }
        : {}),
      notes: prev?.notes ?? '',
      updatedAt: Date.now()
    };
    if (move) {
      base.moveTo = move.moveTo;
      if (move.path) base.path = move.path;
    }
    return base;
  }

  /** Take a floor link. Server-validated single writer; the poll carries
   *  the new floor+cell to every tab within a cycle, and the optimistic
   *  position update keeps the mover's own tab instant. */
  async function onTraverse(e: CustomEvent<{ id: string; linkId: string }>) {
    try {
      const res = await api.post<{ ok: true; x: number; y: number; floor: number }>(
        `/api/encounters/${data.encounter.id}/participants/${e.detail.id}/traverse`,
        { linkId: e.detail.linkId }
      );
      conn?.setPosition(e.detail.id, { x: res.x, y: res.y, floor: res.floor }).catch(() => {});
    } catch {
      // api() already toasted
    }
  }

  function onPlanMove(
    e: CustomEvent<{ id: string; x: number; y: number; path: Array<{ x: number; y: number }> | null }>
  ) {
    if (!conn) return;
    const { id, x, y, path } = e.detail;
    conn
      .setPlan(id, planWithMove(livePlans[id], { moveTo: { x, y }, ...(path ? { path } : {}) }))
      .catch(() => {});
  }

  function clearPlanMove(pid: string) {
    if (!conn) return;
    const prev = livePlans[pid];
    if (!prev?.moveTo) return;
    conn.setPlan(pid, planWithMove(prev, null)).catch(() => {});
  }

  /** "80/320 ft." → 320; reach 10 → 10. Null when the action carries no
   *  parseable range — no warning is better than a wrong one. */
  function actionRangeFt(
    p: {
      id: string;
      statblock?: { actions?: Array<{ name: string; reach?: number; range?: string }> } | null;
    },
    actionLabel: string
  ): number | null {
    const action = p.statblock?.actions?.find((a) => a.name === actionLabel);
    if (action) {
      if (typeof action.reach === 'number') return action.reach;
      if (action.range) {
        const m = /(\d+)(?:\s*\/\s*(\d+))?\s*ft/i.exec(action.range);
        if (m) return Number(m[2] ?? m[1]);
      }
      return null;
    }
    // PC rows carry their range on the derived action list instead.
    const pc = data.participantPcActions?.[p.id]?.find((a) => a.name === actionLabel);
    return pc?.rangeFt ?? null;
  }

  /** Soft warnings for the resolve panel — unreachable planned move,
   *  out-of-range target. Advisory chips only; DM fiat always wins. */
  $: resolveWarnings = ((): string[] => {
    if (!resolveForParticipantId || !liveBoardWire) return [];
    const p = liveParticipants.find((q) => q.id === resolveForParticipantId);
    if (!p) return [];
    let grid: Grid;
    try {
      grid = decodeBoard({
        w: liveBoardWire.w,
        h: liveBoardWire.h,
        cellFt: liveBoardWire.cellFt,
        tiles: liveBoardWire.tiles
      });
    } catch {
      return [];
    }
    const warnings: string[] = [];
    const pos = positionOnSurface(p.id);
    const plan = livePlans[p.id];
    if (pos && plan?.moveTo) {
      const reach = reachableCells(grid, { x: pos.x, y: pos.y }, speedFtOf(p));
      if (!reach.costFt.has(`${plan.moveTo.x},${plan.moveTo.y}`)) {
        warnings.push(
          `Planned move to (${plan.moveTo.x}, ${plan.moveTo.y}) is beyond ${p.name}'s reach this turn`
        );
      }
    }
    const actingCell = plan?.moveTo ?? (pos ? { x: pos.x, y: pos.y } : null);
    const targetPos = resolveTargetId ? positionOnSurface(resolveTargetId) : null;
    if (actingCell && targetPos && resolveActionLabel) {
      const rangeFt = actionRangeFt(p, resolveActionLabel);
      if (rangeFt !== null) {
        const dist = distanceFt(grid, actingCell, { x: targetPos.x, y: targetPos.y });
        if (dist > rangeFt) {
          warnings.push(`Target is ${dist} ft away — beyond the ${rangeFt} ft range`);
        }
      }
    }
    return warnings;
  })();

  /** The participant list the resolve panel gets: `liveParticipants` with PC
   *  rows' `statblockActions` synthesized from their derived actions.
   *
   *  The panel's action chips and 🎲 buttons read `statblockActions`, which is
   *  monster-only — so a PC's turn resolved with dead roll buttons and the DM
   *  looking their attack bonus up on the sheet. The derived rows carry the
   *  same dice; this maps them into the shape the panel already speaks. */
  $: resolveParticipants = liveParticipants.map((p) => {
    if (p.kind !== 'pc') return p;
    const actions = data.participantPcActions?.[p.id] ?? [];
    if (actions.length === 0) return p;
    return {
      ...p,
      statblockActions: actions.map((a) => ({
        name: a.name,
        ...(a.attackBonus !== undefined ? { attackBonus: a.attackBonus } : {}),
        ...(a.damage ? { damage: a.damage } : {}),
        ...(a.saveDC !== undefined ? { saveDC: a.saveDC } : {}),
        ...(a.saveAbility !== undefined ? { saveAbility: a.saveAbility } : {}),
        ...(a.description !== undefined ? { description: a.description } : {})
      }))
    };
  });

  /** Attack counts for the acting PC's own actions, keyed by action name, so
   *  the panel can expand an Extra Attack the way it expands a monster's
   *  Multiattack. Monsters carry the structure in prose instead. */
  $: resolvePcAttackCounts = ((): Record<string, number> => {
    if (!resolveForParticipantId) return {};
    const out: Record<string, number> = {};
    for (const a of data.participantPcActions?.[resolveForParticipantId] ?? []) {
      if (a.attackCount && a.attackCount > 1) out[a.name] = a.attackCount;
    }
    return out;
  })();

  /** Save bonuses for every participant, keyed id → ability → bonus, for
   *  the multi-save rows' 🎲. PCs carry them on their derived stats
   *  (`saves[ability].bonus`); monsters carry a flat number per ability on
   *  the derived statblock. Both were on the page already; the panel just
   *  had no way to reach them, so every save rolled a bare d20 and the DM
   *  added the modifier by hand. */
  $: resolveSaveBonuses = ((): Record<string, Partial<Record<AbilityKey, number>>> => {
    const out: Record<string, Partial<Record<AbilityKey, number>>> = {};
    for (const p of liveParticipants) {
      const pcSaves = data.participantPcStats?.[p.id]?.saves;
      if (pcSaves) {
        const row: Partial<Record<AbilityKey, number>> = {};
        for (const [ability, entry] of Object.entries(pcSaves)) {
          row[ability as AbilityKey] = entry.bonus;
        }
        out[p.id] = row;
        continue;
      }
      const monsterSaves = p.statblock?.saves;
      if (monsterSaves) out[p.id] = { ...monsterSaves };
    }
    return out;
  })();

  /** Cover the resolve target has from the acting participant, read off the
   *  intervening tiles. The geometry has always been there (coverBetween);
   *  only the optimizer was consulting it. Advisory: it's a reminder to add
   *  the AC bonus before comparing the attack roll, not a modifier the app
   *  applies — the DM types the roll they made.
   *
   *  Uses the acting participant's *planned* destination when they have one,
   *  matching how the range warning above sights the shot. */
  $: resolveCoverNote = ((): string | null => {
    if (!resolveForParticipantId || !resolveTargetId || !liveBoardWire) return null;
    if (resolveMultiTargetIds.length > 0) return null;
    const p = liveParticipants.find((q) => q.id === resolveForParticipantId);
    const pos = p ? positionOnSurface(p.id) : null;
    const targetPos = positionOnSurface(resolveTargetId);
    if (!p || !targetPos) return null;
    const from = livePlans[p.id]?.moveTo ?? (pos ? { x: pos.x, y: pos.y } : null);
    if (!from) return null;
    let grid: Grid;
    try {
      grid = decodeBoard({
        w: liveBoardWire.w,
        h: liveBoardWire.h,
        cellFt: liveBoardWire.cellFt,
        tiles: liveBoardWire.tiles
      });
    } catch {
      return null;
    }
    const effect = coverEffect(coverBetween(grid, from, { x: targetPos.x, y: targetPos.y }));
    return effect.label || null;
  })();

  /** The AoE template the action being resolved describes, if any — parsed
   *  from the picked action's prose so the board can offer a one-click
   *  preview while the DM aims. §D promised the template as part of the
   *  flow, not only as a freestanding tool. */
  $: resolveAoe = ((): { shape: AoeShape; sizeFt: number; label: string } | null => {
    if (!resolveForParticipantId || !resolveActionLabel) return null;
    const acting = resolveParticipants.find((q) => q.id === resolveForParticipantId);
    const action = acting?.statblockActions?.find((a) => a.name === resolveActionLabel);
    const aoe = action ? actionAoe(action) : null;
    return aoe ? { ...aoe, label: resolveActionLabel } : null;
  })();

  /** Hand a locked AoE template's caught participants to the resolve panel
   *  as its multi-save target list, opening the panel for the active
   *  participant if the DM hasn't already. */
  function takeAoeTargets(detail: {
    participantIds: string[];
    label: string;
    shape?: AoeShape;
    sizeFt?: number;
  }) {
    if (data.role !== 'dm') return;
    if (!resolveForParticipantId) {
      const actor = liveParticipants.find((q) => q.id === liveActive);
      if (!actor) return;
      openResolve(actor);
    }
    // The caster isn't a target of their own burst by default — the DM can
    // tick them back on if the template really does include them.
    resolveMultiTargetIds = detail.participantIds.filter((id) => id !== resolveForParticipantId);
    resolveTargetSaveRolls = {};
    if (!resolveActionLabel || resolveActionLabel === 'Ad-hoc') {
      // Template first, action second: if the locked shape matches one of
      // the actor's own AoE actions, adopt that action — its name arms the
      // DC pre-fill, damage type and dice. Only unmatched templates fall
      // back to the bare geometry label.
      const acting = resolveParticipants.find((q) => q.id === resolveForParticipantId);
      const match =
        detail.shape !== undefined && detail.sizeFt !== undefined
          ? matchAoeAction(acting?.statblockActions ?? [], detail.shape, detail.sizeFt)
          : undefined;
      resolveActionLabel = match?.name ?? detail.label;
    }
    // The multi-save rows only render once a DC exists. When the adopted
    // action states its own DC the panel pre-fills it (task #13); the
    // placeholder is only for a template that matched nothing.
    const adopted = resolveParticipants
      .find((q) => q.id === resolveForParticipantId)
      ?.statblockActions?.find((a) => a.name === resolveActionLabel);
    if (resolveSaveDC == null && !saveForAction(adopted)) resolveSaveDC = 10;
  }

  // ---- NPC turn optimizer ---------------------------------------------------
  //
  // Pure ranking over the live board ($lib/board/suggest-turn); statblocks
  // are digested to plain inputs by $lib/encounter/suggest-input. DM-only
  // surfaces. Player hints (running the same ranking against the redacted
  // snapshot) are deliberately not built until campaign settings have a
  // storage home (campaigns.permissions_json, PR #11).
  let suggestionsFor: Record<string, RankedPlan[]> = {};

  function suggestGrid(): Grid | null {
    if (!liveBoardWire) return null;
    try {
      return decodeBoard({
        w: liveBoardWire.w,
        h: liveBoardWire.h,
        cellFt: liveBoardWire.cellFt,
        tiles: liveBoardWire.tiles
      });
    } catch {
      return null;
    }
  }

  function suggestCombatants(
    excludeId: string,
    cells?: Map<string, { x: number; y: number }>
  ): SuggestCombatant[] {
    const out: SuggestCombatant[] = [];
    for (const q of liveParticipants) {
      if (q.id === excludeId) continue;
      const pos = cells ? cells.get(q.id) : positionOnSurface(q.id);
      if (!pos) continue;
      const hp = liveHpMap[q.id];
      const cur = hp?.currentHp ?? q.currentHp;
      const ac = q.kind === 'pc' ? data.participantPcStats?.[q.id]?.ac ?? null : q.statblock?.ac ?? null;
      out.push({
        id: q.id,
        name: q.name,
        cell: { x: pos.x, y: pos.y },
        sizeCells: cells ? 1 : positionOnSurface(q.id)?.sizeCells ?? 1,
        team: q.kind === 'pc' ? 'pc' : 'foe',
        ac,
        currentHp: cur ?? null,
        maxHp: q.maxHp ?? null,
        downed: typeof cur === 'number' && cur <= 0,
        concentrating: !!hp?.concentrating
      });
    }
    return out;
  }

  function suggestActorFor(
    p: (typeof liveParticipants)[number],
    cells?: Map<string, { x: number; y: number }>
  ): SuggestActor | null {
    const pos = cells ? cells.get(p.id) : positionOnSurface(p.id);
    if (!pos) return null;
    const actions = suggestActionsFrom(p.statblock?.actions ?? []);
    if (actions.length === 0) return null;
    return {
      id: p.id,
      name: p.name,
      cell: { x: pos.x, y: pos.y },
      sizeCells: cells ? 1 : positionOnSurface(p.id)?.sizeCells ?? 1,
      team: p.kind === 'pc' ? 'pc' : 'foe',
      speedFt: speedFtOf(p),
      actions
    };
  }

  /** Grid + fabricated cells for a mapless suggestion, or null when a real
   *  board is attached (real positions win). See $lib/board/implied. */
  function impliedFor(p: { id: string; kind: string }) {
    if (liveBoardWire) return null;
    return impliedSetup(
      p.id,
      p.kind === 'pc' ? 'pc' : 'foe',
      liveParticipants.map((q) => ({ id: q.id, team: q.kind === 'pc' ? 'pc' : 'foe' }))
    );
  }

  /** `board` is a parameter (not the closure var) so the markup call site
   *  names it and Svelte re-renders the reason when the panel attaches or
   *  detaches a board. */
  function suggestUnavailableReason(
    p: (typeof liveParticipants)[number],
    board: BoardWireShape | null
  ): string | null {
    // No board is fine — theater of mind runs on the implied tableau. An
    // *attached* board with an unplaced token is different: real positions
    // exist and this creature just isn't on them yet.
    if (board && !livePositions[p.id]) return 'place the token first';
    if (suggestActionsFrom(p.statblock?.actions ?? []).length === 0) {
      return 'no damaging statblock actions';
    }
    return null;
  }

  function computeSuggestions(p: (typeof liveParticipants)[number]) {
    const implied = impliedFor(p);
    const grid = implied?.grid ?? suggestGrid();
    const actor = suggestActorFor(p, implied?.cells);
    if (!grid || !actor) return;
    const ranked = suggestTurn(grid, actor, suggestCombatants(p.id, implied?.cells));
    // Mapless plans keep the action/target ranking and drop the fabricated
    // movement — there is no board for "move to (2, 3)" to mean anything on.
    suggestionsFor = {
      ...suggestionsFor,
      [p.id]: implied ? ranked.map(stripImpliedMovement) : ranked
    };
  }

  /** Confirming a suggestion writes it as an ordinary draft plan — the same
   *  TurnPlan every other path writes; resolve confirms it as usual. */
  function applySuggestion(p: { id: string }, s: RankedPlan) {
    if (!conn) return;
    const cur = livePlans[p.id];
    conn
      .setPlan(p.id, {
        actionId: s.actionId,
        actionLabel: s.actionName,
        targetParticipantIds: s.targetIds,
        notes: cur?.notes ?? '',
        ...(s.moveTo ? { moveTo: s.moveTo } : {}),
        ...(s.path ? { path: s.path } : {}),
        updatedAt: Date.now()
      })
      .catch(() => {});
  }

  /** Fill a draft plan for every unplanned, placed NPC at round start. */
  function autoPlanRound() {
    if (!conn) return;
    for (const p of liveParticipants) {
      if (p.kind === 'pc') continue;
      if (livePlans[p.id]?.actionId) continue;
      const implied = impliedFor(p);
      const grid = implied?.grid ?? suggestGrid();
      const actor = suggestActorFor(p, implied?.cells);
      if (!grid || !actor) continue;
      const top = suggestTurn(grid, actor, suggestCombatants(p.id, implied?.cells), {
        topN: 1
      })[0];
      if (top) applySuggestion(p, implied ? stripImpliedMovement(top) : top);
    }
  }

  /** The optimizer's pick among a legendary creature's affordable actions,
   *  shown as a hint on the end-of-turn prompt. */
  function legendarySuggestionFor(pid: string, remaining: number): string | null {
    const p = liveParticipants.find((q) => q.id === pid);
    if (!p) return null;
    const implied = impliedFor(p);
    const grid = implied?.grid ?? suggestGrid();
    if (!grid || (!implied && !livePositions[pid])) return null;
    const actions = suggestLegendaryActionsFrom(p.statblock?.legendaryActions ?? []);
    if (actions.length === 0) return null;
    const actor = suggestActorFor(p, implied?.cells);
    if (!actor) return null;
    const top = suggestLegendary(
      grid,
      { ...actor, actions },
      suggestCombatants(pid, implied?.cells),
      remaining,
      { topN: 1 }
    )[0];
    return top?.actionName ?? null;
  }

  /** Resolving a turn applies the planned move before the plan clears —
   *  otherwise the natural DM order (plan → resolve → next turn) deleted
   *  the move before the server's turn-advance application ever saw it. */
  function applyPlannedMoveOnResolve(participantId: string) {
    if (!conn) return;
    const plan = livePlans[participantId];
    if (!plan?.moveTo) return;
    const cur = livePositions[participantId];
    if (!cur || cur.x !== plan.moveTo.x || cur.y !== plan.moveTo.y) {
      // The plan's own path is the route the DM/player picked in the panel,
      // so the OA check runs against the squares actually walked.
      raiseOaPrompts(participantId, cur ?? null, plan.moveTo, plan.path ?? null, plan);
      conn.setPosition(participantId, plan.moveTo).catch(() => {});
    }
  }

  // ---- opportunity attacks -------------------------------------------------
  //
  // Movement was the one reaction trigger with no prompt: the board drew the
  // threat envelope and the plan carried a path, but nothing compared them,
  // so a PC could stroll out of a glaive's reach unmolested.
  //
  // Raised from the client-side movement applications the DM drives — a
  // resolve-time planned move and a manual token drop. The server's
  // turn-advance apply can't prompt (there may be no client attached), and
  // that's fine: it's the DM's tab that needs to ask.
  type OaPrompt = { key: string; attackerId: string; moverId: string; fromCell: Cell };
  let oaPrompts: OaPrompt[] = [];
  const raisedOaKeys = new Set<string>();

  /** Melee reach for OA and threat purposes: the longest reach among the
   *  creature's melee attacks, so a glaive or a giant's greatclub threatens
   *  10 ft. Monsters carry it on the statblock; PCs on their derived action
   *  rows (which used to be invisible here, so every PC threatened a flat
   *  5 ft however long their weapon). */
  function meleeReachFt(p: {
    id: string;
    kind: string;
    statblock?: { actions?: Array<{ reach?: number }> } | null;
  }): number {
    const reaches =
      p.kind === 'pc'
        ? (data.participantPcActions?.[p.id] ?? [])
            .filter((a) => a.attackRange === 'melee')
            .map((a) => a.rangeFt)
            .filter((r): r is number => typeof r === 'number' && r > 0)
        : (p.statblock?.actions ?? [])
            .map((a) => a.reach)
            .filter((r): r is number => typeof r === 'number' && r > 0);
    return reaches.length > 0 ? Math.max(...reaches) : 5;
  }

  /** Queue one prompt per enemy whose reach `path` steps out of. Dedupes on
   *  (round, mover, attacker, destination) so a re-render or a second apply
   *  attempt can't re-ask something the DM already skipped. */
  function raiseOaPrompts(
    moverId: string,
    from: { x: number; y: number } | null,
    to: { x: number; y: number },
    path: Array<{ x: number; y: number }> | null,
    plan: TurnPlan | null
  ) {
    if (data.role !== 'dm' || liveStatus !== 'live') return;
    if (planSuppressesOa(plan)) return;
    const mover = liveParticipants.find((q) => q.id === moverId);
    if (!mover || !liveBoardWire) return;
    // The path being judged happened on the mover's floor; without that
    // floor's geometry on hand (it isn't the viewed surface) there is
    // nothing sound to compute — skip rather than guess.
    const moverFloor = livePositions[moverId]?.floor ?? 0;
    if (moverFloor !== surfaceFloor) return;
    let grid: Grid;
    try {
      grid = decodeBoard({
        w: liveBoardWire.w,
        h: liveBoardWire.h,
        cellFt: liveBoardWire.cellFt,
        tiles: liveBoardWire.tiles
      });
    } catch {
      return;
    }
    // A dragged token has no path; walk the cheapest route it could have
    // taken, and fall back to the two endpoints if even that fails.
    const walked =
      path && path.length > 1
        ? path
        : from
          ? pathTo(reachableCells(grid, from, speedFtOf(mover)), to) ?? [from, to]
          : null;
    if (!walked || walked.length < 2) return;
    const moverTeam = mover.kind === 'pc' ? 'pc' : 'foe';
    const others: ThreatenedBy[] = [];
    for (const q of liveParticipants) {
      if (q.id === moverId) continue;
      const pos = positionOnSurface(q.id);
      if (!pos) continue;
      const hp = liveHpMap[q.id]?.currentHp;
      if (typeof hp === 'number' && hp <= 0) continue; // the downed don't swing
      if (economyFor(q.id).reactionUsed) continue; // reaction already spent
      others.push({
        participantId: q.id,
        cell: { x: pos.x, y: pos.y },
        team: q.kind === 'pc' ? 'pc' : 'foe',
        reachFt: meleeReachFt(q),
        sizeCells: pos.sizeCells ?? 1
      });
    }
    for (const provoker of oaProvokers(grid, walked, moverTeam, others)) {
      const key = `${liveRound}:${moverId}:${provoker.participantId}:${to.x},${to.y}`;
      if (raisedOaKeys.has(key)) continue;
      raisedOaKeys.add(key);
      oaPrompts = [
        ...oaPrompts,
        {
          key,
          attackerId: provoker.participantId,
          moverId,
          fromCell: provoker.fromCell
        }
      ];
    }
  }

  /** Burn the attacker's reaction. Shared by both yes answers. */
  function spendOaReaction(prompt: OaPrompt) {
    const attacker = liveParticipants.find((q) => q.id === prompt.attackerId);
    if (attacker) mutateEconomy(attacker, (c) => ({ ...c, reactionUsed: true }));
  }

  /** Yes, and roll it: burn the reaction and open the resolve panel for the
   *  attacker with the mover already picked as the target. */
  function resolveOaPrompt(prompt: OaPrompt) {
    const attacker = liveParticipants.find((q) => q.id === prompt.attackerId);
    spendOaReaction(prompt);
    oaPrompts = oaPrompts.slice(1);
    if (!attacker) return;
    openResolve(attacker);
    resolveTargetId = prompt.moverId;
    resolveActionLabel = 'Opportunity attack';
    resolveSeedActionLabel = resolveActionLabel;
  }

  function clearPlan(participantId: string) {
    if (!conn) return;
    conn.clearPlan(participantId).catch(() => {});
  }

  /** Map participant.id → SSR HP seed used when the SSE stream has no entry yet. */
  function seedFor(p: { currentHp: number | null; tempHp: number; conditions: string[] }):
    ParticipantHp {
    return { currentHp: p.currentHp, tempHp: p.tempHp ?? 0, conditions: p.conditions ?? [] };
  }

  let hpInputs: Record<string, number> = {};

  // ---- DM resolve flow (M3.5c) ----
  // The DM can resolve any participant's plan (or no-plan) directly: pick
  // an action label (defaults to the plan's), declare rolls, apply HP. We
  // route through the same /log endpoint as players; submitter_role is set
  // server-side from the caller's membership.
  let resolveForParticipantId: string | null = null;
  let resolveActionLabel = '';
  /** What the draft was seeded with. The DM edits the label freely (typing,
   *  or the panel's statblock / common-action buttons); `resolvedActionId`
   *  compares against these so the id the log row carries never claims to be
   *  an action the label no longer names. */
  let resolveSeedActionId = '';
  let resolveSeedActionLabel = '';
  let resolveTargetId: string | null = null;
  let resolveAttack: number | null = null;
  /** DM multi-target save state. DM types a save DC (no statblock saveDC plumbing
   *  yet for monster actions), picks AOE targets, enters per-target save rolls.
   *  Submit fires one log entry per target. */
  let resolveSaveDC: number | null = null;
  let resolveMultiTargetIds: string[] = [];
  let resolveTargetSaveRolls: Record<string, number | null> = {};
  let resolveDamage: number | null = null;
  /** Damage type of the resolving action, seeded by the panel from the
   *  picked statblock action. Null = untyped, which resolves as
   *  unconditional damage. */
  let resolveDamageType: string | null = null;
  let resolveHit: HitOutcome = '';
  let resolveNotes = '';
  /** Per-die breakdown, set by ResolvePanel's roll buttons; null when the DM
   *  typed the totals. Persisted on the log row so the table can see how a
   *  number was reached — and, for a hidden actor, redacted out server-side. */
  let resolveRollDetail: string | null = null;
  /** Per-strike drafts when the picked action is a multiattack (or a PC
   *  action with attackCount > 1). Empty for a single attack; the panel owns
   *  the expansion, this side just submits one log row per strike. */
  let resolveStrikes: StrikeDraft[] = [];
  let resolveSubmitting = false;
  let resolveError: string | null = null;

  function openResolve(p: { id: string; name: string }) {
    resolveForParticipantId = p.id;
    const plan = livePlans[p.id];
    if (plan) {
      resolveSeedActionId = plan.actionId;
      resolveActionLabel = plan.actionLabel;
      resolveTargetId = plan.targetParticipantIds?.[0] ?? null;
      resolveNotes = plan.notes;
    } else {
      resolveSeedActionId = ADHOC_ACTION_ID;
      resolveActionLabel = 'Ad-hoc';
      resolveTargetId = null;
      resolveNotes = '';
    }
    resolveSeedActionLabel = resolveActionLabel;
    resolveAttack = null;
    resolveDamage = null;
    resolveDamageType = null;
    resolveHit = '';
    resolveError = null;
    resolveSaveDC = null;
    resolveMultiTargetIds = [];
    resolveTargetSaveRolls = {};
    resolveRollDetail = null;
    resolveStrikes = [];
  }

  function closeResolve() {
    resolveForParticipantId = null;
    resolveError = null;
    resolveSaveDC = null;
    resolveMultiTargetIds = [];
    resolveTargetSaveRolls = {};
    resolveRollDetail = null;
    resolveStrikes = [];
  }

  /** Single-target apply: HP delta via participant API + one log entry.
   *
   *  `over` lets a multiattack strike carry its own label and damage type —
   *  the log then names the individual attack ('Claw'), not the multiattack
   *  wrapper, and a fire-breathing bite narrows against fire resistance
   *  while the claws don't. */
  async function dmApplyToTarget(
    targetId: string | null,
    outcome: HitOutcome,
    damage: number | null,
    attack: number | null,
    round: number,
    over: { actionLabel?: string; damageType?: string | null; rollDetail?: string | null } = {}
  ): Promise<{ ok: boolean; hpBefore: number | null; hpAfter: number | null }> {
    if (!conn || !resolveForParticipantId) return { ok: false, hpBefore: null, hpAfter: null };
    const target = (targetId
      ? liveParticipants.find((p) => p.id === targetId) ?? null
      : null) as ResolveTarget | null;
    const actionLabel = over.actionLabel ?? resolveActionLabel;
    const damageType = over.damageType !== undefined ? over.damageType : resolveDamageType;
    const result = await applyHpAndLog({
      conn,
      encounterId: data.encounter.id,
      actingParticipantId: resolveForParticipantId,
      target,
      outcome,
      damage,
      attack,
      round,
      actionId: resolvedActionId({
        seededActionId: resolveSeedActionId,
        seededActionLabel: resolveSeedActionLabel,
        label: actionLabel
      }),
      actionLabel,
      notes: resolveNotes,
      rollDetail: over.rollDetail !== undefined ? over.rollDetail : resolveRollDetail,
      // Per-target: an AoE hitting a fire-immune imp and a plain bandit
      // narrows for one and not the other.
      resolution: resolutionFor(targetId, damageType)
    });
    return {
      ok: result.ok,
      hpBefore: result.targetHpBefore,
      hpAfter: result.targetHpAfter
    };
  }

  /** Was this participant concentrating when the action resolved? PCs mirror
   *  their character document into the poll snapshot, so the live HP map is
   *  the single source for both kinds. */
  function isConcentrating(participantId: string): boolean {
    return !!liveHpMap[participantId]?.concentrating;
  }

  /** True when the participant is a PC whose derived stats carry
   *  incomingCritImmune (adamantine armor) — a 'crit' outcome against
   *  them resolves as a normal hit. */
  function pcCritImmune(participantId: string | null): boolean {
    return !!participantId && data.participantPcStats?.[participantId]?.incomingCritImmune === true;
  }

  /** The damage-resolution payload for one target: what type of damage is
   *  landing, what kind of source it came from, and the target's defences.
   *
   *  Defences come from whichever shape the page has for that participant —
   *  a monster's derived statblock lists or a PC's compact derived stats.
   *  Both are flat type lists, so the narrowing is unconditional (see
   *  damageResolutionStatsFrom); the structured source predicates live in
   *  the full server-side `Derived` and never reach the browser.
   *
   *  Null when there's no damage type to key on — the resolution is then
   *  omitted entirely and damage applies unconditionally, as it always did. */
  function resolutionFor(
    targetId: string | null,
    damageType: string | null
  ): IncomingDamageResolution | null {
    if (!targetId || !damageType) return null;
    const target = liveParticipants.find((p) => p.id === targetId);
    if (!target) return null;
    const pc = data.participantPcStats?.[targetId];
    const sb = target.statblock;
    const defences =
      target.kind === 'pc' && pc
        ? {
            resistances: pc.resistances,
            immunities: pc.immunities,
            vulnerabilities: pc.vulnerabilities
          }
        : {
            resistances: sb?.damageResistances,
            immunities: sb?.damageImmunities,
            vulnerabilities: sb?.damageVulnerabilities
          };
    const sourceKind = classifyDamageSourceKind(
      resolvedActionId({
        seededActionId: resolveSeedActionId,
        seededActionLabel: resolveSeedActionLabel,
        label: resolveActionLabel
      })
    );
    return {
      damageType,
      context: sourceKind ? { damageSourceKind: sourceKind } : {},
      stats: damageResolutionStatsFrom(defences)
    };
  }

  /** Advisory preview of the narrowing the single-target resolution will
   *  apply. Multi-save resolutions can narrow differently per target, so
   *  the preview stays out of that path — each row's own log entry records
   *  what happened to it. */
  //
  // `resolveDamageType` is named in the block body (not just inside the
  // helper) so Svelte re-runs this when the DM changes the type — a
  // dependency only reachable through a function call isn't tracked.
  $: resolveDamagePreview = ((damageType: string | null): string | null => {
    if (resolveMultiTargetIds.length > 0) return null;
    if (typeof resolveDamage !== 'number' || resolveDamage <= 0) return null;
    const target = resolveTargetId
      ? liveParticipants.find((p) => p.id === resolveTargetId)
      : null;
    if (!target) return null;
    const resolution = resolutionFor(resolveTargetId, damageType);
    if (!resolution) return null;
    const outcome = downgradeCritForTarget(resolveHit, pcCritImmune(resolveTargetId));
    const n = narrowIncomingDamage(
      effectiveDamage(outcome, resolveDamage),
      resolution.damageType,
      resolution.context ?? {},
      resolution.stats
    );
    if (!n.label) return null;
    // PC HP lives on the character document, so the DM's resolve never
    // subtracts it — say so rather than implying the number was applied.
    return target.kind === 'pc' ? `${target.name}: ${n.label} — apply on their sheet` : n.label;
  })(resolveDamageType);

  async function submitDmResolve() {
    if (!conn || !resolveForParticipantId) return;
    const round = liveState?.round ?? data.encounter.round;
    // Crit-immune targets take a normal hit instead: log reads 'hit',
    // attack.crit reactions don't fire. The form shows the downgrade note
    // while 'crit' is selected against such a target.
    const singleOutcome = downgradeCritForTarget(resolveHit, pcCritImmune(resolveTargetId));
    resolveSubmitting = true;
    // One entry per target the action landed on, carrying the outcome that
    // actually applied there. Everything downstream (concentration checks,
    // reaction triggers) reads this instead of the form's dropdown.
    const resolutions: TargetResolution[] = [];
    try {
      if (resolveMultiTargetIds.length > 0 && resolveSaveDC != null) {
        // Multi-target save: per-target pass/fail from save roll vs DC.
        for (const tid of resolveMultiTargetIds) {
          const t = liveParticipants.find((p) => p.id === tid);
          if (!t) continue;
          const saveRoll = resolveTargetSaveRolls[tid];
          const perTargetOutcome: HitOutcome =
            typeof saveRoll === 'number'
              ? saveRoll >= resolveSaveDC
                ? 'saved'
                : 'failed-save'
              : resolveHit || 'failed-save';
          const { ok, hpBefore, hpAfter } = await dmApplyToTarget(
            tid,
            perTargetOutcome,
            resolveDamage,
            saveRoll ?? null,
            round
          );
          if (!ok) {
            resolveError = `log entry failed for ${t.name}`;
            return;
          }
          resolutions.push({
            participantId: tid,
            participantName: t.name,
            outcome: perTargetOutcome,
            damage: resolveDamage,
            concentrating: isConcentrating(tid),
            hpBefore,
            hpAfter
          });
        }
      } else if (resolveStrikes.length > 0) {
        // Multiattack: one log row per strike, in order, each with its own
        // target / outcome / damage type. Sequential rather than parallel so
        // temp HP drains and HP floors in the order the attacks happened —
        // and so a mid-multiattack failure stops rather than half-applying.
        for (const [i, s] of resolveStrikes.entries()) {
          if (!s.hit) continue; // blank outcome = the DM skipped this attack
          const tid = s.targetId ?? resolveTargetId;
          const outcome = downgradeCritForTarget(s.hit, pcCritImmune(tid));
          const { ok, hpBefore, hpAfter } = await dmApplyToTarget(
            tid,
            outcome,
            s.damage,
            s.attack,
            round,
            { actionLabel: s.label, damageType: s.damageType, rollDetail: null }
          );
          if (!ok) {
            resolveError = `log entry failed for attack ${i + 1} (${s.label})`;
            return;
          }
          if (!tid) continue;
          resolutions.push({
            participantId: tid,
            participantName: liveParticipants.find((p) => p.id === tid)?.name ?? 'Target',
            outcome,
            damage: s.damage,
            concentrating: isConcentrating(tid),
            hpBefore,
            hpAfter
          });
        }
      } else {
        const { ok, hpBefore, hpAfter } = await dmApplyToTarget(
          resolveTargetId,
          singleOutcome,
          resolveDamage,
          resolveAttack,
          round
        );
        if (!ok) {
          resolveError = 'log entry failed';
          return;
        }
        if (resolveTargetId) {
          resolutions.push({
            participantId: resolveTargetId,
            participantName:
              liveParticipants.find((p) => p.id === resolveTargetId)?.name ?? 'Target',
            outcome: singleOutcome,
            damage: resolveDamage,
            concentrating: isConcentrating(resolveTargetId),
            hpBefore,
            hpAfter
          });
        }
      }
      // Concentrating targets that took damage owe a CON save. Multi-target
      // saves can raise several at once, so they queue and the DM answers
      // them one at a time.
      const checks = concentrationChecksForResolution(resolutions);
      if (checks.length > 0) concSavePrompts = [...concSavePrompts, ...checks];
      // Build the set of events that fired from this resolution, from each
      // target's own outcome. A targetless resolution has no per-target
      // result, so it still keys off the form's outcome.
      // `attack.reduce-to-zero` rides along on the same per-target results:
      // their HP comes from the mutation itself, not the poll snapshot.
      const firedEvents = firedEventsForResolution(
        resolutions.length > 0 ? resolutions : [{ outcome: singleOutcome }]
      );
      const reactionUsedByParticipantId: Record<string, boolean> = {};
      for (const q of liveParticipants) {
        if (economyFor(q.id).reactionUsed) reactionUsedByParticipantId[q.id] = true;
      }
      const newPrompts = reactionPromptsForResolution({
        firedEvents,
        participants: liveParticipants,
        triggersByParticipantId: data.participantPcTriggers ?? {},
        reactionUsedByParticipantId
      });
      if (newPrompts.length > 0) reactionPrompts = [...reactionPrompts, ...newPrompts];
      // Apply any planned board move, then clear the plan if there was one.
      applyPlannedMoveOnResolve(resolveForParticipantId);
      if (livePlans[resolveForParticipantId]) {
        conn.clearPlan(resolveForParticipantId).catch(() => {});
      }
      closeResolve();
      await invalidateAll();
    } finally {
      resolveSubmitting = false;
    }
  }

  /** Drop concentration for the head-of-queue CON save callout. Either
   *  answer (drop or dismiss) shifts the queue so the next check surfaces. */
  function dropConcentration(participantId: string) {
    const p = liveParticipants.find((q) => q.id === participantId);
    if (p && conn && connStatus === 'open') {
      conn.setConcentration(participantId, null).catch(() => {});
    }
    concSavePrompts = concSavePrompts.slice(1);
  }

  // ---- DM amend / delete ----
  // Amendments PATCH the original log entry in place (no new "amendment"
  // row appended). HP changes from the original are reverted before the new
  // outcome is applied, so the encounter HP stays consistent with whatever
  // the corrected entry says.
  let amendingLogId: string | null = null;

  function openAmend(entry: {
    id: string;
    participantId: string | null;
    actionId: string;
    actionLabel: string;
    targetParticipantId: string | null;
    attackRoll: number | null;
    damageRoll: number | null;
    hit: string | null;
    notes: string | null;
  }) {
    amendingLogId = entry.id;
    resolveForParticipantId = entry.participantId;
    resolveActionLabel = entry.actionLabel;
    resolveSeedActionId = entry.actionId;
    resolveSeedActionLabel = entry.actionLabel;
    resolveTargetId = entry.targetParticipantId;
    resolveAttack = entry.attackRoll;
    resolveDamage = entry.damageRoll;
    resolveHit = (entry.hit ?? '') as typeof resolveHit;
    resolveNotes = entry.notes ?? '';
    resolveError = null;
    // Same reset as openResolve/closeResolve: an amendment corrects one
    // existing row, so it must not inherit the multi-target save draft a
    // previous resolution left behind.
    resolveSaveDC = null;
    resolveMultiTargetIds = [];
    resolveTargetSaveRolls = {};
    resolveRollDetail = null;
  }

  // ---- difficulty rating (DM only) ---------------------------------------
  // Replaces the old client-side `sum(statblock.xp)` gauge, which had no
  // encounter multiplier and no party thresholds. The real math is server
  // side at GET /api/encounters/[id]/difficulty.
  //
  // DM only, and gated *before* the request rather than by swallowing the
  // error: the endpoint 403s players by design (it sees the full roster,
  // hidden monsters included), so a player fetching it would be a guaranteed
  // failed request — noisy in the log and, without `silent`, a toast in their
  // face for something they never asked for.
  let difficulty: DifficultyReadout | null = null;
  let difficultyLoading = false;
  /** Roster signature the current reading was computed from. */
  let difficultySig: string | null = null;

  async function loadDifficulty() {
    difficultyLoading = true;
    try {
      // silent: an advisory readout must never toast. The panel degrades to
      // "Difficulty unavailable." on its own.
      difficulty = await api.get<DifficultyReadout>(
        `/api/encounters/${data.encounter.id}/difficulty`,
        { silent: true }
      );
    } catch {
      difficulty = null;
    } finally {
      difficultyLoading = false;
    }
  }

  /** Refetch when the roster changes. `liveParticipants` is the same list the
   *  poll reconciliation feeds (for the DM: SSR rows, re-run by invalidateAll
   *  on every local mutation and by the poll-driven refresh above), so this
   *  rides that instead of putting a second endpoint on a timer. The slug is
   *  in the signature too — swapping a monster's statblock changes its CR —
   *  and so is each PC's total level, since the party thresholds move when
   *  someone levels mid-session. `participantPcStats` is SSR data, but the
   *  DM page re-runs invalidateAll off the channel on each successful poll,
   *  so a level-up lands within one interval. */
  $: if (browser && data.role === 'dm') {
    const sig = liveParticipants
      .map(
        (p) =>
          `${p.id}:${p.kind}:${p.statblockSlug ?? ''}:${data.participantPcStats?.[p.id]?.totalLevel ?? ''}`
      )
      .sort()
      .join(',');
    if (sig !== difficultySig) {
      difficultySig = sig;
      void loadDifficulty();
    }
  }

  /** "Run it again": clone the roster into a fresh staging encounter and go
   *  there. Non-destructive, so no confirm — see EncounterHeader. */
  async function cloneEncounter() {
    if (data.role !== 'dm') return;
    busy = true;
    try {
      const created = await api.post<{ id: string }>(
        `/api/encounters/${data.encounter.id}/clone`
      );
      await goto(encounterHref(created.id));
    } catch {
      // api() already toasted
    } finally {
      busy = false;
    }
  }

  async function removeLogEntry(id: string) {
    if (data.role !== 'dm') return;
    const ok = await confirmDialog({
      title: 'Remove this log entry?',
      message: 'HP changes are not reverted.',
      confirmLabel: 'Remove',
      danger: true
    });
    if (!ok) return;
    busy = true;
    try {
      await api.del(`/api/encounters/${data.encounter.id}/log/${id}`);
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      busy = false;
    }
  }

  async function submitAmend() {
    if (!conn || !amendingLogId || !resolveForParticipantId) return;
    const round = liveState?.round ?? data.encounter.round;

    // Revert the prior entry's HP change before applying the new outcome,
    // so amendments don't stack on top of unrelated damage that landed in
    // between.
    const prior = data.actionLog.find((e) => e.id === amendingLogId);
    if (prior) {
      const priorTarget = (liveParticipants.find((p) => p.id === prior.targetParticipantId) ?? null) as ResolveTarget | null;
      revertPriorHpChange(conn, prior, priorTarget);
    }

    const target = (resolveTargetId
      ? liveParticipants.find((p) => p.id === resolveTargetId) ?? null
      : null) as ResolveTarget | null;
    // Re-read live HP *after* the revert so the new damage starts from the
    // corrected baseline.
    const liveSeed = target ? liveState?.participantHp[target.id] ?? null : null;

    resolveSubmitting = true;
    try {
      const result = await applyHpAndLog({
        conn,
        encounterId: data.encounter.id,
        actingParticipantId: resolveForParticipantId,
        target,
        outcome: resolveHit,
        damage: resolveDamage,
        attack: resolveAttack,
        round,
        actionId: resolveSeedActionId,
        actionLabel: resolveActionLabel,
        rollDetail: resolveRollDetail,
        notes: resolveNotes,
        liveSeed,
        amendsLogId: amendingLogId,
        resolution: resolutionFor(resolveTargetId, resolveDamageType)
      });
      if (!result.ok) {
        resolveError = `amend: ${result.status} ${result.errorText ?? ''}`;
        return;
      }
      amendingLogId = null;
      closeResolve();
      await invalidateAll();
    } finally {
      resolveSubmitting = false;
    }
  }

  async function patchParticipantHp(participantId: string, currentHp: number, tempHp: number) {
    try {
      await api.patch(`/api/participants/${participantId}`, { currentHp, tempHp });
    } catch {
      // api() already toasted; next invalidate/poll re-syncs
    }
  }

  // DM reveal toggles. Flips one flag at a time on the server and re-runs
  // the page load so the redacted player projection is consistent.
  async function patchReveal(participantId: string, patch: Record<string, boolean>) {
    busy = true;
    try {
      await api.patch(`/api/participants/${participantId}/reveals`, patch);
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      busy = false;
    }
  }
  async function revealAll(participantId: string) {
    await patchReveal(participantId, { identity: true, vitals: true, combat: true, hidden: false });
  }
  async function hideAll(participantId: string) {
    await patchReveal(participantId, { identity: false, vitals: false, combat: false, hidden: false });
  }

  /** Encounter-wide reveal flip. One bulk request rather than a loop over
   *  the per-participant route: on a 15-monster encounter that's 15
   *  round-trips, and a failure partway through leaves half the ambush
   *  revealed. Same merge semantics; PCs are skipped server-side. */
  async function patchAllReveals(patch: Record<string, boolean>) {
    if (data.role !== 'dm') return;
    busy = true;
    try {
      await api.patch(`/api/encounters/${data.encounter.id}/reveals`, patch);
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      busy = false;
    }
  }

  async function hideEverything() {
    const ok = await confirmDialog({
      title: 'Hide everything from players?',
      message: 'Every non-PC participant loses identity, vitals, and stat-block visibility.',
      confirmLabel: 'Hide everything',
      danger: true
    });
    if (!ok) return;
    await patchAllReveals({ identity: false, vitals: false, combat: false });
  }

  /** Apply a delta to a PC's HP by round-tripping the character document
   *  via REST. Mirrors the conditions/concentration paths so the player's
   *  open sheet picks up the change on next reload / reconcile. Returns the
   *  new current HP for caller-side state mirroring. */
  async function patchPcHp(
    characterId: string,
    nextCurrent: number,
    nextTemp: number
  ): Promise<boolean> {
    try {
      const char = await api.get<{ document: Record<string, unknown> | null }>(
        `/api/characters/${characterId}`
      );
      const doc = { ...(char.document ?? {}), currentHp: nextCurrent, tempHp: nextTemp };
      await api.patch(`/api/characters/${characterId}`, { document: doc });
      return true;
    } catch {
      // api() already toasted
      return false;
    }
  }

  async function dmDamage(p: { id: string; kind: string; characterId: string | null; currentHp: number | null; tempHp: number; conditions: string[] }) {
    const n = Math.max(0, Math.floor(hpInputs[p.id] ?? 0));
    if (n === 0) return;
    const seed = seedFor(p);
    const next = applyDamageDelta(seed, n);
    if (p.kind === 'pc' && p.characterId) {
      const ok = await patchPcHp(p.characterId, next.currentHp ?? 0, next.tempHp);
      if (ok) await invalidateAll();
    } else if (conn && connStatus === 'open') {
      conn.applyDamage(p.id, n, seed);
    } else {
      await patchParticipantHp(p.id, next.currentHp ?? 0, next.tempHp);
      await invalidateAll();
    }
    hpInputs[p.id] = 0;
    hpInputs = hpInputs;
  }

  async function dmHeal(p: {
    id: string;
    kind: string;
    characterId: string | null;
    currentHp: number | null;
    maxHp: number | null;
    tempHp: number;
    conditions: string[];
  }) {
    const n = Math.max(0, Math.floor(hpInputs[p.id] ?? 0));
    if (n === 0) return;
    const seed = seedFor(p);
    const next = applyHealDelta(seed, n, p.maxHp);
    if (p.kind === 'pc' && p.characterId) {
      const ok = await patchPcHp(p.characterId, next.currentHp ?? 0, next.tempHp);
      if (ok) await invalidateAll();
    } else if (conn && connStatus === 'open') {
      conn.applyHeal(p.id, n, p.maxHp, seed);
    } else {
      await patchParticipantHp(p.id, next.currentHp ?? 0, next.tempHp);
      await invalidateAll();
    }
    hpInputs[p.id] = 0;
    hpInputs = hpInputs;
  }

  let showAddParticipantModal = false;
  let addParticipantModal: AddParticipantModal | null = null;
  // ---- encounter rename ----
  let renamingEncounter = false;
  let encounterName = data.encounter.name;

  async function submitRename(draft: string) {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === encounterName) { renamingEncounter = false; return; }
    busy = true;
    try {
      await api.patch(`/api/encounters/${data.encounter.id}`, { name: trimmed });
      encounterName = trimmed;
    } catch {
      // api() already toasted; keep the old name
    } finally {
      busy = false;
      renamingEncounter = false;
    }
  }

  async function addParticipant(draft: {
    kind: 'pc' | 'npc';
    name: string;
    characterId: string;
    statblockSlug: string;
    defaultMaxHp: number | null;
    quantity: number;
  }) {
    const { kind, name, characterId, statblockSlug, defaultMaxHp } = draft;
    if (kind === 'pc' && !characterId) return;
    const qty = kind === 'pc' ? 1 : Math.max(1, Math.min(20, Math.floor(draft.quantity || 1)));
    const baseName =
      kind === 'pc'
        ? (data.campaignCharacters.find((c) => c.id === characterId)?.name ?? name)
        : name;
    busy = true;
    try {
      for (let i = 0; i < qty; i++) {
        const body: Record<string, unknown> = {
          name: qty > 1 ? `${baseName} #${i + 1}` : baseName,
          kind,
          maxHp: defaultMaxHp ?? undefined,
          currentHp: defaultMaxHp ?? undefined
        };
        if (kind === 'pc') body.characterId = characterId;
        if (kind === 'npc' && statblockSlug) body.statblockSlug = statblockSlug;
        try {
          await api.post(`/api/encounters/${data.encounter.id}/participants`, body);
        } catch {
          // api() already toasted; stop adding further copies
          break;
        }
      }
      addParticipantModal?.resetDraft();
      showAddParticipantModal = false;
      await invalidateAll();
    } finally {
      busy = false;
    }
  }

  async function updateInitiative(id: string, value: number | null) {
    busy = true;
    try {
      // The initiative sub-route accepts the DM and a PC's own player; the
      // general participant PATCH is DM-only.
      await api.post(`/api/encounters/${data.encounter.id}/participants/${id}/initiative`, {
        initiative: value
      });
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      busy = false;
    }
  }

  /** Auto-roll initiative for every non-PC participant that doesn't already
   *  have one. PCs are left to roll themselves on their character sheet
   *  (where `initiativeAdvantage` is available — this payload carries no
   *  derived PC stats). Formula: d20 + (dex - 10) >> 1 (Math.floor mod). */
  async function rollInitiativeAll() {
    if (data.role !== 'dm') return;
    busy = true;
    try {
      for (const p of liveParticipants) {
        if (p.kind === 'pc') continue;
        if (p.initiative != null) continue;
        const dexMod = Math.floor(((p.dexScore ?? 10) - 10) / 2);
        // Through the evaluator so there's one roll implementation in the app.
        const roll = rollD20(dexMod).total;
        try {
          await api.patch(`/api/participants/${p.id}`, { initiative: roll });
        } catch {
          // api() already toasted; keep rolling the rest
        }
      }
      await invalidateAll();
    } finally {
      busy = false;
    }
  }

  // ---- manual initiative reorder (DM only) --------------------------------
  //
  // Drag a row (or use its ▲/▼ buttons — the keyboard-reachable path) to
  // place it anywhere in the order. The drop writes the dragged row's
  // initiative *and* a dense sortOrder over the whole list, in one bulk
  // request; see $lib/encounter/reorder for why both, and for what a later
  // re-roll does (nothing: it only fills blank initiatives).
  let dragFromIndex: number | null = null;
  let dragOverIndex: number | null = null;

  async function commitReorder(fromIndex: number, toIndex: number) {
    if (data.role !== 'dm') return;
    const patches = reorderInitiative(
      liveParticipants.map((p) => ({
        id: p.id,
        initiative: p.initiative,
        sortOrder: p.sortOrder
      })),
      fromIndex,
      toIndex
    );
    if (patches.length === 0) return;
    // Optimistic: re-sort locally so the row lands where it was dropped
    // instead of snapping back for one round-trip.
    data.participants = [
      ...applyReorderPatches(
        data.participants.map((p) => ({ ...p })),
        patches
      )
    ].sort(initiativeCompare);
    busy = true;
    try {
      await api.patch(`/api/encounters/${data.encounter.id}/participants`, { order: patches });
      await invalidateAll();
    } catch {
      // api() already toasted; reload page data to undo the optimistic sort
      await invalidateAll();
    } finally {
      busy = false;
    }
  }

  function moveParticipant(index: number, delta: -1 | 1) {
    void commitReorder(index, index + delta);
  }

  function endDrag() {
    dragFromIndex = null;
    dragOverIndex = null;
  }

  async function removeParticipant(id: string) {
    if (!(await confirmDialog({ title: 'Remove this participant?', confirmLabel: 'Remove', danger: true })))
      return;
    busy = true;
    try {
      await api.del(`/api/participants/${id}`);
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      busy = false;
    }
  }

  /** Flip the encounter through its staging → live → ended state machine. */
  async function setEncounterStatus(status: 'staging' | 'live' | 'ended') {
    if (data.role !== 'dm') return;
    if (status === 'ended') {
      const ok = await confirmDialog({
        title: 'End this encounter?',
        message: 'It becomes read-only history.',
        confirmLabel: 'End encounter',
        danger: true
      });
      if (!ok) return;
    }
    busy = true;
    try {
      // Through the channel when connected: optimistic + stale-poll-guarded,
      // so the header flips instantly and a racing poll can't revert it.
      if (conn) await conn.setTurn({ status });
      else await api.patch(`/api/encounters/${data.encounter.id}`, { status });
      await invalidateAll();
    } catch {
      // api()/channel already toasted
    } finally {
      busy = false;
    }
  }

  // ---- conditions + round-scoped durations --------------------------------
  //
  // The flat `conditions` list stays the source of truth for "is this on";
  // the timer list is a parallel overlay keyed by condition slug. Every
  // write keeps the two consistent: switching a condition off drops its
  // timer, and the poll prunes orphans server-side as a backstop.
  // See $lib/encounter/condition-timers.

  /** Rounds the *next* condition the DM switches on should last, keyed by
   *  participant. 0 / absent = no timer.
   *
   *  Scoped per participant rather than per page on purpose. Page-scoped, it
   *  read as a mode ("like a brush size") but crossed creature boundaries:
   *  arm "3 rd" for the goblin, select the orc, click a condition, and the
   *  orc silently picks up a duration nobody chose — wrong data on the wrong
   *  creature, and the DM has no reason to look. Per participant the worst
   *  case is the opposite: the DM re-selects a creature, finds the picker
   *  back at "no timer" and applies a condition with no duration. That's a
   *  *missing* timer, which is visible on the chip (no "Nr" badge) and fixed
   *  in one click with the ⏱ button. Absent beats wrong. The picker is also
   *  highlighted while armed, so an armed count isn't invisible either. */
  let pendingConditionDuration: Record<string, number> = {};

  type ParticipantLite = {
    id: string;
    kind: string;
    characterId: string | null;
    currentHp: number | null;
    tempHp: number;
    conditions: string[];
  };

  function timersFor(p: { id: string; kind: string }): ConditionTimer[] {
    return timersForParticipant(
      p,
      data.participantPcConditionTimers,
      liveHpMap[p.id]?.conditionTimers
    );
  }

  /** Persist a participant's timer overlay. PCs write the character
   *  document; everyone else merges into plan_json. */
  async function writeTimers(p: ParticipantLite, next: ConditionTimer[]) {
    if (p.kind === 'pc') {
      if (!p.characterId) return;
      const prev = data.participantPcConditionTimers?.[p.id] ?? [];
      data.participantPcConditionTimers = {
        ...(data.participantPcConditionTimers ?? {}),
        [p.id]: next
      };
      try {
        await conn?.setConditionTimers(p.id, p.characterId, next);
      } catch {
        data.participantPcConditionTimers = {
          ...(data.participantPcConditionTimers ?? {}),
          [p.id]: prev
        };
      }
      return;
    }
    conn?.setConditionTimers(p.id, null, next).catch(() => {});
  }

  async function toggleCondition(p: ParticipantLite, cond: string) {
    // No template-reactivity concern here — this is called from an event
    // handler, so reading data.participantPcConditions imperatively is fine.
    const current = conditionsForParticipant(
      p,
      data.participantPcConditions,
      liveHpMap[p.id]?.conditions
    );
    const next = toggleArrayValue(current, cond);
    const turningOn = next.includes(cond);
    // Switching on with a duration selected starts its timer; switching off
    // drops it so no orphan can raise an expiry prompt later.
    const timers = turningOn
      ? setTimer(timersFor(p), cond, liveRound, pendingConditionDuration[p.id] ?? 0)
      : clearTimer(timersFor(p), cond);
    if (p.kind === 'pc') {
      if (!p.characterId) return;
      await patchPcWithMirror({
        characterId: p.characterId,
        field: 'conditions',
        next,
        prev: current,
        setLocal: (v) => {
          data.participantPcConditions = { ...(data.participantPcConditions ?? {}), [p.id]: v };
        }
      });
      await writeTimers(p, timers);
      return;
    }
    if (conn && connStatus === 'open') {
      conn.setConditions(p.id, next).catch(() => {});
      await writeTimers(p, timers);
    } else {
      try {
        await api.patch(`/api/participants/${p.id}`, { conditions: next });
        await invalidateAll();
      } catch {
        // api() already toasted
      }
    }
  }

  /** Set (or clear, at 0) the duration of an already-applied condition. */
  function setConditionDuration(p: ParticipantLite, cond: string, rounds: number) {
    void writeTimers(p, setTimer(timersFor(p), cond, liveRound, rounds));
  }

  // ---- condition-expiry prompt queue --------------------------------------
  //
  // Raised at the start of the affected participant's turn, one at a time,
  // in the same slot and with the same "+N more" affordance as the reaction
  // and concentration queues. NOTHING is removed until the DM answers — see
  // the module comment in $lib/encounter/condition-timers for why silent
  // expiry would be worse than today's forever-conditions.
  let conditionExpiryPrompts: ConditionExpiryPrompt[] = [];
  /** Prompt keys already raised, so a re-render (or the 2s poll re-confirming
   *  the same turn) can't queue the same lapse twice. */
  let raisedExpiryKeys = new Set<string>();

  $: if (browser && data.role === 'dm' && liveStatus === 'live') {
    const due = expiryPromptsForTurn({
      round: liveRound,
      activeParticipantId: liveActive,
      participants: liveParticipants,
      conditionsFor: (id) => {
        const q = liveParticipants.find((r) => r.id === id);
        return q ? conditionsForParticipant(q, data.participantPcConditions, liveHpMap[id]?.conditions) : [];
      },
      timersFor: (id) => {
        const q = liveParticipants.find((r) => r.id === id);
        return q ? timersFor(q) : [];
      }
    }).filter((prompt) => !raisedExpiryKeys.has(promptKey(prompt)));
    if (due.length > 0) {
      for (const prompt of due) raisedExpiryKeys.add(promptKey(prompt));
      raisedExpiryKeys = raisedExpiryKeys;
      conditionExpiryPrompts = [...conditionExpiryPrompts, ...due];
    }
  }

  /** Answer the head of the expiry queue. `remove` drops the condition (and
   *  its timer); `extend` pushes the timer out; `keep` clears the timer and
   *  leaves the condition on indefinitely. All three shift the queue. */
  function answerExpiry(prompt: ConditionExpiryPrompt, choice: 'remove' | 'keep', extendBy = 0) {
    const p = liveParticipants.find((q) => q.id === prompt.participantId);
    conditionExpiryPrompts = conditionExpiryPrompts.slice(1);
    if (!p) return;
    if (choice === 'remove') {
      void toggleCondition(p, prompt.condition);
      return;
    }
    void writeTimers(
      p,
      extendBy > 0
        ? setTimer(timersFor(p), prompt.condition, liveRound, extendBy)
        : clearTimer(timersFor(p), prompt.condition)
    );
  }

  async function startConcentrating(
    p: { id: string; kind: string; characterId: string | null; currentHp: number | null; tempHp: number; conditions: string[] },
    label: string
  ) {
    const clean = label.trim();
    if (!clean) return;
    const round = liveState?.round;
    const next = { label: clean, ...(round != null ? { sinceRound: round } : {}) };
    if (p.kind === 'pc') {
      if (!p.characterId) return;
      const prev = data.participantPcConcentrating?.[p.id] ?? null;
      await patchPcWithMirror({
        characterId: p.characterId,
        field: 'concentrating',
        next,
        prev,
        setLocal: (v) => {
          data.participantPcConcentrating = { ...(data.participantPcConcentrating ?? {}), [p.id]: v };
        }
      });
      return;
    }
    if (conn && connStatus === 'open') {
      conn.setConcentration(p.id, next).catch(() => {});
    }
  }

  async function clearConcentrating(
    p: { id: string; kind: string; characterId: string | null; currentHp: number | null; tempHp: number; conditions: string[] }
  ) {
    if (p.kind === 'pc') {
      if (!p.characterId) return;
      const prev = data.participantPcConcentrating?.[p.id] ?? null;
      await patchPcWithMirror<{ label: string; sinceRound?: number } | null>({
        characterId: p.characterId,
        field: 'concentrating',
        next: null,
        prev,
        setLocal: (v) => {
          data.participantPcConcentrating = { ...(data.participantPcConcentrating ?? {}), [p.id]: v };
        }
      });
      return;
    }
    if (conn && connStatus === 'open') {
      conn.setConcentration(p.id, null).catch(() => {});
    }
  }

  // Concentration save callouts raised by the last resolve. A multi-target
  // save can damage several concentrating PCs at once, so this is a queue
  // rendered one at a time (same slot as the reaction queue below) and each
  // answer shifts the head.
  let concSavePrompts: ConcentrationCheck[] = [];

  // Reaction queue: one entry per PC trigger that fires from the resolved action.
  // Shown one at a time (same position as concSavePrompt) so DM can confirm or skip.
  let reactionPrompts: Array<{
    participantId: string;
    participantName: string;
    triggerId: string;
    triggerName: string;
    grants?: { type: string; [k: string]: unknown };
  }> = [];

  /** Which participant is selected (detail panel shown below). Auto-advances
   *  with the active turn; DM/players can also click any row to inspect. */
  let selectedId: string | null = null;
  /** The active id this block last followed. Keyed on that rather than on
   *  `selectedId !== liveActive`, which re-ran on every selection change and
   *  snapped straight back — so inspecting anyone but the active creature
   *  was impossible, and the documented "tap the active row to close the
   *  panel" toggle re-opened itself immediately. */
  let followedActiveId: string | null = null;
  $: if (liveActive && liveActive !== followedActiveId) {
    followedActiveId = liveActive;
    selectedId = liveActive;
    ensureEconomy(liveActive);
  }

  /** Initiative cell edit mode. */
  let initiativeEditFor: string | null = null;

  /** The add-monster picker's preview: page data carries the catalog as
   *  summaries, so the full row comes from the DM-scoped monster route. */
  async function loadMonsterData(m: {
    slug: string;
    authorUserId?: string | null;
  }): Promise<Record<string, unknown>> {
    if (!campaignCode) throw new Error('no campaign code');
    const q = m.authorUserId ? `?author=${encodeURIComponent(m.authorUserId)}` : '';
    const row = await api.get<{ data: Record<string, unknown> }>(
      `/api/campaigns/${campaignCode}/monsters/${encodeURIComponent(m.slug)}${q}`,
      { silent: true }
    );
    return row.data;
  }

  /** Save the rename + statblock swap. If the slug changed, also reset HP to
   *  the new monster's max so the row reflects the swap. Drafts come from
   *  MonsterEditForm, which seeds them from the selected participant. */
  async function saveMonsterEdit(
    p: { id: string; name: string; statblockSlug: string | null; maxHp: number | null },
    draft: { name: string; slug: string }
  ) {
    const nextName = draft.name.trim();
    const nextSlug = draft.slug.trim();
    if (!nextName) return;
    const slugChanged = nextSlug !== (p.statblockSlug ?? '');
    const body: Record<string, unknown> = { name: nextName };
    if (slugChanged) {
      body.statblockSlug = nextSlug || null;
      const newMon = data.monsterOptions.find((m) => m.slug === nextSlug);
      if (newMon?.maxHp != null) {
        body.maxHp = newMon.maxHp;
        body.currentHp = newMon.maxHp;
      }
    }
    busy = true;
    try {
      await api.patch(`/api/participants/${p.id}`, body);
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      busy = false;
    }
  }

  // ---- Action economy foldout ----
  //
  // Two layers. The *scratch* layer (free-actions text, cast-at-slot pick)
  // is display-only and stays client-side; its presence in `econOpen` also
  // gates whether the foldout renders at all. The *spent* layer (action /
  // bonus / reaction / movement, plus the legendary counter below) is
  // server state — see $lib/realtime/economy — so it survives a reload and
  // a second DM tab agrees.
  interface EconomyScratch {
    freeActions: string;
    slotLevel: number;
  }
  let econOpen: Record<string, EconomyScratch> = {};

  function ensureEconomy(id: string): EconomyScratch {
    if (!econOpen[id]) {
      econOpen[id] = { freeActions: '', slotLevel: 1 };
      econOpen = econOpen;
    }
    return econOpen[id];
  }

  /** Server-projected spent state, poll-fresh. Falls back to the SSR seed
   *  for PCs before the first poll lands, then to all-clear.
   *
   *  `economyByParticipant` is the template-facing form: Svelte only tracks
   *  *variables* named in a markup expression, so a bare `economyFor(id)`
   *  call would never re-render when the poll moved. Handlers use
   *  `economyFor` directly — they run after the fact and read live values. */
  $: liveEconomy = liveState?.participantEconomy ?? {};
  function economyFor(participantId: string): CombatEconomy {
    const live = liveEconomy[participantId];
    if (live) return live;
    const ssr = data.participantPcEconomy?.[participantId];
    if (ssr) return { ...ssr, legendaryUsed: 0 };
    return { ...EMPTY_ECONOMY };
  }
  $: economyByParticipant = ((
    rows: typeof liveParticipants,
    live: typeof liveEconomy,
    ssr: EncounterPageData['participantPcEconomy'] | undefined
  ) => {
    const out: Record<string, CombatEconomy> = {};
    for (const q of rows) {
      const l = live[q.id];
      const seed = ssr?.[q.id];
      out[q.id] = l ?? (seed ? { ...seed, legendaryUsed: 0 } : { ...EMPTY_ECONOMY });
    }
    return out;
  })(liveParticipants, liveEconomy, data.participantPcEconomy);

  /** Persist a participant's spent state. PCs write the character document
   *  (the fields the sheet already owns); everyone else writes
   *  plan_json.combat. Fire-and-forget: the channel rolls back and toasts. */
  function writeEconomy(
    p: { id: string; kind: string; characterId: string | null },
    next: CombatEconomy
  ) {
    if (!conn) return;
    conn.setEconomy(p.id, p.kind === 'pc' ? p.characterId : null, next).catch(() => {});
  }

  function mutateEconomy(
    p: { id: string; kind: string; characterId: string | null },
    fn: (e: CombatEconomy) => CombatEconomy
  ) {
    writeEconomy(p, fn(economyFor(p.id)));
  }

  /** Turn-rise reset: every slot replenishes. Gated to the DM so two open
   *  tabs don't both race a write, and skipped when nothing is spent. */
  function resetEconomy(p: { id: string; kind: string; characterId: string | null }) {
    if (data.role !== 'dm') return;
    const cur = economyFor(p.id);
    if (economyIsClear(cur)) return;
    writeEconomy(p, resetTurnEconomy(cur));
  }

  function isSpellAction(participantId: string): boolean {
    const spells = data.participantSpells?.[participantId] ?? [];
    const action = livePlans[participantId]?.actionId ?? '';
    return action !== '' && spells.some(s => s.name === action);
  }

  /** DM picks an action/bonus/targets for any participant (PC or non-PC).
   *  Persists as a TurnPlan so it survives refresh and broadcasts to every
   *  connected viewer (including the PC's own character sheet). Changing the
   *  action clears its targets so a leftover pick doesn't bleed into the
   *  next action. */
  function persistPlan(
    p: { id: string; kind: string; statblock: { actions?: Array<{ name: string; attackBonus?: number }> } | null },
    next: {
      actionId?: string;
      bonusActionId?: string;
      targetParticipantIds?: string[];
      bonusTargetParticipantIds?: string[];
    }
  ) {
    if (!conn) return;
    const cur = livePlans[p.id];
    const actionId = next.actionId !== undefined ? next.actionId : (cur?.actionId ?? '');
    const bonusActionId =
      next.bonusActionId !== undefined ? next.bonusActionId : (cur?.bonusActionId ?? '');
    if (!actionId && !bonusActionId) {
      conn.clearPlan(p.id).catch(() => {});
      return;
    }
    // Look up display labels from the live choice lists so PC plans store
    // the friendly name ("Longsword (action)") instead of the raw id.
    const actionLabel =
      next.actionId !== undefined
        ? (actionChoicesFor(p).find((c) => c.id === actionId)?.name ?? actionId)
        : (cur?.actionLabel ?? actionId);
    const bonusActionLabel =
      next.bonusActionId !== undefined
        ? (bonusChoicesFor(p).find((c) => c.id === bonusActionId)?.name ?? bonusActionId)
        : (cur?.bonusActionLabel ?? bonusActionId);
    const actionChanged = next.actionId !== undefined && next.actionId !== (cur?.actionId ?? '');
    const bonusChanged =
      next.bonusActionId !== undefined && next.bonusActionId !== (cur?.bonusActionId ?? '');
    const targetParticipantIds =
      next.targetParticipantIds !== undefined
        ? next.targetParticipantIds
        : actionChanged
          ? []
          : (cur?.targetParticipantIds ?? []);
    const bonusTargetParticipantIds =
      next.bonusTargetParticipantIds !== undefined
        ? next.bonusTargetParticipantIds
        : bonusChanged
          ? []
          : cur?.bonusTargetParticipantIds;
    conn
      .setPlan(p.id, {
        actionId,
        actionLabel: actionLabel || actionId,
        bonusActionId: bonusActionId || undefined,
        bonusActionLabel: bonusActionId ? (bonusActionLabel || bonusActionId) : undefined,
        targetParticipantIds,
        bonusTargetParticipantIds,
        notes: cur?.notes ?? '',
        // plan_json is overwritten whole server-side, so the planned
        // movement must ride along through action/target picks. (The combat
        // counters / timers / lair live on combat_state_json since 0009 and
        // no longer share this column.)
        ...(cur?.moveTo ? { moveTo: cur.moveTo } : {}),
        ...(cur?.path ? { path: cur.path } : {}),
        updatedAt: Date.now()
      })
      .catch(() => {});
  }

  /** Build the chooser list the ActionEconomyPanel renders for the Action
   *  slot of one participant. For PCs we enumerate the character's derived
   *  actions (so custom/homebrew abilities surface here too, matching the
   *  character sheet); for non-PCs we enumerate statblock actions plus any
   *  prepared spells we know about. */
  type PlanChoice = {
    id: string;
    name: string;
    targetMode?: 'self' | 'single' | 'multi';
    unavailable?: boolean;
    unavailableReason?: string | null;
    resourceNote?: string;
  };

  /** Poll-fresh resource spend per PC participant. The pool *sizes* stay on
   *  SSR page data (they need the full `Derived`), but the spend counter is
   *  a plain integer on the character document, so it rides the 2s poll and
   *  `withLiveResources` recombines the two. Without this, a player
   *  spending Ki on their sheet mid-combat left the planner reading a stale
   *  "2/5 Ki left" until the next invalidateAll. */
  $: liveResources = liveState?.participantResources ?? {};

  /** Turn one derived PC action into a picker row, greyed + explained when
   *  the participant can't actually take it. The resource verdict is
   *  precomputed server-side (`affordable`, from the same
   *  `hasResourceBudget` the character sheet uses) and then refreshed
   *  against the live spend counters; the economy half comes from the live
   *  spent flags. */
  function pcChoice(
    economy: CombatEconomy | undefined,
    raw: NonNullable<EncounterPageData['participantPcActions']>[string][number],
    spent: SpentPools | undefined
  ): PlanChoice {
    const a = withLiveResources(raw, spent);
    const avail = actionAvailability(a, economy);
    return {
      id: a.id,
      name: `${a.name}${a.attackCount != null && a.attackCount > 1 ? ` ×${a.attackCount}` : ''} (${costLabel(a.cost)})`,
      unavailable: avail.unavailable,
      unavailableReason: avail.reason,
      resourceNote: resourceSuffix(a)
    };
  }

  function actionChoicesFor(
    p: { id: string; kind: string; statblock: { actions?: Array<{ name: string; attackBonus?: number }> } | null },
    economy?: CombatEconomy,
    resources?: Record<string, SpentPools>
  ): PlanChoice[] {
    if (p.kind === 'pc') {
      return (data.participantPcActions?.[p.id] ?? [])
        .filter((a) => slotForCost(a.cost) === 'action')
        .map((a) => pcChoice(economy, a, resources?.[p.id]));
    }
    const choices: PlanChoice[] = [];
    for (const a of p.statblock?.actions ?? []) {
      // Attack actions have a single target; everything else (saves, AoEs,
      // utility) gets the multi picker so the DM can mark every affected
      // creature.
      const targetMode: 'single' | 'multi' = a.attackBonus != null ? 'single' : 'multi';
      choices.push({ id: a.name, name: a.name, targetMode });
    }
    for (const s of data.participantSpells?.[p.id] ?? []) {
      // Spells are heterogeneous (single attacks, AoE saves, buffs) and we
      // don't have target metadata at this layer, so default to multi —
      // the picker still works for single-target picks.
      choices.push({
        id: s.name,
        name: `${s.name} (${s.level === 0 ? 'C' : 'L' + s.level})`,
        targetMode: 'multi'
      });
    }
    return choices;
  }

  function bonusChoicesFor(
    p: { id: string; kind: string },
    economy?: CombatEconomy,
    resources?: Record<string, SpentPools>
  ): PlanChoice[] {
    if (p.kind === 'pc') {
      return (data.participantPcActions?.[p.id] ?? [])
        .filter((a) => slotForCost(a.cost) === 'bonus')
        .map((a) => pcChoice(economy, a, resources?.[p.id]));
    }
    return COMMON_BONUS_ACTIONS.map((b) => ({ id: b, name: b, targetMode: 'single' as const }));
  }

  // Track previous active to reset economy on turn change. We deliberately
  // do NOT auto-expand/collapse the action-economy panel on turn change —
  // the toggle flickered when initiative cycled fast. The DM clicks `+ econ`
  // manually for now.
  let prevActive: string | null = null;
  $: {
    const current = liveActive;
    if (current !== prevActive) {
      if (prevActive != null) {
        const leaving = liveParticipants.find((q) => q.id === prevActive);
        if (leaving) {
          resetEconomy(leaving);
          enqueueLegendaryPrompts(leaving);
          // Planned moves apply SERVER-side when the turn advances (the
          // encounter PATCH handler) — one writer, no two-tab double logs.
        }
      }
      prevActive = current;
    }
  }


  const COMMON_BONUS_ACTIONS = ['Offhand attack', 'Dash', 'Disengage', 'Hide', 'Healing Word', 'Hex'];

  /** Tap on a participant row: jump active turn to that participant (no
   *  round bump). Server allows any member to set activeParticipantId; the
   *  reactive `selectedId = liveActive` block keeps the detail panel in
   *  sync. Tapping the already-active row toggles the detail panel. */
  /** Click on a board token: open its detail panel. Deliberately *not* the
   *  row-tap behaviour — a board click is inspection, so it never moves the
   *  active turn out from under the DM. */
  function selectToken(id: string) {
    if (!liveParticipants.some((q) => q.id === id)) return;
    selectedId = selectedId === id ? null : id;
    if (selectedId) ensureEconomy(id);
  }

  function selectParticipant(p: { id: string }, isCurrentlySelected: boolean) {
    if (conn && p.id !== liveActive) {
      ensureEconomy(p.id);
      void conn.setTurn({ activeParticipantId: p.id });
      return;
    }
    selectedId = isCurrentlySelected ? null : p.id;
    if (!isCurrentlySelected) ensureEconomy(p.id);
  }

  async function advanceTurn(direction: 1 | -1) {
    if (data.role !== 'dm') return;
    const ordered = [...liveParticipants];
    if (ordered.length === 0) return;
    const idx = ordered.findIndex((p) => p.id === liveActive);
    let nextIdx = idx + direction;
    let roundDelta = 0;
    if (nextIdx < 0) { nextIdx = ordered.length - 1; roundDelta = -1; }
    if (nextIdx >= ordered.length) { nextIdx = 0; roundDelta = 1; }
    const nextActive = ordered[nextIdx].id;
    const nextRound = roundDelta !== 0 ? Math.max(1, liveRound + roundDelta) : undefined;

    if (conn) {
      await conn.setTurn({ activeParticipantId: nextActive, ...(nextRound !== undefined ? { round: nextRound } : {}) });
      return;
    }

    // Fallback when the channel hasn't initialized (SSR-only mode).
    busy = true;
    try {
      await api.patch(`/api/encounters/${data.encounter.id}`, {
        activeParticipantId: nextActive,
        ...(nextRound !== undefined ? { round: nextRound } : {})
      });
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      busy = false;
    }
  }

  // Encounter notes (DM only, persisted to encounters.notesJson)
  let encounterNotesDraft = data.encounter.notesJson ?? '';
  let notesSaveTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleNotesSave() {
    if (notesSaveTimer) clearTimeout(notesSaveTimer);
    notesSaveTimer = setTimeout(() => {
      // api() toasts on failure; nothing to roll back for a notes autosave
      api
        .patch(`/api/encounters/${data.encounter.id}`, { notesJson: encounterNotesDraft || null })
        .catch(() => {});
    }, 800);
  }

  // ---- "your turn" callout ------------------------------------------------
  //
  // The active row is highlighted for everyone; this is the signal for the
  // one person whose character is up. `myParticipantIds` comes from the
  // loader (participants linked to a character the viewer owns), so a
  // player watching someone else's turn never sees it.
  $: myTurnParticipantId =
    isViewersTurn(liveActive, data.myParticipantIds) ? liveActive : null;
  $: myTurnName =
    myTurnParticipantId
      ? liveParticipants.find((q) => q.id === myTurnParticipantId)?.name ?? 'Your character'
      : '';

  // Browser notification: opt-in per device, background-tab only, and inert
  // wherever the API isn't available or permission was refused.
  const NOTIFY_PREF_KEY = 'grimoire:encounter-turn-notify';
  let notifySupported = false;
  let notifyPermission: NotificationPermissionLike = 'default';
  let notifyEnabled = false;
  let tabVisible = true;

  onMount(() => {
    notifySupported = typeof Notification !== 'undefined';
    if (notifySupported) notifyPermission = Notification.permission as NotificationPermissionLike;
    try {
      notifyEnabled = localStorage.getItem(NOTIFY_PREF_KEY) === '1';
    } catch {
      // private mode / storage disabled — stay off
    }
    const onVisibility = () => {
      tabVisible = globalThis.document.visibilityState === 'visible';
    };
    onVisibility();
    globalThis.document.addEventListener('visibilitychange', onVisibility);
    globalThis.addEventListener('focus', onVisibility);
    globalThis.addEventListener('blur', onVisibility);
    return () => {
      globalThis.document.removeEventListener('visibilitychange', onVisibility);
      globalThis.removeEventListener('focus', onVisibility);
      globalThis.removeEventListener('blur', onVisibility);
    };
  });

  $: turnNotifyState = notifyState({
    supported: notifySupported,
    permission: notifyPermission,
    enabled: notifyEnabled
  });

  async function toggleTurnNotify() {
    if (!notifySupported || notifyPermission === 'denied') return;
    if (!notifyEnabled && notifyPermission !== 'granted') {
      try {
        notifyPermission = (await Notification.requestPermission()) as NotificationPermissionLike;
      } catch {
        // Older Safari (callback-only) or a blocked prompt: leave it off
        // rather than pretending the toggle worked.
        notifyPermission = 'denied';
      }
      if (notifyPermission !== 'granted') return;
    }
    notifyEnabled = !notifyEnabled;
    try {
      localStorage.setItem(NOTIFY_PREF_KEY, notifyEnabled ? '1' : '0');
    } catch {
      // preference just won't persist
    }
  }

  // Rising edge only — a poll that re-confirms the same turn stays quiet.
  let wasMyTurn = false;
  $: if (browser) {
    const isMine = myTurnParticipantId != null;
    if (
      shouldNotifyTurn({
        enabled: notifyEnabled,
        supported: notifySupported,
        permission: notifyPermission,
        tabVisible,
        wasMyTurn,
        isMyTurn: isMine,
        encounterLive: liveStatus === 'live'
      })
    ) {
      try {
        new Notification(`Your turn — ${myTurnName}`, {
          body: `${data.encounter.name} · round ${liveRound}`,
          tag: `grimoire-turn-${data.encounter.id}`
        });
      } catch {
        // Some browsers throw on constructing a Notification outside a
        // service worker. Degrade silently — the banner still shows.
      }
    }
    wasMyTurn = isMine;
  }

  // ---- initiative 20: lair / legendary reminder ---------------------------
  //
  // Fires on the turn the initiative-20 slot immediately precedes, driven by
  // statblock legendary actions plus the DM's per-participant lair marker
  // (no statblock in the content model carries lair data — see
  // $lib/encounter/lair). Dismissed per round so it doesn't nag on every
  // poll, and re-arms when the round bumps.
  function lairFlagFor(participantId: string): boolean {
    return liveLair[participantId] === true;
  }

  function toggleLair(p: { id: string }) {
    conn?.setLair(p.id, !lairFlagFor(p.id)).catch(() => {});
  }

  let lairReminderDismissedFor: string | null = null;
  $: lairReminder =
    data.role === 'dm' && liveStatus === 'live'
      ? lairReminderForTurn({
          participants: liveParticipants.map((p) => ({
            id: p.id,
            name: p.name,
            initiative: p.initiative,
            legendaryActionCount: p.statblock?.legendaryActions?.length ?? 0,
            lair: liveLair[p.id] === true
          })),
          activeParticipantId: liveActive
        })
      : null;
  /** One dismissal per (round, turn) — a new round re-raises it. */
  $: lairReminderKey = `${liveRound}:${liveActive ?? ''}`;
  $: showLairReminder = lairReminder !== null && lairReminderDismissedFor !== lairReminderKey;

  // ---- end-of-turn legendary prompts --------------------------------------
  //
  // RAW: a legendary creature can take one legendary action at the end of
  // another creature's turn, budget permitting. When a PC's turn ends, queue
  // one prompt per legendary creature with budget left (DM-only; same
  // head-of-queue pattern as the reaction and condition-expiry prompts).
  // Raised keys dedupe per (round, ending turn, creature) so polls and
  // re-renders don't re-raise a skipped prompt.
  type LegendaryPrompt = { key: string; participantId: string };
  let legendaryPrompts: LegendaryPrompt[] = [];
  const raisedLegendaryKeys = new Set<string>();

  /** Per-round budget from the statblock; falls back to the standard 3 for
   *  rows serialized before `legendaryBudget` existed. */
  function legendaryBudgetFor(p: { statblock?: { legendaryBudget?: number; legendaryActions?: unknown[] } | null }): number {
    const sb = p.statblock;
    if (!sb) return 0;
    if (typeof sb.legendaryBudget === 'number') return sb.legendaryBudget;
    return (sb.legendaryActions?.length ?? 0) > 0 ? 3 : 0;
  }

  function enqueueLegendaryPrompts(leaving: { id: string; kind: string }) {
    if (data.role !== 'dm' || liveStatus !== 'live' || leaving.kind !== 'pc') return;
    for (const q of liveParticipants) {
      if (q.kind === 'pc' || q.id === leaving.id) continue;
      const budget = legendaryBudgetFor(q);
      if (budget <= 0) continue;
      const remaining = budget - legendaryUsedForRound(economyFor(q.id), liveRound);
      if (remaining <= 0) continue;
      const hp = liveHpMap[q.id]?.currentHp;
      if (typeof hp === 'number' && hp <= 0) continue; // defeated creatures don't act
      const key = `${liveRound}:${leaving.id}:${q.id}`;
      if (raisedLegendaryKeys.has(key)) continue;
      raisedLegendaryKeys.add(key);
      legendaryPrompts = [...legendaryPrompts, { key, participantId: q.id }];
    }
  }

  /** Spend the chosen legendary action: cost-aware counter write + action
   *  log entry. One legendary action per trigger moment (RAW), so either
   *  answer shifts the queue. */
  function useLegendaryAction(prompt: LegendaryPrompt, action: { name: string; cost: number }) {
    const p = liveParticipants.find((q) => q.id === prompt.participantId);
    if (p) {
      const used = legendaryUsedForRound(economyFor(p.id), liveRound);
      setLegendaryUsed(p, used + action.cost);
      api
        .post(`/api/encounters/${data.encounter.id}/log`, {
          participantId: p.id,
          actionId: 'legendary',
          actionLabel: `★ ${action.name}`.slice(0, 200),
          round: liveRound,
          notes: ''
        })
        .then(() => invalidateAll())
        .catch(() => {
          // api() already toasted; the counter write stands
        });
    }
    legendaryPrompts = legendaryPrompts.slice(1);
  }

  // Legendary action tracker. Persisted on the monster participant (see
  // $lib/realtime/economy) with the round it was written in, so it survives
  // a reload, agrees across DM tabs, and reads as spent-nothing again on
  // the next round without needing a write to clear it.
  function toggleLegendaryAction(
    p: { id: string; kind: string; characterId: string | null },
    max: number
  ) {
    const used = legendaryUsedForRound(economyFor(p.id), liveRound);
    setLegendaryUsed(p, used >= max ? 0 : used + 1);
  }
  function setLegendaryUsed(
    p: { id: string; kind: string; characterId: string | null },
    used: number
  ) {
    writeEconomy(p, { ...economyFor(p.id), legendaryUsed: used, round: liveRound });
  }

  // NPC spell slot tracker. Persisted on the monster participant in the
  // same `plan_json.combat` blob as the legendary counter (see
  // $lib/realtime/economy), so it survives a reload and two DM tabs agree.
  //
  // Lifetime differs from the legendary counter on purpose: that one carries
  // the `round` it was written in and expires on its own, because legendary
  // actions replenish every round. Spell slots don't come back until a rest,
  // and an NPC doesn't rest mid-encounter — so the tally is encounter-scoped
  // and nothing but the DM (or cloning the encounter, which drops plan_json)
  // clears it. `clearPlan` keeps it: `combat` is a plan extra.
  type SlotParticipant = { id: string; kind: string; characterId: string | null };
  function setSlotMax(p: SlotParticipant, level: number, max: number) {
    mutateEconomy(p, (e) => setSpellSlotMax(e, level, max));
  }
  function toggleSlotUsed(p: SlotParticipant, level: number, slotIdx: number) {
    mutateEconomy(p, (e) => {
      const cur = spellSlotsOf(e)[level];
      if (!cur) return e;
      // Clicking the Nth pip fills up to N+1 when it's currently empty, and
      // restores down to N when it's currently spent.
      return setSpellSlotUsed(e, level, slotIdx < cur.used ? slotIdx : slotIdx + 1);
    });
  }
  let showSlotEditor: Record<string, boolean> = {};
</script>

<svelte:head>
  <title>{data.encounter.name} — {data.campaign.name}</title>
</svelte:head>

<EncounterHeader
  name={encounterName}
  role={data.role}
  {busy}
  connStatus={conn ? connStatus : null}
  status={liveStatus}
  participantCount={liveParticipants.length}
  {encountersHref}
  bind:renaming={renamingEncounter}
  on:rename={(e) => submitRename(e.detail)}
  on:start={() => setEncounterStatus('live')}
  on:clone={cloneEncounter}
/>

{#if myTurnParticipantId && liveStatus === 'live'}
  <YourTurnBanner
    characterName={myTurnName}
    round={liveRound}
    notify={turnNotifyState}
    on:toggleNotify={toggleTurnNotify}
  />
{/if}

{#if data.role === 'dm'}
  <EncounterDifficultyPanel {difficulty} loading={difficultyLoading} />
{/if}

<BoardPanel
  encounterId={data.encounter.id}
  role={data.role}
  board={data.board ?? null}
  boardVersion={liveBoardVersion}
  dungeon={liveDungeon}
  {campaignCode}
  tokens={boardTokens}
  unplaced={unplacedTokens}
  selected={boardSelected}
  {busy}
  on:moveToken={onMoveToken}
  on:selectToken={(e) => selectToken(e.detail.id)}
  on:planMove={onPlanMove}
  armAoe={resolveAoe}
  on:boardChanged={(e) => (liveBoardWire = e.detail)}
  on:aoeTargets={(e) => takeAoeTargets(e.detail)}
  on:traverse={onTraverse}
/>

{#if liveStatus === 'live' && data.role === 'dm'}
  <TurnControls
    round={liveRound}
    {busy}
    on:advance={(e) => advanceTurn(e.detail)}
    on:end={() => setEncounterStatus('ended')}
  />
{/if}

{#if data.role === 'dm'}
  <!-- Encounter notes -->
  <section class="mb-6 rounded-lg border border-slate-700 bg-slate-900/30 p-3">
    <div class="mb-1 text-[10px] uppercase tracking-wide text-slate-500">DM Notes</div>
    <textarea
      class="w-full resize-y rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 placeholder-slate-600 focus:border-slate-500 focus:outline-none"
      rows="3"
      maxlength="4000"
      placeholder="Encounter notes, lore, secret triggers…"
      bind:value={encounterNotesDraft}
      on:input={scheduleNotesSave}
    ></textarea>
  </section>
{/if}

<section class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4">
  <div class="mb-3 flex items-baseline justify-between gap-2">
    <div class="flex items-baseline gap-2">
      <h2 class="text-sm font-semibold text-slate-200">Participants ({liveParticipants.length})</h2>
      {#if data.role === 'dm'}
        <button
          class="rounded border border-emerald-700 bg-emerald-950/30 px-2 py-0.5 text-xs text-emerald-200 hover:bg-emerald-900/40 disabled:opacity-40"
          disabled={busy}
          on:click={() => (showAddParticipantModal = true)}
        >
          + Add
        </button>
      {/if}
    </div>
    <div class="flex items-center gap-2">
      {#if data.role === 'dm' && liveParticipants.some((p) => p.kind !== 'pc')}
        <!-- Encounter-wide reveals: one bulk request, same merge semantics
             as the per-participant chips. -->
        <button
          class="rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-400 hover:border-emerald-700 hover:text-emerald-300 disabled:opacity-40"
          disabled={busy}
          title="Show exact HP and AC for every non-PC participant"
          on:click={() => patchAllReveals({ vitals: true })}
        >
          👁 Reveal all vitals
        </button>
        <button
          class="rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-400 hover:border-red-700 hover:text-red-300 disabled:opacity-40"
          disabled={busy}
          title="Clear identity, vitals, and stat-block reveals for every non-PC participant"
          on:click={hideEverything}
        >
          🙈 Hide everything
        </button>
      {/if}
      {#if data.role === 'dm' && liveParticipants.some((p) => p.kind !== 'pc' && p.initiative == null)}
        <button
          class="rounded border border-slate-700 px-2 py-0.5 text-xs hover:bg-slate-800 disabled:opacity-40"
          disabled={busy}
          title="Roll d20+Dex for every non-PC participant without an initiative"
          on:click={rollInitiativeAll}
        >
          🎲 Roll initiative (NPCs)
        </button>
      {/if}
      {#if data.role === 'dm' && liveBoardWire && liveParticipants.some((p) => p.kind !== 'pc' && livePositions[p.id] && !livePlans[p.id]?.actionId)}
        <button
          class="rounded border border-slate-700 px-2 py-0.5 text-xs hover:bg-slate-800 disabled:opacity-40"
          disabled={busy}
          title="Draft a suggested plan for every unplanned, placed NPC"
          on:click={autoPlanRound}
        >
          💡 Auto-plan round
        </button>
      {/if}
    </div>
  </div>

  {#if liveParticipants.length === 0}
    <p class="mb-3 text-sm text-slate-400">No participants yet.</p>
  {:else}
    <ul class="mb-3 divide-y divide-slate-800">
      {#each liveParticipants as p, rowIndex (p.id)}
        {@const isSelected = p.id === selectedId}
        {@const concRaw = liveHpMap[p.id]?.concentrating}
        {@const concPcDoc = data.participantPcConcentrating?.[p.id]}
        {@const concLbl = p.kind === 'pc'
          ? (concPcDoc?.label ?? null)
          : (concRaw
              ? (typeof concRaw === 'object' ? (concRaw.label ?? '') : '')
              : null)}
        <ParticipantRowCard
          {p}
          role={data.role}
          canEditInitiative={data.role === 'dm' || (data.myParticipantIds ?? []).includes(p.id)}
          isActive={p.id === liveActive}
          {isSelected}
          activeConds={conditionsForParticipant(p, data.participantPcConditions, liveHpMap[p.id]?.conditions)}
          concLabel={concLbl}
          receivedBuffLabels={(data.participantPcReceivedBuffs?.[p.id] ?? []).map(
            (b) => (b.sourceLabel ? `${b.spellSlug} (${b.sourceLabel})` : b.spellSlug)
          )}
          liveCurrentHp={liveHpMap[p.id]?.currentHp}
          liveTempHp={liveHpMap[p.id]?.tempHp}
          liveHpBucket={liveHpMap[p.id]?.hpBucket}
          editingInitiative={initiativeEditFor === p.id}
          {busy}
          reorderable={data.role === 'dm'}
          dropTarget={dragOverIndex === rowIndex && dragFromIndex !== rowIndex}
          canMoveUp={rowIndex > 0}
          canMoveDown={rowIndex < liveParticipants.length - 1}
          on:move={(e) => moveParticipant(rowIndex, e.detail)}
          on:dragStart={() => (dragFromIndex = rowIndex)}
          on:dragEnter={() => (dragOverIndex = rowIndex)}
          on:dragEnd={endDrag}
          on:drop={() => {
            if (dragFromIndex !== null) void commitReorder(dragFromIndex, rowIndex);
            endDrag();
          }}
          on:select={() => selectParticipant(p, isSelected)}
          on:startEditInitiative={() => (initiativeEditFor = p.id)}
          on:cancelEditInitiative={() => (initiativeEditFor = null)}
          on:commitInitiative={(e) => {
            updateInitiative(p.id, e.detail);
            if (initiativeEditFor === p.id) initiativeEditFor = null;
          }}
          on:remove={() => removeParticipant(p.id)}
        />
      {/each}
    </ul>
  {/if}

</section>

<!-- Detail panel: shown when a participant is selected -->
{#if selectedId}
  {@const p = liveParticipants.find((x) => x.id === selectedId)}
  {#if p}
    {@const plan = livePlans[p.id]}
    {@const activeConds = conditionsForParticipant(p, data.participantPcConditions, liveHpMap[p.id]?.conditions)}
    {@const implied = impliedBy(activeConds)}
    {@const concRaw = liveHpMap[p.id]?.concentrating}
    {@const concPcDoc = data.participantPcConcentrating?.[p.id]}
    {@const concLbl = p.kind === 'pc'
      ? (concPcDoc?.label ?? null)
      : (concRaw ? (typeof concRaw === 'object' ? (concRaw.label ?? '') : '') : null)}
    {@const cs = data.participantPcStats?.[p.id] ?? null}
    {@const canSeeStats = data.role === 'dm' || p.reveals?.combat === true || (p.kind === 'pc' && !!cs)}
    {@const isPc = p.kind === 'pc'}
    {@const speeds = isPc ? (cs?.speeds ?? { walk: 30 }) : (p.statblock?.speeds ?? { walk: 30 })}
    {@const walkSpeed = speeds.walk ?? speeds.fly ?? speeds.swim ?? 30}
    <section class="mb-6 rounded-lg border border-slate-700 bg-slate-900/50 p-4 text-sm">
      <!-- Header -->
      <div class="mb-1 flex items-center gap-2">
        <span class="font-semibold text-slate-100">{p.placeholderName ?? p.name}</span>
        {#if p.characterId && isPc && sheetHref(p.characterId)}
          <a class="text-[10px] text-slate-400 hover:text-emerald-300" href={sheetHref(p.characterId)}>↗ sheet</a>
        {/if}
        <button
          class="ml-auto text-xs text-slate-500 hover:text-slate-300"
          title="Close detail panel"
          on:click={() => (selectedId = null)}
        >✕</button>
      </div>
      {#if canSeeStats}
        {#if isPc && cs?.species}
          <div class="mb-3 text-[11px] text-slate-400">
            {cs.species}{#if cs.subspecies} ({cs.subspecies}){/if}
          </div>
        {:else if !isPc && (p.statblock?.size || p.statblock?.type)}
          <div class="mb-3 text-[11px] text-slate-400">
            {[p.statblock?.size, p.statblock?.type].filter(Boolean).join(' ')}
          </div>
        {/if}
      {/if}

      <!-- HP edit (DM only, when target has a maxHp) -->
      {#if data.role === 'dm' && p.maxHp != null}
        <HpAdjustRow
          currentHp={liveHpMap[p.id]?.currentHp ?? p.currentHp}
          maxHp={p.maxHp}
          tempHp={liveHpMap[p.id]?.tempHp ?? p.tempHp ?? 0}
          bind:amount={hpInputs[p.id]}
          {busy}
          on:damage={() => dmDamage(p)}
          on:heal={() => dmHeal(p)}
        />
      {/if}

      <ConditionChips
        {activeConds}
        {implied}
        role={data.role}
        {busy}
        timers={timersFor(p)}
        round={liveRound}
        pendingDuration={pendingConditionDuration[p.id] ?? 0}
        on:pendingDuration={(e) =>
          (pendingConditionDuration = { ...pendingConditionDuration, [p.id]: e.detail })}
        on:toggle={(e) => toggleCondition(p, e.detail)}
        on:setDuration={(e) => setConditionDuration(p, e.detail.condition, e.detail.rounds)}
      />

      <!-- Concentration (DM only) -->
      {#if data.role === 'dm'}
        <ConcentrationEditor
          label={concLbl}
          participantId={p.id}
          {busy}
          on:start={(e) => startConcentrating(p, e.detail)}
          on:clear={() => clearConcentrating(p)}
        />
      {/if}

      <!-- Legendary actions tracker (DM only, non-PC with legendary actions) -->
      {#if data.role === 'dm' && !isPc && (p.statblock?.legendaryActions?.length ?? 0) > 0}
        {@const legMax = legendaryBudgetFor(p)}
        <LegendaryActionTracker
          legendaryActions={p.statblock?.legendaryActions ?? []}
          used={legendaryUsedForRound(economyByParticipant[p.id], liveRound)}
          max={legMax}
          on:toggle={() => toggleLegendaryAction(p, legMax)}
          on:reset={() => setLegendaryUsed(p, 0)}
        />
      {/if}

      <!-- Lair marker (DM only, non-PC). No statblock carries lair-action
           data, so the DM declares it; it drives the initiative-20
           reminder. Persisted on plan_json — see $lib/encounter/lair. -->
      {#if data.role === 'dm' && !isPc}
        <label class="mb-3 flex items-center gap-2 text-[11px] text-slate-400">
          <input
            type="checkbox"
            class="accent-violet-500"
            checked={liveLair[p.id] === true}
            disabled={busy}
            on:change={() => toggleLair(p)}
          />
          🏰 has lair actions in this encounter
        </label>
      {/if}

      <!-- NPC spell slot tracker (DM only, non-PC) -->
      {#if data.role === 'dm' && !isPc}
        <NpcSpellSlotTracker
          slots={spellSlotsOf(economyByParticipant[p.id])}
          showEditor={showSlotEditor[p.id]}
          on:toggleEditor={() => { showSlotEditor[p.id] = !showSlotEditor[p.id]; showSlotEditor = showSlotEditor; }}
          on:setMax={(e) => setSlotMax(p, e.detail.level, e.detail.max)}
          on:toggleUsed={(e) => toggleSlotUsed(p, e.detail.level, e.detail.slotIdx)}
        />
      {/if}

      <!-- Stats -->
      {#if canSeeStats}
        <div class="mb-3">
          <div class="mb-1 text-[10px] uppercase tracking-wide text-slate-500">Stats</div>
          {#if p.statblock}
            <MonsterStatblockView statblock={p.statblock} dense />
          {:else if cs}
            <PcStatsCard {cs} />
          {/if}
        </div>
      {/if}

      <!-- NPC turn optimizer (DM only, non-PC) -->
      {#if data.role === 'dm' && !isPc}
        <SuggestTurnPanel
          suggestions={suggestionsFor[p.id] ?? null}
          {busy}
          unavailableReason={suggestUnavailableReason(p, liveBoardWire)}
          on:compute={() => computeSuggestions(p)}
          on:apply={(e) => applySuggestion(p, e.detail)}
        />
      {/if}

      <!-- Plan / action economy -->
      {#if econOpen[p.id] && (data.role === 'dm' || isPc)}
        {@const eco = economyByParticipant[p.id] ?? EMPTY_ECONOMY}
        <div class="mb-3">
          <PlanPanel
            participant={p}
            plan={plan ?? null}
            role={data.role}
            participants={liveParticipants}
            actionChoices={actionChoicesFor(p, eco, liveResources)}
            bonusChoices={bonusChoicesFor(p, eco, liveResources)}
            {walkSpeed}
            {busy}
            economy={{
              freeActions: econOpen[p.id].freeActions,
              slotLevel: econOpen[p.id].slotLevel,
              movement: eco.movementUsed,
              actionUsed: eco.actionUsed,
              bonusUsed: eco.bonusUsed,
              reactionUsed: eco.reactionUsed
            }}
            showSlotLevel={!isPc && isSpellAction(p.id)}
            on:actionPick={(e) => persistPlan(p, { actionId: e.detail })}
            on:bonusPick={(e) => persistPlan(p, { bonusActionId: e.detail })}
            on:targetPick={(e) => persistPlan(p, { targetParticipantIds: e.detail })}
            on:bonusTargetPick={(e) => persistPlan(p, { bonusTargetParticipantIds: e.detail })}
            on:toggleActionUsed={() => mutateEconomy(p, (c) => ({ ...c, actionUsed: !c.actionUsed }))}
            on:toggleBonusUsed={() => mutateEconomy(p, (c) => ({ ...c, bonusUsed: !c.bonusUsed }))}
            on:toggleReactionUsed={() => mutateEconomy(p, (c) => ({ ...c, reactionUsed: !c.reactionUsed }))}
            on:movementDelta={(e) => mutateEconomy(p, (c) => ({ ...c, movementUsed: Math.max(0, Math.min(walkSpeed, c.movementUsed + e.detail)) }))}
            on:movementReset={() => mutateEconomy(p, (c) => ({ ...c, movementUsed: 0 }))}
            on:slotLevelChange={(e) => { econOpen[p.id].slotLevel = e.detail; econOpen = econOpen; }}
            on:freeActionsChange={(e) => { econOpen[p.id].freeActions = e.detail; econOpen = econOpen; }}
            on:resolve={() => openResolve(p)}
            on:clear={() => clearPlan(p.id)}
            on:clearMove={() => clearPlanMove(p.id)}
          />
        </div>
      {/if}

      <!-- Reveals (DM only, non-PC) -->
      {#if data.role === 'dm' && !isPc && p.reveals}
        <RevealControls
          reveals={p.reveals}
          {busy}
          on:toggle={(e) => patchReveal(p.id, e.detail)}
          on:revealAll={() => revealAll(p.id)}
          on:hideAll={() => hideAll(p.id)}
        />
      {/if}

      <!-- Monster edit (DM only, non-PC) -->
      {#if data.role === 'dm' && !isPc}
        <MonsterEditForm
          participant={p}
          monsterOptions={data.monsterOptions}
          {busy}
          on:save={(e) => saveMonsterEdit(p, e.detail)}
          on:remove={() => removeParticipant(p.id)}
        />
      {/if}
    </section>
  {/if}
{/if}

{#if data.role === 'dm'}
  <AddParticipantModal
    bind:this={addParticipantModal}
    bind:open={showAddParticipantModal}
    {busy}
    campaignCharacters={data.campaignCharacters}
    monsterOptions={data.monsterOptions}
    loadMonsterData={loadMonsterData}
    on:add={(e) => addParticipant(e.detail)}
  />
{/if}

{#if resolveForParticipantId && data.role === 'dm'}
  <ResolvePanel
    participants={resolveParticipants}
    actingParticipantId={resolveForParticipantId}
    amending={amendingLogId !== null}
    submitting={resolveSubmitting}
    error={resolveError}
    warnings={resolveWarnings}
    targetCritImmune={pcCritImmune(resolveTargetId)}
    damagePreview={resolveDamagePreview}
    coverNote={resolveCoverNote}
    saveBonuses={resolveSaveBonuses}
    bind:actionLabel={resolveActionLabel}
    bind:targetId={resolveTargetId}
    bind:attack={resolveAttack}
    bind:damage={resolveDamage}
    bind:damageType={resolveDamageType}
    bind:hit={resolveHit}
    bind:notes={resolveNotes}
    bind:saveDC={resolveSaveDC}
    bind:multiTargetIds={resolveMultiTargetIds}
    bind:targetSaveRolls={resolveTargetSaveRolls}
    bind:rollDetail={resolveRollDetail}
    bind:strikes={resolveStrikes}
    pcAttackCounts={resolvePcAttackCounts}
    on:submit={() => (amendingLogId ? submitAmend() : submitDmResolve())}
    on:cancel={() => {
      amendingLogId = null;
      closeResolve();
    }}
  />
{/if}

<!-- The "DM, it's the monster's moment" channel: the initiative-20 lair
     reminder and the end-of-turn legendary prompts render in the same slot
     as the other DM prompt queues, so every monster beat surfaces in one
     consistent place. -->
{#if showLairReminder && lairReminder}
  <LairActionReminder
    sourceNames={lairReminder.sourceNames}
    hasLair={lairReminder.hasLair}
    on:dismiss={() => (lairReminderDismissedFor = lairReminderKey)}
  />
{/if}

{#if legendaryPrompts.length > 0 && data.role === 'dm'}
  {@const legPrompt = legendaryPrompts[0]}
  {@const legP = liveParticipants.find((q) => q.id === legPrompt.participantId)}
  {#if legP}
    {@const legBudget = legendaryBudgetFor(legP)}
    {@const legRemaining = Math.max(
      0,
      legBudget - legendaryUsedForRound(economyByParticipant[legP.id], liveRound)
    )}
    {@const legHint = legendarySuggestionFor(legP.id, legRemaining)}
    <LegendaryPromptCard
      participantName={legP.name}
      budget={legBudget}
      remaining={legRemaining}
      actions={(legP.statblock?.legendaryActions ?? []).map((a) => ({
        name: a.name,
        cost: a.cost ?? 1,
        affordable: (a.cost ?? 1) <= legRemaining,
        suggested: a.name === legHint
      }))}
      queuedBehind={legendaryPrompts.length - 1}
      on:use={(e) => useLegendaryAction(legPrompt, e.detail)}
      on:skip={() => (legendaryPrompts = legendaryPrompts.slice(1))}
    />
  {/if}
{/if}

{#if conditionExpiryPrompts.length > 0 && data.role === 'dm'}
  {@const expiry = conditionExpiryPrompts[0]}
  <ConditionExpiryPromptCard
    participantName={expiry.participantName}
    condition={expiry.condition}
    overdueBy={Math.max(0, liveRound - expiry.untilRound)}
    remaining={conditionExpiryPrompts.length - 1}
    on:remove={() => answerExpiry(expiry, 'remove')}
    on:extend={(e) => answerExpiry(expiry, 'keep', e.detail)}
    on:keep={() => answerExpiry(expiry, 'keep')}
  />
{/if}

{#if concSavePrompts.length > 0 && data.role === 'dm'}
  {@const check = concSavePrompts[0]}
  <ConcentrationSavePrompt
    participantName={check.participantName}
    dc={check.dc}
    remaining={concSavePrompts.length - 1}
    conSaveBonus={data.participantPcStats?.[check.participantId]?.saves?.con?.bonus ?? null}
    on:drop={() => dropConcentration(check.participantId)}
    on:dismiss={() => (concSavePrompts = concSavePrompts.slice(1))}
  />
{/if}

{#if oaPrompts.length > 0 && data.role === 'dm'}
  {@const oa = oaPrompts[0]}
  <OpportunityPromptCard
    attackerName={liveParticipants.find((q) => q.id === oa.attackerId)?.name ?? 'Creature'}
    moverName={liveParticipants.find((q) => q.id === oa.moverId)?.name ?? 'Target'}
    fromCell={oa.fromCell}
    queuedBehind={oaPrompts.length - 1}
    on:resolve={() => resolveOaPrompt(oa)}
    on:markUsed={() => {
      spendOaReaction(oa);
      oaPrompts = oaPrompts.slice(1);
    }}
    on:skip={() => (oaPrompts = oaPrompts.slice(1))}
  />
{/if}

{#if data.role === 'dm'}
  <ReactionPromptQueue
    prompts={reactionPrompts}
    on:use={(e) => {
      const actor = liveParticipants.find((q) => q.id === e.detail.participantId);
      if (actor) mutateEconomy(actor, (c) => ({ ...c, reactionUsed: true }));
      reactionPrompts = reactionPrompts.slice(1);
    }}
    on:skip={() => (reactionPrompts = reactionPrompts.slice(1))}
  />
{/if}

<ActionLogSection
  log={data.actionLog}
  participants={liveParticipants}
  role={data.role}
  {busy}
  on:amend={(e) => openAmend(e.detail)}
  on:remove={(e) => removeLogEntry(e.detail)}
/>

