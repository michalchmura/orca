#!/usr/bin/env bash
# Remembers which patches fitted upstream main, for a release that is cut from an older commit than
# the one patches/ fits now. A saved set is the ref refs/nq-main-set/<upstream commit>; its commit
# names the nq/automation commit whose patches/ fitted there. Not a tag: GitHub lists plain tags in
# releases.atom, ten entries long, where the Mac installer looks for releases.
#   save <nq/automation checkout> <upstream commit>   after the set for main applied on that commit
#   prune <upstream release tag>                      drop the sets no later release can need
#   find <upstream commit of a release> <dir>         put the patches/ to try into <dir>, print its ref
set -euo pipefail

FORK="${NQ_FORK_URL:-https://github.com/michalchmura/orca.git}"
UPSTREAM="${NQ_UPSTREAM_URL:-https://github.com/stablyai/orca.git}"
# save and prune write; the sync gives them an address with its token.
PUSH="${NQ_PUSH_URL:-$FORK}"
REFS=refs/nq-main-set
MAX=50

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
git init -q --bare "$work/refs"
# Commits only: the whole upstream history then takes seconds, and a missing one is just not there.
refs() { GIT_NO_LAZY_FETCH=1 git -C "$work/refs" "$@"; }
get() { refs fetch -q --no-tags --filter=tree:0 "$@"; }
# <upstream commit> <tree of patches/>, newest first.
sets() { refs for-each-ref --sort=-committerdate --format='%(refname:lstrip=2) %(tree)' "$REFS/" | grep -E '^[0-9a-f]{40} ' || true; }
contains() { refs merge-base --is-ancestor "$2" "$1" 2>/dev/null; }

save() {
  local checkout="$1" upstream="$2" tree newest commit
  [[ $upstream =~ ^[0-9a-f]{40}$ ]] || { echo "not a full commit: $upstream" >&2; exit 2; }
  tree="$(git -C "$checkout" rev-parse --verify 'HEAD:patches')"
  newest="$(sets)"
  # One ref per set, at the oldest commit it fitted: every release with a later one has that one too.
  if [[ ${newest%%$'\n'*} == *" $tree" ]]; then echo "these patches are saved already"; return; fi
  commit="$(git -C "$checkout" -c user.name=nq-sync -c user.email=nq-sync@users.noreply.github.com commit-tree "$tree" \
    -m "patches that fit upstream main" -m "upstream: $upstream
automation: $(git -C "$checkout" rev-parse HEAD)")"
  git -C "$checkout" push -q --force "$PUSH" "$commit:$REFS/$upstream"
  echo "saved $REFS/$upstream"
}

prune() {
  local kept="" newer=0 name
  get "$UPSTREAM" "+refs/tags/$1:refs/release"
  # A release is not cut from before the last one, so of the sets that one contains the newest is enough.
  while read -r name _; do
    [ -n "$name" ] || continue
    if contains refs/release "$name"; then
      if [ -z "$kept" ]; then kept="$name"; continue; fi
    else
      newer=$((newer + 1))
      if [ "$newer" -le "$MAX" ]; then continue; fi
    fi
    git -C "$work/refs" push -q "$PUSH" ":$REFS/$name"
    echo "removed $REFS/$name"
  done < <(sets)
}

find_set() {
  local release="$1" dir="$2" name automation
  if [ -z "$(sets)" ]; then return; fi
  get "$UPSTREAM" "$release:refs/release"
  get "$FORK" +refs/heads/nq/automation:refs/automation
  while read -r name _; do
    contains refs/release "$name" || continue
    # Anyone who may push can write a ref; only patches that were merged into nq/automation are used.
    automation="$(refs log -1 --format=%B "$REFS/$name" | sed -nE 's/^automation: ([0-9a-f]{40})$/\1/p')"
    if [ -z "$automation" ] || ! contains refs/automation "$automation"; then
      echo "skip $REFS/$name: not from nq/automation" >&2
      continue
    fi
    git init -q --bare "$work/patches"
    git -C "$work/patches" fetch -q --no-tags --depth=1 "$FORK" "$automation"
    git -C "$work/patches" archive FETCH_HEAD patches | tar -xf - -C "$dir"
    echo "$REFS/$name"
    return
  done < <(sets)
}

usage() { echo "usage: nq-main-sets.sh save <checkout> <commit> | prune <tag> | find <commit> <dir>" >&2; exit 2; }
case "${1:-} $#" in "save 3" | "prune 2" | "find 3") ;; *) usage ;; esac
get "$FORK" "+$REFS/*:$REFS/*"
case "$1" in
  save) save "$2" "$3" ;;
  prune) prune "$2" ;;
  find) find_set "$2" "$3" ;;
esac
