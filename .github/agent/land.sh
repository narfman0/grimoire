#!/usr/bin/env bash
# Land an approved agent fix (agent.yml): rebase onto master (re-running the
# checks when master moved), then fast-forward master. A push with the
# repository token starts no workflow, so the caller dispatches ci.yml,
# whose deploy job ships it. Run from a copy taken before the agent ran.
# Needs GH_TOKEN (contents: write). Prints the landed sha to $GITHUB_OUTPUT.
#
#   land.sh <issue>
set -euo pipefail
N="$1"
origin="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"

# Uncommitted leftovers never land (.agent/ is ignored, so it stays).
git stash -q --include-untracked || true

for try in 1 2 3; do
  git fetch -q "$origin" master
  if ! git merge-base --is-ancestor FETCH_HEAD HEAD; then
    git rebase -q FETCH_HEAD || {
      git rebase --abort
      echo "::error::rebasing onto master conflicts; the fix needs the owner" | tee .agent/land.log
      exit 1
    }
    { pnpm check && pnpm test && pnpm build; } >.agent/land-check.log 2>&1 || {
      echo "::error::the checks fail after rebasing onto master (.agent/land-check.log)" | tee .agent/land.log
      tail -40 .agent/land-check.log
      exit 1
    }
  fi
  if git push -q "$origin" HEAD:master; then
    sha=$(git rev-parse HEAD)
    echo "sha=$sha" >>"$GITHUB_OUTPUT"
    echo "Landed #$N on master at ${sha:0:12} (try $try)" | tee -a "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
  echo "master moved during the push; again"
done
echo "::error::could not push to master in three tries" | tee .agent/land.log
exit 1
