#!/usr/bin/env bash
# Prints the patches to apply on upstream main, one path per line and in order: <dir>/*.patch, with
# - a patch in <dir>/main-only/ in place of the one with the same number, for code that main changed
#   too much for one patch to fit both;
# - those <dir>/upstream-merged lists left out (a file name, then the upstream PR that has the change);
# - the other patches in <dir>/main-only/ last, for upstream files a release does not have yet.
# For patches/mac the last two are in patches/ too: main-only/mac/, and `mac/<file name>` in the list.
# A release gets <dir>/*.patch alone, unless only this set fits it (nq-apply-series.sh).
set -euo pipefail
shopt -s nullglob
dir="${1:?usage: nq-main-patches.sh <patches dir>}"
root="$dir"
prefix=""
if [ "$(basename "$dir")" = mac ]; then root="$(dirname "$dir")" prefix="mac/"; fi
merged="$root/upstream-merged"
own_dir="$root/main-only/${prefix%/}"
number() { basename "$1" | cut -d- -f1; }
for patch in "$dir"/*.patch; do
  name="$prefix$(basename "$patch")"
  if [ -f "$merged" ] && pr="$(awk -v n="$name" '$1 == n { print $2; found = 1 } END { exit !found }' "$merged")"; then
    echo "skip on main: $name (upstream $pr)" >&2
    continue
  fi
  own=("${own_dir%/}/$(number "$patch")"-*.patch)
  printf '%s\n' "${own[0]:-$patch}"
done
for patch in "${own_dir%/}"/*.patch; do
  released=("$dir/$(number "$patch")"-*.patch)
  if [ "${#released[@]}" -eq 0 ]; then printf '%s\n' "$patch"; fi
done
