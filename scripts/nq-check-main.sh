#!/usr/bin/env bash
# Tries the set for upstream main (nq-main-patches.sh) on the upstream main checked out here, for
# pr-check. A set that does not fit is a warning: patches are refitted when upstream releases
# (README.md#updating-the-patches). MAIN_MUST_FIT=true makes it an error again, for the Mac patches never.
set -euo pipefail
dir="${1:?usage: nq-check-main.sh <patches dir>}"
here="$(cd "$(dirname "$0")" && pwd)"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
commit="$(git rev-parse --short HEAD)"

for set in "$dir" "$dir/mac"; do
  patches=()
  while IFS= read -r patch; do patches+=("$patch"); done < <("$here/nq-main-patches.sh" "$set")
  if [ "${#patches[@]}" -eq 0 ]; then continue; fi
  name="patches/${set#"$dir"}"
  name="${name/\/\//\/}"
  level=warning
  if [ "$set" = "$dir" ] && [ "${MAIN_MUST_FIT:-false}" = true ]; then level=error; fi
  rc=0
  report="$("$here/nq-apply-patches.sh" "${patches[@]}")" || rc=$?
  printf '%s\n' "$report"
  case "$rc" in
    0) echo "$name applies on upstream main ($commit)" | tee -a "$summary" ;;
    3)
      failed="$(sed -n 's/^patch failed: \([^:]*\):.*/\1/p' <<<"$report")"
      echo "::$level title=$name does not fit upstream main::$(wc -l <<<"$failed" | tr -d ' ') of ${#patches[@]} patches do not apply on $commit: $(paste -sd ' ' - <<<"$failed"). Releases follow upstream's releases, so this can wait for the next one."
      {
        echo "### Not urgent: $name does not fit upstream main $commit"
        echo "The latest upstream release is checked apart from this. Refit when upstream releases: README.md#updating-the-patches."
        echo '```'
        cut -c1-600 <<<"$report"
        echo '```'
      } >>"$summary"
      if [ "$level" = error ]; then exit 1; fi
      # The Mac patches go on top of these.
      exit 0
      ;;
    # The call itself went wrong, which says nothing about the patches.
    *) exit "$rc" ;;
  esac
done
