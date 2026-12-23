#!/usr/bin/env bash
# Applies the patch series in <patches dir> to the upstream release in the current directory. A new
# release is cut from main, so when the release patches do not fit it, the ones for upstream main may
# (nq-main-patches.sh). Exit codes as in nq-apply-patches.sh; 3 names what fails in the closer set.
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
echo "$report"
echo "used the $name"
exit "$rc"
