#!/usr/bin/env bash
# Usage: release-notes.sh <tag> [output-file]
# Fails unless <tag> is "v" + the version in orca-plugin.json, then writes the
# matching "## [<version>]" section of CHANGELOG.md to output-file (or stdout).
set -euo pipefail

tag="${1:?usage: release-notes.sh <tag> [output-file]}"
out="${2:-/dev/stdout}"
root="$(cd "$(dirname "$0")/../.." && pwd)"

version="${tag#v}"
manifest_version="$(jq -r '.version' "$root/orca-plugin.json")"
if [[ "$version" != "$manifest_version" ]]; then
  echo "error: tag $tag does not match orca-plugin.json version $manifest_version (expected tag v$manifest_version)" >&2
  exit 1
fi

notes="$(awk -v heading="## [$version]" '
  index($0, heading) == 1 { found = 1; next }
  found && /^## \[/ { exit }
  found && /^\[[^]]+\]: / { exit }
  found { print }
' "$root/CHANGELOG.md" | sed '/./,$!d')"

if [[ -z "${notes//[[:space:]]/}" ]]; then
  echo "error: CHANGELOG.md has no notes under \"## [$version]\"" >&2
  exit 1
fi

printf '%s\n' "$notes" > "$out"
