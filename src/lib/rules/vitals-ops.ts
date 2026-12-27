// In-combat vitals as *operations*, not values.
//
// The party view lets everyone at the table tap anyone's HP, slots and
// conditions at once. Whole-document writes can't support that: two people
// tapping "−7" and "−3" would each PATCH a document computed from the same
// starting HP and one hit would vanish. So vitals edits travel as small ops
// ("damage 7", "spend spell-slot/L1") that the server applies to whatever is
// stored at the moment it commits. Deltas commute, so concurrent taps all
// land. Only the two absolute setters (setHp / setTempHp) carry the value
// the client saw (`expected`) and refuse when it has moved — a "set to 23"
// typed against stale numbers is the one edit that genuinely conflicts.
//
// The same function runs in three places, which is why it is pure and
// browser-safe (relative imports only — the rules-purity test pins that):
//
//   - the server core ($lib/server/vitals/apply), inside one synchronous
//     SQLite transaction;
//   - the party view and the sheet, optimistically: what renders is the last
//     server snapshot with every unacknowledged op re-applied on top.
//
// Ops act on `VitalsState`, a compact projection of the CharacterDocument
// fields they may touch (`vitalsOf` / `withVitals` convert). Nothing outside
// that projection can be changed by an op, by construction.
//
// Every application also returns `undo`: the inverse, computed from what
// actually changed and expressed as safe deltas where possible (damage that
// was partly soaked by temp HP undoes to "+3 temp, +4 HP", not "set HP 20"),
// so an undo sent seconds later doesn't stomp edits that landed in between.

import { applyDamageDelta, applyFormDamage } from './hp';
import { zeroHpSaverDecls } from './sheet-damage';
import type { Derived } from './types';

export interface VitalsDeathSaves {
  successes: number;
  failures: number;
}

export interface VitalsEconomy {
  action: boolean;
  bonusAction: boolean;
  reaction: boolean;
  /** Feet of movement used this round. */
  movement: number;
}

/** The slice of a CharacterDocument vitals ops read and write. */
export interface VitalsState {
  currentHp: number;
  tempHp: number;
  /** Active polymorph / wild-shape form's HP pool, when there is one. */
  form: { currentHp: number; maxHp: number } | null;
  /** Null when there are no marks (an all-zero record normalises to null). */
  deathSaves: VitalsDeathSaves | null;
  conditions: string[];
  conditionStacks: Record<string, number>;
  /** Spent counters keyed like CharacterDocument.resourcesSpent — spell
   *  slots (incl. pact slots) as `spell-slot/L<n>`, class resources and
   *  use-limited features by their derive() id. */
  resourcesSpent: Record<string, number>;
  /** Hit dice spent, keyed by class slug (CharacterDocument.hitDiceSpent). */
  hitDiceSpent: Record<string, number>;
  concentrating: { label: string; sinceRound?: number } | null;
  heroicInspiration: boolean;
  economy: VitalsEconomy;
  /** Per-activation state (Rage, Bladesong, Wild Shape…), keyed by
   *  activation id — the `active` / `usesRemaining` half of
   *  CharacterDocument.activations. `usesRemaining: null` = nothing stored,
   *  i.e. full. Variant / slot picks are sheet build state and stay out. */
  activations: Record<string, VitalsActivation>;
}

export interface VitalsActivation {
  active: boolean;
  usesRemaining: number | null;
}

/** What ops need to know about an activation, from derive()'s
 *  availableActivations. */
export interface VitalsActivationLimit {
  name: string;
  /** Per-rest cap; null = unlimited uses. */
  usesMax: number | null;
  /** Switching it on starts concentration (and ends other concentration
   *  activations). */
  concentration?: boolean;
  /** Mutually exclusive group: switching one on switches the others off. */
  group?: string;
  /** resourcesSpent keys that reset when it is switched on ("once per
   *  active Rage" pools). */
  resetsResources?: string[];
  /** Condition slug it injects while on; switching it off also clears a
   *  hand-set copy of it from `conditions` (a ticked `rage`). */
  condition?: string;
  /** Switching it on ends Concentration (Rage). */
  endsConcentration?: boolean;
  /** It ends when the character drops to 0 HP — its `autoCancelOn`
   *  lists Unconscious or Incapacitated (Rage). */
  endsAtZeroHp?: boolean;
  /** Needs this activation on to start; ends when it ends (Rage of the
   *  Gods → rage). */
  requiresActivation?: string;
  /** Why it can't be started now (derive()'s `blocked`): heavy armor,
   *  Incapacitated, its required activation off. Starting it is refused. */
  blocked?: string;
  /** Pool one start draws on, on top of its own uses (an item's charges,
   *  Sorcery Points). Starting is refused when too little is left. */
  spends?: { key: string; n: number };
}

/** Bounds an op is clamped to — computed from derive() by whoever applies
 *  the op (server: same content scope as the hp route; client: shipped with
 *  the snapshot). */
export interface VitalsLimits {
  /** Derived max HP. Null when derive() couldn't run: healing then refuses
   *  rather than over-heal. */
  maxHp: number | null;
  /** resourcesSpent key → pool maximum. Spending a key not listed is
   *  refused, so an op can't plant arbitrary keys in the document. */
  resources: Record<string, number>;
  /** Class slug → hit dice total (that class's level). */
  hitDice: Record<string, number>;
  /** Display names for resource keys, used only for summaries. */
  names?: Record<string, string>;
  /** Activation id → limits. Absent on old snapshots; activation ops then
   *  refuse. */
  activations?: Record<string, VitalsActivationLimit>;
  /** Reduce-to-zero triggers that can keep the character up (Relentless
   *  Endurance, Relentless Rage) — offered by the party view before a hit
   *  that would drop them to 0. See zeroHpSaverChoices. */
  zeroHpSavers?: VitalsZeroHpSaver[];
}

/** A reduce-to-zero saver as the party view needs it. */
export interface VitalsZeroHpSaver {
  triggerId: string;
  name: string;
  /** resourcesSpent key of its use pool, when limited. */
  resourceId: string | null;
  setHpTo: number;
  /** A save the player rolls first (Relentless Rage's CON save). */
  save?: { ability: string; dc: number | null };
  /** Conditions its scope needs (Relentless Rage: rage). An active
   *  activation's condition counts. */
  requiresConditions?: string[];
}

export type EconomyField = 'action' | 'bonusAction' | 'reaction';

export type VitalsOp =
  /** Untyped damage: temp HP absorbs first, then an active form, then HP. */
  | { op: 'damage'; amount: number }
  /** Healing, capped at max HP. Rising above 0 clears death saves and ends
   *  the 0-HP knockout (removes `unconscious`). */
  | { op: 'heal'; amount: number }
  /** Raw HP delta with no absorption and no side effects, clamped to
   *  [0, max]. What undo is made of. */
  | { op: 'adjustHp'; delta: number }
  | { op: 'adjustTempHp'; delta: number }
  /** No-op without an active form. */
  | { op: 'adjustFormHp'; delta: number }
  /** Absolute set — refused (conflict) unless current HP equals `expected`. */
  | { op: 'setHp'; value: number; expected: number }
  | { op: 'setTempHp'; value: number; expected: number }
  /** 5e temp HP: keep the higher of current and new. */
  | { op: 'grantTempHp'; amount: number }
  /** HP becomes at least `value` (Relentless Endurance's "drop to 1"). */
  | { op: 'floorHp'; value: number }
  | { op: 'spend'; key: string; n?: number }
  | { op: 'restore'; key: string; n?: number }
  | { op: 'spendHitDie'; classSlug: string; n?: number }
  | { op: 'restoreHitDie'; classSlug: string; n?: number }
  | { op: 'addCondition'; condition: string }
  | { op: 'removeCondition'; condition: string }
  /** Stack level (exhaustion) ± delta, clamped to [0, 10]; 0 removes the
   *  condition. */
  | { op: 'conditionLevel'; condition: string; delta: number }
  | { op: 'deathSave'; result: 'success' | 'failure'; delta: number }
  | { op: 'clearDeathSaves' }
  | { op: 'concentrate'; label: string; sinceRound?: number }
  | { op: 'dropConcentration' }
  | { op: 'inspiration'; on: boolean }
  | { op: 'economy'; field: EconomyField; used: boolean }
  /** Movement used ± delta, never below 0. */
  | { op: 'movement'; delta: number }
  /** Reset action / bonus action / reaction / movement for a new round. */
  | { op: 'newRound' }
  /** Spend / regain uses of an activation (Rage), clamped to [0, usesMax]. */
  | { op: 'spendActivation'; id: string; n?: number }
  | { op: 'restoreActivation'; id: string; n?: number }
  /** Switch an activation on or off, with the sheet's rules: on ends other
   *  activations in its group and, for a concentration activation, other
   *  concentration activations, and starts concentrating on it; off ends
   *  that concentration. `spendUse` also spends one use when switching on
   *  (refused when none are left). Already in the requested state = no-op,
   *  so two people tapping "Rage" at once spend one use. */
  | { op: 'activate'; id: string; on: boolean; spendUse?: boolean };

export type VitalsOpKind = VitalsOp['op'];

export const MAX_CONDITION_LEVEL = 10;
const MAX_DEATH_SAVES = 3;

/** Ops that touch the combat economy rather than "how hurt / how spent" —
 *  the campaign gates them on `planForOthers`, like combat-state. */
export const ECONOMY_OPS: ReadonlySet<VitalsOpKind> = new Set(['economy', 'movement', 'newRound']);

/** A compare-and-set op saw a different value than it expected. */
export class VitalsConflictError extends Error {
  constructor(
    readonly field: 'currentHp' | 'tempHp',
    readonly expected: number,
    readonly actual: number
  ) {
    super(`${field} is ${actual}, not ${expected}`);
    this.name = 'VitalsConflictError';
  }
}

/** An op that can't apply to this character at all (unknown resource, no
 *  max HP to cap a heal at). */
export class VitalsOpError extends Error {
  constructor(
    message: string,
    /** 'no-max-hp' is a state problem (derive() failed), the rest are bad
     *  requests. */
    readonly code: 'no-max-hp' | 'no-uses' | 'blocked' | 'unknown-resource' | 'unknown-op' = 'unknown-op'
  ) {
    super(message);
    this.name = 'VitalsOpError';
  }
}

export interface ApplyVitalsResult {
  state: VitalsState;
  /** Ops that put back exactly what this batch changed. Apply them in
   *  order. Empty when the batch changed nothing. */
  undo: VitalsOp[];
  /** Short human description, e.g. "−7 HP; used Level 1 slot". Empty when
   *  nothing changed. */
  summary: string;
}

// ---------------------------------------------------------------------------
// Document projection
// ---------------------------------------------------------------------------

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function counters(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (typeof n === 'number' && Number.isFinite(n) && n !== 0) out[k] = n;
  }
  return out;
}

function normSaves(v: unknown): VitalsDeathSaves | null {
  if (!v || typeof v !== 'object') return null;
  const s = num((v as VitalsDeathSaves).successes);
  const f = num((v as VitalsDeathSaves).failures);
  return s === 0 && f === 0 ? null : { successes: s, failures: f };
}

/** Project a stored character document onto the fields ops work on. Total:
 *  missing or malformed fields read as their empty value. */
export function vitalsOf(doc: Record<string, unknown> | null | undefined): VitalsState {
  const d = (doc ?? {}) as Record<string, unknown>;
  const form = d.polymorphForm as { currentHp?: unknown; maxHp?: unknown } | null | undefined;
  const conc = d.concentrating as { label?: unknown; sinceRound?: unknown } | null | undefined;
  return {
    currentHp: num(d.currentHp),
    tempHp: num(d.tempHp),
    form:
      form && typeof form === 'object' && typeof form.currentHp === 'number' && typeof form.maxHp === 'number'
        ? { currentHp: form.currentHp, maxHp: form.maxHp }
        : null,
    deathSaves: normSaves(d.deathSaves),
    conditions: Array.isArray(d.conditions)
      ? (d.conditions as unknown[]).filter((c): c is string => typeof c === 'string')
      : [],
    conditionStacks: counters(d.conditionStacks),
    resourcesSpent: counters(d.resourcesSpent),
    hitDiceSpent: counters(d.hitDiceSpent),
    concentrating:
      conc && typeof conc === 'object' && typeof conc.label === 'string'
        ? {
            label: conc.label,
            ...(typeof conc.sinceRound === 'number' ? { sinceRound: conc.sinceRound } : {})
          }
        : null,
    heroicInspiration: d.heroicInspiration === true,
    economy: {
      action: d.actionUsedThisRound === true,
      bonusAction: d.bonusActionUsedThisRound === true,
      reaction: d.reactionUsedThisRound === true,
      movement: num(d.movementUsedThisRound)
    },
    activations: activationsOf(d.activations)
  };
}

const NO_ACTIVATION: VitalsActivation = { active: false, usesRemaining: null };

/** Normalised: only entries that are on or have uses stored. */
function activationsOf(v: unknown): Record<string, VitalsActivation> {
  const out: Record<string, VitalsActivation> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [id, s] of Object.entries(v as Record<string, unknown>)) {
    if (!s || typeof s !== 'object') continue;
    const st = s as { active?: unknown; usesRemaining?: unknown };
    const a: VitalsActivation = {
      active: st.active === true,
      usesRemaining: typeof st.usesRemaining === 'number' ? st.usesRemaining : null
    };
    if (a.active || a.usesRemaining !== null) out[id] = a;
  }
  return out;
}

const sameActivation = (a: VitalsActivation | undefined, b: VitalsActivation | undefined) =>
  (a?.active ?? false) === (b?.active ?? false) && (a?.usesRemaining ?? null) === (b?.usesRemaining ?? null);

/** Merge counters back, touching only keys whose value actually changed, so
 *  a write that didn't change a pool leaves its stored shape alone (the
 *  session-log diff stays quiet). */
function mergeCounters(stored: unknown, next: Record<string, number>): Record<string, number> {
  const base = stored && typeof stored === 'object' ? { ...(stored as Record<string, number>) } : {};
  const before = counters(stored);
  for (const k of new Set([...Object.keys(before), ...Object.keys(next)])) {
    const want = next[k] ?? 0;
    if ((before[k] ?? 0) === want) continue;
    if (want === 0) delete base[k];
    else base[k] = want;
  }
  return base;
}

/** Write a VitalsState back onto a document. Fields whose meaning didn't
 *  change keep their stored shape (an absent flag stays absent rather than
 *  becoming `false`). Everything outside the projection is copied through. */
export function withVitals<T extends object>(doc: T, v: VitalsState): T {
  const d = { ...(doc as Record<string, unknown>) };
  const cur = vitalsOf(d);
  d.currentHp = v.currentHp;
  d.tempHp = v.tempHp;
  if (v.form && d.polymorphForm && typeof d.polymorphForm === 'object' && cur.form?.currentHp !== v.form.currentHp) {
    d.polymorphForm = { ...(d.polymorphForm as Record<string, unknown>), currentHp: v.form.currentHp };
  }
  const saves = normSaves(v.deathSaves);
  const curSaves = cur.deathSaves;
  if (saves?.successes !== curSaves?.successes || saves?.failures !== curSaves?.failures) {
    if (saves) d.deathSaves = saves;
    else delete d.deathSaves;
  }
  if (v.conditions.join('\u0000') !== cur.conditions.join('\u0000')) d.conditions = [...v.conditions];
  else if (!Array.isArray(d.conditions)) d.conditions = [];
  if (JSON.stringify(counters(v.conditionStacks)) !== JSON.stringify(cur.conditionStacks)) {
    d.conditionStacks = mergeCounters(d.conditionStacks, v.conditionStacks);
  }
  if (JSON.stringify(counters(v.resourcesSpent)) !== JSON.stringify(cur.resourcesSpent)) {
    d.resourcesSpent = mergeCounters(d.resourcesSpent, v.resourcesSpent);
  }
  if (JSON.stringify(counters(v.hitDiceSpent)) !== JSON.stringify(cur.hitDiceSpent)) {
    d.hitDiceSpent = mergeCounters(d.hitDiceSpent, v.hitDiceSpent);
  } else if (!d.hitDiceSpent || typeof d.hitDiceSpent !== 'object') {
    d.hitDiceSpent = {};
  }
  if (JSON.stringify(v.concentrating) !== JSON.stringify(cur.concentrating)) {
    d.concentrating = v.concentrating ? { ...v.concentrating } : null;
  }
  if (v.heroicInspiration !== cur.heroicInspiration) d.heroicInspiration = v.heroicInspiration;
  if (v.economy.action !== cur.economy.action) d.actionUsedThisRound = v.economy.action;
  if (v.economy.bonusAction !== cur.economy.bonusAction) d.bonusActionUsedThisRound = v.economy.bonusAction;
  if (v.economy.reaction !== cur.economy.reaction) d.reactionUsedThisRound = v.economy.reaction;
  if (v.economy.movement !== cur.economy.movement) d.movementUsedThisRound = v.economy.movement;
  const nextActs = v.activations ?? {};
  const changedActs = [...new Set([...Object.keys(cur.activations), ...Object.keys(nextActs)])].filter(
    (id) => !sameActivation(cur.activations[id], nextActs[id])
  );
  if (changedActs.length > 0) {
    // Merge into the stored entries: variant / slot / activatedAtRound are
    // sheet state and must survive.
    const stored =
      d.activations && typeof d.activations === 'object' ? (d.activations as Record<string, Record<string, unknown>>) : {};
    const acts: Record<string, Record<string, unknown>> = { ...stored };
    for (const id of changedActs) {
      const want = nextActs[id] ?? NO_ACTIVATION;
      const entry: Record<string, unknown> = { ...(stored[id] ?? {}), active: want.active };
      if (want.usesRemaining === null) delete entry.usesRemaining;
      else entry.usesRemaining = want.usesRemaining;
      acts[id] = entry;
    }
    d.activations = acts;
  }
  return d as T;
}

// ---------------------------------------------------------------------------
// Application
// ---------------------------------------------------------------------------

function clone(v: VitalsState): VitalsState {
  return {
    ...v,
    form: v.form ? { ...v.form } : null,
    deathSaves: v.deathSaves ? { ...v.deathSaves } : null,
    conditions: [...v.conditions],
    conditionStacks: { ...v.conditionStacks },
    resourcesSpent: { ...v.resourcesSpent },
    hitDiceSpent: { ...v.hitDiceSpent },
    concentrating: v.concentrating ? { ...v.concentrating } : null,
    economy: { ...v.economy },
    activations: Object.fromEntries(Object.entries(v.activations ?? {}).map(([k, a]) => [k, { ...a }]))
  };
}

const int = (n: unknown, d = 0): number => (typeof n === 'number' && Number.isFinite(n) ? Math.trunc(n) : d);
const count = (n: unknown): number => Math.max(1, int(n, 1));
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const signed = (n: number) => (n >= 0 ? `+${n}` : `−${-n}`);

function capHp(hp: number, limits: VitalsLimits): number {
  return limits.maxHp == null ? Math.max(0, hp) : clamp(hp, 0, Math.max(0, limits.maxHp));
}

function levelOf(s: VitalsState, condition: string): number {
  if (!s.conditions.includes(condition)) return 0;
  return s.conditionStacks[condition] ?? 1;
}

function setLevel(s: VitalsState, condition: string, level: number): void {
  if (level <= 0) {
    s.conditions = s.conditions.filter((c) => c !== condition);
    delete s.conditionStacks[condition];
    return;
  }
  if (!s.conditions.includes(condition)) s.conditions.push(condition);
  // Exhaustion always carries an explicit level (the sheet's convention);
  // other conditions only once they actually stack.
  if (level === 1 && condition !== 'exhaustion') delete s.conditionStacks[condition];
  else s.conditionStacks[condition] = level;
}

function actOf(s: VitalsState, id: string): VitalsActivation {
  return s.activations[id] ?? NO_ACTIVATION;
}

/** Store an activation's state, normalised: full uses are "nothing stored"
 *  and an off, full activation has no entry. */
function setAct(s: VitalsState, id: string, lim: VitalsActivationLimit, a: VitalsActivation): void {
  const usesRemaining = a.usesRemaining !== null && a.usesRemaining === lim.usesMax ? null : a.usesRemaining;
  if (!a.active && usesRemaining === null) delete s.activations[id];
  else s.activations[id] = { active: a.active, usesRemaining };
}

/** Undo ops restoring death saves from `after` back to `before`. */
function savesUndo(before: VitalsDeathSaves | null, after: VitalsDeathSaves | null): VitalsOp[] {
  const out: VitalsOp[] = [];
  const ds = (before?.successes ?? 0) - (after?.successes ?? 0);
  const df = (before?.failures ?? 0) - (after?.failures ?? 0);
  if (ds) out.push({ op: 'deathSave', result: 'success', delta: ds });
  if (df) out.push({ op: 'deathSave', result: 'failure', delta: df });
  return out;
}

function nameOf(key: string, limits: VitalsLimits): string {
  const named = limits.names?.[key];
  if (named) return named;
  const slot = /^spell-slot\/L(\d+)$/.exec(key);
  if (slot) return `level ${slot[1]} slot`;
  return key.split('/').pop() ?? key;
}

/** Apply one op to `s` in place; returns its undo ops (in apply order) and a
 *  summary fragment, or null when the op changed nothing. */
function applyOne(
  s: VitalsState,
  op: VitalsOp,
  limits: VitalsLimits
): { undo: VitalsOp[]; text: string } | null {
  switch (op.op) {
    case 'damage': {
      const amount = Math.max(0, int(op.amount));
      if (amount === 0) return null;
      const beforeHp = s.currentHp;
      const beforeTemp = s.tempHp;
      const beforeForm = s.form?.currentHp ?? 0;
      if (s.form) {
        const r = applyFormDamage({ currentHp: s.currentHp, tempHp: s.tempHp }, { current: s.form.currentHp, max: s.form.maxHp }, amount);
        s.currentHp = r.base.currentHp ?? 0;
        s.tempHp = r.base.tempHp;
        s.form.currentHp = r.form.current;
      } else {
        const r = applyDamageDelta({ currentHp: s.currentHp, tempHp: s.tempHp }, amount);
        s.currentHp = r.currentHp ?? 0;
        s.tempHp = r.tempHp;
      }
      const undo: VitalsOp[] = [];
      if (beforeTemp !== s.tempHp) undo.push({ op: 'adjustTempHp', delta: beforeTemp - s.tempHp });
      if (s.form && beforeForm !== s.form.currentHp)
        undo.push({ op: 'adjustFormHp', delta: beforeForm - s.form.currentHp });
      if (beforeHp !== s.currentHp) undo.push({ op: 'adjustHp', delta: beforeHp - s.currentHp });
      if (undo.length === 0) return null;
      const out = knockOut(s, limits, beforeHp);
      undo.push(...out);
      return { undo, text: out.length > 0 ? `−${amount} HP, down to 0` : `−${amount} HP` };
    }
    case 'heal': {
      const amount = Math.max(0, int(op.amount));
      if (amount === 0) return null;
      if (limits.maxHp == null) throw new VitalsOpError('cannot compute max HP for this character', 'no-max-hp');
      const before = clone(s);
      s.currentHp = Math.min(Math.max(limits.maxHp, s.currentHp), s.currentHp + amount);
      const undo: VitalsOp[] = [];
      if (s.currentHp !== before.currentHp) undo.push({ op: 'adjustHp', delta: before.currentHp - s.currentHp });
      if (s.currentHp > 0) {
        s.deathSaves = null;
        undo.push(...savesUndo(before.deathSaves, null));
        if (before.currentHp <= 0 && s.conditions.includes('unconscious')) {
          s.conditions = s.conditions.filter((c) => c !== 'unconscious');
          undo.push({ op: 'addCondition', condition: 'unconscious' });
        }
      }
      if (undo.length === 0) return null;
      return { undo, text: `+${s.currentHp - before.currentHp} HP` };
    }
    case 'adjustHp': {
      const before = s.currentHp;
      s.currentHp = capHp(s.currentHp + int(op.delta), limits);
      if (s.currentHp === before) return null;
      return { undo: [{ op: 'adjustHp', delta: before - s.currentHp }], text: `${signed(s.currentHp - before)} HP` };
    }
    case 'adjustTempHp': {
      const before = s.tempHp;
      s.tempHp = Math.max(0, s.tempHp + int(op.delta));
      if (s.tempHp === before) return null;
      return { undo: [{ op: 'adjustTempHp', delta: before - s.tempHp }], text: `${signed(s.tempHp - before)} temp HP` };
    }
    case 'adjustFormHp': {
      if (!s.form) return null;
      const before = s.form.currentHp;
      s.form.currentHp = clamp(before + int(op.delta), 0, s.form.maxHp);
      if (s.form.currentHp === before) return null;
      return {
        undo: [{ op: 'adjustFormHp', delta: before - s.form.currentHp }],
        text: `${signed(s.form.currentHp - before)} form HP`
      };
    }
    case 'setHp': {
      if (s.currentHp !== int(op.expected)) throw new VitalsConflictError('currentHp', int(op.expected), s.currentHp);
      const before = clone(s);
      s.currentHp = capHp(int(op.value), limits);
      // Coming back above 0 HP ends death saves — the rule every HP write
      // has always applied.
      if (s.currentHp > 0) s.deathSaves = null;
      const undo: VitalsOp[] = [];
      if (s.currentHp !== before.currentHp) undo.push({ op: 'adjustHp', delta: before.currentHp - s.currentHp });
      undo.push(...savesUndo(before.deathSaves, s.deathSaves));
      if (undo.length === 0) return null;
      undo.push(...knockOut(s, limits, before.currentHp));
      return { undo, text: `HP set to ${s.currentHp}` };
    }
    case 'setTempHp': {
      if (s.tempHp !== int(op.expected)) throw new VitalsConflictError('tempHp', int(op.expected), s.tempHp);
      const before = s.tempHp;
      s.tempHp = Math.max(0, int(op.value));
      if (s.tempHp === before) return null;
      return { undo: [{ op: 'adjustTempHp', delta: before - s.tempHp }], text: `temp HP set to ${s.tempHp}` };
    }
    case 'grantTempHp': {
      const before = s.tempHp;
      s.tempHp = Math.max(s.tempHp, Math.max(0, int(op.amount)));
      if (s.tempHp === before) return null;
      return { undo: [{ op: 'adjustTempHp', delta: before - s.tempHp }], text: `${s.tempHp} temp HP` };
    }
    case 'floorHp': {
      const before = s.currentHp;
      s.currentHp = Math.max(s.currentHp, capHp(int(op.value), limits));
      if (s.currentHp === before) return null;
      return { undo: [{ op: 'adjustHp', delta: before - s.currentHp }], text: `HP up to ${s.currentHp}` };
    }
    case 'spend':
    case 'restore': {
      const max = limits.resources[op.key];
      const spent = s.resourcesSpent[op.key] ?? 0;
      if (max === undefined && (op.op === 'spend' || spent === 0)) {
        if (op.op === 'restore') return null;
        throw new VitalsOpError(`unknown resource: ${op.key}`, 'unknown-resource');
      }
      const n = count(op.n);
      const next =
        op.op === 'spend' ? Math.min(Math.max(spent, max ?? 0), spent + n) : Math.max(0, spent - n);
      if (next === spent) return null;
      if (next === 0) delete s.resourcesSpent[op.key];
      else s.resourcesSpent[op.key] = next;
      const moved = Math.abs(next - spent);
      const name = nameOf(op.key, limits);
      return op.op === 'spend'
        ? { undo: [{ op: 'restore', key: op.key, n: moved }], text: `used ${moved > 1 ? `${moved}× ` : ''}${name}` }
        : { undo: [{ op: 'spend', key: op.key, n: moved }], text: `regained ${moved > 1 ? `${moved}× ` : ''}${name}` };
    }
    case 'spendHitDie':
    case 'restoreHitDie': {
      const max = limits.hitDice[op.classSlug];
      const spent = s.hitDiceSpent[op.classSlug] ?? 0;
      if (max === undefined && (op.op === 'spendHitDie' || spent === 0)) {
        if (op.op === 'restoreHitDie') return null;
        throw new VitalsOpError(`no hit dice for class: ${op.classSlug}`, 'unknown-resource');
      }
      const n = count(op.n);
      const next =
        op.op === 'spendHitDie' ? Math.min(Math.max(spent, max ?? 0), spent + n) : Math.max(0, spent - n);
      if (next === spent) return null;
      if (next === 0) delete s.hitDiceSpent[op.classSlug];
      else s.hitDiceSpent[op.classSlug] = next;
      const moved = Math.abs(next - spent);
      return op.op === 'spendHitDie'
        ? { undo: [{ op: 'restoreHitDie', classSlug: op.classSlug, n: moved }], text: `spent ${moved} hit ${moved > 1 ? 'dice' : 'die'}` }
        : { undo: [{ op: 'spendHitDie', classSlug: op.classSlug, n: moved }], text: `regained ${moved} hit ${moved > 1 ? 'dice' : 'die'}` };
    }
    case 'addCondition': {
      const c = op.condition;
      if (!c || s.conditions.includes(c)) return null;
      setLevel(s, c, 1);
      return { undo: [{ op: 'removeCondition', condition: c }], text: `+${c}` };
    }
    case 'removeCondition': {
      const c = op.condition;
      const level = levelOf(s, c);
      if (level === 0) return null;
      setLevel(s, c, 0);
      const undo: VitalsOp[] = [{ op: 'addCondition', condition: c }];
      if (level > 1) undo.push({ op: 'conditionLevel', condition: c, delta: level - 1 });
      return { undo, text: `−${c}` };
    }
    case 'conditionLevel': {
      const c = op.condition;
      if (!c) return null;
      const before = levelOf(s, c);
      const next = clamp(before + int(op.delta), 0, MAX_CONDITION_LEVEL);
      if (next === before) return null;
      setLevel(s, c, next);
      const undo: VitalsOp[] =
        before === 0
          ? [{ op: 'removeCondition', condition: c }]
          : next === 0
            ? [{ op: 'addCondition', condition: c }, ...(before > 1 ? [{ op: 'conditionLevel', condition: c, delta: before - 1 } as VitalsOp] : [])]
            : [{ op: 'conditionLevel', condition: c, delta: before - next }];
      return { undo, text: next === 0 ? `−${c}` : `${c} ${next}` };
    }
    case 'deathSave': {
      const before = s.deathSaves;
      const key = op.result === 'success' ? 'successes' : 'failures';
      const cur = before?.[key] ?? 0;
      const next = clamp(cur + int(op.delta), 0, MAX_DEATH_SAVES);
      if (next === cur) return null;
      s.deathSaves = normSaves({ successes: before?.successes ?? 0, failures: before?.failures ?? 0, [key]: next });
      return {
        undo: [{ op: 'deathSave', result: op.result, delta: cur - next }],
        text: `death save ${op.result} ${next > cur ? '+' : '−'}${Math.abs(next - cur)}`
      };
    }
    case 'clearDeathSaves': {
      if (!s.deathSaves) return null;
      const undo = savesUndo(s.deathSaves, null);
      s.deathSaves = null;
      return { undo, text: 'death saves cleared' };
    }
    case 'concentrate': {
      const label = String(op.label ?? '').trim();
      if (!label) return null;
      const before = s.concentrating;
      const next = { label, ...(typeof op.sinceRound === 'number' ? { sinceRound: op.sinceRound } : {}) };
      if (JSON.stringify(before) === JSON.stringify(next)) return null;
      s.concentrating = next;
      return {
        undo: [before ? { op: 'concentrate', ...before } : { op: 'dropConcentration' }],
        text: `concentrating on ${label}`
      };
    }
    case 'dropConcentration': {
      const before = s.concentrating;
      if (!before) return null;
      s.concentrating = null;
      return { undo: [{ op: 'concentrate', ...before }], text: `dropped ${before.label}` };
    }
    case 'inspiration': {
      if (s.heroicInspiration === !!op.on) return null;
      s.heroicInspiration = !!op.on;
      return { undo: [{ op: 'inspiration', on: !op.on }], text: op.on ? '+inspiration' : 'used inspiration' };
    }
    case 'economy': {
      const before = s.economy[op.field];
      if (before === !!op.used) return null;
      s.economy[op.field] = !!op.used;
      const label = op.field === 'bonusAction' ? 'bonus action' : op.field;
      return { undo: [{ op: 'economy', field: op.field, used: before }], text: `${label} ${op.used ? 'used' : 'ready'}` };
    }
    case 'movement': {
      const before = s.economy.movement;
      s.economy.movement = Math.max(0, before + int(op.delta));
      if (s.economy.movement === before) return null;
      return {
        undo: [{ op: 'movement', delta: before - s.economy.movement }],
        text: `moved ${signed(s.economy.movement - before)} ft`
      };
    }
    case 'newRound': {
      const e = s.economy;
      const undo: VitalsOp[] = [];
      for (const field of ['action', 'bonusAction', 'reaction'] as const) {
        if (e[field]) undo.push({ op: 'economy', field, used: true });
      }
      if (e.movement > 0) undo.push({ op: 'movement', delta: e.movement });
      if (undo.length === 0) return null;
      s.economy = { action: false, bonusAction: false, reaction: false, movement: 0 };
      return { undo, text: 'new round' };
    }
    case 'spendActivation':
    case 'restoreActivation': {
      const lim = limits.activations?.[op.id];
      if (!lim || lim.usesMax == null) {
        if (op.op === 'restoreActivation') return null;
        throw new VitalsOpError(`no limited uses for activation: ${op.id}`, 'unknown-resource');
      }
      const st = actOf(s, op.id);
      const left = st.usesRemaining ?? lim.usesMax;
      const n = count(op.n);
      const next = op.op === 'spendActivation' ? Math.max(0, left - n) : Math.min(Math.max(left, lim.usesMax), left + n);
      if (next === left) return null;
      setAct(s, op.id, lim, { ...st, usesRemaining: next });
      const moved = Math.abs(next - left);
      return op.op === 'spendActivation'
        ? { undo: [{ op: 'restoreActivation', id: op.id, n: moved }], text: `used ${moved > 1 ? `${moved}× ` : ''}${lim.name}` }
        : { undo: [{ op: 'spendActivation', id: op.id, n: moved }], text: `regained ${moved > 1 ? `${moved}× ` : ''}${lim.name}` };
    }
    case 'activate': {
      const lim = limits.activations?.[op.id];
      if (!lim) throw new VitalsOpError(`unknown activation: ${op.id}`, 'unknown-resource');
      const st = actOf(s, op.id);
      if (st.active === !!op.on) return null;
      const beforeConc = s.concentrating;
      const undo: VitalsOp[] = [{ op: 'activate', id: op.id, on: !op.on }];
      /** Once-per-activation pools this start restored (Fanatical Focus). */
      const restored: string[] = [];
      if (op.on) {
        if (lim.blocked) throw new VitalsOpError(`can't start ${lim.name}: ${lim.blocked}`, 'blocked');
        if (lim.requiresActivation && !actOf(s, lim.requiresActivation).active) {
          const req = limits.activations?.[lim.requiresActivation]?.name ?? lim.requiresActivation;
          throw new VitalsOpError(`can't start ${lim.name}: needs ${req}`, 'blocked');
        }
        let usesRemaining = st.usesRemaining;
        if (op.spendUse && lim.usesMax != null) {
          const left = st.usesRemaining ?? lim.usesMax;
          if (left <= 0) throw new VitalsOpError(`no uses of ${lim.name} left`, 'no-uses');
          usesRemaining = left - 1;
          undo.push({ op: 'restoreActivation', id: op.id, n: 1 });
        }
        if (op.spendUse && lim.spends) {
          const { key, n } = lim.spends;
          const spent = s.resourcesSpent[key] ?? 0;
          if ((limits.resources[key] ?? 0) - spent < n)
            throw new VitalsOpError(`not enough ${nameOf(key, limits)} for ${lim.name}`, 'no-uses');
          s.resourcesSpent[key] = spent + n;
          undo.push({ op: 'restore', key, n });
        }
        // Same exclusions toggleActivation applies on the sheet.
        for (const [otherId, other] of Object.entries(limits.activations ?? {})) {
          if (otherId === op.id || !actOf(s, otherId).active) continue;
          const sameGroup = !!lim.group && other.group === lim.group;
          const bothConc = (!!lim.concentration || !!lim.endsConcentration) && !!other.concentration;
          if (!sameGroup && !bothConc) continue;
          setAct(s, otherId, other, { ...actOf(s, otherId), active: false });
          undo.push({ op: 'activate', id: otherId, on: true });
        }
        setAct(s, op.id, lim, { active: true, usesRemaining });
        if (lim.endsConcentration) s.concentrating = null;
        if (lim.concentration) s.concentrating = { label: lim.name };
        for (const key of lim.resetsResources ?? []) {
          const spent = s.resourcesSpent[key] ?? 0;
          if (spent <= 0) continue;
          delete s.resourcesSpent[key];
          undo.push({ op: 'spend', key, n: spent });
          restored.push(limits.names?.[key] ?? key);
        }
      } else {
        // Its dependents end with it (Rage of the Gods with Rage).
        const ending = [op.id];
        while (ending.length > 0) {
          const id = ending.shift()!;
          const l = id === op.id ? lim : limits.activations?.[id];
          if (!l) continue;
          if (id !== op.id) undo.push({ op: 'activate', id, on: true });
          setAct(s, id, l, { ...actOf(s, id), active: false });
          if (l.concentration && s.concentrating?.label === l.name) s.concentrating = null;
          // Its condition ends with it, also when ticked by hand.
          if (l.condition && levelOf(s, l.condition) > 0) {
            const level = levelOf(s, l.condition);
            setLevel(s, l.condition, 0);
            undo.push({ op: 'addCondition', condition: l.condition });
            if (level > 1) undo.push({ op: 'conditionLevel', condition: l.condition, delta: level - 1 });
          }
          for (const [depId, dep] of Object.entries(limits.activations ?? {})) {
            if (dep.requiresActivation === id && actOf(s, depId).active) ending.push(depId);
          }
        }
      }
      if (JSON.stringify(beforeConc) !== JSON.stringify(s.concentrating)) {
        undo.push(beforeConc ? { op: 'concentrate', ...beforeConc } : { op: 'dropConcentration' });
      }
      return {
        undo,
        text: `${lim.name} ${op.on ? 'on' : 'off'}${restored.length > 0 ? ` (${restored.join(', ')} restored)` : ''}`
      };
    }
    default: {
      const unknown: never = op;
      throw new VitalsOpError(`unknown op: ${(unknown as { op?: string }).op}`);
    }
  }
}

/** Dropping from above 0 to 0 HP knocks the character out, as the sheet
 *  does: Unconscious, and every activation that ends on it (Rage) ends,
 *  taking its condition along. Returns the undo ops; mutates `s`. */
function knockOut(s: VitalsState, limits: VitalsLimits, beforeHp: number): VitalsOp[] {
  if (!(beforeHp > 0) || s.currentHp !== 0) return [];
  const undo: VitalsOp[] = [];
  if (!s.conditions.includes('unconscious')) {
    setLevel(s, 'unconscious', 1);
    undo.push({ op: 'removeCondition', condition: 'unconscious' });
  }
  for (const [id, lim] of Object.entries(limits.activations ?? {})) {
    if (!lim.endsAtZeroHp || !actOf(s, id).active) continue;
    setAct(s, id, lim, { ...actOf(s, id), active: false });
    undo.push({ op: 'activate', id, on: true });
    if (lim.concentration && s.concentrating?.label === lim.name) {
      undo.push({ op: 'concentrate', ...s.concentrating });
      s.concentrating = null;
    }
    if (lim.condition && levelOf(s, lim.condition) > 0) {
      setLevel(s, lim.condition, 0);
      undo.push({ op: 'addCondition', condition: lim.condition });
    }
    // Dependents (Rage of the Gods) end with it.
    for (const [depId, dep] of Object.entries(limits.activations ?? {})) {
      if (dep.requiresActivation !== id || !actOf(s, depId).active) continue;
      setAct(s, depId, dep, { ...actOf(s, depId), active: false });
      undo.push({ op: 'activate', id: depId, on: true });
      if (dep.condition && levelOf(s, dep.condition) > 0) {
        setLevel(s, dep.condition, 0);
        undo.push({ op: 'addCondition', condition: dep.condition });
      }
    }
  }
  return undo;
}

/** The savers that apply to a hit of `amount` on this state: the hit must
 *  drop the character from above 0 to 0, the saver's use pool must have a
 *  use left, and its required conditions (hand-set or an active
 *  activation's) must hold. With `chosen`, the ops that take it instead of
 *  the knockout: HP set to the saver's value, temp HP gone, a use spent. */
export function zeroHpSaverChoices(
  s: Pick<VitalsState, 'currentHp' | 'tempHp' | 'conditions' | 'activations' | 'resourcesSpent'>,
  limits: VitalsLimits,
  amount: number
): Array<{ saver: VitalsZeroHpSaver; ops: VitalsOp[] }> {
  if (!(s.currentHp > 0) || amount < s.currentHp + s.tempHp) return [];
  const conditions = new Set(s.conditions);
  for (const [id, lim] of Object.entries(limits.activations ?? {})) {
    if (lim.condition && s.activations[id]?.active) conditions.add(lim.condition);
  }
  const out: Array<{ saver: VitalsZeroHpSaver; ops: VitalsOp[] }> = [];
  for (const saver of limits.zeroHpSavers ?? []) {
    if (!(saver.requiresConditions ?? []).every((c) => conditions.has(c))) continue;
    if (saver.resourceId) {
      const max = limits.resources[saver.resourceId] ?? 0;
      if ((s.resourcesSpent[saver.resourceId] ?? 0) >= max) continue;
    }
    const ops: VitalsOp[] = [{ op: 'setHp', value: saver.setHpTo, expected: s.currentHp }];
    if (s.tempHp > 0) ops.push({ op: 'setTempHp', value: 0, expected: s.tempHp });
    if (saver.resourceId) ops.push({ op: 'spend', key: saver.resourceId });
    out.push({ saver, ops });
  }
  return out;
}

/**
 * Apply a batch of ops, all-or-nothing: a conflict or invalid op throws and
 * the input is untouched (it is never mutated anyway). Returns the new
 * state, the undo batch and a summary.
 */
export function applyVitalsOps(
  state: VitalsState,
  limits: VitalsLimits,
  ops: readonly VitalsOp[]
): ApplyVitalsResult {
  const s = clone(state);
  const undoGroups: VitalsOp[][] = [];
  const texts: string[] = [];
  for (const op of ops) {
    const r = applyOne(s, op, limits);
    if (!r) continue;
    undoGroups.push(r.undo);
    texts.push(r.text);
  }
  // Undo runs the inverse of the last op first.
  return { state: s, undo: undoGroups.reverse().flat(), summary: texts.join('; ') };
}

/** Like applyVitalsOps but never throws: ops that would conflict or are
 *  invalid are skipped. For rendering an optimistic view — the server is
 *  the one that refuses. */
export function previewVitalsOps(
  state: VitalsState,
  limits: VitalsLimits,
  ops: readonly VitalsOp[]
): VitalsState {
  let s = state;
  for (const op of ops) {
    try {
      s = applyVitalsOps(s, limits, [op]).state;
    } catch {
      // skipped
    }
  }
  return s;
}

/**
 * The ops that turn `before` into `after`, as safe deltas (no compare-and-
 * set). Lets a caller compute an edit with ordinary document code — the
 * sheet's existing updaters — and still ship it as commuting ops.
 * `applyVitalsOps(before, limits, vitalsDiffOps(before, after))` gives
 * `after` whenever `after` is within limits.
 */
export function vitalsDiffOps(before: VitalsState, after: VitalsState, limits?: VitalsLimits): VitalsOp[] {
  const ops: VitalsOp[] = [];
  if (after.tempHp !== before.tempHp) ops.push({ op: 'adjustTempHp', delta: after.tempHp - before.tempHp });
  if (before.form && after.form && after.form.currentHp !== before.form.currentHp) {
    ops.push({ op: 'adjustFormHp', delta: after.form.currentHp - before.form.currentHp });
  }
  if (after.currentHp !== before.currentHp) ops.push({ op: 'adjustHp', delta: after.currentHp - before.currentHp });
  for (const key of new Set([...Object.keys(before.resourcesSpent), ...Object.keys(after.resourcesSpent)])) {
    const d = (after.resourcesSpent[key] ?? 0) - (before.resourcesSpent[key] ?? 0);
    if (d > 0) ops.push({ op: 'spend', key, n: d });
    else if (d < 0) ops.push({ op: 'restore', key, n: -d });
  }
  for (const classSlug of new Set([...Object.keys(before.hitDiceSpent), ...Object.keys(after.hitDiceSpent)])) {
    const d = (after.hitDiceSpent[classSlug] ?? 0) - (before.hitDiceSpent[classSlug] ?? 0);
    if (d > 0) ops.push({ op: 'spendHitDie', classSlug, n: d });
    else if (d < 0) ops.push({ op: 'restoreHitDie', classSlug, n: -d });
  }
  const lvl = (s: VitalsState, c: string) => (s.conditions.includes(c) ? (s.conditionStacks[c] ?? 1) : 0);
  for (const c of before.conditions) {
    if (!after.conditions.includes(c)) ops.push({ op: 'removeCondition', condition: c });
  }
  for (const c of after.conditions) {
    if (!before.conditions.includes(c)) ops.push({ op: 'addCondition', condition: c });
    // addCondition lands at level 1 (exhaustion explicitly, others implied).
    const from = before.conditions.includes(c) ? lvl(before, c) : 1;
    const to = lvl(after, c);
    if (to !== from) ops.push({ op: 'conditionLevel', condition: c, delta: to - from });
  }
  const ds = (after.deathSaves?.successes ?? 0) - (before.deathSaves?.successes ?? 0);
  const df = (after.deathSaves?.failures ?? 0) - (before.deathSaves?.failures ?? 0);
  if (ds) ops.push({ op: 'deathSave', result: 'success', delta: ds });
  if (df) ops.push({ op: 'deathSave', result: 'failure', delta: df });
  // Activations: switch-offs, then uses, then switch-ons (so a group switch
  // never fights itself). Uses need the limits to read "nothing stored" as
  // full; without them only explicit counts diff.
  const actOps: VitalsOp[] = [];
  const ba = before.activations ?? {};
  const aa = after.activations ?? {};
  const ids = [...new Set([...Object.keys(ba), ...Object.keys(aa)])];
  for (const id of ids) {
    if ((ba[id]?.active ?? false) && !(aa[id]?.active ?? false)) actOps.push({ op: 'activate', id, on: false });
  }
  for (const id of ids) {
    const max = limits?.activations?.[id]?.usesMax ?? null;
    const from = ba[id]?.usesRemaining ?? max;
    const to = aa[id]?.usesRemaining ?? max;
    if (from === null || to === null || from === to) continue;
    actOps.push(to < from ? { op: 'spendActivation', id, n: from - to } : { op: 'restoreActivation', id, n: to - from });
  }
  for (const id of ids) {
    if (!(ba[id]?.active ?? false) && (aa[id]?.active ?? false)) actOps.push({ op: 'activate', id, on: true });
  }
  ops.push(...actOps);
  // Switching a concentration activation moves concentration as a side
  // effect, so after any activation op restate it explicitly (a no-op when
  // already right).
  if (actOps.length > 0 || JSON.stringify(after.concentrating) !== JSON.stringify(before.concentrating)) {
    ops.push(after.concentrating ? { op: 'concentrate', ...after.concentrating } : { op: 'dropConcentration' });
  }
  if (after.heroicInspiration !== before.heroicInspiration) ops.push({ op: 'inspiration', on: after.heroicInspiration });
  for (const field of ['action', 'bonusAction', 'reaction'] as const) {
    if (after.economy[field] !== before.economy[field]) ops.push({ op: 'economy', field, used: after.economy[field] });
  }
  if (after.economy.movement !== before.economy.movement) {
    ops.push({ op: 'movement', delta: after.economy.movement - before.economy.movement });
  }
  return ops;
}

/** Top-level CharacterDocument keys owned by vitals ops (plus
 *  `polymorphForm.currentHp`). */
export const VITALS_DOC_KEYS = [
  'currentHp',
  'tempHp',
  'deathSaves',
  'conditions',
  'conditionStacks',
  'resourcesSpent',
  'hitDiceSpent',
  'concentrating',
  'heroicInspiration',
  'actionUsedThisRound',
  'bonusActionUsedThisRound',
  'reactionUsedThisRound',
  'movementUsedThisRound'
] as const;

/** A document with every vitals-owned field removed — for asking "did this
 *  edit change anything besides vitals?". */
export function withoutVitals(doc: object): Record<string, unknown> {
  const d = { ...(doc as Record<string, unknown>) };
  for (const k of VITALS_DOC_KEYS) delete d[k];
  if (d.polymorphForm && typeof d.polymorphForm === 'object') {
    const f = { ...(d.polymorphForm as Record<string, unknown>) };
    delete f.currentHp;
    d.polymorphForm = f;
  }
  if (d.activations && typeof d.activations === 'object') {
    d.activations = Object.fromEntries(
      Object.entries(d.activations as Record<string, Record<string, unknown>>).map(([id, s]) => {
        const rest = { ...(s ?? {}) };
        delete rest.active;
        delete rest.usesRemaining;
        return [id, rest];
      })
    );
  }
  return d;
}

/** Spell-slot key for a level. Pact slots share it: derive() folds Pact
 *  Magic into `stats.spellSlots`. */
export const slotKey = (level: number): string => `spell-slot/L${level}`;

/** Limits for a character from its derive() output. Spell slots (incl. pact
 *  slots), class resources and use-limited features all key into
 *  `resourcesSpent`; hit dice key by class slug. */
export function vitalsLimitsFrom(
  doc: { classes?: Array<{ slug: string; level: number }> } | null | undefined,
  derived:
    | (Pick<Derived, 'stats' | 'resources' | 'classResources'> &
        Partial<Pick<Derived, 'availableActivations' | 'triggers'>>)
    | null
    | undefined
): VitalsLimits {
  const resources: Record<string, number> = {};
  const names: Record<string, string> = {};
  for (const [lvl, slot] of Object.entries(derived?.stats.spellSlots ?? {})) {
    if (!slot || slot.max <= 0) continue;
    resources[slotKey(Number(lvl))] = slot.max;
    names[slotKey(Number(lvl))] = `level ${lvl} slot`;
  }
  for (const r of [...(derived?.resources ?? []), ...(derived?.classResources ?? [])]) {
    if (r.max > 0) {
      resources[r.id] = r.max;
      names[r.id] = r.name;
    }
  }
  const hitDice: Record<string, number> = {};
  for (const c of Array.isArray(doc?.classes) ? doc.classes : []) {
    if (c && typeof c.slug === 'string' && typeof c.level === 'number') {
      hitDice[c.slug] = (hitDice[c.slug] ?? 0) + c.level;
    }
  }
  // Activations (Rage, Bladesong, Wild Shape…) keep their uses in
  // CharacterDocument.activations, not resourcesSpent.
  const activations: Record<string, VitalsActivationLimit> = {};
  for (const a of derived?.availableActivations ?? []) {
    activations[a.id] = {
      name: a.name,
      usesMax: a.usesMax,
      ...(a.concentration ? { concentration: true } : {}),
      ...(a.group ? { group: a.group } : {}),
      ...(a.resetsResources?.length ? { resetsResources: a.resetsResources } : {}),
      ...(a.condition ? { condition: a.condition } : {}),
      ...(a.endsConcentration ? { endsConcentration: true } : {}),
      ...((a.autoCancelOn ?? []).some((e) => e === 'unconscious' || e === 'incapacitated')
        ? { endsAtZeroHp: true }
        : {}),
      ...(a.requiresActivation ? { requiresActivation: a.requiresActivation } : {}),
      ...(a.blocked ? { blocked: a.blocked } : {}),
      ...(a.spendsResource && resources[a.spendsResource] !== undefined
        ? { spends: { key: a.spendsResource, n: Math.max(1, a.resourceCost ?? 1) } }
        : {})
    };
  }
  const zeroHpSavers = zeroHpSaverDecls(derived?.triggers ?? []);
  return {
    maxHp: derived?.stats.hp.max ?? null,
    resources,
    hitDice,
    names,
    activations,
    ...(zeroHpSavers.length > 0 ? { zeroHpSavers } : {})
  };
}
