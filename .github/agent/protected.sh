#!/usr/bin/env bash
# Paths an agent fix may not land on master by itself (docs/feedback-flow.md):
# the schema and migrations (AGENTS.md: rehearsed against prod data, by PR),
# sign-in, the deploy and dependencies. Prints the touched ones; exit 0 when
# there are none, 1 otherwise.
#
#   protected.sh            (compares origin/master...HEAD)
set -uo pipefail
hits=$(git diff --name-only origin/master...HEAD | grep -E \
  '^(drizzle/|src/lib/server/db/schema\.ts$|scripts/migrate\.mjs$|src/lib/server/auth/|src/routes/api/auth/|src/hooks\.server\.ts$|Dockerfile$|fly\.toml$|package\.json$|pnpm-lock\.yaml$|\.github/)' || true)
[ -z "$hits" ] && exit 0
echo "$hits"
exit 1
