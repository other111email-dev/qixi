#!/usr/bin/env bash
# server-setup.sh: Qixi on a plain Linux server with systemd (Qixi Q0059; docs/server.md says how to use it).
#
#   sudo scripts/server-setup.sh install --url https://<name> [--from <folder>] [--port 5173] [--backup-at 03:30] [--engine <file>]
#   sudo qixi-server update --from <folder> [--engine <file>]     build another version, back up, switch to it; goes back by itself when it doesn't answer
#   sudo qixi-server back [--with-data]         the version before; --with-data: also the data as it was before the update
#   sudo qixi-server backup                     a backup now (nightly by itself)
#   sudo qixi-server restore <backup file>      put a backup's data back; the present data is moved aside, never deleted
#   sudo qixi-server invite <name> [--as owner|editor|viewer]     a one-time sign-in link (default: editor)
#   sudo qixi-server people …                   list, remove, cancel, set (as `zhinu people`)
#   sudo qixi-server status
#
# <folder>: Qixi's source: a git checkout (its committed files are taken) or an unpacked copy. Default: this one.
# --engine <file>: Niulang's native engine for this machine's processor (niulang-engine-linux-….tar.gz, docs/server.md).
# Without one Niulang uses its WebAssembly engine, which is slower. An update keeps the engine it has.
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
# Never with sudo: the build runs packages' code, and there is no build user to run it in a rehearsal.
#
# Every removal names its folder with ${x:?}: an empty variable stops the script instead of widening the removal.
set -euo pipefail
# Whatever root's own is: with 077, Qixi couldn't read its program. What is private is made so below.
umask 022
say() { echo "qixi-server: $*"; }
die() { echo "qixi-server: $*" >&2; exit 1; }

REHEARSE=""
if [ "${1:-}" = --rehearse ]; then
  [ "$(id -u)" != 0 ] || die "a rehearsal is run without sudo: it builds as whoever runs it, and packages' code must not run as root"
  mkdir -p "${2:?--rehearse needs a folder}"
  REHEARSE=$(cd "$2" && pwd)
  [ -O "$REHEARSE" ] || die "$REHEARSE belongs to someone else, who could put links in it: give a folder of your own"
  shift 2
fi
R=$REHEARSE
HERE=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
OPT=$R/opt/qixi ETC=$R/etc/qixi VAR=$R/var/lib/qixi BACKUPS=$R/var/backups/qixi CACHE=$R/var/cache/qixi
BUILD=$R/var/cache/qixi-build UNITS=$R/etc/systemd/system COMMAND=$R/usr/local/sbin/qixi-server
ENV_FILE=$ETC/server.env
# How many nightly backups stay: a choice, a week and a day.
KEEP=8

usage() { sed -n '4,11s/^# \{0,1\}//p' "$0"; }
# Changes the system: only told in a rehearsal.
sys() { if [ -n "$R" ]; then echo "$*" >>"$R/commands.log"; else "$@"; fi; }
# as <user> <command…>: with nothing of root's environment, and in a session of its own: a program on root's terminal
# could type commands into it (TIOCSTI). In the background and waited for, so that Ctrl-C still ends this script.
as() {
  local user=$1 how=(); shift
  [ -n "$R" ] || how=(runuser -u "$user" --)
  setsid -w ${how[@]+"${how[@]}"} env -i PATH="$PATH" LANG=C.UTF-8 "$@" <&0 &
  wait $!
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

# Nothing of the build user runs any more: a package's leftover process could change a version while root takes it over.
end_build() {
  trap - EXIT
  if [ -n "$R" ]; then sys pkill -KILL -u qixi-build; return; fi
  local i rc
  for i in $(seq 1 50); do
    rc=0; pkill -KILL -u qixi-build || rc=$?
    [ $rc != 1 ] || return 0 # 1: there is none
    [ $rc = 0 ] || break
    sleep 0.2
  done
  die "couldn't end the processes of qixi-build; nothing else has changed"
}

# Where a version's native engine is (packages/niulang-engine/src/index.ts, NATIVE_WORKER_BUILT).
NATIVE=packages/niulang-engine/native
ENGINE=$NATIVE/build-source
# git in the checkout $1, as the person it belongs to: a checkout's own settings can name programs that git runs.
git_in() {
  local dir=$1 owner; shift
  owner=$(stat -c %U "$dir/.git")
  as "$owner" git -c safe.directory="$dir" -C "$dir" "$@"
}
# Builds the source folder $1, with the native engine in the file $2 if given, into a new version; its id is in $ID.
ID=""
build() {
  local from=$1 engine=${2:-} commit="" stage taken now want d
  if [ -n "$engine" ]; then [ -f "$engine" ] && gzip -t "$engine" 2>/dev/null || die "--engine $engine isn't a .tar.gz file"; fi
  [ -f "$from/apps/qixi/src/main.ts" ] || die "$from isn't Qixi's source"
  from=$(cd "$from" && pwd)
  if [ -e "$from/.git" ]; then
    commit=$(git_in "$from" rev-parse --short=10 HEAD) || die "$from is a git checkout that can't be read"
    [ -z "$(git_in "$from" status --porcelain)" ] || say "$from has changes that aren't committed: they are left out"
  fi
  ID=$(date -u +%Y%m%d-%H%M%S)${commit:+-$commit}
  stage=$BUILD/$ID
  # The build user owns its home and the version being built, not the folder they are in: it can't put a link in the
  # place of either while root writes there.
  mkdir -p "$OPT/releases" "$BUILD/home"
  end_build
  own root:root "$BUILD"; own -h qixi-build:qixi-build "$BUILD/home"
  for d in "$BUILD"/2*/; do [ ! -d "$d" ] || rm -rf -- "${d:?}"; done # what an interrupted build left
  trap end_build EXIT # interrupted from here on, nothing of the build runs on
  mkdir "$stage"
  if [ -n "$commit" ]; then git_in "$from" archive HEAD | tar -x -C "$stage"
  else tar -C "$from" --exclude=node_modules --exclude=dist -c . | tar -x --no-same-owner -C "$stage"; fi
  rm -rf -- "${stage:?}/${ENGINE:?}"
  # Kept aside before any package's code runs: root runs this file every night (the backup), so it is the source's own
  # and never what the build left in its place.
  if [ ! -f "$stage/scripts/server-setup.sh" ] || [ -L "$stage/scripts/server-setup.sh" ]; then
    rm -rf -- "${BUILD:?}/${ID:?}"
    die "$from has no scripts/server-setup.sh; nothing else has changed"
  fi
  cp -- "$stage/scripts/server-setup.sh" "$OPT/releases/.command"
  own -R qixi-build:qixi-build "$stage"
  # Unpacked and tried as the build user, before the long part: an engine for another processor doesn't start, and
  # Niulang leaves one that speaks another protocol unused (packages/niulang-engine/src/index.ts, routedEngine).
  want=$(sed -n 's/^constexpr int ENGINE_PROTOCOL = \([0-9]*\);.*/\1/p' "$stage/$NATIVE/src/engine.hpp" 2>/dev/null) || true
  if [ -n "$engine" ] && ! as qixi-build bash -euc '
    mkdir -p "$1"; tar --strip-components=1 --no-same-owner -C "$1" -xzf -
    out=$(printf "%s\n" "{\"type\":\"request\",\"id\":\"1\",\"method\":\"info\",\"params\":{}}" "{\"type\":\"stop\"}" |
      timeout 30 "$1/niulang-occt-worker") || true
    printf "%s\n" "$out"
    case "$out" in *"\"protocol\":$2,"*) ;; *) exit 1 ;; esac' engine "$stage/$ENGINE" "$want" <"$engine" >"$OPT/build.log" 2>&1; then
    end_build
    tail -5 "$OPT/build.log" >&2
    rm -rf -- "${BUILD:?}/${ID:?}"
    die "the engine in $engine doesn't run on this machine ($(uname -m)) or is for another version of Qixi; nothing else has changed"
  fi
  say "building $ID (some minutes)…"
  # Not as root: packages' code runs here. Electron's program (the desktop app's) isn't fetched. The packages are copied:
  # pnpm's own way, links to its store, would hand the running version's files to the build user at the next update.
  if ! as qixi-build HOME="$BUILD/home" CI=1 ELECTRON_SKIP_BINARY_DOWNLOAD=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 bash -euc '
    cd "$1"
    pnpm install --frozen-lockfile --package-import-method=copy
    pnpm --filter @qixi/server-app build:pages
    node apps/qixi/src/build-node.ts --release --quiet' build "$stage" >"$OPT/build.log" 2>&1; then
    end_build
    tail -20 "$OPT/build.log" >&2
    rm -rf -- "${BUILD:?}/${ID:?}"
    die "the build failed ($OPT/build.log); nothing else has changed"
  fi
  # Out of the build user's reach first, then root's, and only then does root write into it: a package could have left a
  # link named RELEASE.
  end_build
  taken=$OPT/releases/.taking
  rm -rf -- "${OPT:?}/releases/.taking"
  mv -T "$stage" "$taken"
  [ -d "$taken" ] && [ ! -L "$taken" ] || die "the build left no folder; nothing else has changed"
  own -R root:root "$taken"
  # Again, now that it owns nothing here: what it started meanwhile (its own cron jobs) may hold a file open or have added one.
  end_build
  [ -n "$R" ] || [ -z "$(find "$taken" ! -user root -print -quit)" ] || die "the build user still changed files of $ID; nothing else has changed"
  chmod -R u=rwX,go=rX "$taken"
  rm -rf -- "${taken:?}/RELEASE" "${taken:?}/qixi-server"
  mv -T -- "$OPT/releases/.command" "$taken/qixi-server"
  chmod 755 "$taken/qixi-server"
  printf 'id=%s\nfrom=%s\nbuilt=%s\n' "$ID" "$from" "$(date -u +%FT%TZ)" >"$taken/RELEASE"
  # The engine of the version that runs, when this one's is made from the same files.
  now=$(at current)
  if [ -z "$engine" ] && [ -n "$now" ] && [ -x "$OPT/releases/$now/$ENGINE/niulang-occt-worker" ]; then
    # Only into the version's own folder: a package could have left a link on the way there.
    if [ "$(realpath -- "$taken/$NATIVE" 2>/dev/null)" = "$(realpath -- "$taken")/$NATIVE" ] && rm -rf -- "${taken:?}/${ENGINE:?}" &&
      diff -rq --exclude=build-source "$OPT/releases/$now/$NATIVE" "$taken/$NATIVE" >/dev/null; then cp -a "$OPT/releases/$now/$ENGINE" "$taken/$ENGINE"
    else say "note: Niulang's native engine has changed in this version: give the new one with --engine. Until then it uses WebAssembly, which is slower"; fi
  fi
  mv -T "$taken" "$OPT/releases/$ID"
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
# Between the two, whatever ends the script (an error, Ctrl-C, a lost connection), Qixi runs again.
stop() { trap start EXIT; sys systemctl stop qixi.service; }
# reset-failed: after a version that kept crashing, systemd refuses to start the service again for minutes, the good
# version too. A start that fails isn't the end of the script: `answers` decides.
start() {
  trap - EXIT
  sys systemctl reset-failed qixi.service || true
  sys systemctl start qixi.service || true
}
# Qixi answers: the public name gets the sign-in refusal, another name none of it.
answers() {
  if [ -n "$R" ]; then # what the test says of this version
    [ "$(cat "$R/broken" 2>/dev/null)" != "$(at current)" ]
    return
  fi
  local port host i
  port=$(setting QIXI_PORT); host=$(setting QIXI_PUBLIC_URL); host=${host#https://}; host=${host%/}
  code() { curl -s --noproxy '*' -o /dev/null -m 5 -w '%{http_code}' -H "Host: $1" "http://127.0.0.1:$port/api/whoami" || true; }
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
# The formats of the data on disk: a version may not read what a newer one wrote. Read as Qixi's user, who can put
# anything there, a link or a pipe that never ends too.
formats() {
  data() { as qixi timeout 10 head -c 1000000 "$1" 2>/dev/null || true; }
  echo "kb $(data "$VAR/kb/_kb/kb.json" | number kbSchemaVersion) people $(data "$VAR/config/access.json" | number schemaVersion)"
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
  # server.json is the running server's own token: a new one at each start. Only that one (--anchored), not a project's
  # own config/server.json.
  if (umask 077; tar -C "$VAR" --anchored --exclude=config/server.json -czf "$PACKED.part" kb config) && gzip -t "$PACKED.part"; then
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
  # As Qixi's user: what is in a backup was written by it. The two folders and nothing else, and neither of them a link
  # (which would put Qixi's data somewhere else on the machine). Root's before it is looked at, so what was looked at stays.
  if ! as qixi tar -C "$next" -xzf - <"$1" || ! own root:root "$next" || [ "$(find "$next" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort | tr '\n' ' ')" != "config kb " ] ||
    [ "$(find "$next" -mindepth 1 -maxdepth 1 -printf x)" != xx ]; then
    rm -rf -- "${VAR:?}/.restoring"
    echo "qixi-server: $1 isn't a whole backup of Qixi" >&2
    return 1
  fi
  # As at install, whatever the archive says.
  chmod 700 "$next/kb" "$next/config"
  while [ -e "$aside" ]; do aside=$aside-again; done # two in one second
  mkdir -m 700 "$aside" || return 1
  trap - EXIT # half changed over, Qixi stays stopped: it would start with an empty knowledge base
  mv -- "$VAR/kb" "$VAR/config" "$aside/" && mv -- "$next/kb" "$next/config" "$VAR/" && rmdir "$next" ||
    die "couldn't change the data over: what was here is in $aside, the backup's data in $next. Qixi is stopped"
  trap start EXIT
  say "the data that was here is in $aside (delete it when you no longer need it)"
}
people_again() { say "the people and devices are those of that time too: someone you removed since can sign in again. Look: sudo qixi-server people list"; }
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
  ln -sfn /opt/qixi/current/qixi-server "$COMMAND"
}

# ---- commands ----

cmd_install() {
  local url="" from=$HERE port=5173 at=03:30 engine=""
  while [ $# -gt 0 ]; do
    [ $# -ge 2 ] || die "$1 needs a value"
    case "$1" in
      --url) url=$2 ;;
      --from) from=$2 ;;
      --port) port=$2 ;;
      --backup-at) at=$2 ;;
      --engine) engine=$2 ;;
      *) die "install doesn't know $1" ;;
    esac
    shift 2
  done
  need_root
  # Qixi checks the address again when it starts; what goes into the files is held to plain characters here.
  [[ $url =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$ ]] || die "--url is the address people will open: https:// and the server's name"
  [[ $port =~ ^[1-9][0-9]{3,4}$ ]] && [ "$port" -ge 1024 ] && [ "$port" -le 65535 ] || die "--port is a number from 1024 to 65535"
  [[ $at =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || die "--backup-at is a time like 03:30"
  find_node
  local t u
  for t in git tar gzip curl flock setsid pkill pnpm; do command -v "$t" >/dev/null || die "$t isn't installed (docs/server.md, 'Before you start')"; done
  command -v bwrap >/dev/null || say "note: without bubblewrap, outputs of simulations that need Python don't run"
  lock
  [ ! -L "$OPT/current" ] || die "Qixi is installed already: use update --from <folder>"
  for u in "qixi /var/lib/qixi/home" "qixi-build /var/cache/qixi-build/home"; do
    if [ -n "$R" ] || ! id "${u% *}" >/dev/null 2>&1; then
      sys useradd --system --user-group --home-dir "${u#* }" --no-create-home --shell /usr/sbin/nologin "${u% *}"
    fi
  done
  build "$from" "$engine"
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
  [ "${1:-}" = --from ] && [ -n "${2:-}" ] && { [ $# = 2 ] || { [ $# = 4 ] && [ "$3" = --engine ] && [ -n "$4" ]; }; } ||
    die "update --from <folder> [--engine <file>]: the new version's source, and its native engine"
  need_root; installed; find_node; lock
  build "$2" "${4:-}"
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
  if [ "$(formats)" != "$before" ]; then
    unpack "$PACKED" || { trap - EXIT; die "the data from before the update couldn't be put back, so Qixi is stopped. It is in $PACKED: sudo qixi-server restore $PACKED"; }
  fi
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
  if [ $data = 1 ]; then people_again; fi
}

cmd_backup() {
  local kind=qixi was=0
  case "${1:-}" in "") ;; --nightly) kind=nightly ;; *) die "backup takes no arguments" ;; esac
  need_root; installed; lock
  if [ -n "$R" ] || running; then was=1; fi
  if [ $was = 1 ]; then stop; fi
  pack "$kind-$(date -u +%Y%m%d-%H%M%S)" || die "the backup wasn't made"
  if [ $was = 1 ]; then start; fi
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
  say "the data of $(basename "$file") is back"
  people_again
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
  if [ -x "$OPT/current/$ENGINE/niulang-occt-worker" ]; then say "Niulang's engine: native"; else say "Niulang's engine: WebAssembly (slower; docs/server.md, --engine)"; fi
  if running; then say "running"; else say "not running: sudo journalctl -u qixi -n 50"; fi
  mkdir -p -m 700 "$BACKUPS"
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
