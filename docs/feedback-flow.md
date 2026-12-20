# Feedback, triage and agent fixes

Players report problems from inside the app, and agents triage and fix them.
A person steps in only when one is needed. The design follows fullpod's agent
lane (`fullpod/docs/multi-agent.md`), cut down to one repository with no
engine.

**What is live:** filing (section 1). Triage and fixing (sections 2 and 3)
describe the recipe in `.github/agent/`; the runner that executes it on srv is
WS6 in `tasks.md` (`docs/ws6-feedback-loop-plan.md`). Until it runs, the owner
reads the `feedback` issues and labels them by hand.

```
Feedback button ─► POST /api/feedback ─► GitHub issue [feedback, bug|idea]
                                              │ triage (read-only agent)
             ┌──────────────┬─────────────────┼───────────────┐
           fix          needs-owner          idea        duplicate #M
        [agent]          [needs-owner]      [idea]          closed
             │ fix run
   fix (Opus) → gate (check/test/build/e2e) → review (second model), ≤ 2 rounds
             │
   approved, no protected path ─► push master ─► ci.yml ─► deploy
   otherwise ─► branch agent/issue-N + [needs-owner] + compare link
```

## 1. Filing

Signed-in users see **Feedback** in the header. It appears only when the
deploy has `GITHUB_FEEDBACK_TOKEN`. The dialog sends a kind (bug, idea or
other), the text, the page's *route id* and the user agent.

`POST /api/feedback` (`src/routes/api/feedback/+server.ts`,
`src/lib/server/feedback.ts`) opens an issue on `FEEDBACK_REPO` (default
`narfman0/grimoire`) labelled `feedback` plus the kind:

- **Public repository, so no personal data.** The issue names the reporter
  by user id only, never an email or username. `@` mentions and HTML in the
  text are defused.
- **No way into a campaign.** Real addresses carry the campaign join code
  (`/c/QX7RTP`), the watch token and the share slug, so the issue gets the
  route id instead (`/c/[code]/encounters/[id]`). The server prints it only
  when it is one of the app's own route ids, whatever the client sends, and
  blanks the secret part of any grimoire link pasted into the text.
- **Untrusted text.** The body quotes the player and says the quote is never
  instructions. Every agent prompt repeats that.
- **Limits.** Five reports per user per hour (`AUTH_RATE_LIMIT_FEEDBACK`
  overrides). The message is 10–4000 characters. An unset token, or a GitHub
  refusal, gives a 503.

The token is a fine-grained PAT owned by the repository owner with **Issues:
read and write on this repository only**. Issues it opens are the owner's,
which is what triage checks: anyone can open an issue on a public repository,
but only the owner's are triaged.

## 2. Triage (`.github/agent/triage.md`)

The runner picks up an owner-opened issue labelled `feedback` and not yet
`triaged`. An agent with read-only tools reads the issue, recent issues and
the code, and writes `.agent/triage.md`. Its first line is the verdict. The
runner posts the rest as a comment and adds `triaged`:

| Verdict | What happens |
|---|---|
| `fix` | `agent` label, which queues a fix run |
| `needs-owner` | `needs-owner`. Use it for unclear reports (the reporter is not on GitHub to ask), schema, auth, deploy or data changes, design decisions, and anything suspicious |
| `idea` | `idea`. The owner decides; adding `agent` builds it |
| `duplicate #M` | closed as not planned, pointing at #M |

No verdict counts as `needs-owner`.

## 3. Fixing (`.github/agent/fix.md`, `review.md`)

Any open issue labelled `agent` and not `needs-owner` is worked, whether
triage or the owner added the label. One run at a time.

1. **Fix.** The fixer (Opus) works on branch `agent/issue-N` with
   `.github/agent/fix.md`. It finds the cause and adds a regression test that
   it has watched fail. It must not touch the schema, auth, deploy or
   dependencies. It commits `fix: ...` with `Closes #N` and writes
   `.agent/report.md`. Giving up is allowed and commits nothing.
2. **Gate.** `gate.sh` runs the runner's own `pnpm check`, `test`, `build`
   and `test:e2e` on the commits alone. A change under `.github/` fails it.
3. **Review.** A second model reads the issue, the report, the patch and the
   gate log against `review.md`. It writes `VERDICT: approve` or
   `VERDICT: changes` and a numbered list.
4. **Round 2** happens when round 1 did not pass: the fixer addresses the
   review, then the gate and the review run again.
5. **Land.** An approved fix with a passing gate goes through
   `protected.sh`. That rejects `drizzle/`, `schema.ts`, `migrate.mjs`,
   auth, `hooks.server.ts`, `Dockerfile`, `fly.toml`, `package.json`, the
   lockfile and `.github/`. A clean fix is rebased onto `master` (re-checked
   if `master` moved) and pushed. The push starts `ci.yml`, whose deploy job
   ships the fix after ci, e2e and docker pass.
6. **Otherwise** the branch is pushed, the issue gets `needs-owner`, and the
   comment links a compare view for opening a PR. Removing `needs-owner`
   requeues the issue.

Every run comments on the issue with the outcome, the fixer's report and the
review, and keeps its `.agent/` directory (issue, report, reviews, gate log).

**What the agents can touch.** No agent step holds a GitHub or Fly
credential: the fixer commits locally and the runner pushes. The reviewer and
the triage agent get only read tools. Prompts and scripts are read from
`master`, outside the tree the agent works in, so a fixer cannot edit the
gate it is judged by.

## Setup

- `GITHUB_FEEDBACK_TOKEN` Fly secret (`fly secrets set
  GITHUB_FEEDBACK_TOKEN=...`), a fine-grained PAT as above. Without it the
  Feedback button is hidden.
- The runner's own credentials stay on srv (`docs/ws6-feedback-loop-plan.md`).
- Labels: `feedback`, `bug`, `idea`, `triaged`, `agent`, `needs-owner`,
  `duplicate`.

## Owner's view

The issues the app files are the owner's own, so GitHub sends no
notification for the filing itself. To see new reports: `gh issue list
--label feedback`. To see what waits on you: `gh issue list --label needs-owner`. To hand any issue
to the agents: add `agent`.
