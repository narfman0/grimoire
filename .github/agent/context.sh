#!/usr/bin/env bash
# What the reviewer reads (agent.yml, review.md): the change as a patch, so it
# needs no tools beyond reading. Run from the repo root.
set -euo pipefail
git diff origin/master...HEAD >.agent/product.patch
git log --format='%h %s' origin/master..HEAD >.agent/commits.txt
rm -f .agent/review.md
