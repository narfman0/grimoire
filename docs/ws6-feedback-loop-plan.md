# WS6 — Feedback loop: in-app reports, party-editable packs, agent fixes run from srv

Plan for `tasks.md` § WS6, written 2026-12-19. Three todos, one loop:

1. **6.1** A feedback button in grimoire, like fullpod's.
2. **6.2** grimoire-packs on GitHub, so the party can update their own content.
3. **6.3** Reports are triaged and fixed by agents, with the jobs run on srv
   instead of GitHub's runners.

```
player ─ Feedback button ─► issue on narfman0/grimoire ─┐
player ─ PR or issue on narfman0/grimoire-packs ────────┤
                                                        ▼
                                 the lane: jobs on srv (outbound only)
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
- **6.3 is built and waits for its tokens** (2026-12-19). After a look at
  prior art the custom poller was dropped for GitHub's own self-hosted
  runner. The lane is a private repository of workflows; its jobs run on srv
  in single-use containers. `.github/workflows/agent-dispatch.yml` hands it
  issue numbers and `.github/agent/` is grimoire's recipe. Tried so far: the
  runner, its isolation, and the gate on real `master`. Not yet tried: any
  agent step, any write to an issue (both need the owner's tokens).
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
2. **Runner: GitHub's self-hosted runner on srv, attached to a private
   repository** (decided 2026-12-19; first drafted as a custom poller).
   GitHub advises against self-hosted runners on public repositories: a
   fork PR can run code on them. So the runner belongs to a private
   repository that holds the lane's workflows, and grimoire only dispatches
   to it. Nothing off the shelf does the whole triage → fix → gate → review →
   land loop on a personal Claude subscription; the runner layer is solved,
   and Forgejo, Woodpecker and the like cannot see issues that live on
   github.com.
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

1. Done: the pack scripts authenticate with a personal API token
   (`GRIMOIRE_TOKEN`, scope "Import content", made at /me/tokens) instead
   of the owner's password. **Owner:** make the token, put it in `.env`
   next to `push-to-prod.py`, then change the account login as the history
   note above asks; no script needs it any more.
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

## Phase 3 — the agent lane (6.3)

`docs/feedback-flow.md` describes the flow. The pieces:

| Piece | Where | What |
|---|---|---|
| dispatcher | grimoire, `agent-dispatch.yml`, GitHub's runners | on `feedback` / `agent` labels, tells the lane the issue number |
| recipe | grimoire, `.github/agent/` | prompts; `recipe.json` with the checks and the forbidden and protected paths |
| lane | private repository | `triage`, `agent` (fix → gate → review, two rounds, land), a daily sweep, a selftest |
| runner | srv, docker compose | a supervisor that starts one single-use runner container per job; a proxy that is the containers' only way out; a notifier |

How it is kept safe, since issue text is untrusted and a fixer runs a shell:

- **One job, one container.** The supervisor asks GitHub for a one-job
  runner configuration, starts a container with it, and the container is
  gone after the job. Fixer, gate and reviewer are separate jobs.
- **No way to the home network.** Job containers sit on an internal docker
  network with no gateway. Their only way out is a proxy (Stripe's
  smokescreen) that refuses private, loopback and link-local addresses.
- **Tokens by job.** The fixer and the reviewer get the Claude sign-in. The
  gate gets nothing. The token that can write to grimoire exists only in
  jobs on GitHub's own runners, which run no agent and no grimoire code.
- **Work moves as patch files.** Each later job applies them to its own
  clean checkout. The landing job lands only what the gate judged (same
  tree), the reviewer approved, and no forbidden or protected path touches.
- **The owner hears about it on Matrix,** once per issue that starts
  waiting on them. GitHub would not say: the lane acts with the owner's own
  token.

Stages, set per repository in the lane: `dry-run` (verdicts go to the run
summary only) → `triage` → `fix-branch` (never lands: always a branch plus
`needs-owner`) → `land`. Each is watched before the next.

**Owner, to switch it on** (exact steps are in the lane's `docs/setup.md`):
the Claude sign-in (`claude setup-token`) and three fine-grained tokens:
one that can write issues and contents on grimoire (the lane's), one that
can start the lane's workflows (grimoire's), one that can register runners
on the lane's repository (srv's).

Later, **3b, the packs lane** (after Phase 2): check party PRs with
`master`'s validators (the PR is data, never executed), publish with
`push-to-prod.py` when packs `master` moves, merge own-path PRs that pass,
and let the fixer change pack data when triage says the bug is content.

## Order and size

| Step | Size | Needs from the owner |
|---|---|---|
| Phase 1 | an hour of agent work | feedback PAT → Fly secret |
| Phase 3a | built; rollout through the stages | Claude sign-in, three tokens |
| Phase 2 | half a day | import token, new prod password, party usernames |
| Phase 3b | a day | nothing new |

Phase 1 is useful alone. Phase 2 and 3a do not depend on each other.

## Done when

A player files a report from a sheet, and with no owner action a fix is
live in prod and the issue is closed with a comment saying what changed; a
player edits their own species file on GitHub and prod has it after the
checks pass; anything touching the schema, auth, deploy or another player's
content reaches the owner as one Matrix message; and no agent runs on a
GitHub-hosted runner or on one a public repository can reach.

## Not in this workstream

- Stripping the prose fields from the packs (what a public repo would need).
- Moving fullpod's agent workflows onto the same runner. The lane takes a
  list of target repositories, so that stays possible.
- A separate prod account for pack imports. The publisher uses the owner's
  import-only token.
