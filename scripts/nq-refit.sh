#!/usr/bin/env bash
# Moves the patch series to another upstream commit, when upstream releases (README.md#updating-the-patches).
# Run it in a clean worktree of stablyai/orca that has both commits; the scripts stay in this fork.
#   nq-refit.sh start <old> <new>   apply the series on <old>, which it fits, and rebase it onto <new>
#   nq-refit.sh go                  go on after you resolved what it could not
#   nq-refit.sh export              write the result into this fork's patches/
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
patches="$(dirname "$here")/patches"
quiet=(git -c gc.auto=0 -c core.hooksPath=/dev/null -c core.editor=true)
die() { echo "nq-refit: $*" >&2; exit 1; }

command="${1:-}"
git rev-parse --verify -q HEAD >/dev/null || die "run this in a worktree of stablyai/orca"
state="$(git rev-parse --absolute-git-dir)/nq-refit"
rebasing() { [ -d "$(git rev-parse --git-path rebase-merge)" ]; }
load() { [ -f "$state/new" ] || die "nothing started here"; old="$(cat "$state/old")" new="$(cat "$state/new")" tip="$(cat "$state/tip")"; }

go() {
  local head stages
  while rebasing; do
    head="$(git rev-parse REBASE_HEAD)"
    if [ "$(cat "$state/seen" 2>/dev/null)" != "$head" ]; then
      echo "== $(git log -1 --format=%s "$head")"
      echo "$head" >"$state/seen"
      python3 -I "$here/nq-refit.py" resolve "$old" "$tip" "$new" "$state/renames.json" ||
        die "resolve the files above (MAIN is upstream, PATCH is ours), then: nq-refit.sh go"
    else
      # By now the person has edited these; a file one side deleted needs their own git add or git rm.
      while IFS= read -r file; do
        [ -n "$file" ] || continue
        stages="$(git ls-files -u -- "$file" | cut -d' ' -f3 | cut -f1 | tr -d '\n')"
        [ "$stages" = 123 ] || die "$file: one side deleted it; git add or git rm it"
        if grep -qE '^(<<<<<<<|\|\|\|\|\|\|\||>>>>>>>) ' "$file"; then die "$file still has conflict marks"; fi
        git add -- "$file"
      done < <(git ls-files -u | cut -f2 | sort -u)
    fi
    "${quiet[@]}" rebase --continue >"$state/log" 2>&1 || true
    if rebasing && [ "$(git rev-parse REBASE_HEAD)" = "$head" ]; then
      cat "$state/log" >&2
      die "git could not go on; if the new upstream already has this patch: git rebase --skip"
    fi
  done
  echo "$(git rev-list --count "$new..HEAD") patches on $(git rev-parse --short "$new")."
  python3 -I "$here/nq-refit.py" imports "$old" "$tip" "$new" "$state/renames.json"
  echo "Next: pnpm install, type checks, tests and builds, then: nq-refit.sh export"
}

case "$command" in
  start)
    [ "$#" -eq 3 ] || die "usage: nq-refit.sh start <old> <new>"
    [ -z "$(git status --porcelain)" ] || die "this worktree has changes"
    if rebasing; then die "a rebase is under way here"; fi
    old="$(git rev-parse --verify "$2^{commit}")" new="$(git rev-parse --verify "$3^{commit}")"
    rm -rf "$state" && mkdir "$state"
    git checkout -q --detach "$old"
    # The choice between the release patches and the set for main is the sync's.
    "$here/nq-apply-series.sh" "$patches" || die "the series does not fit $2; start from a commit it fits"
    if compgen -G "$patches/mac/*.patch" >/dev/null; then
      "$here/nq-apply-series.sh" "$patches/mac" || die "patches/mac does not fit $2"
    fi
    tip="$(git rev-parse HEAD)"
    git update-ref refs/worktree/nq-refit "$tip"
    echo "$old" >"$state/old"; echo "$new" >"$state/new"; echo "$tip" >"$state/tip"
    printf -v repair '%q ' python3 -I "$here/nq-refit.py" repair "$old" "$tip" "$new" "$state/renames.json"
    "${quiet[@]}" rebase --empty=drop --exec "$repair" --onto "$new" "$old" >"$state/log" 2>&1 || rebasing || { cat "$state/log" >&2; exit 1; }
    go
    ;;
  go) load; go ;;
  export)
    load
    if rebasing; then die "the rebase is not finished"; fi
    [ -z "$(git status --porcelain)" ] || die "commit your changes first, each into the patch it belongs to"
    python3 -I "$here/nq-refit.py" export "$new" "$patches"
    ;;
  *) die "usage: nq-refit.sh start <old> <new> | go | export" ;;
esac
