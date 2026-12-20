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
   approved, no protected path ─► push master ─► ci.yml ─► deploy ─► fixed
   otherwise ─► branch agent/feedback-N ─► needs-owner (+ Matrix message)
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
(received, being worked on, waiting for a person, noted as an idea, fixed,
closed), never the agents' notes.

## 2. The queue

| Status | Meaning | Who moves it on |
|---|---|---|
| `new` | waiting for triage | worker (triage) |
| `queued` | to be fixed | worker (claims it) |
| `working` | a fix run holds it | worker |
| `needs-owner` | a person has to look | owner |
| `idea` | a feature request, for the owner to decide | owner |
| `fixed` | landed on `master` (`fixCommit`) | — |
| `closed` | done without a fix, or a duplicate (`duplicateOf`) | — |

The owner works it at **/admin/feedback**: every report with its history
(each status change, by `agent` or `owner`, with its note), and buttons to
send it to the agent (`queued`), triage it again (`new`), take it
(`needs-owner`), call it an idea, or close it. A note typed there goes to
the fixer with the report.

The API (admin only): `GET /api/feedback?status=new,queued&events=1`,
`GET /api/feedback/{n}`, `PATCH /api/feedback/{n}` with `status`, `note`,
`duplicateOf`, `fixCommit`, `branch` and `expectStatus`. With
`expectStatus` the change applies only if the report is still in that
status, else 409: the worker claims with `{status: working, expectStatus:
queued}` and reports back with `expectStatus: working`, so if the owner
moved a report meanwhile, the worker's result is refused rather than
overwriting the owner.

## 3. The agent worker

It runs on the owner's machine `ai`, next to the Claude subscription (repository `agent-lane`), every few minutes,
one job at a time. It reaches grimoire with an admin's personal API token
whose only scope is `feedback:agent` (the three routes above, nothing else),
and the grimoire repository with a deploy key.

**Triage** (`new`). An agent with read-only tools reads the report, the
other recent reports and the code at `master`, with the prompt in
`agent-recipe/triage.md`, and writes a verdict: `fix` → `queued`,
`needs-owner`, `idea`, or `duplicate #M` → `closed`. Anything unparseable is
`needs-owner`. Its reasoning becomes the report's note.

**Fix** (`queued`):

1. **Fix.** The fixer (Opus) works on a fresh checkout of `master` with
   `agent-recipe/fix.md`. It finds the cause, adds a regression test it has
   watched fail, and commits `fix: ...` with `Feedback: #N`, or commits
   nothing and says why. Its commits leave its container as patch files.
2. **Gate.** A new container with no secrets applies the patches to a clean
   checkout and runs `recipe.json`'s `checks`: `pnpm check`, `test`, `build`
   and `test:e2e`.
3. **Review.** A second model, in a third container with read-only tools,
   reads the report, the fixer's report, the patch and the gate log against
   `review.md`: `VERDICT: approve` or `VERDICT: changes`.
4. **Round 2** when round 1 did not pass: the fixer addresses the review,
   then gate and review again.
5. **Land.** The worker itself, outside any container, applies the patches
   to its own clean clone and pushes to `master` only when the gate passed on
   exactly that tree, the reviewer approved, and no touched path is
   `forbidden` or `protected` in `recipe.json` (`drizzle/`, `schema.ts`,
   `migrate.mjs`, auth, `hooks.server.ts`, `Dockerfile`, `fly.toml`,
   `package.json`, the lockfile). If `master` moved, the fix is rebased and
   gated again first. The push starts `ci.yml`, which deploys after its own
   checks. The report becomes `fixed`.
6. **Otherwise** the work is pushed as `agent/feedback-N`, the report becomes
   `needs-owner` with the reasons, and the owner gets one Matrix message.

**What the agents can touch.** Every agent and check runs in a fresh
container with no route to the home network: its only way out is a proxy
that refuses private addresses. The fixer and the reviewer hold the Claude
sign-in and nothing else; the gate holds nothing. The grimoire token and the
deploy key never enter a container. The prompts, checks and path lists are
read from `master` before an agent or a patch touches anything.

**Known limits.** An agent talked into misbehaving by a report could spend
or leak the Claude sign-in it runs with; it could not push, change a report
or reach the home network. The gate runs the fix's own tests, so a fix can
make its gate lie: the reviewer, the protected paths and `ci.yml` stand
behind it.

**Stages.** The worker runs at a stage set in its config: `dry-run` (triage
verdicts are written to its own log only), `triage`, `fix-branch` (fixes
are made, gated and reviewed but never landed: always a branch plus
`needs-owner`), then `land`.

## Setup

- An admin makes a personal API token at /me/tokens with the scope **Work
  the feedback queue** and puts it in the worker's config on the server.
- The worker's deploy key (write access to this repository) and its Claude
  sign-in live on the server.
