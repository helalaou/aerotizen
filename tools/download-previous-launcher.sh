#!/usr/bin/env bash
# Download the newest published launcher release that is older than a tag.
set -euo pipefail

tag=$1
output=$2

tags=$(gh release list --exclude-drafts --exclude-pre-releases --limit 1000 --json tagName --jq '.[].tagName')
previous=$(printf '%s\n' "$tags" "$tag" |
  grep -E '^launcher-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' |
  sort -uV | grep -B1 -Fx -- "$tag" | head -n 1)
if [[ -z "$previous" || "$previous" == "$tag" ]]; then
  echo "There is no launcher release before $tag." >&2
  exit 1
fi
echo "Comparing $tag with $previous"
gh release download "$previous" --dir "$output" --pattern launcher-release.json --pattern '*.wgt'
