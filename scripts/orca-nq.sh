#!/bin/bash
# Installs the nq build of Orca on a Mac, keeps it on the newest nq release, and goes back to the
# official app. Runs on the bash 3.2 that macOS ships. No sudo.
#
#   curl -fsSL https://raw.githubusercontent.com/michalchmura/orca/nq/automation/scripts/orca-nq.sh | bash -s install
#
# The whole script is one function call on the last line, so a cut-off download runs nothing.
set -euo pipefail

REPO=michalchmura/orca
UPSTREAM=stablyai/orca
SCRIPT_URL="https://raw.githubusercontent.com/$REPO/nq/automation/scripts/orca-nq.sh"
BUNDLE_ID=com.stablyai.orca
UPSTREAM_TEAM=6CX3WHS9HZ
APP="${ORCA_NQ_APP:-/Applications/Orca.app}"
NQ_HOME="$HOME/.orca-nq"
DATA="$HOME/Library/Application Support/orca"
LABEL=com.michalchmura.orca-nq
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/orca-nq.log"
CHECK_SECONDS="${ORCA_NQ_CHECK_SECONDS:-300}"
# Read by Orca's own notice (patches/mac/0003): the build that waits for a quit, and the plugin
# updates that wait for approval. Orca writes RELAUNCH and the answers.
READY="$NQ_HOME/ready.json"
RELAUNCH="$NQ_HOME/relaunch"
DECISIONS="$NQ_HOME/plugin-decisions.json"
ANSWERS="$NQ_HOME/plugin-answers"
# The program that reads Orca's keychain item, so an update is not a new program to macOS.
KEY_HELPER=com.michalchmura.orca-nq.key-helper
KEY_HELPER_DIR="$NQ_HOME/key-helper"
KEY_HELPER_PLIST="$HOME/Library/LaunchAgents/$KEY_HELPER.plist"
LOGIN_KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"
WORK=""
PLUGINS_PID=""

usage() {
  cat <<'USAGE'
Usage: orca-nq <command>
  install [tag]   install the newest nq build (or one tag, which also turns automatic updates off)
  update          update now if a newer nq build exists
  status          show the installed and newest versions and whether automatic updates are on
  auto on|off     turn the background updater on or off
  official        go back to the newest official Orca and stop all nq updates
USAGE
}

say() { printf '%s\n' "$*"; }
die() { printf 'orca-nq: %s\n' "$*" >&2; exit 1; }
cleanup() {
  plugins_stop
  if [ -n "$WORK" ]; then rm -rf "$WORK"; fi
  # Only the run that waits for a quit writes it, with its own pid.
  if grep -qs "\"pid\":$$}" "$READY"; then rm -f "$READY"; fi
}

notify() {
  say "$1"
  /usr/bin/osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "Orca nq"' -e 'end run' "$1" >/dev/null 2>&1 || true
}

arch() {
  # uname reports x86_64 under Rosetta.
  if [ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then echo arm64; else echo x64; fi
}

bundle_version() { /usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$1/Contents/Info.plist" 2>/dev/null || true; }
installed_version() { bundle_version "$APP"; }
is_nq() { case "$1" in *+nq.*) return 0 ;; *) return 1 ;; esac; }
fetch() { /usr/bin/curl -fsSL --retry 3 --connect-timeout 20 "$@"; }

# One run at a time for everything that can replace the app. macOS has no flock command, but a flock
# that perl takes on this shell's own file descriptor lasts until the shell ends, however it ends.
lock() {
  exec 9>>"$NQ_HOME/lock"
  /usr/bin/perl -MFcntl=:flock -e '
    open(my $lock, ">>&=9") or exit 1;
    flock($lock, LOCK_EX | LOCK_NB) or exit 1;
    truncate($lock, 0);
    syswrite($lock, "@ARGV") or exit 1' "$$" "$1"
}

descendants() {
  local child
  for child in $(/usr/bin/pgrep -P "$1" 2>/dev/null || true); do
    printf '%s\n' "$child"
    descendants "$child"
  done
}

# A command given by a person goes before a background run that downloads or waits for Orca to quit.
take_over() {
  local holder pid child tries=0
  until lock "$1"; do
    holder=$(cat "$NQ_HOME/lock")
    pid=${holder%% *}
    if [ -n "$holder" ] && [ "${holder#* }" != background ]; then
      die "another orca-nq command is running (process $pid); finish it or stop it with Ctrl-C first"
    fi
    if [ "$tries" = 0 ]; then say "Stopping the background updater; this command does its work..."; fi
    tries=$((tries + 1))
    if [ "$tries" -gt 60 ]; then die "the background updater (process $pid) did not stop; run this again in a minute"; fi
    # bash acts on a signal only after the program it waits for, so that one is stopped too. Both
    # ignore this while they replace the app.
    for child in "$pid" $(descendants "$pid"); do kill "$child" 2>/dev/null || true; done
    sleep 1
  done
}

# Newest nq release that carries the app for this Mac (or for architecture $2), or $1 when none is newer than that. The server release is published first, so the
# newest release can lack it for a while. Plain github.com pages: the API allows 60 calls an hour
# per address without a login.
latest_tag() {
  local best=${1:-} arch=${2:-$(arch)} tag tags
  fetch "https://github.com/$REPO/releases.atom" -o "$WORK/releases.atom" || die "could not read the release list from GitHub"
  tags=$(grep -Eo 'releases/tag/v[0-9]+\.[0-9]+\.[0-9]+-nq\.[0-9]+"' "$WORK/releases.atom" | sed -E 's#.*/##; s/"$//' | sort -u || true)
  for tag in $tags; do
    if [ -n "$best" ] && ! newer "$tag" "$best"; then continue; fi
    if fetch -o /dev/null "https://github.com/$REPO/releases/download/$tag/orca-nq-macos-$arch.zip.sha256" 2>/dev/null; then best=$tag; fi
  done
  printf '%s' "$best"
}

# On an Intel Mac: the newest release after $1, the last one with an Intel app, that is for Apple silicon
# only. Empty while Intel apps are still built, and on every other Mac.
past_intel() {
  local tag
  [ "$(arch)" = x64 ] || return 0
  tag=$(latest_tag "${1:-}" arm64)
  if [ "$tag" != "${1:-}" ]; then printf '%s' "$tag"; fi
}

# v1.4.315-nq.2 -> 1.4.315+nq.2
tag_version() { printf '%s' "$1" | sed -E 's/^v//; s/-nq\./+nq./'; }

# newer A B: A is a later nq build than B. GitHub order is not enough: a tag can be installed by hand.
newer() {
  local a b i
  local IFS=' '
  # shellcheck disable=SC2207 # both are plain digits and spaces
  a=($(printf '%s' "$1" | tr -c '0-9' ' ')) b=($(printf '%s' "$2" | tr -c '0-9' ' '))
  for i in 0 1 2 3; do
    if [ "${a[$i]:-0}" -gt "${b[$i]:-0}" ]; then return 0; fi
    if [ "${a[$i]:-0}" -lt "${b[$i]:-0}" ]; then return 1; fi
  done
  return 1
}

# The app itself, not the CLI or helpers that run the same binary on a script file, and not the
# terminal daemon, which outlives the app on purpose.
app_running() {
  /bin/ps -axww -o command= | awk -v bin="$APP/Contents/MacOS/Orca" '
    index($0, bin) == 1 { rest = substr($0, length(bin) + 1); if (rest == "" || (rest ~ /^ / && rest !~ /\.js( |$)/)) found = 1 }
    END { exit !found }'
}

wait_for_quit() {
  if ! app_running; then return 0; fi
  say "Ready. Quit Orca now (Cmd-Q); this continues by itself. Your terminals keep running."
  while app_running; do sleep 1; done
}

# An update the official app already staged installs when that app quits, over whatever is there.
stop_official_installer() {
  local tries=0
  /bin/launchctl remove "$BUNDLE_ID.ShipIt" >/dev/null 2>&1 || true
  while /usr/bin/pgrep -f "Squirrel.framework.*ShipIt $BUNDLE_ID" >/dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -gt 60 ]; then die "the official updater is still installing; run this again in a minute"; fi
    sleep 1
  done
  rm -f "$HOME/Library/Caches/$BUNDLE_ID.ShipIt/ShipItState.plist"
}

download_nq() {
  local tag=$1 version zip
  version=$(tag_version "$tag")
  zip="orca-nq-macos-$(arch).zip"
  say "Downloading $version ($(arch))..."
  fetch "https://github.com/$REPO/releases/download/$tag/$zip" -o "$WORK/$zip" || die "could not download $zip from $tag"
  fetch "https://github.com/$REPO/releases/download/$tag/$zip.sha256" -o "$WORK/$zip.sha256" || die "could not download the checksum from $tag"
  (cd "$WORK" && /usr/bin/shasum -a 256 -c "$zip.sha256" >/dev/null) || die "checksum mismatch for $zip"
  unpack "$WORK/$zip"
  [ "$(bundle_version "$WORK/app/Orca.app")" = "$version" ] || die "$tag holds a different version"
}

unpack() {
  rm -rf "$WORK/app"
  mkdir "$WORK/app"
  /usr/bin/ditto -x -k "$1" "$WORK/app"
  rm -f "$1"
  /usr/bin/codesign --verify --deep --strict "$WORK/app/Orca.app" || die "the downloaded app's signature is broken"
  [ "$(/usr/bin/plutil -extract CFBundleIdentifier raw -o - "$WORK/app/Orca.app/Contents/Info.plist")" = "$BUNDLE_ID" ] ||
    die "the downloaded app has an unexpected bundle id"
}

key_helper_on() { [ -f "$KEY_HELPER_PLIST" ] && /bin/launchctl print "gui/$(id -u)/$KEY_HELPER" >/dev/null 2>&1; }

# Puts the key helper that the installed app carries in place, with GitHub's voucher for that app. The
# file is the same in every release, so this normally changes nothing but the voucher. The helper
# checks the voucher itself. Without any of it Orca reads the keychain itself and macOS asks.
set_up_key_helper() {
  local carried="$APP/Contents/Resources/orca-nq-key-helper" helper="$KEY_HELPER_DIR/orca-nq-key-helper"
  local version tag cdhash voucher next
  [ -f "$carried" ] || return 0
  version=$(installed_version)
  cdhash=$(/usr/bin/codesign -dvvv "$APP" 2>&1 | sed -n 's/^CDHash=//p')
  [ -n "$cdhash" ] || return 1
  voucher="$KEY_HELPER_DIR/vouchers/$cdhash.json"
  if [ -s "$voucher" ] && /usr/bin/cmp -s "$carried" "$helper" && key_helper_on; then return 0; fi
  mkdir -p "$KEY_HELPER_DIR/vouchers" "$(dirname "$KEY_HELPER_PLIST")" || return 1
  chmod 700 "$KEY_HELPER_DIR"
  if [ ! -s "$voucher" ]; then
    tag="v${version%+nq.*}-nq.${version##*+nq.}"
    next="$WORK/voucher.json"
    fetch "https://github.com/$REPO/releases/download/$tag/orca-nq-macos-$(arch).voucher.json" -o "$next" 2>/dev/null || return 1
    find "$KEY_HELPER_DIR/vouchers" -type f -name '*.json' -delete
    mv "$next" "$voucher" || return 1
  fi
  if /usr/bin/cmp -s "$carried" "$helper" && key_helper_on; then return 0; fi
  remove_key_helper_job
  cp "$carried" "$helper.new" && chmod 755 "$helper.new" && mv "$helper.new" "$helper" || return 1
  # plutil writes the values, so a home folder with & or < in its name still gives a valid job.
  rm -f "$KEY_HELPER_PLIST"
  /usr/bin/plutil -create xml1 "$KEY_HELPER_PLIST" &&
    /usr/bin/plutil -insert Label -string "$KEY_HELPER" "$KEY_HELPER_PLIST" &&
    /usr/bin/plutil -insert ProgramArguments -array "$KEY_HELPER_PLIST" &&
    /usr/bin/plutil -insert ProgramArguments.0 -string "$helper" "$KEY_HELPER_PLIST" &&
    /usr/bin/plutil -insert MachServices -json "{\"$KEY_HELPER\":true}" "$KEY_HELPER_PLIST" &&
    /usr/bin/plutil -insert ProcessType -string Interactive "$KEY_HELPER_PLIST" &&
    /usr/bin/plutil -lint "$KEY_HELPER_PLIST" >/dev/null || return 1
  start_job "$KEY_HELPER_PLIST"
}

remove_key_helper_job() {
  /bin/launchctl bootout "gui/$(id -u)/$KEY_HELPER" >/dev/null 2>&1 || true
  rm -f "$KEY_HELPER_PLIST"
}

# The keychain item and the secrets stay. Its approval of the helper stays too, unless the owner takes
# it out: the helper is public, so another program could start a copy of it (key-helper/DESIGN.md).
remove_key_helper() {
  local hashes
  hashes=$(key_helper_hashes)
  remove_key_helper_job
  rm -rf "$KEY_HELPER_DIR"
  if [ -n "$hashes" ]; then offer_to_revoke_key_helper "$hashes"; fi
}

key_helper_hashes() {
  local arch
  [ -f "$KEY_HELPER_DIR/orca-nq-key-helper" ] || return 0
  for arch in arm64 x86_64; do
    /usr/bin/codesign -dvvv --arch "$arch" "$KEY_HELPER_DIR/orca-nq-key-helper" 2>&1 | sed -n 's/^CDHash=/cdhash:/p'
  done
}

# The item's partition list: who may read it without asking. One line, "cdhash:…, teamid:…".
item_partitions() {
  /usr/bin/security dump-keychain -a "$LOGIN_KEYCHAIN" 2>/dev/null | awk '
    /^keychain: / { inside = 0 }
    /"svce"<blob>="orca Safe Storage"/ { inside = 1 }
    inside && /authorizations \([0-9]+\): partition_id/ { next_one = 1; next }
    inside && next_one && /description: / { sub(/^.*description: /, ""); print; exit }'
}

# Only in Terminal: macOS asks for the login password, and a background run must never wait.
offer_to_revoke_key_helper() {
  local current kept id answer
  [ -t 0 ] && [ -t 1 ] || return 0
  current=$(item_partitions)
  case "$current" in *cdhash:*) ;; *) return 0 ;; esac
  kept=""
  for id in $(printf '%s' "$current" | tr ',' ' '); do
    if grep -qx "$id" <<<"$1"; then continue; fi
    kept="${kept:+$kept,}$id"
  done
  if [ "$kept" = "$(printf '%s' "$current" | tr -d ' ')" ] || [ -z "$kept" ]; then return 0; fi
  say "The keychain item \"orca Safe Storage\" still lets the key helper read it without asking."
  printf 'Take that approval out? macOS asks for your login password. Your secrets stay. [y/N] '
  read -r answer </dev/tty || answer=""
  case "$answer" in y | Y | yes) ;; *) say "Left as it is."; return 0 ;; esac
  if /usr/bin/security set-generic-password-partition-list -S "$kept" -s 'orca Safe Storage' -a 'orca Key' "$LOGIN_KEYCHAIN" >/dev/null; then
    say "Done. Programs allowed to read it without asking: $kept"
  else
    say "macOS did not change it. Nothing else was changed."
  fi
}

# An older nq build does not carry the helper, and then does not use one that is still there.
key_helper_ready() { [ -f "$APP/Contents/Resources/orca-nq-key-helper" ] && set_up_key_helper && key_helper_on; }

keychain_note() {
  if key_helper_ready; then
    say "If macOS asks whether \"orca-nq-key-helper\" may use \"orca Safe Storage\", choose Always Allow. It asks once, not after each update."
  else
    say "macOS asks for your login password for \"orca Safe Storage\" when Orca starts. Choose Always Allow; Orca's window stays blank until you answer."
  fi
}

# Call only while the app is closed. The old app is deleted only after the new one is in place.
# swap_in <version> fails with 3 when a newer app is there by now; without a version it replaces any.
swap_in() {
  local there
  stop_official_installer
  rm -rf "$WORK/old"
  # A stop between the two moves would leave no app.
  trap '' INT TERM HUP
  there=$(installed_version)
  if [ -n "${1:-}" ] && newer "$there" "$1"; then
    say "Orca $there is there now, so $1 was not installed."
    return 3
  fi
  if [ -e "$APP" ] && ! mv "$APP" "$WORK/old"; then
    die "macOS did not let this replace $APP. Allow it under System Settings > Privacy & Security > App Management (Terminal, or bash for the background updater), then run ~/.orca-nq/orca-nq update"
  fi
  if ! mv "$WORK/app/Orca.app" "$APP"; then
    if [ -e "$WORK/old" ]; then mv "$WORK/old" "$APP"; fi
    die "could not move the new app to $APP; the old one is back"
  fi
  trap 'exit 1' INT TERM HUP
}

# APFS clones: instant, and no extra space until files change.
back_up_data() {
  local dir
  dir="$NQ_HOME/data-backup-$(date +%Y%m%d-%H%M%S)"
  if [ ! -d "$DATA" ]; then return 0; fi
  mkdir -p "$dir"
  chmod 700 "$dir"
  # cp reports live sockets as errors; they hold no data.
  cp -cRp "$DATA" "$dir/" 2>"$dir/cp.log" || grep -v 'socket' "$dir/cp.log" >&2 || true
  if [ -d "$HOME/.orca" ]; then cp -cRp "$HOME/.orca" "$dir/dot-orca" 2>>"$dir/cp.log" || true; fi
  [ -d "$dir/orca" ] || die "could not back up $DATA"
  say "Settings backed up to $dir"
}

# The app's own Node runs the helper; ps does not count a run on a .js file as the app.
app_node() { ELECTRON_RUN_AS_NODE=1 "$APP/Contents/MacOS/Orca" "$@"; }
orca_cli() { "$APP/Contents/Resources/bin/orca" "$@"; }

# Reads `orca plugin update --all --json` of each host and writes the updates that wait for approval.
plugin_helper() {
  cat >"$WORK/plugins.js" <<'JS'
const fs = require('fs')
const crypto = require('crypto')
const [mode, ...args] = process.argv.slice(2)
const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
if (mode === 'environments') {
  for (const env of read(args[0])?.result?.environments ?? []) {
    if (typeof env.id === 'string' && /^[\w.:-]+$/.test(env.id)) console.log(`${env.id}\t${String(env.name ?? env.id).replace(/\s+/g, ' ')}`)
  }
} else if (mode === 'decisions') {
  const [out, ...hosts] = args
  const decisions = []
  for (const host of hosts) {
    const [env, label, file] = host.split('\t')
    const reply = read(file)
    const result = reply?.ok ? reply.result : reply?.error?.data
    for (const update of result?.updates ?? []) {
      if (update.status === 'updated') console.log(`${label}: updated ${update.pluginKey} to ${update.version}`)
    }
    for (const failed of result?.failed ?? []) console.log(`${label}: ${failed.pluginKey} did not update: ${failed.message}`)
    for (const request of result?.approvals ?? []) {
      const growth = request.update?.growth
      const describe = (kind) => request.grants?.capabilities?.find((c) => c.kind === kind)?.description ?? kind
      const adds = [
        ...(request.update?.repositoryMoved ? [`it now comes from ${request.update.repositoryMoved.to}`] : []),
        ...(growth?.execution ? [request.grants?.executionDescription ?? growth.execution] : []),
        ...(growth?.capabilities ?? []).map(describe),
        ...(growth?.contributions ?? []).map((point) => `new ${point}`)
      ]
      const id = crypto.createHash('sha256').update(`${env}\n${request.pluginKey}\n${request.approvalFingerprint}`).digest('hex').slice(0, 16)
      decisions.push({ id, pluginKey: request.pluginKey, name: request.name, version: request.version, host: label, environment: env, fingerprint: request.approvalFingerprint, adds })
      console.log(`${label}: ${request.pluginKey} ${request.version} waits for approval`)
    }
  }
  fs.writeFileSync(`${out}.new`, JSON.stringify(decisions, null, 1))
  fs.renameSync(`${out}.new`, out)
} else if (mode === 'approved') {
  const [decisionsFile, answers] = args
  for (const decision of read(decisionsFile) ?? []) {
    if (fs.existsSync(`${answers}/${decision.id}`)) console.log([decision.environment, decision.pluginKey, decision.fingerprint].join('\t'))
  }
}
JS
}

# Updates plugins on this Mac and its paired servers, when they ask for nothing new. Orca must be
# open: the CLI talks to it. A server updates its own plugins too, also while this Mac is off.
plugin_updates() {
  local env label hosts=() n=0
  app_running && [ -x "$APP/Contents/Resources/bin/orca" ] || return 0
  plugin_helper
  hosts+=("local	This Mac	$WORK/plugins-0.json")
  orca_cli plugin update --all --json >"$WORK/plugins-0.json" 2>/dev/null || true
  orca_cli environment list --json >"$WORK/environments.json" 2>/dev/null || true
  while IFS='	' read -r env label; do
    n=$((n + 1))
    orca_cli plugin update --all --json --environment "$env" >"$WORK/plugins-$n.json" 2>/dev/null || true
    hosts+=("$env	$label	$WORK/plugins-$n.json")
  done < <(app_node "$WORK/plugins.js" environments "$WORK/environments.json" 2>/dev/null || true)
  app_node "$WORK/plugins.js" decisions "$DECISIONS" "${hosts[@]}" || true
}

# Approvals given in Orca's notice; each runs once, with the fingerprint shown there.
plugin_answers() {
  local env key fingerprint where seen answer
  [ -d "$ANSWERS" ] && [ -f "$DECISIONS" ] && app_running || return 0
  seen=$(ls "$ANSWERS" 2>/dev/null) || return 0
  [ -n "$seen" ] || return 0
  plugin_helper
  while IFS='	' read -r env key fingerprint; do
    where=()
    if [ "$env" != local ]; then where=(--environment "$env"); fi
    if orca_cli plugin update "$key" --approve "$fingerprint" ${where[@]+"${where[@]}"} >/dev/null 2>&1; then
      say "$(date '+%Y-%m-%d %H:%M:%S') approved and updated $key on $env"
    else
      notify "Orca could not update $key. Run: orca plugin update $key --approve $fingerprint${where[*]:+ ${where[*]}}"
    fi
  done < <(app_node "$WORK/plugins.js" approved "$DECISIONS" "$ANSWERS" 2>/dev/null || true)
  # Also answers to decisions that are gone by now, but none that came meanwhile.
  for answer in $seen; do rm -f "${ANSWERS:?}/$answer"; done
  PLUGINS_ANSWERED=yes
}

# Orca, or a paired server, may take ten minutes to answer, and an Orca that waits for a keychain prompt
# answers nothing. So plugin work runs beside the app's update, which never waits for it. One at a time.
plugins_running() {
  # Asked of bash, since macOS gives the number of an ended process to another one.
  case " $(jobs -rp | tr '\n' ' ')" in *" ${PLUGINS_PID:-none} "*) return 0 ;; esac
  return 1
}
plugins_start() {
  if plugins_running; then return 0; fi
  # Without the lock (9), which would otherwise outlive this run.
  "$@" 9>&- &
  PLUGINS_PID=$!
}
# plugins_wait [seconds] fails when the work is not done by then.
plugins_wait() {
  local waited=0
  while plugins_running; do
    if [ -n "${1:-}" ] && [ "$waited" -ge "$1" ]; then return 1; fi
    sleep 1
    waited=$((waited + 1))
  done
}
# What Orca already started goes on inside Orca. The next run tries an approval that was cut off once more.
plugins_stop() {
  local pid
  if plugins_running; then
    for pid in "$PLUGINS_PID" $(descendants "$PLUGINS_PID"); do kill "$pid" 2>/dev/null || true; done
    wait "$PLUGINS_PID" 2>/dev/null || true
  fi
  PLUGINS_PID=""
}
# plugin_round answers|all: the approvals that wait, then the updates, if asked for or if any was given.
plugin_round() {
  PLUGINS_ANSWERED=no
  plugin_answers
  if [ "$1" = all ] || [ "$PLUGINS_ANSWERED" = yes ]; then plugin_updates; fi
}

refresh_script() {
  local next="$WORK/orca-nq"
  mkdir -p "$NQ_HOME"
  if fetch "$SCRIPT_URL" -o "$next" && /bin/bash -n "$next" && grep -q '^main "\$@"$' "$next"; then
    chmod 755 "$next"
    mv "$next" "$NQ_HOME/orca-nq"
  elif [ ! -x "$NQ_HOME/orca-nq" ]; then
    die "could not save the updater to $NQ_HOME"
  fi
}

agent_on() { [ -f "$PLIST" ] && /bin/launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; }

auto_off() {
  # From inside the agent, bootout would kill this run; only people turn it off.
  /bin/launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
  rm -f "$PLIST"
}

auto_on() {
  auto_off
  mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
  cat >"$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$NQ_HOME/orca-nq</string><string>background</string></array>
  <key>StartInterval</key><integer>$CHECK_SECONDS</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
PLIST
  /usr/bin/plutil -lint "$PLIST" >/dev/null
  start_job "$PLIST" || die "could not start the background updater; updates still work with: ~/.orca-nq/orca-nq update"
}

# bootout returns before launchd has let go of the old job.
start_job() {
  local try
  for try in 1 2 3 4 5; do
    if /bin/launchctl bootstrap "gui/$(id -u)" "$1" 2>/dev/null; then return 0; fi
    sleep "$try"
  done
  return 1
}

open_app() {
  if [ -n "${ORCA_NQ_NO_OPEN:-}" ]; then return 0; fi
  /usr/bin/open "$APP" || say "Open Orca from Applications."
}

cmd_install() {
  local tag=${1:-} pinned=${1:-} before past
  if [ -n "$tag" ]; then
    printf '%s' "$tag" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+-nq\.[0-9]+$' || die "a tag looks like v1.4.315-nq.2"
  else
    tag=$(latest_tag)
    past=$(past_intel "$tag")
    if [ -n "$past" ]; then
      die "this is an Intel Mac, and nq builds are for Apple silicon only now (the newest is $past). Use the official Orca from https://github.com/$UPSTREAM/releases/latest${tag:+, or install the last Intel build, which gets no updates: install $tag}"
    fi
    [ -n "$tag" ] || die "no nq release has a Mac app for $(arch) yet"
  fi
  download_nq "$tag"
  wait_for_quit
  before=$(installed_version)
  if ! is_nq "$before"; then back_up_data; fi
  # A chosen tag may be older, and an official app makes way for the newest nq build.
  if [ -z "$pinned" ] && is_nq "$before"; then swap_in "$(tag_version "$tag")"; else swap_in; fi
  refresh_script
  if [ -n "$pinned" ]; then auto_off; else auto_on; fi
  say "Installed Orca $(installed_version)${before:+ (was $before)}."
  if [ -n "$pinned" ]; then say "Automatic updates are off because you chose a tag. Turn them on with: ~/.orca-nq/orca-nq auto on"; fi
  keychain_note
  open_app
}

cmd_update() {
  local current tag version past
  current=$(installed_version)
  is_nq "$current" || die "$APP is ${current:-missing}, not an nq build. Run: ~/.orca-nq/orca-nq install"
  tag=$(latest_tag)
  version=$(tag_version "$tag")
  if [ -z "$tag" ] || ! newer "$version" "$current"; then
    set_up_key_helper || say "The key helper is not set up, so macOS asks about \"orca Safe Storage\" after updates."
    past=$(past_intel "$tag")
    if [ -n "$past" ]; then
      say "Orca $current is the last nq build for Intel Macs. Newer ones ($past) are for Apple silicon only. For newer versions, go back to the official Orca: ~/.orca-nq/orca-nq official"
    else
      say "Orca $current is the newest nq build."
    fi
    return 0
  fi
  download_nq "$tag"
  wait_for_quit
  swap_in "$version"
  refresh_script
  say "Updated Orca $current to $version."
  keychain_note
  open_app
}

# The LaunchAgent's run, every few minutes: plugins, and beside them the app. A new app is downloaded in
# the background and replaces the app only while it is closed; Orca offers to restart for it.
cmd_background() {
  local current tag version next checked past round result=0
  plugins_start plugin_round all
  current=$(installed_version)
  # The owner went back to the official app, or removed it: leave it alone.
  is_nq "$current" || { plugins_wait; return 0; }
  # An update done by an older copy of this script did not do it.
  set_up_key_helper || true
  while :; do
    if ! tag=$(latest_tag); then
      if plugins_wait "$CHECK_SECONDS"; then return 1; fi
      touch "$WORK"
      continue
    fi
    version=$(tag_version "$tag")
    if [ -n "$tag" ] && newer "$version" "$current"; then break; fi
    past=$(past_intel "$tag")
    if [ -n "$past" ] && [ ! -e "$NQ_HOME/notified-intel" ]; then
      notify "nq builds of Orca are for Apple silicon only now, so this Intel Mac gets no more of them. For newer versions run ~/.orca-nq/orca-nq official in Terminal."
      : >"$NQ_HOME/notified-intel"
    fi
    # Slow plugins must not hide a release either.
    if plugins_wait "$CHECK_SECONDS"; then return 0; fi
    touch "$WORK"
  done
  say "$(date '+%Y-%m-%d %H:%M:%S') $current -> $version"
  download_nq "$tag"
  checked=$(date +%s)
  while app_running; do
    printf '{"version":"%s","pid":%s}\n' "$version" "$$" >"$READY.new" && mv "$READY.new" "$READY"
    if [ "$(cat "$NQ_HOME/notified" 2>/dev/null || true)" != "$version" ]; then
      notify "Orca $version is ready. Restart Orca to install it, or choose when in Orca."
      printf '%s' "$version" >"$NQ_HOME/notified"
    fi
    sleep 5
    round=answers
    if [ "$(($(date +%s) - checked))" -ge "$CHECK_SECONDS" ]; then round=all; fi
    plugins_start plugin_round "$round"
    if [ "$round" = answers ]; then continue; fi
    # One request, unless there is a newer release. This can go on for days: the touch keeps other
    # runs from clearing the download away as a leftover.
    checked=$(date +%s)
    touch "$WORK"
    next=$(latest_tag "$tag") || continue
    if [ "$next" = "$tag" ]; then continue; fi
    download_nq "$next"
    tag=$next
    version=$(tag_version "$tag")
  done
  plugins_stop
  rm -f "$READY"
  # The app may have been replaced by hand meanwhile.
  if [ "$(installed_version)" != "$current" ]; then return 0; fi
  (swap_in "$version") || result=$?
  if [ "$result" = 3 ]; then
    if [ -f "$RELAUNCH" ]; then rm -f "$RELAUNCH"; open_app; fi
    return 0
  fi
  if [ "$result" != 0 ]; then
    rm -f "$RELAUNCH"
    notify "Orca $version could not be installed. Run ~/.orca-nq/orca-nq update in Terminal."
    return 1
  fi
  refresh_script
  # Before Orca opens again, so that start already reads the key through the helper.
  helper=no
  if key_helper_ready; then helper=yes; fi
  # Orca quit for this, from its notice.
  if [ -f "$RELAUNCH" ]; then
    rm -f "$RELAUNCH"
    open_app
    return 0
  fi
  if [ "$helper" = yes ]; then
    notify "Orca updated to $version."
  else
    notify "Orca updated to $version. When you open it, choose Always Allow in the keychain prompt."
  fi
}

cmd_official() {
  local version zip
  # .../releases/latest redirects to .../releases/tag/v1.4.315
  version=$(fetch -o /dev/null -w '%{url_effective}' "https://github.com/$UPSTREAM/releases/latest") || die "could not read the official release"
  version=${version##*/v}
  printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "unexpected official version: $version"
  zip="Orca-$version-arm64-mac.zip"
  if [ "$(arch)" = x64 ]; then zip="Orca-$version-mac.zip"; fi
  say "Downloading the official Orca $version..."
  fetch "https://github.com/$UPSTREAM/releases/download/v$version/$zip" -o "$WORK/$zip" || die "could not download $zip"
  unpack "$WORK/$zip"
  /usr/bin/codesign --verify --strict -R="anchor apple generic and certificate leaf[subject.OU] = \"$UPSTREAM_TEAM\"" "$WORK/app/Orca.app" ||
    die "the download is not signed by Orca's developer"
  wait_for_quit
  auto_off
  swap_in
  remove_key_helper
  say "Installed the official Orca $(installed_version). It updates itself again. Your settings were not touched."
  open_app
}

cmd_status() {
  local current tag past
  current=$(installed_version)
  tag=$(latest_tag)
  say "Installed:         ${current:-nothing at $APP}"
  say "Newest nq build:   $([ -n "$tag" ] && tag_version "$tag" || echo none)"
  past=$(past_intel "$tag")
  if [ -n "$past" ]; then say "Intel Mac:         no more nq builds; $(tag_version "$past") is for Apple silicon only"; fi
  say "Automatic updates: $(agent_on && echo on || echo off)"
  say "Key helper:        $(key_helper_on && echo on || echo "off (macOS asks for the keychain after each update)")"
}

main() {
  local command=${1:-}
  if [ "$#" -gt 0 ]; then shift; fi
  case "$command" in
    install | update | status | auto | official | background) ;;
    *) usage; [ -z "$command" ] || [ "$command" = help ] || exit 2; return 0 ;;
  esac
  [ "$(uname -s)" = Darwin ] || die "this runs on a Mac"
  [ "$(id -u)" -ne 0 ] || die "run this as yourself, without sudo"
  mkdir -p "$NQ_HOME"
  # A run the Mac was shut down under leaves its download behind.
  find "$NQ_HOME" -maxdepth 1 -name 'work.*' -mtime +1 -exec rm -rf {} + 2>/dev/null || true
  # On the same disk as the app, so the swap is a rename.
  WORK=$(mktemp -d "$NQ_HOME/work.XXXXXX")
  trap cleanup EXIT
  trap 'exit 1' INT TERM HUP
  case "$command" in
    install | update | official) take_over "$command" ;;
    # Another run is at work already.
    background) lock background || return 0 ;;
  esac
  case "$command" in
    install) cmd_install "$@" ;;
    update) cmd_update ;;
    background) cmd_background ;;
    official) cmd_official ;;
    status) cmd_status ;;
    auto)
      case "${1:-}" in
        on) if [ ! -x "$NQ_HOME/orca-nq" ]; then refresh_script; fi; auto_on; say "Automatic updates are on." ;;
        off) auto_off; say "Automatic updates are off." ;;
        *) die "use: auto on, or auto off" ;;
      esac
      ;;
  esac
}

main "$@"
