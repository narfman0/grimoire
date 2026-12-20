# WS6 — Feedback loop: in-app reports, party-editable packs, agent fixes run from srv

Plan for `tasks.md` § WS6, written 2026-12-19. Three todos, one loop:

1. **6.1** A feedback button in grimoire, like fullpod's.
2. **6.2** grimoire-packs on GitHub, so the party can update their own content.
3. **6.3** Reports are triaged and fixed by agents, driven by a runner on srv
   instead of GitHub-hosted Actions.

```
player ─ Feedback button ─► issue on narfman0/grimoire ─┐
player ─ PR or issue on narfman0/grimoire-packs ────────┤
                                                        ▼
                                      srv runner (polls GitHub, no inbound)
                      triage ─► fix ─► gate ─► review ─► land, or needs-owner
                                                        │
              app fix: push master ─► ci.yml ─► Fly     │
              pack fix / merged PR: push-to-prod.py ─► prod content table
```

## Current state (checked 2026-12-19)

- **6.1 is merged** (`47c2239`, 2026-12-19): the header button,
  `POST /api/feedback` and `docs/feedback-flow.md`. The button stays hidden
  until the Fly secret `GITHUB_FEEDBACK_TOKEN` is set. The issue carries the
  page's route id, never its address (addresses hold campaign codes and
  watch tokens), and the server enforces that.
- **The GitHub-hosted version of 6.3 was written and dropped** (PR #32's
  `triage.yml` and `agent.yml`). Its prompts and scripts are kept in
  `.github/agent/` as the starting recipe for the srv runner. The labels
  (`feedback`, `agent`, `idea`, `needs-owner`, `triaged`) exist.
- **The runner is being built** in its own repo, `agent-runner` (spec:
  `SPEC.md` there), kept generic so other repos can use it.
- **grimoire-packs lives only on srv** (`srv:data/other/git/repos/grimoire-packs.git`):
  89 packs, 27 MB tree, 280 commits. Three things block a plain push to
  GitHub:
  - it holds non-SRD content that is not openly licensed, including about
    6,500 long `description` / `text` fields. Its README says to keep the
    repo private for this reason;
  - its history predates the move of script credentials to `.env`
    (`e8d3168`), so the prod login has to be changed before the history
    leaves srv;
  - the party's character sheet PDFs are in `docs/dndbeyond/`.
- **One player already commits to packs** (4 commits, the
  `campaign-hartsvale` species file), so "their own stuff" is real JSON
  under a campaign pack, not a hypothetical.
- **Prod content comes from `push-to-prod.py`** (`POST /api/homebrew/import`,
  changed packs only), run by hand with the owner's login. Nothing reads the
  packs repo at boot.
- **srv** has 12 cores, 8 GB free RAM, docker, a cron-job pattern
  (`flock` + `run.sh` + `notify_matrix.sh` on failure), and no forge or CI.
  It is behind CGNAT, so nothing on GitHub can call it: the runner polls.

## Decisions for the owner

Each has a recommendation; the plan below assumes it.

1. **Packs repo visibility: private, party as collaborators.** Public needs
   every prose field stripped and a fresh history, and book-named packs of
   non-SRD mechanics stay a grey area after that. Private with five
   collaborators gets the party editing this week.
2. **Runner: a small poller on srv, not a self-hosted GitHub Actions
   runner.** The self-hosted runner is less code (PR #32's YAML runs as-is),
   but grimoire is public, and GitHub advises against self-hosted runners on
   public repos: a fork PR can put `runs-on: self-hosted` in its own workflow
   and run on the LAN. The poller also sees both repos side by side, which a
   pack fix needs (`pnpm validate:packs` and `pnpm gaps` run from grimoire
   against `../grimoire-packs`). Forgejo with its own Actions was ruled out:
   the party cannot reach srv.
3. **Party PRs: merge without the owner when the checks pass and the PR
   only touches paths that player owns.** Everything else waits for the
   owner. The alternative is the owner approving every PR.

## Phase 1 — Feedback button (6.1)

Done in code (`47c2239`). Left:

- **Owner:** make a fine-grained PAT (Issues read/write on
  `narfman0/grimoire` only) and `fly secrets set GITHUB_FEEDBACK_TOKEN=...`.
  The button appears once it is set.

Until the runner triages, reports arrive as issues with no notification
(they are filed as the owner): `gh issue list --label feedback`.

## Phase 2 — Packs on GitHub (6.2)

1. **Owner:** change the prod login the pack scripts use (see the history
   note above), then update `.env` next to `push-to-prod.py`.
2. Create private `narfman0/grimoire-packs`, push `master`, make GitHub
   `origin`. The srv bare repo stays as a mirror the runner pushes to.
3. Done: README refreshed and a `CONTRIBUTING.md` for players added
   (where the files are, editing in the GitHub web editor, the rules).
4. Add `owners.json`: GitHub username → paths that player may change alone
   (their species, subclass, items under the campaign pack). Protect
   `master`: changes by PR, owner exempt.
5. **Owner:** invite the party (needs their GitHub usernames).
6. Checks and publishing are Phase 3b. Until then the owner merges and runs
   `push-to-prod.py` by hand, as today.

Rules the check enforces, because sheets reference content by slug and
version: a party PR may not delete or rename a slug, change another
player's paths, or touch `scripts/`, `*.py` or `owners.json`. Any of those
goes to the owner.

## Phase 3 — srv runner (6.3)

A generic "poll GitHub, run a recipe" service; grimoire and grimoire-packs
are its first two repos. GitHub labels are the state, as in PR #32, so the
runner keeps no database and a restart loses nothing.

```
/media/data/other/agent-runner/   the code (its own repo) and runs/
  runner/        the driver: python standard library only, runs on the host
  image/         step image: node 26, pnpm, git, claude CLI, Playwright deps
  proxy/         allowlist forward proxy
  run.sh         cron every 5 min under flock (one job at a time)
  runs/<repo>-<n>-<kind>-<time>/   issue, prompt, report, reviews, gate log
~/.config/agent-runner/   (600, never synced to S3) tokens and config
~/.cache/agent-runner/    clones and package caches, regenerable
```

Each repo has a stage in the runner's config: `off`, `dry-run`, `triage`,
`fix-branch`, `land`.

| Job | Picks up | Does | Ends as |
|---|---|---|---|
| triage | open issue by the owner's token, `feedback`, not `triaged` | read-only agent writes a verdict and a lane (app or packs) | `agent`, `needs-owner`, `idea`, or closed as duplicate |
| fix | open issue, `agent`, not `needs-owner` | fixer (Opus) → gate → reviewer (second model), two rounds at most | pushed to `master`, or branch `agent/issue-N` + `needs-owner` |
| pack-check | open PR on grimoire-packs | validates the PR's packs with `master`'s validators; comment + commit status | merged (own paths, green) or `needs-owner` |
| pack-publish | grimoire-packs `master` moved | `push-to-prod.py` for changed packs; mirror to srv | comment naming the packs imported |

How it differs from PR #32's workflows:

- **Two lanes.** Most sheet reports ("my feature gives the wrong bonus") are
  pack data, not app code. The fixer gets both repos and the triage verdict
  says which one to change.
- **Pushes start CI by themselves.** The runner pushes with a PAT, so
  `ci.yml` runs on the push and deploys; the dispatch workaround goes away.
- **The owner hears about it on Matrix,** once per issue that needs a person
  (`notify_matrix.sh`), not per run.

Safety, since player text and party PRs are untrusted input:

- Each step is its own `docker run` with only the secret it needs: agent
  steps get the Claude token, the gate and prep steps get none. The GitHub
  token never enters a container: the host driver makes the API calls and
  the pushes. The prod login exists only in pack-publish.
- Step containers sit on an internal docker network with no route to the
  LAN, the host or the internet. Their only way out is a proxy that allows
  a short list of hosts (the Claude API, the npm registry, the Playwright
  downloads). No host firewall rules.
- The host runs git only in clones no container has written to. A fix
  comes back as patch files, is applied in a clean clone, and the gate runs
  on exactly the tree that would be pushed.
- Prompts, gate commands and the protected-path list are read from
  `master`, outside the job. A packs PR is treated as data: nothing from it
  is executed.
- Protected paths (schema, migrations, auth, deploy, dependencies,
  `.github/`) never land without the owner.
- One job at a time and a daily cap on fix runs. The runner uses the owner's
  Claude subscription (`claude setup-token`), so it shares those limits.

Rollout, each stage watched before the next:

- **3a, app lane.** The stages in order: `dry-run` (verdicts written to
  `runs/` only), `triage`, `fix-branch` (fixes never land: always a branch
  plus `needs-owner`) for the first few issues, then `land`.
- **3b, packs lane** (after Phase 2). pack-check commenting only →
  pack-publish → auto-merge of own-path PRs → fixer may change packs.

**Owner:** `claude setup-token`; a second fine-grained PAT for the runner
(Contents, Issues, Pull requests and Commit statuses read/write on the two
repos); both go into `~/.config/agent-runner/` on srv.

## Order and size

| Step | Size | Needs from the owner |
|---|---|---|
| Phase 1 | an hour of agent work | feedback PAT → Fly secret |
| Phase 3a | one to two days | Claude token, runner PAT |
| Phase 2 | half a day | new prod password, party usernames, decision 1 and 3 |
| Phase 3b | a day | nothing new |

Phase 1 is useful alone. Phase 2 and 3a do not depend on each other.

## Done when

A player files a report from a sheet, and with no owner action a fix is
live in prod and the issue is closed with a comment saying what changed; a
player edits their own species file on GitHub and prod has it after the
checks pass; anything touching the schema, auth, deploy or another player's
content reaches the owner as one Matrix message; and no workflow in either
repo runs agents on GitHub-hosted or LAN-exposed runners.

## Not in this workstream

- Stripping the prose fields from the packs (what a public repo would need).
- Moving fullpod's agent workflows onto the same runner. The driver is kept
  generic so that stays possible.
- A dedicated prod account or API token for pack imports. v1 keeps the
  owner's login on srv.
