# Feedback, triage and agent fixes

Players report problems from inside the app, and agents triage and fix them.
A person steps in only when one is needed. The design follows fullpod's agent
lane (`fullpod/docs/multi-agent.md`), cut down to one repository with no
engine.

**Where it runs.** Filing is part of the app. Triage and fixing are the
*agent lane*: GitHub Actions workflows in a private repository of the
owner's, whose jobs run on the owner's own machine, on a self-hosted runner
that starts a fresh container for every job. This repository only tells the
lane which issue to look at (`.github/workflows/agent-dispatch.yml`) and
says how it wants to be worked (`.github/agent/`, the *recipe*). The lane is
not attached to this repository, so nothing a fork or a pull request does
here can run on that machine.

```
Feedback button ─► POST /api/feedback ─► GitHub issue [feedback, bug|idea]
                                              │ agent-dispatch.yml: "triage #N"
                                              ▼ the lane
             ┌──────────────┬─────────────────┼───────────────┐
           fix          needs-owner          idea        duplicate #M
        [agent]          [needs-owner]      [idea]          closed
             │ agent-dispatch.yml: "fix #N"
   fixer (Opus) → gate (check/test/build/e2e) → reviewer (second model), ≤ 2 rounds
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

## 2. Triage

Adding `feedback` to an owner-opened issue (the form does it when it files)
starts a triage run. An agent with read-only tools reads the issue, recent
issues and the code at `master`, with the prompt in
`.github/agent/triage.md`, and writes a file whose first line is the
verdict. A separate job, which runs no agent, posts the rest as a comment,
adds `triaged` and acts on the verdict:

| Verdict | What happens |
|---|---|
| `fix` | `agent` label, which queues a fix run |
| `needs-owner` | `needs-owner`. Use it for unclear reports (the reporter is not on GitHub to ask), schema, auth, deploy or data changes, design decisions, and anything suspicious |
| `idea` | `idea`. The owner decides; adding `agent` builds it |
| `duplicate #M` | closed as not planned, pointing at #M (if #M is a real other issue) |

No verdict, or a first line that is not one, counts as `needs-owner`.

## 3. Fixing

Any open, owner-opened issue labelled `agent` and not `needs-owner` is
worked: when triage or the owner adds `agent`, or when the owner removes
`needs-owner`. One job runs at a time.

1. **Fix.** The fixer (Opus) works on a checkout of `master` with
   `.github/agent/fix.md`. It finds the cause and adds a regression test that
   it has watched fail. It must not touch the schema, auth, deploy or
   dependencies. It commits `fix: ...` with `Closes #N` and writes a report.
   Giving up is allowed and commits nothing. Its commits leave its container
   as patch files; nothing else does.
2. **Gate.** A new container with no secrets applies the patches to a clean
   checkout and runs `recipe.json`'s `checks`: `pnpm check`, `test`, `build`
   and `test:e2e`. A change to a `forbidden` path fails it.
3. **Review.** A second model, in a third container and with read-only
   tools, reads the issue, the report, the patch and the gate log against
   `review.md`. It writes `VERDICT: approve` or `VERDICT: changes` and a
   numbered list.
4. **Round 2** happens when round 1 did not pass: the fixer addresses the
   review, then the gate and the review run again.
5. **Land.** A job that runs no agent and none of this repository's code
   applies the patches to its own clone. It pushes to `master` only when the
   gate passed on exactly that tree, the reviewer approved, and no touched
   path is `forbidden` or `protected` in `recipe.json` (`drizzle/`,
   `schema.ts`, `migrate.mjs`, auth, `hooks.server.ts`, `Dockerfile`,
   `fly.toml`, `package.json`, the lockfile). If `master` moved meanwhile,
   the fix is rebased and gated once more first. The push starts `ci.yml`,
   whose deploy job ships the fix after ci, e2e and docker pass.
6. **Otherwise** the branch `agent/issue-N` is pushed, the issue gets
   `needs-owner`, and the comment links a compare view for opening a PR.
   Removing `needs-owner` requeues the issue.

Every run ends with one comment on the issue: the outcome, the fixer's
report and the review.

**What the agents can touch.** The fixer and the reviewer hold the Claude
sign-in and nothing that can write to GitHub. The gate holds nothing. The
only token that can write to this repository exists in the triage and
landing jobs, which run on GitHub's runners and execute neither an agent nor
this repository's code. Every job on the owner's machine is a fresh
container with no route to the home network: its only way out is a proxy
that refuses private addresses. The prompts, the checks and the path lists
are read from `master` before an agent or a patch touches the checkout.

**Known limits.** An agent that is talked into misbehaving by an issue's
text could spend or leak the Claude sign-in it runs with; it could not push,
label or deploy. The gate runs the fix's own tests, so a fix can make its
gate lie: the reviewer, the protected paths and `ci.yml` (which runs on
GitHub before any deploy) are what stand behind it.

**Stages.** The lane works each repository at a stage it is told: `dry-run`
(triage verdicts are written to the run's summary only), `triage`,
`fix-branch` (fixes are made, gated and reviewed but never landed: always a
branch plus `needs-owner`), then `land`.

## Setup

- `GITHUB_FEEDBACK_TOKEN` Fly secret (`fly secrets set
  GITHUB_FEEDBACK_TOKEN=...`), a fine-grained PAT as above. Without it the
  Feedback button is hidden.
- Repository variable `AGENT_LANE_REPO` and secret `AGENT_LANE_TOKEN`
  (fine-grained, **Actions: read and write on the lane's repository only**).
  Without them `agent-dispatch.yml` does nothing and reports wait for the
  owner.
- The lane's own tokens, runner and stage live with the lane.
- Labels: `feedback`, `bug`, `idea`, `triaged`, `agent`, `needs-owner`,
  `duplicate`.

## Owner's view

The app and the lane both act with the owner's own tokens, and GitHub sends
nobody a notification for their own actions. So: `gh issue list --label
feedback` shows new reports and `gh issue list --label needs-owner` what
waits on you (the lane's machine also announces those). To hand any issue to
the agents, add `agent`.
