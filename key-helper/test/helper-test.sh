#!/bin/bash
# CI only, on a throwaway macOS runner: the key helper against real and forged vouchers, approved and
# foreign callers, and a caller that swaps itself. Uses its own keychain and a throwaway CA.
#   helper-test.sh <client add-on (.node)>
set -uo pipefail
[ "${CI:-}" = true ] || { echo "CI only: this replaces the default keychain" >&2; exit 2; }
client=$1
here=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
label=com.michalchmura.orca-nq.key-helper
vouchers="$HOME/.orca-nq/key-helper/vouchers"
pw=throwaway-keychain-pw
failures=0
# shellcheck disable=SC2053 # the expected value is a pattern
expect() { if [[ "$2" == $3 ]]; then echo "PASS $1: $2"; else echo "FAIL $1: got '$2', expected '$3'"; failures=$((failures + 1)); fi; }
cdhash() { codesign -dvvv "$1" 2>&1 | sed -n 's/^CDHash=//p'; }
full() { codesign -dvvvvv "$1" 2>&1 | sed -n 's/^CandidateCDHashFull sha256=//p'; }
ca() { node "$here/throwaway-ca.mjs" "$@"; }
limit() { perl -e 'alarm shift; exec @ARGV or die' "$@"; }

echo "macOS $(sw_vers -productVersion), $(xcrun swiftc --version 2>/dev/null | head -1)"
ca create "$T/ca"
ca create "$T/other-ca"
bash "$here/../build.sh" "$T/helper" "$T/ca/Policy.swift" || exit 1
bash "$here/../build.sh" "$T/helper-again" "$T/ca/Policy.swift" || exit 1
expect "a second build is the same bytes" "$(cmp "$T/helper" "$T/helper-again" && echo same)" same

echo "== vouchers"
checker() { # <output> <policy>: swiftc wants the entry point in main.swift
  mkdir -p "$T/$1.src"; cp "$here/voucher-test.swift" "$T/$1.src/main.swift"
  swiftc -o "$T/$1" "$T/$1.src/main.swift" "$here/../Voucher.swift" "$2" || exit 1; }
checker check "$T/ca/Policy.swift"
good=$(printf 'a build' | shasum -a 256 | cut -c1-64)
bad=$(printf 'another build' | shasum -a 256 | cut -c1-64)
try() { # <what> <expected> <change>...
  local what=$1 expected=$2; shift 2
  ca vouch "$T/ca" "$good" "$T/v.json" "$@" || exit 1
  expect "$what" "$("$T/check" "$T/v.json" "${good:0:40}")" "$expected"; }
try "genuine" accepted
expect "the same voucher for another build" "$("$T/check" "$T/v.json" "${bad:0:40}")" "refused: voucher is for another build"
try "payload changed after signing" "refused: voucher signature does not match" "swapPayload=$bad"
try "another branch" "refused: voucher has another workflow" "workflow=https://github.com/michalchmura/orca/.github/workflows/nq-mac-app.yml@refs/heads/evil"
try "a pull request" "refused: voucher has another workflow" "workflow=https://github.com/michalchmura/orca/.github/workflows/nq-mac-app.yml@refs/pull/1/merge"
try "another workflow file" "refused: voucher has another workflow" "workflow=https://github.com/michalchmura/orca/.github/workflows/nq-evil.yml@refs/heads/nq/automation"
try "another repository" "refused: voucher has another repository" "repository=1"
try "another issuer" "refused: voucher has another issuer" "issuer=https://example.com"
try "a self-hosted runner" "refused: voucher has another runner" "runner=self-hosted"
try "another kind of attestation" "refused: voucher is about something else" "predicateType=https://slsa.dev/provenance/v1"
try "the cdhash under another name" "refused: voucher is about something else" "subject=orca-nq-macos-arm64.zip.cdhash"
try "the x64 build's subject" accepted "arch=x64"
try "not in the log" "refused: voucher is not in the transparency log" "tlog=none"
try "logged by another log" "refused: voucher is not in the transparency log" "rekor=other-rekor" "logId=other-rekor"
try "a log entry signed by another key" "refused: voucher's log entry is not signed by Rekor" "rekor=other-rekor" "logId=rekor"
try "a log time changed after signing" "refused: voucher's log entry is not signed by Rekor" "claimTime=1800000000"
try "a log entry for another payload" "refused: voucher's log entry is about another signature" "loggedPayload=other"
try "a log entry for another certificate" "refused: voucher's log entry is about another signature" "verifier=other"
try "signed after the certificate expired" "refused: voucher was signed outside its certificate's lifetime" "integratedOffset=200000"
sed 's/timeIntervalSince1970: 1_797_811_200/timeIntervalSince1970: 4_000_000_000/' "$T/ca/Policy.swift" >"$T/late-policy.swift"
checker late "$T/late-policy.swift"
ca vouch "$T/ca" "$good" "$T/v.json"
expect "a helper with a later cutoff" "$("$T/late" "$T/v.json" "${good:0:40}")" "refused: voucher is older than this helper accepts"
ca vouch "$T/other-ca" "$good" "$T/v.json" "logDir=$T/ca"
expect "another CA" "$("$T/check" "$T/v.json" "${good:0:40}")" "refused: voucher certificate is not from Sigstore"
echo '{}' >"$T/v.json"; expect "an empty object" "$("$T/check" "$T/v.json" "${good:0:40}")" "refused: voucher is not a Sigstore bundle"
head -c 300000 /dev/zero >"$T/v.json"; expect "an oversized file" "$("$T/check" "$T/v.json" "${good:0:40}")" "refused: voucher too large"
ca vouch "$T/ca" "$good" "$T/fuzz-base.json"
# One flipped bit or a cut at a time. Nothing may crash, and nothing the CA signed may change.
node "$here/damage.mjs" "$T/check" "$T/fuzz-base.json" "${good:0:40}"; code=$?
expect "damaged vouchers" "$code" 0

echo "== a genuine Sigstore bundle (cli/cli), against the CA in the real policy"
sed -e 's#"https://github.com/michalchmura/orca/.github/workflows/nq-mac-app.yml@refs/heads/nq/automation"#"https://github.com/cli/cli/.github/workflows/deployment.yml@refs/heads/trunk"#' -e 's#"1503107720"#"212613049"#' -e 's/timeIntervalSince1970: 1_797_811_200/timeIntervalSince1970: 0/' "$here/../Policy.swift" >"$T/cli-policy.swift"
checker genuine "$T/cli-policy.swift"
checker genuine-ours "$here/../Policy.swift"
# Rekor's real signature, the chain, identity and signature pass; it is refused for what it is about,
# which is checked last.
expect "log entry, chain, identity and signature pass" "$("$T/genuine" "$here/genuine-bundle.json" "${good:0:40}")" "refused: voucher is about something else"
expect "our policy refuses the other repository" "$("$T/genuine-ours" "$here/genuine-bundle.json" "${good:0:40}")" "refused: voucher has another workflow"

echo "== callers"
# The helper reads only the login keychain, so this one takes its place.
KC="$HOME/Library/Keychains/login.keychain-db"
security delete-keychain "$KC" 2>/dev/null
security create-keychain -p "$pw" "$KC"; security unlock-keychain -p "$pw" "$KC"; security set-keychain-settings "$KC"
security list-keychains -d user -s "$KC"; security default-keychain -d user -s "$KC"
mkdir -p "$vouchers" "$T/bin"
install_helper() { launchctl bootout "gui/$(id -u)/$label" 2>/dev/null; sleep 1; cp "$1" "$T/installed.new"; mv "$T/installed.new" "$T/installed"; launchctl bootstrap "gui/$(id -u)" "$T/job.plist"; }
cat >"$T/job.plist" <<P
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>$label</string><key>ProgramArguments</key><array><string>$T/installed</string></array>
<key>MachServices</key><dict><key>$label</key><true/></dict></dict></plist>
P
printf '%s' '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/></dict></plist>' >"$T/ent.plist"
# Two builds and a stranger: one program signed with different flags, so with different cdhashes.
for signed in a:kill b:hard stranger:kill,hard; do
  name=${signed%%:*}
  cp "$(node -p process.execPath)" "$T/bin/$name"
  codesign --force --sign - --identifier com.stablyai.orca --entitlements "$T/ent.plist" --options "${signed#*:}" "$T/bin/$name" 2>/dev/null
  echo "$name cdhash $(cdhash "$T/bin/$name")"
done
pins="$(for a in arm64 x86_64; do codesign -dvvv --arch $a "$T/helper" 2>&1 | sed -n 's/^CDHash=/cdhash H"/p' | sed 's/$/"/'; done | paste -sd'|' - | sed 's/|/ or /')"
echo "pinned helper: $pins"
cat >"$T/ask.js" <<'J'
const [client, requirement, interactive, timeout] = process.argv.slice(2)
require(client).request('com.michalchmura.orca-nq.key-helper', requirement, interactive === 'yes', Number(timeout ?? 8000))
  .then((a) => { console.log([a.status, a.reason, a.key && `key=${a.key}`].filter(Boolean).join(' ')); process.exit(0) })
J
ask() { limit 60 "$T/bin/$1" "$T/ask.js" "$client" "${3:-$pins}" "${2:-no}" "${4:-8000}" 2>&1; }
expect "no helper installed" "$(ask a)" "unreachable*"
install_helper "$T/helper"
expect "a build without a voucher" "$(ask a)" "refused no voucher for build $(cdhash "$T/bin/a")"
for name in a b; do ca vouch "$T/ca" "$(full "$T/bin/$name")" "$vouchers/$(cdhash "$T/bin/$name").json"; done
expect "no keychain item yet" "$(ask a)" "unavailable keychain error -25300"
# Another program puts a keychain with an item of its own first in the search list.
EVIL="$HOME/Library/Keychains/planted.keychain-db"
security create-keychain -p x "$EVIL"; security unlock-keychain -p x "$EVIL"
security add-generic-password -s 'orca Safe Storage' -a 'orca Key' -w planted-key -A "$EVIL"
# Open to the helper too, so the helper really gets that item and must refuse it for its keychain.
security set-generic-password-partition-list -S "apple-tool:,apple:,$(for a in arm64 x86_64; do codesign -dvvv --arch $a "$T/helper" 2>&1 | sed -n 's/^CDHash=/cdhash:/p'; done | paste -sd, -)" -s 'orca Safe Storage' -k x "$EVIL" >/dev/null
security list-keychains -d user -s "$EVIL" "$KC"
# A program reads the search list when it starts, so the helper starts again to see the planted one.
install_helper "$T/helper"
expect "an item planted in another keychain first in the search list" "$(ask a)" "unavailable keychain error -25294"
security list-keychains -d user -s "$KC"; security delete-keychain "$EVIL"
security add-generic-password -s 'orca Safe Storage' -a 'orca Key' -w the-key -T /usr/bin/true "$KC"
expect "before approval, prompts forbidden" "$(ask a)" needs-approval
ask a yes "$pins" 0 >"$T/asked" & asking=$!
sleep 3
expect "a silent request while the prompt is open" "$(ask b)" needs-approval
for _ in 1 2 3 4 5 6; do kill -0 $asking 2>/dev/null || break; osascript "$here/answer.applescript" "$pw"; sleep 3; done
wait $asking; expect "after Always Allow" "$(cat "$T/asked")" "ok key=the-key"
expect "the next build, prompts forbidden" "$(ask b)" "ok key=the-key"
expect "a stranger with Orca's identifier" "$(ask stranger)" "refused no voucher for build *"
cp "$vouchers/$(cdhash "$T/bin/a").json" "$vouchers/$(cdhash "$T/bin/stranger").json"
expect "a stranger with a copied voucher" "$(ask stranger)" "refused voucher is for another build"
ca vouch "$T/other-ca" "$(full "$T/bin/stranger")" "$vouchers/$(cdhash "$T/bin/stranger").json" "logDir=$T/ca"
expect "a stranger with a voucher it made itself" "$(ask stranger)" "refused voucher certificate is not from Sigstore"
mkfifo "$T/pipe"; ln -sf "$T/pipe" "$vouchers/$(cdhash "$T/bin/stranger").json"
expect "a voucher that is a link to a pipe" "$(ask stranger)" "refused no voucher*"
rm "$vouchers/$(cdhash "$T/bin/stranger").json"
before=$(cdhash "$T/bin/a"); cp "$T/bin/a" "$T/bin/wrongid"; codesign --force --sign - --identifier other.app --entitlements "$T/ent.plist" "$T/bin/wrongid" 2>/dev/null
ca vouch "$T/ca" "$(full "$T/bin/wrongid")" "$vouchers/$(cdhash "$T/bin/wrongid").json"
expect "a vouched program that is not Orca" "$(ask wrongid)" "refused caller is not the build it claims to be"
expect "build a is unchanged" "$(cdhash "$T/bin/a")" "$before"

echo "== a process that sends and then becomes an approved build"
clang -fblocks "$here/attack-exec.c" -o "$T/attack"
helper_pid=$(pgrep -f "^$T/installed"); kill -STOP "$helper_pid"
"$T/attack" $label "$T/bin/a" -e 'setTimeout(() => {}, 6000)' & attacker=$!
sleep 3; echo "the attacker is now: $(ps -o command= -p $attacker | cut -c1-120)"
kill -CONT "$helper_pid"; sleep 2; kill $attacker
log show --last 1m --style compact --predicate 'subsystem == "com.michalchmura.orca-nq"' 2>/dev/null | tail -4 | tee "$T/log"
expect "what the helper said about it" "$(grep -oE 'refused: .*|gave the key.*' "$T/log" | tail -1)" "refused: caller*"
expect "the real build still gets it" "$(ask a)" "ok key=the-key"

echo "== the helper itself"
expect "an unpinned helper is not believed" "$(ask a no 'cdhash H"0000000000000000000000000000000000000000"')" "unreachable*"
printf '%s\n' '#include <stdio.h>' '__attribute__((constructor)) static void in(void) { fputs("INJECTED", stderr); }' >"$T/inject.c"
clang -dynamiclib "$T/inject.c" -o "$T/inject.dylib"
echo "FACT $(csrutil status)"
DYLD_INSERT_LIBRARIES="$T/inject.dylib" limit 5 "$T/bin/a" -e 0 >"$T/plain" 2>&1
expect "control: the library works in a program that is not hardened" "$(grep -c INJECTED "$T/plain")" 1
DYLD_INSERT_LIBRARIES="$T/inject.dylib" limit 5 "$T/helper" >"$T/dyld" 2>&1
# macOS keeps libraries out of hardened programs only with System Integrity Protection on, as Macs come.
# GitHub's runners have it off, so there this can only be reported.
case "$(csrutil status)" in
  *enabled*) expect "it does not get into the helper" "$(grep -c INJECTED "$T/dyld")" 0 ;;
  *) echo "NOT TESTED without System Integrity Protection; an injected library got in: $(grep -c INJECTED "$T/dyld")" ;;
esac
expect "hardened runtime" "$(codesign -dvv "$T/helper" 2>&1 | grep -oE 'flags=[^ ]+')" "flags=*runtime*"
sed 's/gave the key/handed the key/' "$here/../main.swift" >"$T/main.swift"; mkdir "$T/v2"; cp "$here/../build.sh" "$here/../Voucher.swift" "$T/v2/"; cp "$T/main.swift" "$T/v2/"
bash "$T/v2/build.sh" "$T/helper2" "$T/ca/Policy.swift"; install_helper "$T/helper2"
expect "a changed helper is not believed by Orca" "$(ask a)" "unreachable*"
expect "and has no approval from macOS" "$(ask a no 'identifier "com.michalchmura.orca-nq.key-helper"')" needs-approval
expect "the item still holds the same key" "$(security find-generic-password -s 'orca Safe Storage' -a 'orca Key' "$KC" | grep -c '"acct"<blob>="orca Key"')" 1
launchctl bootout "gui/$(id -u)/$label"
if [ "$failures" != 0 ]; then echo "$failures failed"; exit 1; fi
echo "all passed"
