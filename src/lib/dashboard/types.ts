// Wire shape of the party dashboard — the payload behind the spectator view
// (/watch/[token]) and the table view (/c/[code]/table). Built server-side by
// $lib/server/party-dashboard, always through the PLAYER lens: whoever asks,
// the payload carries only what a player in the campaign may see.

import type { VitalsLimits, VitalsState } from '$lib/rules/vitals-ops';

export interface DashboardSpellSlot {
  level: number;
  max: number;
  used: number;
}

export interface DashboardResource {
  id: string;
  name: string;
  current: number;
  max: number;
}

/** A spendable pool the party view renders as pips — keyed like
 *  CharacterDocument.resourcesSpent, so a tap is `spend {key}`. */
export interface DashboardPool {
  key: string;
  /** Derive()'s label ("Rage", "level 2 slot") — never pack prose. */
  name: string;
  max: number;
  /** 'pact' = a warlock's Pact Magic slots (same keys as spell slots).
   *  'activation' = an activation's uses (Rage): `key` is the activation id
   *  (not a resourcesSpent key) and the ops are spendActivation /
   *  restoreActivation / activate. */
  group: 'slot' | 'pact' | 'class' | 'feature' | 'activation';
  /** Spell level, for slot / pact pools. */
  level?: number;
}

export interface DashboardHitDie {
  classSlug: string;
  /** Class display name. */
  name: string;
  /** Die size (10 for d10), when the class row says. */
  die: number | null;
  total: number;
}

export interface DashboardItem {
  /** Display name only — never the item's description prose. */
  name: string;
  equipped: boolean;
  attuned: boolean;
  charges: number | null;
}

export interface DashboardPartyMember {
  id: string;
  name: string;
  portrait: string | null;
  /** "Fighter 3 / Wizard 1". */
  classLine: string;
  level: number;
  /** False for a stub character with no document yet — every stat below is
   *  null/empty in that case. */
  hasSheet: boolean;
  currentHp: number | null;
  maxHp: number | null;
  tempHp: number;
  ac: number | null;
  conditions: string[];
  concentrating: string | null;
  deathSaves: { successes: number; failures: number } | null;
  spellSlots: DashboardSpellSlot[];
  resources: DashboardResource[];
  inventory: DashboardItem[];
  /** characters.updatedAt (ms) the vitals below were read at. */
  updatedAt: number;
  /** Raw in-combat state the party view edits with vitals ops; the flat
   *  fields above are its display projection. Null without a sheet. */
  vitals: VitalsState | null;
  limits: VitalsLimits | null;
  pools: DashboardPool[];
  hitDice: DashboardHitDie[];
  /** Walking speed (ft), for the movement tracker. */
  speed: number | null;
  /** Vitals op ids recently applied — see $lib/client/vitals-queue. */
  recentOpIds: string[];
}

export interface DashboardCombatant {
  id: string;
  /** Player-visible label: the real name for PCs and identity-revealed
   *  creatures, "Enemy N" otherwise. */
  name: string;
  kind: string;
  characterId: string | null;
  initiative: number | null;
  /** Exact numbers only when a player may see them (PCs, vitals-revealed
   *  creatures); null otherwise — `hpBucket` is then the only HP signal. */
  currentHp: number | null;
  maxHp: number | null;
  tempHp: number;
  hpBucket: string;
  conditions: string[];
  concentrating: string | null;
}

export interface DashboardEncounter {
  id: string;
  name: string;
  status: string;
  round: number;
  activeParticipantId: string | null;
  combatants: DashboardCombatant[];
}

export interface TimelineEntry {
  id: string;
  /** ms since epoch. */
  at: number;
  /** 'combat' rows come from action_log; 'session' rows from session_log. */
  source: 'combat' | 'session';
  /** 'combat' for action-log rows; the session_log kind otherwise ('hp',
   *  'condition', 'rest', 'note', …). */
  kind: string;
  /** DM-only note. Never present for a non-DM viewer — private rows are
   *  dropped server-side, this flag only labels them for the DM. */
  isPrivate: boolean;
  /** This row corrects an earlier one (an HP restore, an amended note). */
  amendsId: string | null;
  /** A later row corrects this one. */
  amendedById: string | null;
  /** Who made the change (username), when known. */
  actorName: string | null;
  /** Session 'hp' rows carry the HP they started from — the DM can restore
   *  the character to it. */
  restorable: boolean;
  /** Character this entry is about (actor or target), for filtering. */
  characterIds: string[];
  /** Human-readable line, composed server-side from redacted fields. */
  summary: string;
  encounterName: string | null;
  round: number | null;
  hpBefore: number | null;
  hpAfter: number | null;
  /** At least one field was withheld from this viewer. */
  redacted: boolean;
}

/** Table view (DM) quick HP control, dispatched by PartyDashboard. Party
 *  members are addressed by character, combatants by participant. */
export interface AdjustEvent {
  target:
    | { kind: 'character'; id: string }
    | { kind: 'participant'; id: string; encounterId: string };
  mode: 'damage' | 'heal';
  amount: number;
}

/** A `vitals` event from the live SSE stream (GET /api/campaigns/[code]/live),
 *  as the browser receives it. */
export interface LiveVitalsEvent {
  type: 'vitals';
  characterId: string;
  updatedAt: number;
  vitals: VitalsState;
  limits: VitalsLimits;
  recentOpIds: string[];
  actor: { username: string } | null;
  summary: string;
  opId: string | null;
}

/** The campaign's table permissions (all on by default). Carried on the
 *  dashboard so an open table view picks up a DM's change on its next poll. */
export interface TablePermissions {
  actForOthers: boolean;
  editOthersVitals: boolean;
  planForOthers: boolean;
}

export interface PartyDashboard {
  campaign: { name: string };
  permissions: TablePermissions;
  party: DashboardPartyMember[];
  encounter: DashboardEncounter | null;
  log: TimelineEntry[];
}
