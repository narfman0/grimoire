#!/usr/bin/env bash
# The agent workflow's own checks after each fix round (agent.yml): the
# agent's word that it ran them is not enough. Run from the repo root, from a
# copy the workflow took before the agent ran, so the agent cannot edit the
# gate it is judged by. Writes .agent/gate.log, whose last line is the
# result, and `result=pass|fail|empty` to $GITHUB_OUTPUT. Always exits 0: the
# workflow decides what a result means.
#
#   gate.sh <issue>
set -uo pipefail
N="$1"
LOG=.agent/gate.log
mkdir -p .agent
: >"$LOG"
say() { echo "$*" | tee -a "$LOG"; }
stashed=0
result() {
  # Hand uncommitted work back, so a next round can still commit it.
  [ "$stashed" = 0 ] || git stash pop -q || say "note: could not restore the uncommitted changes (git stash list)"
  say "GATE: $1"; echo "result=$1" >>"${GITHUB_OUTPUT:-/dev/null}"; exit 0
}
fail=0
step() {
  local name="$1"; shift
  say "== $name"
  if "$@" >>"$LOG" 2>&1; then say "ok: $name"; else say "FAILED: $name"; fail=1; fi
}

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  # Judge the commits, not the working tree: only commits land.
  say "note: uncommitted changes to tracked files are not judged: $(git status --porcelain --untracked-files=no | tr '\n' ' ')"
  git stash -q && stashed=1
fi
if [ "$(git rev-list --count origin/master..HEAD)" = 0 ]; then
  result empty
fi
touched=$(git diff --name-only origin/master...HEAD)
if grep -q '^\.github/' <<<"$touched"; then
  say "FAILED: the change touches .github/, which the agent may not: $(grep '^\.github/' <<<"$touched" | tr '\n' ' ')"
  result fail
fi
git log --format=%B origin/master..HEAD | grep -q "Closes #$N\b" || say "note: no commit says Closes #$N; the workflow closes the issue itself"

step "pnpm check" pnpm check
step "pnpm test" pnpm test
step "pnpm build" pnpm build
step "pnpm test:e2e" pnpm test:e2e

[ "$fail" = 0 ] && result pass
result fail
