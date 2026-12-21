#!/usr/bin/env bash
# Prints the patches to apply on upstream main, one path per line: <dir>/*.patch minus those
# <dir>/upstream-merged lists (a file name, then the upstream PR that carries the change), then
# <dir>/main-only/*.patch, for upstream files a release tag does not have yet. The release tag
# still gets every patch until a tag includes the upstream change, and never main-only/.
set -euo pipefail
dir="${1:?usage: nq-main-patches.sh <patches dir>}"
merged="$dir/upstream-merged"
for patch in "$dir"/*.patch; do
  name="$(basename "$patch")"
  if [ -f "$merged" ] && pr="$(awk -v n="$name" '$1 == n { print $2; found = 1 } END { exit !found }' "$merged")"; then
    echo "skip on main: $name (upstream $pr)" >&2
    continue
  fi
  printf '%s\n' "$patch"
done
for patch in "$dir"/main-only/*.patch; do
  if [ -e "$patch" ]; then printf '%s\n' "$patch"; fi
done
