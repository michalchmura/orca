#!/usr/bin/env bash
# Applies the given patches in order to the git checkout in the current directory, as commits. One
# that does not apply is left out, so the output names every one that fails, not just the first.
# Exit 0: all applied. 3: some did not. Anything else: the call itself went wrong.
set -euo pipefail

[ "$#" -gt 0 ] || { echo "usage: nq-apply-patches.sh <patch>..." >&2; exit 2; }
for patch in "$@"; do
  [ -f "$patch" ] || { echo "no such patch: $patch" >&2; exit 2; }
done
git rev-parse --verify -q HEAD >/dev/null || { echo "not a git checkout: $PWD" >&2; exit 2; }

am() { git -c user.name=nq-sync -c user.email=nq-sync@users.noreply.github.com am "$@"; }
files_of() { sed -n 's#^diff --git a/.* b/##p' "$1"; }

log="$(mktemp)"
trap 'rm -f "$log"' EXIT
applied=0
failed=()
for patch in "$@"; do
  if am -q --3way "$patch" >"$log" 2>&1; then
    applied=$((applied + 1))
    continue
  fi
  conflicts="$(git diff --name-only --diff-filter=U | paste -sd ' ' -)"
  if [ -n "$conflicts" ]; then
    reason="conflict in $conflicts"
  else
    reason="$(grep -E '^(error|fatal):' "$log" | awk '!seen[$0]++' | head -n 3 | sed -E 's/^(error|fatal): //' | paste -sd ' ' - || true)"
  fi
  am --abort >/dev/null 2>&1 || true
  # Without the earlier patch, a later one on the same file can fail for no reason of its own.
  after=""
  for earlier in ${failed[@]+"${failed[@]}"}; do
    if grep -qxFf <(files_of "$earlier") <(files_of "$patch"); then after+="${after:+, }$(basename "$earlier")"; fi
  done
  failed+=("$patch")
  echo "patch failed: $(basename "$patch"): ${reason:-git am gave no reason}${after:+ (maybe only because $after failed)}"
done
echo "$applied of $# patches apply"
[ "${#failed[@]}" -eq 0 ] || exit 3
