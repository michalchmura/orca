#!/usr/bin/env bash
# Keeps a headless Orca server that `nq orca install` set up (Linux, systemd user unit) on the newest
# michalchmura/orca release, with a data backup before and a rollback after. No sudo.
# How to install it, and what it trusts: README.md#servers-follow-new-releases-by-themselves
#
# The whole script is one function call on the last line, so a cut-off download runs nothing.
set -euo pipefail

REPO=michalchmura/orca
UPSTREAM=stablyai/orca
GITHUB="${ORCA_NQ_GITHUB:-https://github.com}" # the tests point this at a fake release server
UNIT=orca-server.service
OFFICIAL_TIMER=orca-update.timer
AUTO=orca-nq-update
BASE="$HOME/.local/share/orca-server"
UNITS="$HOME/.config/systemd/user"
NQ_HOME="$HOME/.orca-nq"
STATE="$NQ_HOME/server"
COMMAND="$NQ_HOME/orca-nq-server"
SELF=$0
WAIT_SECONDS=86400
SPARE_KB=1048576
KEEP_BACKUPS=2
STATE_MEMBERS=(orca-profile-index.json orca-data.json profiles profile-move-intents)
WORK=""
RECORDING=""
OLD=""

usage() {
  cat <<'USAGE'
Usage: orca-nq-server <command>
  install        set up the background update every 5 minutes and turn off the official one; safe to run again
  status         show the installed and newest release, the last result and the next run
  update         update plugins that ask for nothing new, and move to the newest release once no agent
                 is in the middle of a turn (at most 24 hours)
  auto on|off    turn the background update on or off
  check <tag>    download and verify one release, change nothing
  switch <tag>   move to one release now, without waiting for agents
  official       go back to the newest official server and its own timer
USAGE
}

# Output can go to a terminal that has closed; that must not stop a switch halfway.
say() { printf '%s\n' "$*" 2>/dev/null || true; }
note() { printf '%s  %s\n' "$(date '+%F %T %Z')" "$*" >"$STATE/last" || true; }
result() {
  say "$*"
  note "$*"
}
die() {
  printf 'orca-nq-server: %s\n' "$*" >&2 || true
  if [ -n "$RECORDING" ]; then note "FAILED: $*"; fi
  RECORDING=""
  exit 1
}
cleanup() {
  local rc=$?
  if [ -n "$WORK" ]; then rm -rf "$WORK"; fi
  if [ "$rc" -ne 0 ] && [ -n "$RECORDING" ]; then note "FAILED: stopped by an error; see the log"; fi
}
stopped() {
  if [ -n "$RECORDING" ]; then result "stopped before it changed anything"; fi
  exit 0
}

fetch() { curl -fsSL --retry 3 --connect-timeout 20 --max-time 900 "$@"; }

# GitHub's "latest" is the newest release that is neither a draft nor a prerelease. This is the plain
# website: the API allows 60 calls an hour per address without a login.
latest_tag() {
  local repo=$1 pattern=$2 tag
  tag=$(fetch -o /dev/null -w '%{url_effective}' "$GITHUB/$repo/releases/latest") || return 1
  tag=${tag##*/}
  [[ $tag =~ $pattern ]] || return 1
  printf '%s' "$tag"
}
latest_nq() { latest_tag "$REPO" '^v[0-9]+\.[0-9]+\.[0-9]+-nq\.[0-9]+$'; }

# newer A B: A is a later release than B. 1.4.316 < 1.4.316-nq.1 < 1.4.316-nq.10 < 1.4.317
newer() { [ "$1" != "$2" ] && [ "$(printf '%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ]; }

installed() { basename "$(readlink "$BASE/current")"; }

# Reads how `nq orca` set this server up.
facts() {
  local unit
  [ -L "$BASE/current" ] || die "no $BASE/current link: this is not an 'nq orca' server"
  unit=$(systemctl --user cat "$UNIT") || die "this account has no $UNIT"
  grep -q '^KillMode=process' <<<"$unit" || die "KillMode of $UNIT is not process: a restart would kill running agents"
  PORT=$(sed -nE 's/^ExecStart=.*--port[ =]([0-9]+).*/\1/p' <<<"$unit" | tail -n 1)
  [ -n "$PORT" ] || die "no port found in $UNIT"
  DATA=$(sed -nE 's/^Environment="?ORCA_USER_DATA_PATH=([^" ]+)"?.*/\1/p' <<<"$unit" | tail -n 1)
  DATA=${DATA//%h/$HOME}
  DATA=${DATA:-$HOME/.config/orca}
  [ -d "$DATA" ] || die "no data folder $DATA"
  case "$(uname -m)" in
    aarch64 | arm64) ARCH=arm64 ;;
    x86_64) ARCH=x64 ;;
    *) die "no server release for $(uname -m)" ;;
  esac
}

answers() { curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; }
require_running() {
  systemctl --user is-active --quiet "$UNIT" || die "$UNIT is not running, so it was left alone"
  answers || die "the server does not answer on port $PORT, so it was left alone"
}

# The installed release's own CLI, aimed at this server even when run from a terminal inside Orca.
orca() {
  env -u ORCA_ENVIRONMENT -u ORCA_PAIRING_CODE ORCA_USER_DATA_PATH="$DATA" \
    timeout 20 "$BASE/current/bin/orca-ide" "$@" 2>/dev/null
}
# Runs JavaScript over r, the result in the JSON on stdin, with the Node that every release carries.
json() {
  local node=("$BASE"/current/runtimes/node-*/bin/node)
  "${node[0]}" -e "const r = JSON.parse(require('fs').readFileSync(0, 'utf8')).result; $1" 2>/dev/null
}
# Plugin updates can wait minutes for a plugin's requests to finish.
orca_slow() {
  env -u ORCA_ENVIRONMENT -u ORCA_PAIRING_CODE ORCA_USER_DATA_PATH="$DATA" \
    timeout 1800 "$BASE/current/bin/orca-ide" "$@" 2>/dev/null
}

running_version() { orca status --json | json 'if (!r.runtime.reachable) process.exit(1); console.log(r.runtime.appVersion)'; }

# How many agents are not finished. "done" is the only state with no turn running for certain: Orca
# also says "waiting" for a question that a turn is still holding open.
busy_agents() {
  orca agent list --json | json '
    if (r.truncated || !Array.isArray(r.agents)) process.exit(1)
    console.log(r.agents.filter((agent) => agent.state !== "done").length)' || printf 'unknown'
}

# Updates every plugin whose new version asks for nothing new; the host lets a plugin finish its
# requests first. One that asks for more access stays as it is, and waits for its owner in Orca on
# the Mac (orca-nq.sh) or for: orca-ide plugin update <key> --approve <fingerprint>
update_plugins() {
  local node=("$BASE"/current/runtimes/node-*/bin/node) out
  answers || return 0
  out=$(orca_slow plugin update --all --json) || true
  [ -n "$out" ] || return 0
  # shellcheck disable=SC2016 # JavaScript, not shell
  "${node[0]}" -e '
    const reply = JSON.parse(require("fs").readFileSync(0, "utf8"))
    const result = reply.ok ? reply.result : reply.error?.data
    for (const u of result?.updates ?? []) if (u.status === "updated") console.error(`updated plugin ${u.pluginKey} to ${u.version}`)
    for (const f of result?.failed ?? []) console.error(`plugin ${f.pluginKey} did not update: ${f.message}`)
    for (const a of result?.approvals ?? []) console.log(`${a.pluginKey} ${a.version} asks for more access: orca-ide plugin update ${a.pluginKey} ${a.approveFlag}`)
  ' <<<"$out" 2>&1 >"$STATE/plugin-decisions.new" | while IFS= read -r line; do say "$line"; done || true
  mv "$STATE/plugin-decisions.new" "$STATE/plugin-decisions"
}

room() {
  local need free
  need=$(($( (du -sk "$DATA" 2>/dev/null || true) | cut -f1) + SPARE_KB))
  free=$(df -Pk "$BASE" | awk 'NR == 2 { print $4 }')
  [ "$free" -gt "$need" ] || die "not enough disk space: $((free / 1024)) MB free, $((need / 1024)) MB needed"
}

# Downloads one release into $WORK/new and checks it. Changes nothing else.
download() {
  local repo=$1 tag=$2 file="orca-server-linux-$ARCH.tar.gz" url got want
  url="$GITHUB/$repo/releases/download/$tag"
  want=${tag#v}
  rm -rf "$WORK/new"
  mkdir "$WORK/new"
  say "Downloading $want ($ARCH)..."
  fetch "$url/$file" -o "$WORK/$file" || die "could not download $file from $tag"
  fetch "$url/orca-server-sha256sums.txt" -o "$WORK/sums" || die "could not download the checksums of $tag"
  grep " $file\$" "$WORK/sums" >"$WORK/sum" || die "$tag has no checksum for $file"
  (cd "$WORK" && sha256sum -c sum >/dev/null 2>&1) || die "checksum mismatch for $file of $tag"
  tar -xzf "$WORK/$file" -C "$WORK/new" --strip-components=1
  rm -f "$WORK/$file"
  got=$("$WORK/new/bin/orca-ide" --version) || die "the download of $tag does not run"
  [ "$got" = "${want/-nq/+nq}" ] || die "the download of $tag reports version $got"
}

# What this script created, so it never deletes anything else. The inode tells its own folder from a
# later one with the same name.
own() { printf '%s %s %s\n' "$1" "$(stat -c %i "$3")" "$2" >>"$STATE/created"; }

# A terminal daemon outlives the server that started it, and keeps running from that release's folder.
# grep's exit code is no answer: it is an error as soon as one other account's process is unreadable.
in_use() { [ -n "$(grep -lsF "$BASE/releases/$1/" /proc/[0-9]*/maps || true)" ]; }

prune() {
  local kind inode name path backups=0 previous kept="$STATE/created.new"
  [ -f "$STATE/created" ] || return 0
  previous=$(cat "$STATE/previous" 2>/dev/null || true)
  : >"$kept"
  # Newest first.
  while read -r kind inode name; do
    path="$BASE/$name"
    if [ "$kind" = release ]; then path="$BASE/releases/$name"; fi
    [ "$(stat -c %i "$path" 2>/dev/null)" = "$inode" ] || continue
    if [ "$kind" = backup ]; then
      backups=$((backups + 1))
      if [ "$backups" -le "$KEEP_BACKUPS" ]; then
        printf '%s %s %s\n' "$kind" "$inode" "$name" >>"$kept"
        continue
      fi
    elif [ "$name" = "$(installed)" ] || [ "$name" = "$previous" ] || in_use "$name"; then
      printf '%s %s %s\n' "$kind" "$inode" "$name" >>"$kept"
      continue
    fi
    say "Removing $path"
    rm -rf -- "$path" || printf '%s %s %s\n' "$kind" "$inode" "$name" >>"$kept"
  done < <(tac "$STATE/created")
  tac "$kept" >"$STATE/created"
  rm -f "$kept"
}

skipped() { grep -sqF "$1 " "$STATE/skipped"; }
skip() {
  unskip "$1"
  printf '%s %s on %s\n' "$1" "$2" "$(date '+%F %T %Z')" >>"$STATE/skipped"
}
unskip() {
  skipped "$1" || return 0
  grep -vF "$1 " "$STATE/skipped" >"$STATE/skipped.new" || true
  mv "$STATE/skipped.new" "$STATE/skipped"
}

# Puts the checked download into releases/ under its final name in one step.
place() {
  local dest="$BASE/releases/$1" part="$BASE/releases/.$1.orca-nq"
  if [ -e "$dest" ]; then
    diff -rq --no-dereference "$WORK/new" "$dest" >/dev/null ||
      die "$dest exists and differs from the published release; move it away and run this again"
    return 0
  fi
  # Also what an interrupted run left of another release.
  rm -rf "$BASE"/releases/.*.orca-nq
  mv "$WORK/new" "$part"
  own release "$1" "$part"
  mv -T "$part" "$dest"
}

back_up() {
  local part="$BASE/.data-backup.orca-nq" rc=0
  rm -rf "$part"
  mkdir -m 700 "$part" || return 1
  LC_ALL=C cp -a "$DATA/." "$part" 2>"$STATE/backup.log" || rc=$?
  # Agents keep working while the server is down, so a file can vanish under cp. Nothing else may fail.
  if [ "$rc" -ne 0 ] && { [ "$rc" -ne 1 ] || [ ! -s "$STATE/backup.log" ] ||
    grep -v 'No such file or directory$' "$STATE/backup.log" >&2; }; then
    rm -rf "$part"
    return 1
  fi
  chmod 700 "$part"
  own backup "$1" "$part"
  mv -T "$part" "$BASE/$1"
}

# Puts back the state a new release may have converted in place, which an older one then refuses to
# open. The same members as Orca's own rollback (orcad-state-snapshot-members.ts): the rest belongs to
# the terminals and agents that kept running. What it replaces stays inside the backup folder.
restore_state() {
  local stage="$DATA/.orca-nq-restore" aside member
  rm -rf "$stage"
  mkdir "$stage" || return 1
  # All copies first, so a full disk cannot leave the old release with half of its state.
  for member in "${STATE_MEMBERS[@]}"; do
    if [ -e "$BASE/$1/$member" ] && ! cp -a "$BASE/$1/$member" "$stage/"; then
      rm -rf "$stage"
      return 1
    fi
  done
  aside=$(mktemp -d "$BASE/$1/replaced-by-rollback.XXXXXX") || return 1
  for member in "${STATE_MEMBERS[@]}"; do
    if [ -e "$DATA/$member" ]; then mv "$DATA/$member" "$aside/" || return 1; fi
    if [ -e "$stage/$member" ]; then mv "$stage/$member" "$DATA/" || return 1; fi
  done
  rmdir "$stage"
}

flip() { ln -sfn "releases/$1" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"; }

# A release that crashes at once uses up the unit's start limit, and systemd would then refuse the
# old release too.
start_server() {
  systemctl --user reset-failed "$UNIT" >/dev/null 2>&1 || true
  systemctl --user start "$UNIT" || true
}

# The server runs, answers and reports this release's version three times in a row.
healthy() {
  local want good=0
  want=$("$BASE/releases/$1/bin/orca-ide" --version) || return 1
  for _ in {1..30}; do
    sleep 3
    if systemctl --user is-active --quiet "$UNIT" && answers && [ "$(running_version)" = "$want" ]; then
      good=$((good + 1))
      if [ "$good" -ge 3 ]; then return 0; fi
    else
      good=0
    fi
  done
  return 1
}

# `nq orca` takes the same lock before it changes anything here.
hold_nq_orca() {
  exec 8>"$BASE/.nq-orca.lock"
  flock -w 600 8 || die "nq orca is changing this server; try again later"
}

# switch_to <release>: moves from $OLD to the release in $WORK/new, or back again.
switch_to() {
  local new=$1 backup timer
  require_running
  room
  hold_nq_orca
  [ "$(installed)" = "$OLD" ] || die "the installed release changed to $(installed) meanwhile; try again"
  place "$new"
  backup="data-backup-$(date -u +%Y%m%dT%H%M%SZ)"
  timer=$(systemctl --user is-enabled "$OFFICIAL_TIMER" 2>/dev/null) || true
  # From here the server can be down: finish, even when told to stop.
  trap '' INT TERM HUP PIPE
  say "Switching $OLD to $new"
  printf '%s %s %s %s switch\n' "$OLD" "$new" "$backup" "${timer:-none}" >"$STATE/switching"
  systemctl --user disable --now "$OFFICIAL_TIMER" >/dev/null 2>&1 || true
  if ! systemctl --user stop "$UNIT" || ! back_up "$backup"; then
    start_server
    restore_timer "$timer"
    # Not again every hour: each try restarts the server.
    skip "$new" "was not installed because the data backup failed"
    rm -f "$STATE/switching" "$STATE/waiting-since"
    die "the data backup failed, so the server stays on $OLD"
  fi
  say "Data backed up to $BASE/$backup"
  flip "$new"
  start_server
  settle "$OLD" "$new" "$backup" "${timer:-none}" switch
}

restore_timer() {
  if [ "$1" = enabled ]; then systemctl --user enable --now "$OFFICIAL_TIMER" >/dev/null 2>&1 || true; fi
}

# Keeps the new release if it works, else goes back to the old one.
settle() {
  local old=$1 new=$2 backup=$3 timer=$4 phase=$5 state=""
  if [ "$phase" = switch ] && healthy "$new"; then
    printf '%s\n' "$old" >"$STATE/previous"
    unskip "$new"
    rm -f "$STATE/switching" "$STATE/waiting-since"
    prune
    result "updated $old to $new"
    return 0
  fi
  say "$new did not start; going back to $old"
  printf '%s %s %s %s rollback\n' "$old" "$new" "$backup" "$timer" >"$STATE/switching"
  if [ "$(installed)" = "$new" ]; then
    systemctl --user stop "$UNIT" || true
    restore_state "$backup" || state=". The state from before could NOT be put back; it is in $BASE/$backup"
    flip "$old"
  fi
  start_server
  restore_timer "$timer"
  skip "$new" "did not start"
  rm -f "$STATE/switching" "$STATE/waiting-since"
  if ! healthy "$old"; then
    die "$new did not start, and $old does not answer either: a person must look. The data from before is in $BASE/$backup"
  fi
  prune
  die "$new did not start, so the server is back on $old; it will try the next release, not this one$state"
}

# A switch that was killed or lost power left its plan behind.
recover() {
  local old new backup timer phase
  [ -f "$STATE/switching" ] || return 0
  hold_nq_orca
  read -r old new backup timer phase <"$STATE/switching" || true
  say "Finishing the interrupted switch from $old to $new"
  trap '' INT TERM HUP PIPE
  if [ "$(installed)" = "$new" ] || { [ "$(installed)" = "$old" ] && [ "$phase" = rollback ]; }; then
    if [ "$phase" = switch ]; then start_server; fi
    settle "$old" "$new" "$backup" "$timer" "$phase"
  else
    if [ "$(installed)" = "$old" ]; then
      start_server
      healthy "$old" || die "$old does not answer after an interrupted switch: a person must look"
    fi
    rm -f "$STATE/switching"
  fi
  exec 8>&-
  trap stopped INT TERM HUP
}

lock() {
  exec 9>"$STATE/lock"
  flock -w "$1" 9 || return 1
  RECORDING=1
}

# Before a command that a person gives: ends a background run that still waits for agents. One that
# is switching finishes first.
take_over() {
  systemctl --user stop "$AUTO.service" >/dev/null 2>&1 || true
  lock 60 || die "another update is running; see: $COMMAND status"
  facts
  recover
  OLD=$(installed)
}

# 0: nobody is in the middle of a turn, or the time is up. 1: five minutes passed; look for newer
# plugins and a newer release.
wait_for_agents() {
  local new=$1 since busy what logged=""
  if [ ! -f "$STATE/waiting-since" ]; then date +%s >"$STATE/waiting-since"; fi
  since=$(cat "$STATE/waiting-since")
  for _ in {1..10}; do
    busy=$(busy_agents)
    if [ "$busy" = 0 ]; then return 0; fi
    if [ $(($(date +%s) - since)) -ge "$WAIT_SECONDS" ]; then
      say "Agents were busy for 24 hours; updating anyway. They and their terminals survive the restart."
      return 0
    fi
    what="$busy unfinished agents"
    if [ "$busy" = unknown ]; then what="Orca cannot say whether agents are working"; fi
    note "waiting to install $new, at most until $(date -d "@$((since + WAIT_SECONDS))" '+%F %T %Z'): $what"
    if [ -z "$logged" ]; then say "Waiting to install $new: $what"; fi
    logged=1
    sleep 30
  done
  return 1
}

cmd_update() {
  local tag new ready=""
  if ! lock 0; then
    say "An update is already running: $(cat "$STATE/last" 2>/dev/null || true)"
    return 0
  fi
  facts
  recover
  while :; do
    update_plugins
    tag=$(latest_nq) || die "could not read the newest release of $REPO from GitHub"
    new=${tag#v}
    OLD=$(installed)
    if ! newer "$new" "$OLD"; then
      rm -f "$STATE/waiting-since"
      result "up to date on $OLD"
      return 0
    fi
    if skipped "$new"; then
      rm -f "$STATE/waiting-since"
      result "staying on $OLD until there is a release after $(grep -F "$new " "$STATE/skipped")"
      return 0
    fi
    require_running
    if [ "$ready" != "$new" ]; then
      room
      download "$REPO" "$tag"
      ready=$new
    fi
    if wait_for_agents "$new"; then
      switch_to "$new"
      return 0
    fi
  done
}

need_tag() {
  [[ ${1:-} =~ ^v[0-9]+\.[0-9]+\.[0-9]+-nq\.[0-9]+$ ]] || die "a tag looks like v1.4.315-nq.2"
}

cmd_check() {
  need_tag "$@"
  facts
  require_running
  room
  say "$(installed) -> ${1#v}, port $PORT, data $DATA, $ARCH"
  if [ "$(installed)" = "${1#v}" ]; then
    say "Already on ${1#v}."
    return 0
  fi
  download "$REPO" "$1"
  say "The download is fine. Nothing was changed."
}

cmd_switch() {
  local newest
  need_tag "$@"
  take_over
  if [ "$OLD" = "${1#v}" ]; then
    say "Already on $OLD."
    return 0
  fi
  require_running
  room
  download "$REPO" "$1"
  switch_to "${1#v}"
  if auto_is_on && { ! newest=$(latest_nq) || newer "${newest#v}" "${1#v}"; }; then
    auto_off
    say "Background updates are off, because they would undo this choice. Turn them on with: $COMMAND auto on"
  fi
}

cmd_official() {
  local tag
  take_over
  require_running
  tag=$(latest_tag "$UPSTREAM" '^v[0-9]+\.[0-9]+\.[0-9]+$') || die "could not read the official release from GitHub"
  if [ "$OLD" != "${tag#v}" ]; then
    room
    download "$UPSTREAM" "$tag"
    switch_to "${tag#v}"
  fi
  auto_off
  result "on the official server ${tag#v}; nq updates are off"
  systemctl --user enable --now "$OFFICIAL_TIMER" ||
    die "could not turn on $OFFICIAL_TIMER; 'nq orca install' sets it up"
}

auto_is_on() { systemctl --user is-enabled --quiet "$AUTO.timer" 2>/dev/null; }

auto_off() {
  systemctl --user disable --now "$AUTO.timer" >/dev/null 2>&1 || true
  rm -f "$STATE/waiting-since"
}

auto_on() {
  mkdir -p "$UNITS"
  cat >"$UNITS/$AUTO.service" <<UNIT
# Written by ~/.orca-nq/orca-nq-server; its install command writes it again.
[Unit]
Description=Move the Orca server to the newest $REPO release
Documentation=https://github.com/$REPO#servers-follow-new-releases-by-themselves

[Service]
Type=oneshot
ExecStart=%h/.orca-nq/orca-nq-server update
Environment=PATH=/usr/local/bin:/usr/bin:/bin
Nice=10
NoNewPrivileges=yes
# It waits up to 24 hours for agents, and a stop lets a switch that has begun finish.
TimeoutStartSec=26h
TimeoutStopSec=20min
UNIT
  cat >"$UNITS/$AUTO.timer" <<UNIT
# Written by ~/.orca-nq/orca-nq-server; its install command writes it again.
[Unit]
Description=Look for a new $REPO release and new plugins every 5 minutes

[Timer]
OnCalendar=*:0/5
RandomizedDelaySec=1min
Persistent=true

[Install]
WantedBy=timers.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable "$AUTO.timer" >/dev/null 2>&1 || die "could not enable $AUTO.timer"
  systemctl --user restart "$AUTO.timer" || die "could not start $AUTO.timer"
  # It would move the server to the official release.
  systemctl --user disable --now "$OFFICIAL_TIMER" >/dev/null 2>&1 || true
}

cmd_install() {
  facts
  if [ ! -f "$SELF" ]; then die "save the script to a file first, then run: bash <file> install"; fi
  if [ ! "$SELF" -ef "$COMMAND" ]; then
    cp "$SELF" "$WORK/command"
    chmod 755 "$WORK/command"
    mv -T "$WORK/command" "$COMMAND"
  fi
  auto_on
  say "Installed $COMMAND. This server follows $REPO now."
  cmd_status
}

cmd_auto() {
  case "${1:-}" in
    on)
      facts
      [ -x "$COMMAND" ] || die "run the install command first"
      auto_on
      say "Background updates are on."
      ;;
    off)
      auto_off
      # A run that waits for agents would still update; one that is switching finishes first.
      systemctl --user stop "$AUTO.service" >/dev/null 2>&1 || true
      say "Background updates are off."
      ;;
    *) die "use: auto on, or auto off" ;;
  esac
}

cmd_status() {
  local newest auto=off current="nothing at $BASE"
  if [ -L "$BASE/current" ]; then current=$(installed); fi
  newest=$(latest_nq) || newest="unknown, GitHub did not answer"
  if auto_is_on; then
    auto="on, next run $(systemctl --user show "$AUTO.timer" -p NextElapseUSecRealtime --value)"
  fi
  if systemctl --user is-active --quiet "$UNIT"; then current="$current, running"; else current="$current, NOT RUNNING"; fi
  say "Installed:          $current"
  if [ -f "$STATE/previous" ]; then say "Previous release:   $(cat "$STATE/previous"), until $(date -r "$STATE/previous" '+%F %T %Z')"; fi
  say "Newest release:     ${newest#v}"
  if skipped "${newest#v}"; then say "Skipped release:    $(grep -F "${newest#v} " "$STATE/skipped")"; fi
  if [ -s "$STATE/plugin-decisions" ]; then
    say "Plugins waiting:    $(sed '2,$s/^/                    /' "$STATE/plugin-decisions")"
  fi
  say "Last result:        $(cat "$STATE/last" 2>/dev/null || echo 'none yet')"
  if [ -f "$STATE/switching" ]; then say "Switching now, or interrupted: the next run finishes it"; fi
  say "Background updates: $auto"
  if systemctl --user is-failed --quiet "$AUTO.service"; then say "The last background run FAILED"; fi
  if systemctl --user is-enabled --quiet "$OFFICIAL_TIMER" 2>/dev/null; then
    say "Official updates:   on ($OFFICIAL_TIMER); it installs official releases over nq ones"
  fi
  say "Log:                journalctl --user -u $AUTO -n 50"
  say "This script:        sha256 $(sha256sum "$SELF" | cut -d ' ' -f 1)"
}

main() {
  local command=${1:-}
  if [ "$#" -gt 0 ]; then shift; fi
  case "$command" in
    install | status | update | auto | check | switch | official) ;;
    *)
      usage
      [ -z "$command" ] || [ "$command" = help ] || exit 2
      return 0
      ;;
  esac
  [ "$(uname -s)" = Linux ] || die "this runs on the Linux server; on a Mac use orca-nq.sh"
  [ "$(id -u)" -ne 0 ] || die "run this as the account that owns the server, without sudo"
  # Not set in every ssh or su session; systemctl --user needs it.
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  umask 077
  mkdir -p "$STATE"
  # A killed run leaves its download behind. No run keeps one this long.
  find "$STATE" -maxdepth 1 -name 'work.*' -mtime +1 -exec rm -rf {} + 2>/dev/null || true
  WORK=$(mktemp -d "$STATE/work.XXXXXX")
  trap cleanup EXIT
  trap stopped INT TERM HUP
  "cmd_$command" "$@"
}

main "$@"
