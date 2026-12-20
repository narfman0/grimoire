# Live party view

During combat the party sits on one page, `/c/<code>/table`, and anyone in
the party can update any party member's in-combat state: HP, temp HP, spell
and pact slots, class resources, hit dice, conditions (incl. exhaustion
level), concentration, death saves, heroic inspiration, and action / bonus
action / reaction / movement used. Edits show instantly, reach every other
screen within a moment, and never stomp on each other. The spectator link
(`/watch/<token>`) shows the same cards read-only.

## Who may write

The existing campaign permissions, both on by default:

| Switch | Covers |
| --- | --- |
| `editOthersVitals` | HP, temp HP, slots, resources, hit dice, conditions, death saves, concentration, inspiration |
| `planForOthers` | action / bonus action / reaction / movement, new-round reset (and plans, as before) |

The DM and the character's owner always may. Spectators never may. The
same gate (`src/lib/server/encounter/vitals-access.ts`) backs the encounter
routes, so one switch governs both screens. There is no per-player opt-out.

## Operations, not values

`src/lib/rules/vitals-ops.ts` (pure, browser-safe) defines the ops and
`applyVitalsOps(state, limits, ops) → { state, undo, summary }`. Ops act on
`VitalsState`, a projection of the document's vitals fields (`vitalsOf` /
`withVitals`); nothing else on the sheet can change through them.

- Deltas (`damage`, `heal`, `spend`, `restore`, `addCondition`, `deathSave`,
  `movement`, …) apply to whatever is stored when they commit, so concurrent
  taps all land: two people hitting for 7 and 3 always give −10.
- Absolute setters (`setHp`, `setTempHp`) carry the value the client saw
  (`expected`); a mismatch is a 409 with the current values and who last
  changed HP, and the UI asks "Ann changed it to 23 — set anyway?".
- Every application returns `undo`, computed from what actually changed and
  written as deltas (damage soaked by temp HP undoes to "+3 temp, +4 HP").
- Limits (max HP, pool maxima, hit dice per class) come from `derive()` in
  the campaign's content scope. Spending an unknown pool is refused.
- Activations (Rage, Bladesong, Wild Shape…) keep their uses and on/off
  state in `doc.activations`, not `resourcesSpent`, so they have their own
  ops: `spendActivation` / `restoreActivation` and `activate {on,
  spendUse}`, which applies the sheet's group and concentration rules and
  is a no-op when already in the requested state (two people starting Rage
  at once spend one use). Variant / slot picks stay sheet build state. The
  party card shows them as pips with Start/End and a "Raging" badge.
- Hit dice are keyed by class slug (that is how `hitDiceSpent` stores them);
  pact slots share the `spell-slot/L<n>` keys because derive() folds Pact
  Magic into `stats.spellSlots`.

## One atomic writer

`src/lib/server/vitals/apply.ts` — `applyVitalsOpsToCharacter`:

1. async preparation (content lookup);
2. one synchronous better-sqlite3 transaction: read the document, derive
   limits, apply ops, write, bump `updatedAt` monotonically — no `await`
   between read and write;
3. after commit: session log (with the actor), then the live push.

Every older vitals writer runs on it: the DM quick-HP route, the encounter
participant HP / conditions routes and the session log's HP restore
(`src/lib/server/encounter/pc-vitals.ts` translates their request shapes into
ops *inside* the transaction). The sheet's whole-document PATCH now checks
`baseUpdatedAt` inside its write transaction too, so a vitals op landing
mid-request makes the PATCH 409 and rebase instead of being overwritten.

Requests carry a client `opId`. The server remembers results for ten
minutes (in memory) and answers a repeat with the original result; it also
remembers the last few op ids per character and ships them on every
snapshot (`recentOpIds`), which is how clients know a snapshot already
contains one of their pending ops.

## Routes

- `POST /api/campaigns/[code]/characters/[id]/vitals` — party writes.
- `POST /api/characters/[id]/vitals` — the sheet (owner / admin / DM).
- `GET /api/campaigns/[code]/live`, `GET /api/watch/[token]/live` — SSE.
- `POST /api/campaigns/[code]/characters/[id]/hp` — legacy DM quick HP,
  same core.

## Push

`src/lib/server/live/bus.ts` is an in-process event bus; `sse.ts` streams it
(`retry:` hint, `: ping` every 20 s for Fly's idle-connection proxy, cleanup
on abort). **It needs a single app machine** — true today (one Fly machine,
SQLite on a volume). Scaling out needs a shared channel first.

The dashboard channel (`src/lib/realtime/dashboard-channel.ts`) uses
EventSource when it can: while connected, the poll stretches to a 15 s
safety refresh; on error it drops to 2 s and resyncs in full on reconnect.
Per party member, the newer `updatedAt` wins, so a slow poll can't roll a
pushed change back.

## Clients

- Party view: `src/lib/client/vitals-queue.ts` keeps, per character, the
  last server snapshot plus unconfirmed ops; what renders is the snapshot
  with pending ops re-applied. A response or a snapshot listing the op id
  confirms it; a failure drops it and toasts. Other people's changes flash
  on the card ("−7 HP · ann") and land in the activity feed (seeded from
  the session log, combat kinds only — `src/lib/dashboard/activity.ts` —
  so build edits like "gained Longbow" stay out); your own
  change offers Undo for 10 s (the returned `undo`, sent as a new op).
- Sheet: vitals edits go through `sendVitals` / `mutateSheet` in
  `CharacterSheetPage.svelte`. `mutateSheet` runs an ordinary document
  updater, ships its vitals part as ops (`vitalsDiffOps`) and the rest as a
  whole-document PATCH that restores the base document's own vitals, so
  the PATCH can never write or revert a vitals field. Rests and build edits
  stay whole-document PATCHes; their rebase-and-retry runs up to 3 times.
