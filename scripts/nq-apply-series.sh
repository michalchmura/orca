#!/usr/bin/env bash
# Applies the patch series in <patches dir> to the upstream release in the current directory. A new
# release is cut from main, so when the release patches do not fit it, the ones for upstream main may
# (nq-main-patches.sh), or, when it is cut from an older commit, the ones that fitted main back then
# (nq-main-sets.sh). Exit codes as in nq-apply-patches.sh; 3 names what fails in the closer of the
# first two.
set -euo pipefail
dir="${1:?usage: nq-apply-series.sh <patches dir>}"
here="$(cd "$(dirname "$0")" && pwd)"
start="$(git rev-parse --verify HEAD)"

release=("$dir"/*.patch)
rc=0
report="$("$here/nq-apply-patches.sh" "${release[@]}")" || rc=$?
name="release patches"
if [ "$rc" -eq 3 ]; then
  main=()
  while IFS= read -r patch; do main+=("$patch"); done < <("$here/nq-main-patches.sh" "$dir" 2>/dev/null)
  if [ "${main[*]}" != "${release[*]}" ]; then
    git reset -q --hard "$start"
    main_rc=0
    main_report="$("$here/nq-apply-patches.sh" "${main[@]}")" || main_rc=$?
    count() { grep -c '^patch failed: ' <<<"$1" || true; }
    if [ "$main_rc" -ne 3 ] || [ "$(count "$main_report")" -lt "$(count "$report")" ]; then
      rc="$main_rc" report="$main_report" name="patches for upstream main"
    fi
  fi
fi
if [ "$rc" -eq 3 ]; then
  saved="$(mktemp -d)"
  trap 'rm -rf "$saved"' EXIT
  # The checkout has no history, so its oldest commit is the release, also below patches applied before.
  upstream="$(git rev-list --max-parents=0 "$start" | tail -n 1)"
  if ! ref="$("$here/nq-main-sets.sh" find "$upstream" "$saved")"; then
    echo "could not look for saved patches" >&2
  elif [ -z "$ref" ]; then
    echo "no saved patches for this release" >&2
  else
    old="$saved/patches"
    if [ "$(basename "$dir")" = mac ]; then old="$old/mac"; fi
    main=()
    while IFS= read -r patch; do main+=("$patch"); done < <("$here/nq-main-patches.sh" "$old" 2>/dev/null)
    git reset -q --hard "$start"
    if saved_report="$("$here/nq-apply-patches.sh" "${main[@]}")"; then
      rc=0 report="$saved_report" name="saved patches of $ref"
    else
      echo "the saved patches of $ref do not fit either" >&2
    fi
  fi
fi
echo "$report"
echo "used the $name"
exit "$rc"
