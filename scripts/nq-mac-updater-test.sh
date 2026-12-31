#!/bin/bash
# CI only, on a throwaway macOS runner, before a change to orca-nq.sh can reach a Mac. Runs the
# updater's background and update commands against a fake GitHub and a small stand-in for Orca.app,
# in its own HOME. nq-mac-lifecycle.sh covers the real app, once a release is out.
#   nq-mac-updater-test.sh [script to test]
set -euo pipefail
[ "${CI:-}" = true ] || { echo "CI only: this uses launchd and notifications" >&2; exit 2; }

here=$(cd "$(dirname "$0")" && pwd)
script=${1:-$here/orca-nq.sh}
work=$(mktemp -d)
web="$work/web"
installer=''
pids=()
failures=0

# Every process here is one this script started.
finish() {
  for pid in ${pids[@]+"${pids[@]}"} $installer; do kill -CONT "$pid" 2>/dev/null || true; kill -9 "$pid" 2>/dev/null || true; done
  rm -rf "$work"
}
trap finish EXIT

mkdir -p "$web"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=github.com -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
cat >"$work/github.mjs" <<'JS'
import fs from 'node:fs'
import https from 'node:https'
const [work, script] = process.argv.slice(2)
const options = { key: fs.readFileSync(`${work}/key.pem`), cert: fs.readFileSync(`${work}/cert.pem`) }
const server = https.createServer(options, (request, response) => {
  fs.appendFileSync(`${work}/requests`, `${request.url}\n`)
  const file = request.url.endsWith('/orca-nq.sh') ? script : `${work}/web/${request.url.split('/').slice(-2).join('/')}`
  fs.readFile(file, (error, body) => (error ? response.writeHead(404).end() : response.end(body)))
})
server.listen(0, '127.0.0.1', () => fs.writeFileSync(`${work}/port`, String(server.address().port)))
JS
node "$work/github.mjs" "$work" "$script" &
pids+=("$!")
while [ ! -s "$work/port" ]; do sleep 0.1; done

# ps must show the app's own path, so it is a real program and not a script.
echo 'int pause(void); int main(void) { for (;;) pause(); }' >"$work/app.c"
clang -o "$work/app" "$work/app.c"

make_app() { # <folder> <version>
  mkdir -p "$1/Orca.app/Contents/MacOS"
  cp "$work/app" "$1/Orca.app/Contents/MacOS/Orca"
  cat >"$1/Orca.app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.stablyai.orca</string>
  <key>CFBundleExecutable</key><string>Orca</string>
  <key>CFBundleShortVersionString</key><string>$2</string>
</dict></plist>
PLIST
  codesign --force --sign - "$1/Orca.app" 2>/dev/null
}

publish() { # <n>: release v1.4.315-nq.<n>
  local tag="v1.4.315-nq.$1" arch zip
  make_app "$work/build-$1" "1.4.315+nq.$1"
  mkdir -p "$web/$tag"
  for arch in arm64 x64; do
    zip="orca-nq-macos-$arch.zip"
    ditto -c -k --keepParent "$work/build-$1/Orca.app" "$web/$tag/$zip"
    (cd "$web/$tag" && shasum -a 256 "$zip" >"$zip.sha256")
  done
  rm -r "$work/build-$1"
  mkdir -p "$web/orca"
  echo "<link href=\"https://github.com/michalchmura/orca/releases/tag/$tag\"/>" >>"$web/orca/releases.atom"
}

# A Mac with nq.1 installed and open, and nq.2 published.
new_mac() {
  rm -rf "$web"
  home="$work/home-$1"
  apps="$work/apps-$1"
  mkdir -p "$home" "$apps"
  printf 'connect-to = "::127.0.0.1:%s"\ninsecure\n' "$(cat "$work/port")" >"$home/.curlrc"
  make_app "$apps" 1.4.315+nq.1
  publish 2
  "$apps/Orca.app/Contents/MacOS/Orca" &
  app=$!
  pids+=("$app")
  : >"$work/requests"
}

orca_nq() { # <log> <command>...: the script itself, so $! is its process
  local log=$1
  shift
  exec env HOME="$home" ORCA_NQ_APP="$apps/Orca.app" ORCA_NQ_NO_OPEN=1 ORCA_NQ_CHECK_SECONDS=5 \
    /bin/bash "$script" "$@" >"$work/$log" 2>&1
}
installed() { plutil -extract CFBundleShortVersionString raw -o - "$apps/Orca.app/Contents/Info.plist"; }
alive() { kill -0 "$1" 2>/dev/null; }
quit_app() { kill "$app"; wait "$app" 2>/dev/null || true; }
within() { # <seconds> <command>...
  local end=$(($(date +%s) + $1))
  shift
  until "$@"; do
    if [ "$(date +%s)" -ge "$end" ]; then return 1; fi
    sleep 0.2
  done
}
no_sleep() { ! pgrep -xf 'sleep 601' >/dev/null; }
gone() { ! alive "$1"; }
ready() { [ "$(cat "$home/.orca-nq/notified" 2>/dev/null)" = "1.4.315+nq.$1" ]; }
expect() { # <what> <got> <expected>
  if [ "$2" = "$3" ]; then echo "PASS $1: $2"; else echo "FAIL $1: got '$2', expected '$3'"; failures=$((failures + 1)); fi
}
check() { # <what> <command>...
  local what=$1
  shift
  if "$@"; then expect "$what" yes yes; else expect "$what" no yes; fi
}
# While the official app's installer runs, an updater that has seen Orca quit waits at its last step.
start_installer() {
  (exec -a "/tmp/Squirrel.framework/ShipIt com.stablyai.orca.ShipIt" sleep 600) &
  installer=$!
}
end_installer() { kill "$installer"; wait "$installer" 2>/dev/null || true; installer=''; }

echo "macOS $(sw_vers -productVersion), $(/bin/bash --version | head -1)"

echo "== two runs wait for the same quit"
new_mac two
(orca_nq background.log background) &
background=$!
pids+=("$background")
check "the background run has nq.2 ready" within 60 ready 2
publish 3
(orca_nq update.log update) &
update=$!
pids+=("$update")
check "the update command waits with nq.3" within 60 grep -q 'Quit Orca now' "$work/update.log"
(orca_nq second.log update) &
second=$!
pids+=("$second")
check "a second command does not wait too" within 20 gone "$second"
kill "$second" 2>/dev/null || true
start_installer
quit_app
# Both have seen the quit: they look every 5 seconds at most.
sleep 8
# The slowest order of the two: the background run does its last step after the command is done.
kill -STOP "$background" 2>/dev/null || true
end_installer
check "the update command finishes" within 60 gone "$update"
expect "it installed the newest release" "$(installed)" 1.4.315+nq.3
kill -CONT "$background" 2>/dev/null || true
check "the background run ends" within 60 gone "$background"
expect "the older download did not replace it" "$(installed)" 1.4.315+nq.3

echo "== the app is replaced by hand while a run is at its last step"
new_mac hand
(orca_nq background.log background) &
background=$!
pids+=("$background")
check "the background run has nq.2 ready" within 60 ready 2
start_installer
quit_app
sleep 8
rm -r "$apps/Orca.app"
make_app "$apps" 1.4.315+nq.4
end_installer
check "the background run ends" within 60 gone "$background"
expect "the older download did not replace it" "$(installed)" 1.4.315+nq.4

echo "== a newer release appears during the wait"
new_mac newer
(orca_nq background.log background) &
background=$!
pids+=("$background")
check "the background run has nq.2 ready" within 60 ready 2
: >"$work/requests"
# Two checks that find nothing.
looked_twice() { [ "$(grep -c 'releases.atom' "$work/requests")" -ge 2 ]; }
check "it looks again while it waits" within 40 looked_twice
expect "requests that were not for the release list" "$(grep -vc 'releases.atom' "$work/requests" || true)" 0
publish 3
check "it has nq.3 ready" within 40 ready 3
expect "the app was not touched" "$(installed)" 1.4.315+nq.1
quit_app
check "the background run ends" within 60 gone "$background"
expect "the newest release is installed" "$(installed)" 1.4.315+nq.3
for n in 2 3; do expect "notifications about nq.$n" "$(grep -c "nq.$n is ready" "$work/background.log" || true)" 1; done

echo "== Orca restarts for the build from its own notice"
new_mac notice
(orca_nq background.log background) &
background=$!
pids+=("$background")
check "the background run has nq.2 ready" within 60 ready 2
offered() { grep -qs '"version":"1.4.315+nq.2","pid":'"$background"'}' "$home/.orca-nq/ready.json"; }
check "Orca can read which build is ready, from which run" within 20 offered
# What Orca's Restart now and Restart when safe do: say why, then quit.
echo 1.4.315+nq.2 >"$home/.orca-nq/relaunch"
quit_app
check "the background run ends" within 60 gone "$background"
expect "the build is installed" "$(installed)" 1.4.315+nq.2
check "it cleared the restart request" test ! -e "$home/.orca-nq/relaunch"
check "nothing is offered any more" test ! -e "$home/.orca-nq/ready.json"
expect "notifications after the install" "$(grep -c 'Orca updated to' "$work/background.log" || true)" 0

echo "== Orca does not answer its command line, as while it waits for a keychain prompt"
new_mac silent
cli="$apps/Orca.app/Contents/Resources/bin/orca"
mkdir -p "$(dirname "$cli")"
printf '#!/bin/bash\necho asked >>"%s"\nexec sleep 601\n' "$work/asked" >"$cli"
chmod +x "$cli"
(orca_nq background.log background) &
background=$!
pids+=("$background")
check "the background run has nq.2 ready" within 60 ready 2
check "it asked Orca to update the plugins" within 20 test -s "$work/asked"
publish 3
check "it has nq.3 ready" within 40 ready 3
quit_app
check "the background run ends" within 60 gone "$background"
expect "the newest release is installed" "$(installed)" 1.4.315+nq.3
check "it left no command of Orca behind" within 5 no_sleep

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  for log in "$work"/*.log; do echo "-- $(basename "$log")"; cat "$log"; done
  exit 1
fi
echo "all passed"
