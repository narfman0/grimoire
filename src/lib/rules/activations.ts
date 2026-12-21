// Phase B: pure toggle + refresh helpers for the activation primitive
// (Phase A established the declaration / derived manifest / condition
// injection). These helpers know about group mutual exclusion,
// concentration interruption, per-rest use-tracking, and auto-cancel
// triggers. They return new CharacterDocuments — no I/O, no mutation.
//
// The API layer (Phase C) wraps these for HTTP endpoints; the sheet
// (Phase D) calls them through the existing patchDocument flow.

import { restRefreshPeriods } from './rest';
import type {
  ActivationState,
  AvailableActivation,
  AutoCancelEntry,
  CharacterDocument,
  EquippedInventory
} from './types';

export interface ToggleActivationOpts {
  /** Variant pick when activating a variants[] activation. Ignored on
   *  deactivation. */
  variant?: string;
  /** Cast-slot pick when activating a slot-aware activation (slotScaling
   *  present on the manifest). Ignored on deactivation. */
  slot?: number;
  /** Current encounter round, when toggled inside an encounter. Stored
   *  on activatedAtRound so a future "auto-expire after N rounds" pass
   *  has the start point; v0 ignores it for duration math. */
  currentRound?: number;
}

export type ToggleOutcome =
  /** Activation flipped on (variant set, uses decremented, group/concentration cancellations applied). */
  | 'activated'
  /** Activation flipped off. */
  | 'deactivated'
  /** Already in the requested state — no change. */
  | 'no-op'
  /** Couldn't activate because usesRemaining is 0. */
  | 'no-uses'
  /** Activation id wasn't found in the supplied declarations. */
  | 'unknown'
  /** Couldn't activate: derive() marked it `blocked` (heavy armor,
   *  Incapacitated, its required activation is off). */
  | 'blocked';

export interface ToggleActivationResult {
  character: CharacterDocument;
  outcome: ToggleOutcome;
  /** Activation ids auto-cancelled by this toggle (group mutual exclusion
   *  + concentration interruption). Empty when nothing else changed. */
  cancelledIds: string[];
}

/** Flip an activation on or off. Pure: returns a new CharacterDocument.
 *
 *  Takes the runtime `AvailableActivation[]` from Derived (instead of the
 *  source ActivationDeclaration[]) so callers can pass what the sheet
 *  already has on hand.
 *
 *  Activation:
 *  - Looks up the activation in `available` (by id). Returns `unknown`
 *    if not found.
 *  - Returns `no-op` when already in the requested state.
 *  - Returns `no-uses` when activating something with usesRemaining=0.
 *  - Cancels any active activation in the same `group`.
 *  - If concentration: cancels prior concentration (any activation
 *    flagged concentration that's currently active, plus the existing
 *    `character.concentrating` label).
 *  - Decrements usesRemaining by 1 when activating, if uses are declared
 *    (usesMax is not null).
 *  - Stores opts.variant on the state when set.
 *
 *  Deactivation:
 *  - Clears active. Keeps usesRemaining as-is (already decremented on
 *    activation; we don't refund).
 *  - If this activation was the active concentration source, clears
 *    `character.concentrating`.
 */
export function toggleActivation(
  character: CharacterDocument,
  available: AvailableActivation[],
  id: string,
  on: boolean,
  opts: ToggleActivationOpts = {}
): ToggleActivationResult {
  const a = available.find((x) => x.id === id);
  if (!a) {
    return { character, outcome: 'unknown', cancelledIds: [] };
  }
  const activations = character.activations ?? {};
  const current = activations[id];
  const isCurrentlyActive = current?.active === true;

  if (on === isCurrentlyActive) {
    return { character, outcome: 'no-op', cancelledIds: [] };
  }

  if (on) {
    // Activate
    if (current?.usesRemaining !== undefined && current.usesRemaining <= 0) {
      return { character, outcome: 'no-uses', cancelledIds: [] };
    }
    if (startBlockReason(a, available, activations)) {
      return { character, outcome: 'blocked', cancelledIds: [] };
    }

    const nextActivations: Record<string, ActivationState> = { ...activations };
    const cancelledIds: string[] = [];

    // Group mutual exclusion: cancel any other active activation in the
    // same group.
    if (a.group) {
      for (const other of available) {
        if (other.id === id) continue;
        if (other.group !== a.group) continue;
        const otherState = nextActivations[other.id];
        if (otherState?.active) {
          nextActivations[other.id] = { ...otherState, active: false };
          cancelledIds.push(other.id);
        }
      }
    }

    // Concentration: cancel prior concentration activations and clear the
    // existing concentrating label. An activation that ends Concentration
    // (Rage) does the same without concentrating on itself.
    let nextConcentrating = character.concentrating ?? null;
    if (a.endsConcentration) {
      for (const other of available) {
        if (other.id === id || !other.concentration) continue;
        const otherState = nextActivations[other.id];
        if (otherState?.active) {
          nextActivations[other.id] = { ...otherState, active: false };
          if (!cancelledIds.includes(other.id)) cancelledIds.push(other.id);
        }
      }
      nextConcentrating = null;
    }
    if (a.concentration) {
      for (const other of available) {
        if (other.id === id) continue;
        if (!other.concentration) continue;
        const otherState = nextActivations[other.id];
        if (otherState?.active) {
          nextActivations[other.id] = { ...otherState, active: false };
          if (!cancelledIds.includes(other.id)) cancelledIds.push(other.id);
        }
      }
      nextConcentrating = {
        label: a.name,
        ...(opts.currentRound !== undefined ? { sinceRound: opts.currentRound } : {})
      };
    }

    // Build new state for this activation.
    const newState: ActivationState = { active: true };
    if (current?.usesRemaining !== undefined) {
      newState.usesRemaining = Math.max(0, current.usesRemaining - 1);
    } else if (a.usesMax !== null) {
      newState.usesRemaining = Math.max(0, a.usesMax - 1);
    }
    if (opts.variant !== undefined) {
      newState.variant = opts.variant;
    } else if (current?.variant !== undefined) {
      newState.variant = current.variant;
    }
    if (opts.slot !== undefined) {
      newState.slot = opts.slot;
    } else if (current?.slot !== undefined) {
      newState.slot = current.slot;
    }
    if (opts.currentRound !== undefined) {
      newState.activatedAtRound = opts.currentRound;
    }
    nextActivations[id] = newState;

    // "Once per active Rage" pools come back each time it starts.
    let nextSpent = character.resourcesSpent;
    for (const key of a.resetsResources ?? []) {
      if (!nextSpent?.[key]) continue;
      const { [key]: _drop, ...rest } = nextSpent;
      void _drop;
      nextSpent = rest;
    }

    return {
      character: {
        ...character,
        activations: nextActivations,
        concentrating: nextConcentrating,
        ...(nextSpent !== character.resourcesSpent ? { resourcesSpent: nextSpent } : {})
      },
      outcome: 'activated',
      cancelledIds
    };
  }

  // Deactivate — along with anything that needs it on (Rage of the Gods
  // ends with Rage).
  const nextActivations: Record<string, ActivationState> = { ...activations };
  let nextConcentrating = character.concentrating ?? null;
  const cancelledIds: string[] = [];
  const ending = [a];
  while (ending.length > 0) {
    const cur = ending.shift()!;
    nextActivations[cur.id] = { ...(nextActivations[cur.id] ?? {}), active: false };
    // Clear concentration if this activation was the concentration source.
    if (cur.concentration && nextConcentrating?.label === cur.name) nextConcentrating = null;
    for (const dep of available) {
      if (dep.requiresActivation !== cur.id || !nextActivations[dep.id]?.active) continue;
      cancelledIds.push(dep.id);
      ending.push(dep);
    }
  }

  return {
    character: {
      ...character,
      activations: nextActivations,
      concentrating: nextConcentrating
    },
    outcome: 'deactivated',
    cancelledIds
  };
}

/** Refresh per-rest activation uses. `available` is
 *  Derived.availableActivations from the most recent derive() pass —
 *  carries the resolved usesMax we restore to.
 *
 *  Rest semantics come from the shared `restRefreshPeriods` helper:
 *  - short-rest: refreshes activations whose `uses.per === 'short-rest'`
 *  - long-rest: refreshes activations whose `uses.per` is one of
 *    'short-rest' | 'long-rest' | 'day' | 'dawn' (long rest is also a
 *    short rest; "next dawn" abilities also refresh on long rest in
 *    practice).
 *
 *  Also clears per-rest variant picks (Fiendish Resilience-style
 *  "choose one when you rest" activations): an activation whose
 *  `restPickRequired` matches the rest kind has its recorded `variant`
 *  field wiped, which flips the derived `active` state back off until
 *  the player records a new pick. Long-rest covers short-rest picks
 *  via the same set as the uses-refresh path.
 */
export function refreshActivations(
  character: CharacterDocument,
  available: AvailableActivation[],
  restType: 'short-rest' | 'long-rest'
): CharacterDocument {
  const refreshSet = restRefreshPeriods(restType);
  const next: Record<string, ActivationState> = { ...(character.activations ?? {}) };
  let mutated = false;
  for (const a of available) {
    // Uses-refresh path
    if (a.refreshOn !== null && refreshSet.has(a.refreshOn) && a.usesMax !== null) {
      const cur = next[a.id];
      if (cur?.usesRemaining !== a.usesMax) {
        next[a.id] = { ...(cur ?? { active: false }), usesRemaining: a.usesMax };
        mutated = true;
      }
    } else if (
      restType === 'short-rest' &&
      a.usesMax !== null &&
      a.shortRestRecovery &&
      a.shortRestRecovery > 0
    ) {
      // Partial recovery on a longer-cadence pool (2024 Rage: one use
      // back per Short Rest). Absent usesRemaining means full already.
      const cur = next[a.id];
      if (cur && typeof cur.usesRemaining === 'number' && cur.usesRemaining < a.usesMax) {
        next[a.id] = {
          ...cur,
          usesRemaining: Math.min(a.usesMax, cur.usesRemaining + a.shortRestRecovery)
        };
        mutated = true;
      }
    }
    // Rest-pick clear path — wipe the variant on a matching rest so
    // the derived `active` state flips off. Subsequent player input
    // records a new pick (which flips it back on for the next rest
    // period). Also forces the stored `active` flag back to false so
    // the rest-pick row stops gating modifiers via the legacy boolean
    // check until a new variant is recorded.
    if (a.restPickRequired && refreshSet.has(a.restPickRequired)) {
      const cur = next[a.id];
      if (cur?.variant !== undefined || cur?.active === true) {
        const { variant: _drop, ...rest } = cur;
        void _drop;
        next[a.id] = { ...rest, active: false };
        mutated = true;
      }
    }
  }
  if (!mutated) return character;
  return { ...character, activations: next };
}

/** Record a rest-pick variant on an activation. Used by the sheet's
 *  rest-pick dropdown — when the player selects an option, this writes
 *  `state.variant` and ensures `state.active=true` so derive() picks up
 *  the synthesized modifiers + condition injection on the next pass.
 *  Passing `null` for `variant` clears the pick (mirrors selecting the
 *  empty "— pick at rest —" option).
 *
 *  Only applies to activations whose declaration has `restPickRequired`
 *  set (mirrored onto the manifest). Calling this on a non-rest-pick
 *  activation returns the character unchanged. */
export function pickRestVariant(
  character: CharacterDocument,
  available: AvailableActivation[],
  id: string,
  variant: string | null
): CharacterDocument {
  const a = available.find((x) => x.id === id);
  if (!a) return character;
  if (!a.restPickRequired) return character;
  // Validate against declared variants when present.
  if (variant !== null && a.variants && !a.variants.some((v) => v.id === variant)) {
    return character;
  }
  const activations = { ...(character.activations ?? {}) };
  const cur = activations[id] ?? { active: false };
  if (variant === null) {
    if (cur.variant === undefined && cur.active === false) return character;
    const { variant: _drop, ...rest } = cur;
    void _drop;
    activations[id] = { ...rest, active: false };
    // Belt and braces: ensure `variant` is gone even if `rest` somehow
    // retained it (Object spread without a `delete` is sufficient since
    // the destructure pulled it out, but guard against future shape
    // changes adding a non-`variant` field that aliases).
  } else {
    if (cur.variant === variant && cur.active === true) return character;
    activations[id] = { ...cur, active: true, variant };
  }
  return { ...character, activations };
}

/** Walk available activations and toggle off any whose `autoCancelOn`
 *  list matches the character's current conditions[] OR equipped state.
 *  Pure. Called from the sheet whenever conditions[] or equipped
 *  inventory changes (e.g. character becomes incapacitated → Bladesong
 *  drops; character equips a shield → Bladesong drops). String entries
 *  are condition slugs; `{wearing: 'armor.medium'}`-style entries are
 *  inventory predicates evaluated against the supplied equipped state.
 *
 *  `equipped` is required — pass `derived.equipped` from the most
 *  recent derive() pass. Callers that don't track inventory state
 *  (legacy tests, encounter helpers) can pass
 *  `{armorType: null, shield: false}` to disable inventory matching. */
export function applyAutoCancelOnStateChange(
  character: CharacterDocument,
  available: AvailableActivation[],
  equipped: EquippedInventory
): CharacterDocument {
  const activations = character.activations ?? {};
  const conditions = new Set(character.conditions ?? []);
  let result = character;
  for (const a of available) {
    if (!a.autoCancelOn || a.autoCancelOn.length === 0) continue;
    const state = activations[a.id];
    if (!state?.active) continue;
    const triggered = a.autoCancelOn.some((entry) => matchAutoCancel(entry, conditions, equipped));
    if (!triggered) continue;
    const { character: updated } = toggleActivation(result, available, a.id, false);
    result = updated;
  }
  return result;
}

/** An activation that just ended takes its condition with it: Rage's
 *  `rage` can also sit in the flat `conditions` list when ticked by hand,
 *  and would otherwise keep Rage's benefits on after Incapacitated or
 *  Deactivate ended the activation. `before` is the activation state
 *  before the change. Mutates `d.conditions`. */
export function dropEndedActivationConditions(
  d: CharacterDocument,
  before: CharacterDocument['activations'],
  available: ReadonlyArray<Pick<AvailableActivation, 'id' | 'condition'>>
): void {
  for (const a of available) {
    if (!before?.[a.id]?.active || d.activations?.[a.id]?.active) continue;
    if (a.condition) d.conditions = d.conditions.filter((c) => c !== a.condition);
  }
}

/** The conditions a character is under: the document's hand-set
 *  `conditions` plus the condition of every active activation (the Rage
 *  activation puts `rage` only into derive()'s resolved conditions, never
 *  into the document). `active` comes from derive(), so rest-pick
 *  activations count while a variant is recorded. */
export function effectiveConditions(
  conditions: readonly string[] | undefined,
  available: ReadonlyArray<Pick<AvailableActivation, 'active' | 'condition'>> | undefined
): Set<string> {
  const out = new Set(conditions ?? []);
  for (const a of available ?? []) if (a.active && a.condition) out.add(a.condition);
  return out;
}

/** Set `blocked` on every activation that can't be switched on right now
 *  because one of its own `autoCancelOn` entries already holds (Rage in
 *  heavy armor, or while Incapacitated) — it would end at once.
 *  `conditions` is derive()'s resolved set. Mutates the list. A missing
 *  `requiresActivation` is checked live instead (startBlockReason). */
export function markActivationStartBlocks(
  available: AvailableActivation[],
  conditions: ReadonlySet<string>,
  equipped: EquippedInventory
): void {
  for (const a of available) {
    delete a.blocked;
    if (a.active) continue;
    const hit = (a.autoCancelOn ?? []).find((e) => matchAutoCancel(e, conditions as Set<string>, equipped));
    if (hit !== undefined) a.blocked = autoCancelLabel(hit);
  }
}

/** Why `a` can't be switched on given the document's current activation
 *  state: derive()'s state-based `blocked`, else its `requiresActivation`
 *  being off ("needs Rage" — checked live, so a batch that starts Rage
 *  first isn't refused on a stale flag). Undefined when it can start. */
export function startBlockReason(
  a: Pick<AvailableActivation, 'blocked' | 'requiresActivation'>,
  available: ReadonlyArray<Pick<AvailableActivation, 'id' | 'name'>>,
  activations: CharacterDocument['activations']
): string | undefined {
  if (a.blocked) return a.blocked;
  if (a.requiresActivation && !activations?.[a.requiresActivation]?.active) {
    return `needs ${available.find((x) => x.id === a.requiresActivation)?.name ?? a.requiresActivation}`;
  }
  return undefined;
}

/** Human label for an `autoCancelOn` entry: condition slugs as-is,
 *  `{wearing: 'armor.heavy'}` as "wearing heavy armor". */
export function autoCancelLabel(entry: AutoCancelEntry): string {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object' && 'wearing' in entry) {
    if (entry.wearing === 'shield') return 'wielding a shield';
    return `wearing ${entry.wearing.replace('armor.', '')} armor`;
  }
  return String(entry);
}

function matchAutoCancel(
  entry: AutoCancelEntry,
  conditions: Set<string>,
  equipped: EquippedInventory
): boolean {
  if (typeof entry === 'string') return conditions.has(entry);
  if (entry && typeof entry === 'object' && 'wearing' in entry) {
    switch (entry.wearing) {
      case 'shield':
        return equipped.shield;
      case 'armor.light':
        return equipped.armorType === 'light';
      case 'armor.medium':
        return equipped.armorType === 'medium';
      case 'armor.heavy':
        return equipped.armorType === 'heavy';
    }
  }
  return false;
}
