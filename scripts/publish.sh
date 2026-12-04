#!/usr/bin/env bash
# Publish site/data: replace the single commit on the `data` branch with the current files, then start a deploy.
# One commit, replaced each time, so frequent updates don't pile history up in the repository.
set -euo pipefail
tree=$(for f in site/data/*.json; do printf '100644 blob %s\t%s\n' "$(git hash-object -w "$f")" "$(basename "$f")"; done | git mktree)
commit=$(git commit-tree "$tree" -m "data: ${CHANGED_SEASONS:-all} $(date -u +%FT%TZ)")
git push --quiet --force origin "$commit:refs/heads/data"
gh workflow run deploy.yml --ref "${GITHUB_REF_NAME:-main}"
