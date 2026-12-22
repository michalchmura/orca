#!/usr/bin/env bash
# Prints the hash that names a patch series; the sync releases again when it changes. Blob hashes
# count with their first 11 digits, as git wrote them before patches had full hashes, so their length
# alone never makes a release.
set -euo pipefail
dir="${1:?usage: nq-series-hash.sh <patches dir>}"
cat "$dir"/*.patch "$dir"/mac/*.patch |
  sed -E 's/^index ([0-9a-f]{11})[0-9a-f]{29}\.\.([0-9a-f]{11})[0-9a-f]{29}/index \1..\2/' |
  sha256sum | cut -c1-16
