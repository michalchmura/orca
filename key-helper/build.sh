#!/bin/bash
# Builds the helper for both architectures and signs it ad hoc. The result goes into dist/ once and is
# then left alone: a rebuilt helper is a new program to macOS.
#   build.sh <output file> [policy file]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
policy=${2:-$here/Policy.swift}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$here/main.swift" "$here/Voucher.swift" "$work/"
cp "$policy" "$work/Policy.swift"
cd "$work"
for arch in arm64 x86_64; do
  # Relative paths and no debug info, so the same compiler gives the same bytes anywhere.
  xcrun swiftc -O -whole-module-optimization -module-name OrcaNqKeyHelper -target "$arch-apple-macos13.0" \
    -file-prefix-map "$work=." main.swift Voucher.swift Policy.swift -o "$arch"
done
lipo -create arm64 x86_64 -output helper
strip -S helper
# Hardened: no injected libraries, no debugger, killed if its pages change.
codesign --force --sign - --identifier com.michalchmura.orca-nq.key-helper --options runtime,library,hard,kill helper
mv helper "$out"
