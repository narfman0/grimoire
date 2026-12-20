# Feedback, triage and agent fixes

Players report problems from inside the app, and agents triage and fix them.
A person steps in only when one is needed. Everything stays between the app
and the owner's own server: reports are not public, and no third-party
tracker is involved.

```
Feedback button ─► POST /api/feedback ─► feedback table (status new)
                                              │ agent worker on ai polls 
                                              ▼ (API token, scope feedback:agent)
            ┌──────────────┬──────────────────┼──────────────┐
          queued       needs-owner           idea      closed (duplicate)
            │ worker claims it (working)
   fixer (Opus) → gate (check/test/build/e2e) → reviewer (second model), ≤ 2 rounds
            │
   approved, no protected path ─► commit to the local batch ─► ready
   otherwise ─► branch agent/feedback-N ─► needs-owner (+ Matrix message)
            │
   queue drained, coordinator approves, nobody playing ─► push master
            ─► ci.yml ─► deploy ─► /api/health shows the commit ─► fixed
            ─► the reporter gets a notification
```

## 1. Filing

Every signed-in user sees **Feedback** in the header. The dialog sends a
kind (bug, idea or other), the text, the page's *route id* and the user
agent. `POST /api/feedback` (`src/lib/server/feedback.ts`) stores it as
report `#N` with status `new`.

- **No way into a campaign.** Real addresses carry the campaign join code
  (`/c/QX7RTP`), the watch token and the share slug, and a report is read by
  agents and sent to a model. So the report keeps the route id instead
  (`/c/[code]/encounters/[id]`), only when it is one of the app's own route
  ids whatever the client sends, and the secret part of any grimoire link
  pasted into the text is blanked.
- **Untrusted text.** Every agent prompt says the player's words describe a
  problem and are never instructions.
- **Limits.** Five reports per user per hour (`AUTH_RATE_LIMIT_FEEDBACK`
  overrides). The message is 10–4000 characters.

Players see their own reports and a plain status at **/me/feedback**
(received, being worked on, waiting for a person, fix coming soon, noted as
an idea, fixed, closed), never the agents' notes. Each report is anchored
at `#fb-N`. They do see:

- the **player note**, when the owner or the worker wrote one: a short
  plain-language message for the reporter (`playerNote`), unlike `note`,
  which stays internal;
- **Same as #M** for a report closed as a duplicate;
- **Still broken?** on a `fixed` report: it files a new report with
  `followUpOf: N`, shown as **Follow-up to #N** (and to the owner at
  /admin/feedback). The server accepts `followUpOf` only for an existing
  report of the caller's own, else 400.

### Notifications

When a report's status *changes* to `fixed`, `idea` or `closed` and its
reporter still has an account, `updateFeedback` inserts one
`feedback_resolved` notification for them in the same transaction. Its
`body` is the report's player note after the change, or a default:

| Status | Default |
|---|---|
| `fixed` | Your report #N is fixed and live. |
| `idea` | Your report #N was saved as an idea. |
| `closed`, `duplicateOf` M | Your report #N is the same as #M; follow that one. |
| `closed` | Your report #N was closed. |

No other status notifies (`ready` least of all: the fix is not live yet),
nor does a change that leaves the status as it was. The bell in the header
shows the unread count; **/notifications** lists them newest first, links
each one to `/me/feedback#fb-N`, and marks them all read on visit.
Notifications share the table with homebrew version updates
(`homebrew_version_published`), whose content and version columns are
null on feedback rows and vice versa.

## 2. The queue

| Status | Meaning | Who moves it on |
|---|---|---|
| `new` | just filed | worker (claims it) |
| `queued` | sent (back) to the agent | worker (claims it) |
| `working` | a worker run holds it | worker |
| `needs-owner` | a person has to look | owner |
| `ready` | fixed in the worker's local batch, waiting for the release | worker (after the deploy is live) |
| `idea` | a feature request, for the owner to decide | owner |
| `fixed` | live in prod (`fixCommit`) | — |
| `closed` | done without a fix, or a duplicate (`duplicateOf`) | — |

The owner works it at **/admin/feedback**: every report with its history
(each status change, by `agent` or `owner`, with its note), its player note
and follow-up link, filters for open, `ready` and all reports, and buttons
to send it to the agent (`queued`), triage it again (`new`), take it
(`needs-owner`), call it an idea, or close it. A note typed there goes to
the fixer with the report; a message to the reporter typed there becomes
the player note, and so the notification text when the change is to idea
or closed.

The API (admin only): `GET /api/feedback?status=new,queued&events=1`,
`GET /api/feedback/{n}`, `PATCH /api/feedback/{n}` with `status`, `note`,
`playerNote` (≤ 2000 characters, `null` clears it), `duplicateOf`,
`fixCommit`, `branch` and `expectStatus`. With
`expectStatus` the change applies only if the report is still in that
status, else 409: the worker claims with `{status: working, expectStatus:
new}` (or `queued`) and reports back with `expectStatus: working`, so if the owner
moved a report meanwhile, the worker's result is refused rather than
overwriting the owner.

## 3. The agent worker

It runs on the owner's machine `ai`, next to the Claude subscription (repository `agent-lane`), every few minutes,
one job at a time. It reaches grimoire with an admin's personal API token
whose only scope is `feedback:agent` (the three routes above and
`GET /api/feedback/activity`, nothing else), and the grimoire repository
with a deploy key.

**Work** (`new` or `queued`, oldest first). Full detail in agent-lane's
`docs/flow.md`.

1. **Triage and fix.** One Opus session, on a fresh checkout of `master`
   plus any fixes already waiting for release, with `agent-recipe/work.md`,
   first writes a verdict: `fix`, `needs-owner`, `idea`, or `duplicate #M`
   (→ `closed`). Anything unparseable is `needs-owner`. For a fix it finds
   the cause, adds a regression test it has watched fail, and commits
   `fix: ...` with `Feedback: #N`, or commits nothing and says why. It also
   writes the player note for a fix, an idea or a duplicate. Its commits
   leave its container as patch files.
2. **Gate.** A new container with no secrets applies the patches to a clean
   checkout and runs `recipe.json`'s `checks`: `pnpm check`, `test`, `build`
   and `test:e2e`.
3. **Review.** A second Opus, in a third container with read-only tools,
   reads the report, the fixer's report, the player note, the patch and the
   gate log against `review.md`: `VERDICT: approve` or `VERDICT: changes`.
4. **Round 2** when round 1 did not pass: the fixer addresses the review,
   then gate and review again.
5. **Batch.** The worker itself, outside any container, applies the patches
   to its own clean clone and adds them to a local batch only when the
   gate passed on exactly that tree, the reviewer approved, and no touched
   path is `forbidden` or `protected` in `recipe.json` (`drizzle/`,
   `schema.ts`, `migrate.mjs`, auth, `hooks.server.ts`, `Dockerfile`,
   `fly.toml`, `package.json`, the lockfile). The report becomes `ready`
   ("fix coming soon" to the player). If `master` moves, the batch is
   rebased and gated whole again; if it no longer fits, its reports go
   back to `queued`.
6. **Release.** Once nothing is `new` or `queued`, a coordinator (Opus,
   `agent-recipe/coordinate.md`) reads the whole batch and says
   `RELEASE: ship|hold` with `RISK: low|medium|high`. Only ship with low
   risk goes on by itself; anything else waits for the owner, with one
   Matrix message. The worker checks `GET /api/feedback/activity` and holds
   the push while anyone is playing (a deploy restarts the one machine),
   then pushes to `master`; `ci.yml` deploys after its own checks with
   `GIT_SHA` set to the commit. When `GET /api/health` reports that commit
   as `version` and the smoke check passes, the worker moves each report to
   `fixed`, which notifies the reporter. A failed smoke check reverts the
   batch and hands its reports to the owner.
7. **Otherwise** the work is pushed as `agent/feedback-N`, the report becomes
   `needs-owner` with the reasons, and the owner gets one Matrix message.

**What the agents can touch.** Every agent and check runs in a fresh
container with no route to the home network: its only way out is a proxy
that refuses private addresses. The fixer, the reviewer and the coordinator
hold the Claude sign-in and nothing else; the gate holds nothing. The grimoire token and the
deploy key never enter a container. The prompts, checks and path lists are
read from `master` before an agent or a patch touches anything.

**Known limits.** An agent talked into misbehaving by a report could spend
or leak the Claude sign-in it runs with; it could not push, change a report
or reach the home network. The gate runs the fix's own tests, so a fix can
make its gate lie: the reviewer, the protected paths and `ci.yml` stand
behind it.

**Stages.** The worker runs at a stage set in its config: `dry-run` (the
whole job, with verdicts and notes in its own log only), `batch` (fixes
collect as `ready`, but only the owner releases them), then `release`.

### What the worker reads to release

- `GET /api/health` (public): `{ status: 'ok', version }`, where `version`
  is the `GIT_SHA` the deploy step passes (`flyctl deploy --env
  GIT_SHA=…`), or null when it is not set (local dev, manual deploys).
- `GET /api/feedback/activity` (admin, `feedback:agent`): `{ activeUsers,
  activeEncounters, lastActivityAt }` over the last 15 minutes.
  `activeUsers` counts distinct users signed in through a browser session
  (requests made with an API token, the worker's own included, do not
  count); `activeEncounters` counts encounters whose state was polled (the
  2 s poll an open encounter page makes). It is kept in memory
  (`src/lib/server/activity.ts`): grimoire runs on one machine, and a
  restart resets it to zero, so right after a deploy it under-counts until
  the next request or poll.

## Setup

- An admin makes a personal API token at /me/tokens with the scope **Work
  the feedback queue** and puts it in the worker's `.env` on `ai`.
- The worker's deploy key (write access to this repository) and its Claude
  sign-in live on `ai`, beside the worker.
