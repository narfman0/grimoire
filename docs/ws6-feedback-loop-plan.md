# WS6 — Feedback loop

`tasks.md` § WS6 has the todos. How it works now: `docs/feedback-flow.md`
here and the `agent-lane` repository (bare repo on srv, runs on ai).

## Where it stands (2026-12-20)

- **Filing (6.1): live.** Reports go to the `feedback` table (migration
  0015). /admin/feedback for the owner, /me/feedback for players.
- **Worker (6.3): built, not switched on.** On ai, the machine that holds
  the Claude subscription, so that is the only paid thing it uses:
  `~/.local/share/agent-lane` (code, config, secrets, state), systemd user
  timer `agent-lane.timer` (every five minutes, at most one job), rootless
  podman steps (`agent-lane-step`) behind the `agent-lane-proxy` quadlet,
  deploy key on this repository ("agent-lane worker on srv", read-write; the
  key moved to ai). Verified on ai: the container box (selftest, including
  every port ai serves) and this repository's full checks in a step
  container. Not yet run: any Claude step, any write to a report, a push.
  It has its `feedback:agent` token (checked); it waits for a
  `claude setup-token` sign-in. Stage `dry-run`.
- **Party editing (6.2): open.** See below.

## Decisions

- **Feedback stays in grimoire, not GitHub issues** (2026-12-20). Reports
  are private, the button needs no token, and the worker needs one scoped
  grimoire token instead of four GitHub tokens. GitHub remains only where
  the code and its deploy already live.
- **The worker is home-made, the box is not.** Prior art (2026-12-19) found
  no tool that does triage → fix → gate → review → land on a personal Claude
  subscription on one's own machine. The egress proxy is Stripe's
  smokescreen; the rest is a small stdlib-Python driver plus `docker run`.
  A GitHub self-hosted-runner version was built first and retired the same
  day.
- **Schema, auth, deploy and dependency changes never land without the
  owner** (`agent-recipe/recipe.json`, `protected`).

## 6.2, party editing: what is left

- grimoire-packs stays a private repo on srv; the party does not need GitHub.
- The homebrew editor exists but its menu is admin-only. Opening it lets a
  player make and edit their own content. Rows inside packs the owner
  imported belong to the owner's account, so changing those needs either a
  grant per player or the owner's hand. Decide which before building.
- The packs history predates the move of script credentials to `.env`;
  keep the repo private.
