#!/usr/bin/env bash
# Read the reviewer's verdict (agent.yml): `ok=true` only for a passing gate
# and a review whose first line is `VERDICT: approve`. Keeps the review as
# .agent/review-<round>.md for the issue comment.
#
#   verdict.sh <round> <gate result>
set -uo pipefail
ROUND="$1" GATE="$2"
v=""
if [ -f .agent/review.md ]; then
  # Tolerate a blank first line or markdown emphasis around the verdict.
  v=$(grep -m1 -v '^[[:space:]]*$' .agent/review.md | tr -d '\r*`' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
  cp .agent/review.md ".agent/review-$ROUND.md"
else
  echo "(the reviewer wrote no verdict)" >".agent/review-$ROUND.md"
fi
ok=false
if [ "$GATE" = pass ] && [ "$v" = "VERDICT: approve" ]; then ok=true; fi
echo "ok=$ok" >>"${GITHUB_OUTPUT:-/dev/null}"
echo "Round $ROUND: gate $GATE, ${v:-no verdict}" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
