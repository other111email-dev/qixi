#!/usr/bin/env bash
# server-setup.sh: Qixi on a plain Linux server with systemd (Qixi Q0059; docs/server.md says how to use it).
#
#   sudo scripts/server-setup.sh install --url https://<name> [--from <folder>] [--port 5173] [--backup-at 03:30]
#   sudo qixi-server update --from <folder>     build another version, back up, switch to it; goes back by itself when it doesn't answer
#   sudo qixi-server back [--with-data]         the version before; --with-data: also the data as it was before the update
#   sudo qixi-server backup                     a backup now (nightly by itself)
#   sudo qixi-server restore <backup file>      put a backup's data back; the present data is moved aside, never deleted
#   sudo qixi-server invite <name> [--as owner|editor|viewer]     a one-time sign-in link (default: editor)
#   sudo qixi-server people …                   list, remove, cancel, set (as `zhinu people`)
#   sudo qixi-server status
#
# <folder>: Qixi's source: a git checkout (its committed files are taken) or an unpacked copy. Default: this one.
#
# What it makes:
#   /opt/qixi/releases/<id>/   the versions, root's, which Qixi can read and not change; /opt/qixi/current and previous point at two
#   /etc/qixi/server.env       the settings (no secrets); install writes it once and never over it
#   /var/lib/qixi/kb           the one knowledge base; /var/lib/qixi/config: people, devices, settings, keys
#   /var/backups/qixi/         backups, root's alone
#   users qixi (runs it) and qixi-build (builds it, reaches neither the data nor the running program)
#   units qixi.service, qixi-backup.service, qixi-backup.timer; the command /usr/local/sbin/qixi-server
# It opens no port to the network (Qixi listens on 127.0.0.1), and installs no proxy and no package.
#
# --rehearse <dir>, the first argument: everything under <dir> instead of /, as the present user. Programs that change
# the system (systemctl, useradd, …) are written to <dir>/commands.log and not run. For its test and for reading first.
#
# Every removal names its folder with ${x:?}: an empty variable stops the script instead of widening the removal.
set -euo pipefail

REHEARSE=""
if [ "${1:-}" = --rehearse ]; then
  mkdir -p "${2:?--rehearse needs a folder}"
  REHEARSE=$(cd "$2" && pwd)
  shift 2
fi
R=$REHEARSE
HERE=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
OPT=$R/opt/qixi ETC=$R/etc/qixi VAR=$R/var/lib/qixi BACKUPS=$R/var/backups/qixi CACHE=$R/var/cache/qixi
BUILD=$R/var/cache/qixi-build UNITS=$R/etc/systemd/system COMMAND=$R/usr/local/sbin/qixi-server
ENV_FILE=$ETC/server.env
# How many nightly backups stay: a choice, a week and a day.
KEEP=8

say() { echo "qixi-server: $*"; }
die() { echo "qixi-server: $*" >&2; exit 1; }
usage() { sed -n '4,11s/^# \{0,1\}//p' "$0"; }
# Changes the system: only told in a rehearsal.
sys() { if [ -n "$R" ]; then echo "$*" >>"$R/commands.log"; else "$@"; fi; }
as() { # as <user> <command…>: with nothing of root's environment
  local user=$1; shift
  if [ -n "$R" ]; then env "$@"; else runuser -u "$user" -- env -i PATH="$PATH" LANG=C.UTF-8 "$@"; fi
}
own() { [ -n "$R" ] || chown "$@"; }
setting() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -1; }

need_root() {
  if [ -n "$R" ]; then return; fi
  [ "$(id -u)" = 0 ] || die "run it with sudo"
  [ "$(uname -s)" = Linux ] && [ -d /run/systemd/system ] || die "it needs a Linux with systemd"
}
installed() { [ -L "$OPT/current" ] && [ -f "$ENV_FILE" ] || die "Qixi isn't installed here: sudo scripts/server-setup.sh install --url https://<name>"; }
# One change at a time; the nightly backup waits for an update to end.
lock() {
  mkdir -p "$OPT"
  exec 8>"$OPT/.lock"
  flock -w 3600 8 || die "another qixi-server command is still running"
}

NODE=""
find_node() {
  NODE=$(command -v node) || die "Node 24 isn't installed (docs/server.md, 'Before you start')"
  NODE=$(readlink -f "$NODE")
  local v; v=$("$NODE" -p 'process.versions.node.split(".")[0]')
  [ "$v" -ge 24 ] || die "Qixi needs Node 24 or newer; $NODE is $v"
  # Qixi's own user can't read root's or a person's home (an nvm install).
  if [ -z "$R" ]; then
    case "$NODE" in /root/*|/home/*) die "$NODE is in a home folder, which Qixi's user can't read: install Node for the whole system" ;; esac
  fi
}

# ---- versions ----

# Builds the source folder $1 into a new version; its id is in $ID.
ID=""
build() {
  local from=$1 commit="" stage
  [ -f "$from/apps/qixi/src/main.ts" ] || die "$from isn't Qixi's source"
  from=$(cd "$from" && pwd)
  if [ -e "$from/.git" ]; then
    commit=$(git -c safe.directory="$from" -C "$from" rev-parse --short=10 HEAD) || die "$from is a git checkout that can't be read"
    [ -z "$(git -c safe.directory="$from" -C "$from" status --porcelain)" ] || say "$from has changes that aren't committed: they are left out"
  fi
  ID=$(date -u +%Y%m%d-%H%M%S)${commit:+-$commit}
  stage=$BUILD/$ID
  mkdir -p "$OPT/releases" "$BUILD"
  mkdir "$stage"
  if [ -n "$commit" ]; then git -c safe.directory="$from" -C "$from" archive HEAD | tar -x -C "$stage"
  else tar -C "$from" --exclude=node_modules --exclude=dist -c . | tar -x --no-same-owner -C "$stage"; fi
  own -R qixi-build:qixi-build "$BUILD"
  say "building $ID (some minutes)…"
  # Not as root: packages' code runs here. Electron's program (the desktop app's) isn't fetched.
  if ! as qixi-build HOME="$BUILD/home" CI=1 ELECTRON_SKIP_BINARY_DOWNLOAD=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 bash -euc '
    mkdir -p "$HOME"; cd "$1"
    pnpm install --frozen-lockfile
    pnpm --filter @qixi/server-app build:pages
    node apps/qixi/src/build-node.ts --release --quiet' build "$stage" >"$OPT/build.log" 2>&1; then
    tail -20 "$OPT/build.log" >&2
    rm -rf -- "${BUILD:?}/${ID:?}"
    die "the build failed ($OPT/build.log); nothing else has changed"
  fi
  printf 'id=%s\nfrom=%s\nbuilt=%s\n' "$ID" "$from" "$(date -u +%FT%TZ)" >"$stage/RELEASE"
  own -R root:root "$stage"
  chmod -R u=rwX,go=rX "$stage"
  mv -T "$stage" "$OPT/releases/$ID"
}

at() { # the id `current` or `previous` points at; nothing when there is none
  local to; to=$(readlink "$OPT/$1") || return 0
  basename "$to"
}
point() { # point <current|previous> <id>: in one step, never missing in between
  ln -sfn "releases/$2" "$OPT/.$1.new"
  mv -T "$OPT/.$1.new" "$OPT/$1"
}
tidy_versions() {
  local d id
  for d in "$OPT"/releases/*/; do
    id=$(basename "$d")
    if [ "$id" != "$(at current)" ] && [ "$id" != "$(at previous)" ]; then rm -rf -- "${OPT:?}/releases/${id:?}"; fi
  done
}

# ---- running ----

running() { [ -z "$R" ] && systemctl is-active --quiet qixi.service; }
stop() { sys systemctl stop qixi.service; }
start() { sys systemctl start qixi.service; }
# Qixi answers: the public name gets the sign-in refusal, another name none of it.
answers() {
  if [ -n "$R" ]; then # what the test says of this version
    [ "$(cat "$R/broken" 2>/dev/null)" != "$(at current)" ]
    return
  fi
  local port host i
  port=$(setting QIXI_PORT); host=$(setting QIXI_PUBLIC_URL); host=${host#https://}; host=${host%/}
  code() { curl -s -o /dev/null -m 5 -w '%{http_code}' -H "Host: $1" "http://127.0.0.1:$port/api/whoami" || true; }
  # Up to three minutes: the first start of a version may bring the knowledge base to its format.
  for i in $(seq 1 90); do
    [ "$(code "$host")" = 403 ] && [ "$(code "not-$host")" = 421 ] && return 0
    systemctl is-failed --quiet qixi.service && return 1
    sleep 2
  done
  return 1
}

# ---- data ----

number() { sed -n "s/.*\"$1\": *\([0-9]*\).*/\1/p" | head -1; }
# The formats of the data on disk: a version may not read what a newer one wrote.
formats() {
  echo "kb $(cat "$VAR/kb/_kb/kb.json" 2>/dev/null | number kbSchemaVersion) people $(cat "$VAR/config/access.json" 2>/dev/null | number schemaVersion)"
}
formats_in() { # the same of a backup
  echo "kb $(tar -xzOf "$1" kb/_kb/kb.json 2>/dev/null | number kbSchemaVersion) people $(tar -xzOf "$1" config/access.json 2>/dev/null | number schemaVersion)"
}
# pack <name>: the data into a backup; Qixi is stopped by the caller, so every file is whole. The path is in $PACKED.
PACKED=""
pack() {
  mkdir -p "$BACKUPS"; chmod 700 "$BACKUPS"
  local need free
  need=$(du -sk "$VAR/kb" "$VAR/config" | awk '{s+=$1} END {print s}')
  free=$(df -Pk "$BACKUPS" | awk 'NR==2 {print $4}')
  [ "$free" -gt "$need" ] || { echo "qixi-server: no room for a backup: the data is $((need / 1024)) MB, $((free / 1024)) MB is free" >&2; return 1; }
  PACKED=$BACKUPS/$1.tar.gz
  # server.json is the running server's own token: a new one at each start.
  if (umask 077; tar -C "$VAR" --exclude=config/server.json -czf "$PACKED.part" kb config) && gzip -t "$PACKED.part"; then
    mv -- "$PACKED.part" "$PACKED"
  else
    rm -f -- "${PACKED:?}.part"
    return 1
  fi
}
# unpack <file>: a backup's data in the place of the present, which is moved aside.
unpack() {
  local aside next=$VAR/.restoring; aside=$VAR/replaced-$(date -u +%Y%m%d-%H%M%S)
  rm -rf -- "${VAR:?}/.restoring"
  mkdir -m 700 "$next"; own qixi:qixi "$next"
  # As Qixi's user: what is in a backup was written by it.
  if ! as qixi tar -C "$next" -xzf - <"$1" || [ ! -d "$next/kb" ] || [ ! -d "$next/config" ]; then
    rm -rf -- "${VAR:?}/.restoring"
    echo "qixi-server: $1 isn't a whole backup of Qixi" >&2
    return 1
  fi
  mkdir -m 700 "$aside" && mv -- "$VAR/kb" "$VAR/config" "$aside/" && mv -- "$next/kb" "$next/config" "$VAR/" && rmdir "$next" ||
    die "couldn't change the data over: what was here is in $aside, the backup's data in $next. Qixi is stopped"
  say "the data that was here is in $aside (delete it when you no longer need it)"
}
newest() { # newest <pattern> [skip]: backups of that name, newest first, without the first <skip>
  find "$BACKUPS" -maxdepth 1 -name "$1" -printf '%f\n' | sort -r | tail -n "+$((${2:-0} + 1))"
}
drop_backups() { # drop_backups <pattern> <keep>: all but the newest <keep> of that name
  local f
  for f in $(newest "$1" "$2"); do rm -f -- "${BACKUPS:?}/${f:?}"; done
}

# ---- what install writes ----

write_env() {
  if [ -f "$ENV_FILE" ]; then say "keeping the settings in $ENV_FILE"; return; fi
  mkdir -p "$ETC"
  cat >"$ENV_FILE" <<END
# Qixi's settings on this server (docs/server.md). No secrets here. After a change: sudo systemctl restart qixi
QIXI_SERVER=1
# The one address people open. Qixi refuses every other name.
QIXI_PUBLIC_URL=$1
# Only this machine reaches this port; the proxy in front does the HTTPS.
QIXI_PORT=$2
ZHINU_KB=/var/lib/qixi/kb
ZHINU_CONFIG_DIR=/var/lib/qixi/config
ZHINU_CACHE_DIR=/var/cache/qixi
XDG_CACHE_HOME=/var/cache/qixi
HOME=/var/lib/qixi/home

# Limits for each person who isn't an owner. A line that starts with # shows Qixi's own default.
# Simulations at once. One fills one processor core.
#QIXI_LIMIT_SIMULATIONS=1
# The largest thing they can send at a time, in MB.
#QIXI_LIMIT_UPLOAD_MB=16
# Open connections: one for a page, one more for each of its windows on another cell.
#QIXI_LIMIT_CONNECTIONS=32
# MB they can write in a day. Not set: no limit of their own. Yours to choose: it depends on your disk and your people.
#QIXI_LIMIT_DAY_MB=
# MB of the disk that stay free. Not set: the size of the knowledge base (room for its next backup) and one upload.
#QIXI_LIMIT_FREE_MB=
END
  chmod 644 "$ENV_FILE"
}

write_units() {
  mkdir -p "$UNITS" "$(dirname "$COMMAND")"
  cat >"$UNITS/qixi.service" <<END
[Unit]
Description=Qixi (Zhinü and Niulang)
After=network.target
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Type=exec
User=qixi
Group=qixi
WorkingDirectory=/opt/qixi/current
EnvironmentFile=/etc/qixi/server.env
ExecStart=$NODE apps/qixi/src/main.ts
# 143: ended by the stop signal, after saving. 78: wrong settings, which starting again doesn't mend.
SuccessExitStatus=143
Restart=on-failure
RestartSec=5
RestartPreventExitStatus=78
# Out of memory: the kernel ends the biggest program (a simulation), and Qixi goes on.
OOMPolicy=continue
UMask=0077
# The whole system is read-only to it, but for its data and its cache; homes and devices aren't there at all.
ProtectSystem=strict
ReadWritePaths=/var/lib/qixi/kb /var/lib/qixi/config /var/lib/qixi/home /var/cache/qixi
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
NoNewPrivileges=yes
CapabilityBoundingSet=
RestrictSUIDSGID=yes
RestrictRealtime=yes
LockPersonality=yes
ProtectControlGroups=yes
ProtectKernelModules=yes
ProtectHostname=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallArchitectures=native
# Left out on purpose: MemoryDenyWriteExecute (Node compiles as it runs), and RestrictNamespaces, ProtectKernelTunables
# and ProtectKernelLogs (bubblewrap, which contains the Python of simulation outputs, needs namespaces and all of /proc).

[Install]
WantedBy=multi-user.target
END
  cat >"$UNITS/qixi-backup.service" <<END
[Unit]
Description=Backup of Qixi's data

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/qixi-server backup --nightly
ProtectHome=yes
PrivateTmp=yes
END
  cat >"$UNITS/qixi-backup.timer" <<END
[Unit]
Description=Nightly backup of Qixi's data

[Timer]
OnCalendar=*-*-* $1:00
# Missed while the machine was off: made at the next start.
Persistent=true

[Install]
WantedBy=timers.target
END
  ln -sfn /opt/qixi/current/scripts/server-setup.sh "$COMMAND"
}

# ---- commands ----

cmd_install() {
  local url="" from=$HERE port=5173 at=03:30
  while [ $# -gt 0 ]; do
    [ $# -ge 2 ] || die "$1 needs a value"
    case "$1" in
      --url) url=$2 ;;
      --from) from=$2 ;;
      --port) port=$2 ;;
      --backup-at) at=$2 ;;
      *) die "install doesn't know $1" ;;
    esac
    shift 2
  done
  need_root
  # Qixi checks the address again when it starts; what goes into the files is held to plain characters here.
  [[ $url =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$ ]] || die "--url is the address people will open: https:// and the server's name"
  [[ $port =~ ^[1-9][0-9]{3,4}$ ]] || die "--port is a number from 1024 up"
  [[ $at =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || die "--backup-at is a time like 03:30"
  find_node
  local t u
  for t in git tar gzip curl flock pnpm; do command -v "$t" >/dev/null || die "$t isn't installed (docs/server.md, 'Before you start')"; done
  command -v bwrap >/dev/null || say "note: without bubblewrap, outputs of simulations that need Python don't run"
  lock
  [ ! -L "$OPT/current" ] || die "Qixi is installed already: use update --from <folder>"
  for u in "qixi /var/lib/qixi/home" "qixi-build /var/cache/qixi-build/home"; do
    if [ -n "$R" ] || ! id "${u% *}" >/dev/null 2>&1; then
      sys useradd --system --user-group --home-dir "${u#* }" --no-create-home --shell /usr/sbin/nologin "${u% *}"
    fi
  done
  build "$from"
  # The parent stays root's: Qixi's user can't put something else in the place of its folders.
  mkdir -p "$VAR" "$CACHE" "$VAR/kb" "$VAR/config" "$VAR/home"
  chmod 755 "$VAR"
  chmod 700 "$VAR/kb" "$VAR/config" "$VAR/home" "$CACHE"
  own qixi:qixi "$VAR/kb" "$VAR/config" "$VAR/home" "$CACHE"
  write_env "${url%/}" "$port"
  write_units "$at"
  point current "$ID"
  sys systemctl daemon-reload
  sys systemctl enable qixi.service qixi-backup.timer
  sys systemctl start qixi-backup.timer
  start
  answers || die "Qixi doesn't answer. Its log: sudo journalctl -u qixi -n 50"
  say "Qixi runs on 127.0.0.1:$(setting QIXI_PORT) and starts with the machine."
  say "Next: the proxy that makes it $(setting QIXI_PUBLIC_URL) (docs/server.md), then: sudo qixi-server invite <your name> --as owner"
}

cmd_update() {
  [ "${1:-}" = --from ] && [ -n "${2:-}" ] || die "update --from <folder>: the new version's source"
  need_root; installed; find_node; lock
  build "$2"
  local new=$ID old before
  old=$(at current)
  stop
  before=$(formats)
  if ! pack "before-$new"; then
    start
    rm -rf -- "${OPT:?}/releases/${new:?}"
    die "no backup, so no update: the version from before runs on"
  fi
  local was; was=$(at previous)
  point previous "$old"
  point current "$new"
  start
  if answers; then
    tidy_versions
    # The data from before each of the two versions kept: what `back --with-data` needs.
    drop_backups 'before-*.tar.gz' 2
    say "Qixi $new runs. If something is wrong with it: sudo qixi-server back"
    return
  fi
  say "the new version doesn't answer: going back to $old" >&2
  stop
  point current "$old"
  if [ -n "$was" ]; then point previous "$was"; else rm -f -- "${OPT:?}/previous"; fi
  if [ "$(formats)" != "$before" ]; then unpack "$PACKED"; fi
  start
  answers || die "and $old doesn't answer either. Its log: sudo journalctl -u qixi -n 50"
  die "the update to $new didn't work; $old runs again with the data it had. The log: sudo journalctl -u qixi -n 100"
}

cmd_back() {
  local data=0 now to file
  case "${1:-}" in "") ;; --with-data) data=1 ;; *) die "back [--with-data]" ;; esac
  need_root; installed; lock
  now=$(at current); to=$(at previous)
  [ -n "$to" ] && [ -d "$OPT/releases/$to" ] || die "there is no version before this one"
  file=$BACKUPS/before-$now.tar.gz
  if [ $data = 1 ] && [ ! -f "$file" ]; then die "the data from before this version isn't there ($file)"; fi
  if [ $data = 0 ] && [ -f "$file" ] && [ "$(formats)" != "$(formats_in "$file")" ]; then
    die "version $now changed the format of the data, which $to may not read. Going back needs the data from before the update too, without what was done since: sudo qixi-server back --with-data (the present data is kept aside)"
  fi
  stop
  if [ $data = 1 ] && ! unpack "$file"; then start; die "nothing has changed"; fi
  point current "$to"
  point previous "$now"
  start
  answers || die "$to doesn't answer. Its log: sudo journalctl -u qixi -n 50"
  say "Qixi $to runs again"
}

cmd_backup() {
  local kind=qixi was=0
  case "${1:-}" in "") ;; --nightly) kind=nightly ;; *) die "backup takes no arguments" ;; esac
  need_root; installed; lock
  if [ -n "$R" ] || running; then was=1; fi
  if [ $was = 1 ]; then
    # Whatever happens, Qixi runs again afterwards.
    trap start EXIT
    stop
  fi
  pack "$kind-$(date -u +%Y%m%d-%H%M%S)" || die "the backup wasn't made"
  if [ $was = 1 ]; then trap - EXIT; start; fi
  drop_backups 'nightly-*.tar.gz' "$KEEP"
  say "backup made: $PACKED ($(du -h "$PACKED" | cut -f1))"
}

cmd_restore() {
  [ -f "${1:-}" ] || die "restore <backup file>; they are in $BACKUPS"
  local file; file=$(readlink -f "$1")
  need_root; installed; lock
  gzip -t "$file" || die "$file is damaged"
  stop
  if ! unpack "$file"; then start; die "nothing has changed"; fi
  start
  answers || die "Qixi doesn't answer with that data. Its log: sudo journalctl -u qixi -n 50"
  say "the data of $(basename "$file") is back. The people and devices are those of that time too"
}

people() {
  need_root; installed; find_node
  cd "$OPT/current"
  as qixi HOME="$VAR/home" ZHINU_CONFIG_DIR="$VAR/config" ZHINU_CACHE_DIR="$CACHE" "$NODE" packages/cli/src/main.ts people "$@" --actor "${SUDO_USER:-root}"
}

cmd_invite() {
  [ $# -gt 0 ] || die "invite <name> [--as owner|editor|viewer]"
  need_root; installed
  people invite "$@" --url "$(setting QIXI_PUBLIC_URL)"
}

cmd_status() {
  need_root; installed
  local before last
  before=$(at previous)
  say "version $(at current)${before:+, before it $before}"
  say "address $(setting QIXI_PUBLIC_URL), port $(setting QIXI_PORT) on this machine only"
  if running; then say "running"; else say "not running: sudo journalctl -u qixi -n 50"; fi
  mkdir -p "$BACKUPS"
  last=$(find "$BACKUPS" -maxdepth 1 -name '*.tar.gz' -printf '%T@ %f\n' | sort -rn | sed -n '1s/^[^ ]* //p')
  say "newest backup: ${last:-none yet}"
  df -h "$VAR" | awk 'NR==2 {print "qixi-server: disk " $5 " full, " $4 " free"}'
}

cmd=${1:-}
[ $# = 0 ] || shift
case "$cmd" in
  install) cmd_install "$@" ;;
  update) cmd_update "$@" ;;
  back) cmd_back "$@" ;;
  backup) cmd_backup "$@" ;;
  restore) cmd_restore "$@" ;;
  invite) cmd_invite "$@" ;;
  people) people "$@" ;;
  status) cmd_status ;;
  *) usage; exit 2 ;;
esac
