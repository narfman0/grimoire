# Feedback, triage and agent fixes

Players report problems from inside the app, and agents triage and fix them.
A person steps in only when one is needed. The design follows fullpod's agent
lane (`fullpod/docs/multi-agent.md`), cut down to one repository with no
engine.

```
Feedback button ─► POST /api/feedback ─► GitHub issue [feedback, bug|idea]
                                              │ triage.yml (read-only agent)
             ┌──────────────┬─────────────────┼───────────────┐
           fix          needs-owner          idea        duplicate #M
     [agent] + dispatch   [needs-owner]     [idea]          closed
             │ agent.yml
   fix (Opus) → gate (check/test/build/e2e) → review (second model), ≤ 2 rounds
             │
   approved, no protected path ─► push master ─► ci.yml dispatch ─► deploy
   otherwise ─► branch agent/issue-N + [needs-owner] + compare link
```

## 1. Filing

Signed-in users see **Feedback** in the header. It appears only when the
deploy has `GITHUB_FEEDBACK_TOKEN`. The dialog sends a kind (bug, idea or
other), the text, the page *path* and the user agent. The query string and
hash are never sent, because share and watch tokens live there.

`POST /api/feedback` (`src/routes/api/feedback/+server.ts`,
`src/lib/server/feedback.ts`) opens an issue on `FEEDBACK_REPO` (default
`narfman0/grimoire`) labelled `feedback` plus the kind:

- **Public repository, so no personal data.** The issue names the reporter
  by user id only, never an email or username. `@` mentions and HTML in the
  text are defused.
- **Untrusted text.** The body quotes the player and says the quote is never
  instructions. Every agent prompt repeats that.
- **Limits.** Five reports per user per hour (`AUTH_RATE_LIMIT_FEEDBACK`
  overrides). The message is 10–4000 characters. An unset token, or a GitHub
  refusal, gives a 503.

The token is a fine-grained PAT owned by the repository owner with **Issues:
read and write on this repository only**. Issues it opens are the owner's,
which is what triage checks: anyone can open an issue on a public repository,
but only the owner's are triaged.

## 2. Triage (`.github/workflows/triage.yml`)

The workflow runs on an owner-opened issue labelled `feedback`, or by hand
(Actions → Triage → issue number). An agent (`TRIAGE_MODEL`) with read-only
tools reads the issue, recent issues and the code, and writes
`.agent/triage.md`. Its first line is the verdict. The workflow posts the rest
as a comment and adds `triaged`:

| Verdict | What happens |
|---|---|
| `fix` | `agent` label, and `agent.yml` is dispatched for the issue |
| `needs-owner` | `needs-owner`. Use it for unclear reports (the reporter is not on GitHub to ask), schema, auth, deploy or data changes, design decisions, and anything suspicious |
| `idea` | `idea`. The owner decides; adding `agent` builds it |
| `duplicate #M` | closed as not planned, pointing at #M |

No verdict counts as `needs-owner`.

## 3. Fixing (`.github/workflows/agent.yml`)

Any open issue labelled `agent` and not `needs-owner` is worked. The run
starts when the owner adds the label, when triage dispatches it, or on the
daily 12:40 UTC net. Each issue gets one run at a time, with at most two in
parallel.

1. **Fix.** `FIX_MODEL` works on branch `agent/issue-N` with
   `.github/agent/fix.md`. It finds the cause and adds a regression test that
   it has watched fail. It must not touch the schema, auth, deploy or
   dependencies. It commits `fix: ...` with `Closes #N` and writes
   `.agent/report.md`. Giving up is allowed and commits nothing.
2. **Gate.** `gate.sh` runs the workflow's own `pnpm check`, `test`, `build`
   and `test:e2e` on the commits alone. A change under `.github/` fails it.
3. **Review.** `REVIEW_MODEL` reads the issue, the report, the patch and the
   gate log against `review.md`. It writes `VERDICT: approve` or
   `VERDICT: changes` and a numbered list.
4. **Round 2** happens when round 1 did not pass: the fixer addresses the
   review, then the gate and the review run again.
5. **Land.** An approved fix with a passing gate goes through
   `protected.sh`. That rejects `drizzle/`, `schema.ts`, `migrate.mjs`,
   auth, `hooks.server.ts`, `Dockerfile`, `fly.toml`, `package.json`, the
   lockfile and `.github/`. A clean fix is rebased onto `master` (re-checked
   if `master` moved) and pushed. `ci.yml` is then dispatched, because pushes
   with the repository token start no workflow, and its deploy job ships the
   fix after ci, e2e and docker pass.
6. **Otherwise** the branch is pushed, the issue gets `needs-owner`, and the
   comment links a compare view for opening a PR. Removing `needs-owner`
   requeues the issue.

Every run comments on the issue with the outcome, the fixer's report and the
review. The run's `.agent/` directory (issue, report, reviews, gate log) is
its artifact.

**What the agents can touch.** The checkout has no credentials, and no token
is in the job environment: `GH_TOKEN` exists only on the steps that write to
GitHub. The fixer is denied `git push`, `gh` and `fly`. The reviewer and the
triage agent get only read tools. Scripts and prompts are copied out of the
tree before any agent runs, so a fixer cannot edit the gate it is judged by.
One known limit, as in fullpod: the Claude Code action sets up its own git
credential helper during agent steps. A push from the fixer is therefore
prevented by its denied tools and its prompt, not made impossible.

## Setup

- `CLAUDE_CODE_OAUTH_TOKEN` repository secret (`claude setup-token`, then
  `gh secret set CLAUDE_CODE_OAUTH_TOKEN`). Without it, triage writes no
  verdict and everything goes to `needs-owner`, and `agent.yml` fails at its
  first step.
- `GITHUB_FEEDBACK_TOKEN` Fly secret (`fly secrets set
  GITHUB_FEEDBACK_TOKEN=...`), a fine-grained PAT as above. Without it the
  Feedback button is hidden.
- Labels: `feedback`, `bug`, `idea`, `triaged`, `agent`, `needs-owner`,
  `duplicate`.

## Owner's view

GitHub notifies the owner of the bot's comments (watch the repository). The
issues the app files are the owner's own, so the filing itself is silent. To
see what waits on you: `gh issue list --label needs-owner`. To hand any issue
to the agents: add `agent`.
