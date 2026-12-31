#!/bin/bash
# CI only, on a throwaway macOS runner: runs the owner's install, update and go-back commands from
# the published release and prints the signing facts README.md#signing relies on. The background
# updater is this checkout's, so a pull request that changes it is tested before Macs take it.
#   nq-mac-lifecycle.sh <expected version, e.g. 1.4.315+nq.2>
set -euo pipefail
[ "${CI:-}" = true ] || { echo "CI only: this replaces /Applications/Orca.app" >&2; exit 2; }

version=$1
here=$(cd "$(dirname "$0")" && pwd)
app=/Applications/Orca.app
data="$HOME/Library/Application Support/orca"
export ORCA_NQ_NO_OPEN=1
orca_nq() { "$HOME/.orca-nq/orca-nq" "$@"; }
installed() { plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist"; }
requirement() { codesign -d -r- "$1" 2>/dev/null | sed -n 's/^# *//; s/^designated => //p'; }
pass() { echo "PASS $*"; }
# Which code may read the app's encryption key: a team id for Developer ID, one exact build for ad hoc.
keychain_owner() {
  security dump-keychain -a 2>/dev/null | awk '
    /^keychain:/ { if (item ~ /[Oo]rca Safe Storage/) print item; item = "" }
    { item = item $0 "\n" }
    END { if (item ~ /[Oo]rca Safe Storage/) print item }' |
    grep -E '"svce"|authorizations|description|requirement|: /' | sed -E 's/^ +//' | tr '\n' ';' | cut -c1-1800
}
# What a failed check leaves running holds this script's output open, and the job then runs into its
# time limit instead of failing.
running='' updater=''
finish() {
  local pid pids="$updater $running"
  if [ -n "$updater" ]; then pids="$pids $(pgrep -P "$updater" | tr '\n' ' ')"; fi
  for pid in $pids; do kill "$pid" 2>/dev/null || true; done
  sleep 3
  for pid in $pids; do kill -9 "$pid" 2>/dev/null || true; done
}
trap finish EXIT
within() { /usr/bin/perl -e 'alarm shift; exec @ARGV' "$@"; } # <seconds> <program>...
expect() { [ "$2" = "$3" ] || { echo "FAIL $1: got '$2', expected '$3'" >&2; exit 1; }; pass "$1: $2"; }

echo "macOS $(sw_vers -productVersion)"
bash "$here/orca-nq.sh" official
official=$(installed)
official_requirement=$(requirement "$app")
pass "official app installed and its Developer ID checked: $official"
echo "FACT official requirement: $official_requirement"

mkdir -p "$data"
echo keep >"$data/nq-lifecycle-marker"

# Exactly the README's command.
curl -fsSL https://raw.githubusercontent.com/michalchmura/orca/nq/automation/scripts/orca-nq.sh | bash -s install
expect "installed over the official app" "$(installed)" "$version"
expect "existing settings folder kept" "$(cat "$data/nq-lifecycle-marker")" keep
expect "settings backed up" "$(cat "$HOME"/.orca-nq/data-backup-*/orca/nq-lifecycle-marker)" keep
launchctl print "gui/$(id -u)/com.michalchmura.orca-nq" >/dev/null
pass "background updater is loaded"
if xattr -p com.apple.quarantine "$app" >/dev/null 2>&1; then echo "FAIL quarantined" >&2; exit 1; fi
pass "no quarantine flag, so Gatekeeper does not check the first launch"
nq_requirement=$(requirement "$app")
echo "FACT nq requirement: $nq_requirement"
if codesign --verify -R="$official_requirement" "$app" 2>/dev/null; then
  echo "FAIL the ad-hoc app satisfies the official requirement" >&2
  exit 1
fi
pass "the nq app does not match the official app's requirement (keychain and privacy grants do not carry over)"
echo "FACT Gatekeeper's verdict on the app: $(spctl --assess --type execute -vv "$app" 2>&1 | tr '\n' ' ')"
node "$here/nq-mac-smoke.mjs" --app "$app" --version "$version"
[ "$(find "$data" -maxdepth 1 | wc -l)" -gt 5 ] || { echo "FAIL the app did not use $data" >&2; exit 1; }
pass "the app keeps its data in $data"
echo "FACT keychain item after an nq build created it: $(keychain_owner)"
orca_nq update
orca_nq status

# An older nq build: this one, relabelled and signed again, so it is also a different build to macOS.
orca_nq auto off
older="${version%+nq.*}+nq.$((${version##*+nq.} - 1))"
plutil -replace CFBundleShortVersionString -string "$older" "$app/Contents/Info.plist"
codesign --force --sign - "$app" 2>/dev/null
older_requirement=$(requirement "$app")
expect "an older nq build is installed" "$(installed)" "$older"
cp "$here/orca-nq.sh" "$HOME/.orca-nq/orca-nq"
"$app/Contents/MacOS/Orca" >/dev/null 2>&1 &
running=$!
sleep 10
# To macOS this is a new program without a voucher, so it waits for a keychain prompt that nobody
# answers here. The updater must not wait for it.
answer=$(within 20 "$app/Contents/Resources/bin/orca" status --json 2>&1 | tr -d '\n' | cut -c1-300) || answer="none in 20 s ($?)"
echo "FACT the answer of an Orca that macOS does not know yet: $answer"
echo "FACT it waits in: $(sample "$running" 1 -mayDie 2>/dev/null | grep -oE '(SecKeychain|SecItem|SecACL|Security::)[A-Za-z:]*' | sort | uniq -c | sort -rn | head -5 | tr -s ' \n' ' ')"
echo "FACT keychain prompt: $(pgrep -lf SecurityAgent | head -3 | tr '\n' ';')"
orca_nq background &
updater=$!
for _ in $(seq 1 60); do
  if [ -e "$HOME/.orca-nq/notified" ]; then break; fi
  sleep 5
done
expect "the background updater has the new build ready" "$(cat "$HOME/.orca-nq/notified" 2>/dev/null)" "$version"
sleep 10
kill -0 "$running"
expect "it does not touch the app while Orca is open" "$(installed)" "$older"
kill "$running"
sleep 5
kill -9 "$running" 2>/dev/null || true
running=''
wait "$updater"
updater=''
expect "it updated the app after Orca closed" "$(installed)" "$version"
if codesign --verify -R="$older_requirement" "$app" 2>/dev/null; then
  echo "FAIL two nq builds share a requirement; README.md#signing is out of date" >&2
  exit 1
fi
pass "the new build does not meet the old one's requirement, which is what Squirrel.Mac checks"

# The update put the published script back.
cp "$here/orca-nq.sh" "$HOME/.orca-nq/orca-nq"
orca_nq official
expect "back on the official app" "$(installed)" "$official"
if [ -e "$HOME/Library/LaunchAgents/com.michalchmura.orca-nq.plist" ]; then echo "FAIL updater left behind" >&2; exit 1; fi
pass "nq updates are off"
expect "settings folder still there" "$(cat "$data/nq-lifecycle-marker")" keep

# What the owner meets: the official app made the keychain item, then an nq build asks for it.
# Facts only. Nobody can answer a macOS prompt on this runner.
set +e
security delete-generic-password -s 'Orca Safe Storage' >/dev/null 2>&1
security delete-generic-password -s 'orca Safe Storage' >/dev/null 2>&1
"$app/Contents/MacOS/Orca" >/dev/null 2>&1 &
sleep 40
kill %1
sleep 5
# An app stopped at a keychain prompt does not answer a normal quit.
kill -9 %1 2>/dev/null
echo "FACT keychain item after the official app created it: $(keychain_owner)"
orca_nq install
"$app/Contents/MacOS/Orca" >/dev/null 2>&1 &
sleep 40
echo "FACT keychain prompt while the nq build starts over it: $(pgrep -lf SecurityAgent | head -3 | tr '\n' ';')"
screencapture -x "${RUNNER_TEMP:-/tmp}/keychain.png"
kill -9 %1 2>/dev/null
true
