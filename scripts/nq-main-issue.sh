#!/usr/bin/env bash
# Keeps one issue open while patches do not apply on upstream main, which is what the next upstream
# release is cut from. `broken` opens or updates it from the output of nq-apply-patches.sh, `ok` closes it.
set -euo pipefail
state="${1:-}"
report="${2:-}"
: "${GITHUB_REPOSITORY:?}" "${RUN_URL:?}" "${LABEL:?}"

open="$(gh issue list -R "$GITHUB_REPOSITORY" --label "$LABEL" --state open --json number -q '.[].number')"
case "$state" in
  ok)
    for issue in $open; do
      gh issue close "$issue" -R "$GITHUB_REPOSITORY" --comment "Every patch applies on upstream main again: $RUN_URL"
    done
    ;;
  broken)
    [ -s "$report" ] || { echo "no report of the failed patches: $report" >&2; exit 1; }
    body="$(mktemp)"
    trap 'rm -f "$body"' EXIT
    {
      echo "The next upstream release will break these patches, because they no longer apply on upstream main. This alone does not stop releases on the current one (\`${TAG:-unknown}\`). Last checked: $RUN_URL"
      echo
      echo '```'
      cut -c1-600 "$report"
      echo '```'
      echo
      echo "To fix it, see README.md#updating-the-patches. The sync updates this issue every hour and closes it once every patch applies."
    } >"$body"
    issue="$(head -n 1 <<<"$open")"
    if [ -n "$issue" ]; then
      gh issue edit "$issue" -R "$GITHUB_REPOSITORY" --body-file "$body"
    else
      gh label create "$LABEL" -R "$GITHUB_REPOSITORY" --color FBCA04 --description 'patches do not apply on upstream main' 2>/dev/null || true
      gh issue create -R "$GITHUB_REPOSITORY" --title "nq patches: the next upstream release will break them" --label "$LABEL" --body-file "$body"
    fi
    ;;
  *)
    echo "usage: nq-main-issue.sh broken <report> | ok" >&2
    exit 2
    ;;
esac
