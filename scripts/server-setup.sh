#!/usr/bin/env bash
# server-setup.sh: Qixi on a plain Linux server with systemd (Qixi Q0059; docs/server.md says how to use it).
#
#   sudo scripts/server-setup.sh install --url https://<name> [--from <folder>] [--port 5173] [--backup-at 03:30] [--engine <file>] [--ngspice <file>] [--no-arduino] [--esp32]
#   sudo qixi-server update --from <folder> [--engine <file>] [--ngspice <file>] [--no-arduino] [--esp32]     build another version, back up, switch to it; goes back by itself when it doesn't answer
#   sudo qixi-server back [--with-data]         the version before; --with-data: also the data as it was before the update
#   sudo qixi-server backup                     a backup now (nightly by itself)
#   sudo qixi-server restore <backup file> [--only <id>]     put a backup's data back; the present data is moved aside, never deleted; --only: one knowledge base
#   sudo qixi-server kbs [on | apart | delete <id> --forever]     several knowledge bases: which there are, by their address; turn that on; give each a Linux user of its own (an update does it too); remove a deleted one from the disk
#   sudo qixi-server invite <name> [--as owner|editor|viewer]     a one-time sign-in link (default: editor)
#   sudo qixi-server people …                   list, remove, cancel, set, remove-person, take-over, sign-in-with, asking, let-in, refuse, let-anyone-in, unlink (as `zhinu people`)
#   sudo qixi-server status                     what is there, what is missing, and the line that adds it
#   sudo qixi-server arduino                    the Arduino tools and the examples built with them, now
#   sudo qixi-server arduino --esp32 | --no-esp32     what builds a program for an ESP32: get it, or take it away again
#
# <folder>: Qixi's source: a git checkout (its committed files are taken) or an unpacked copy. Default: this one.
# --engine <file>: Niulang's native engine for this machine's processor (niulang-engine-linux-….tar.gz, docs/server.md).
# Without one Niulang uses its WebAssembly engine, which is slower. --ngspice <file>: Qixi's own ngspice
# (ngspice-linux-….tar.gz); without one the system's is used. An update keeps the ones it has. scripts/server-programs.tsv of the
# version being built says which files are meant (sha256) and, once they are published, where they are downloaded from.
# --unlisted: take a file although that list names another one or none (one you built yourself).
# KiCad's symbols and footprints come with every version, as in Qixi's Setups: fetched and checked by the source's own
# scripts/fetch-kicad-libraries.mjs, 23 MB the first time, 376 MB on the disk.
# The Arduino tools (compilers for the Uno and the Pico, the Servo library) come from their makers into /opt/qixi/arduino
# (Q0113): about 200 MB to fetch, 1 GB on the disk, and again only when scripts/server-arduino.tsv changes. --no-arduino
# leaves them out, from then on too, until `qixi-server arduino`. Without them, or without a connection, all else goes on.
# --esp32: also what builds for an ESP32 (Q0500), from Espressif into /opt/qixi/esp32: 406 MB to fetch, 700 MB on the disk.
# Asked for once, updates keep it, and fetch it again only when scripts/server-esp32.tsv changes.
#
# What it makes:
#   /opt/qixi/releases/<id>/   the versions, root's, which Qixi can read and not change; /opt/qixi/current and previous point at two
#   /etc/qixi/server.env       the settings (no secrets); install writes it once and never over it
#   /var/lib/qixi/kb           the shared knowledge base; /var/lib/qixi/config: people, devices, settings, keys
#   /var/lib/qixi/kbs          the others, once `kbs on` was run (Q0119)
#   /var/lib/qixi/settings, homes, carry; /var/cache/qixi-kb     each with a folder for each knowledge base, which is a user of its own then (Q0144)
#   /var/backups/qixi/         backups, which Qixi may read; /var/backups/qixi/others: the other knowledge bases', root's alone
#   users qixi (runs it), qixi-kb-<id> (a knowledge base's process, with several) and qixi-build (builds it, reaches neither the data nor the running program)
#   units qixi.service, qixi-backup.service, qixi-backup.timer, and qixi-kb@.service, qixi-helper.socket with several; the command /usr/local/sbin/qixi-server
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
KB_CACHES=$R/var/cache/qixi-kb RUN=$R/run/qixi
BUILD=$R/var/cache/qixi-build UNITS=$R/etc/systemd/system COMMAND=$R/usr/local/sbin/qixi-server
ENV_FILE=$ETC/server.env
# How many nightly backups stay: a choice, a week and a day.
KEEP=8

usage() { sed -n '4,13s/^# \{0,1\}//p' "$0"; }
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
# Who may open a file can hold its lock, also only to read: then no backup and no update would ever begin.
roots_own() { (umask 077; : >>"$1") && chmod 600 "$1"; }
# One change at a time; the nightly backup waits for an update to end.
lock() {
  mkdir -p "$OPT"
  roots_own "$OPT/.lock"
  exec 8>"$OPT/.lock"
  flock -w 3600 8 || die "another qixi-server command is still running"
}

NODE=""
# find_node [installed [update]]: an installed server's is the one its service runs; the one on sudo's PATH can be another, older one.
find_node() {
  local first; first=$(readlink -f "$(command -v node)") || first=""
  if [ "${1:-}" = installed ]; then
    NODE=$(sed -n 's/^ExecStart=\([^ ]*\) .*/\1/p' "$UNITS/qixi.service" 2>/dev/null) || true
    if [ -n "$NODE" ] && [ ! -x "$NODE" ] && ! running; then # one that runs has another, from a drop-in
      # Whatever is built, the service couldn't start again once it is stopped.
      [ "${2:-}" != update ] || die "ExecStart in $UNITS/qixi.service names $NODE, which isn't there: install Node 24 there again, or name the one there is and run systemctl daemon-reload"
      say "NOT GOOD: $UNITS/qixi.service names $NODE, which isn't there: Qixi can't start again"
    fi
  fi
  [ -x "$NODE" ] || NODE=$first
  [ -n "$NODE" ] || die "Node 24 isn't installed (docs/server.md, 'Before you start')"
  # What a build runs (pnpm) takes the first on PATH.
  [ "$NODE" = "$first" ] || PATH=$(dirname "$NODE"):$PATH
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

# The two programs beside Qixi (Q0064): Niulang's native engine and an ngspice of Qixi's own.
# Where a version's native engine is (packages/niulang-engine/src/index.ts, NATIVE_WORKER_BUILT).
NATIVE=packages/niulang-engine/native
ENGINE=$NATIVE/build-source
case "$(uname -m)" in x86_64) SYSTEM=linux-x64 ;; aarch64|arm64) SYSTEM=linux-arm64 ;; *) SYSTEM=linux-$(uname -m) ;; esac
# Where a version's ngspice is (packages/server/src/sim/ngspice.ts, bundledNgspiceHome).
NGSPICE=vendor/ngspice/$SYSTEM
# What a native engine is made from: every file of its folder in the source $1, but for what was built there.
made_from() { (cd "$1/$NATIVE" 2>/dev/null && find . -type f ! -path './build/*' ! -path './build-source/*' -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum | sha256sum | cut -c1-64) || true; }
# listed <source> <program> <3 sha256 | 4 made from | 5 address>: from that version's list; nothing for a "-".
listed() {
  local v; v=$(awk -F '\t' -v p="$2" -v s="$SYSTEM" -v c="$3" '$1 == p && $2 == s {print $c; exit}' "$1/scripts/server-programs.tsv" 2>/dev/null) || true
  [ "$v" = - ] || printf '%s' "$v"
}
name_of() { if [ "$1" = engine ]; then echo "Niulang's native engine"; else echo "Qixi's own ngspice"; fi; }
where_of() { if [ "$1" = engine ]; then echo "$ENGINE"; else echo "$NGSPICE"; fi; }
program_of() { if [ "$1" = engine ]; then echo "$ENGINE/niulang-occt-worker"; else echo "$NGSPICE/bin/ngspice"; fi; }
# having <program> <source>: the id of the version whose program goes along into the one being built from <source>: the
# running one's, else (after `back`) the one before it; for an engine only when it is made from the same files.
having() {
  local id
  for id in $(at current) $(at previous); do
    [ -x "$OPT/releases/$id/$(program_of "$1")" ] || continue
    if [ "$1" = engine ] && [ "$(made_from "$OPT/releases/$id")" != "$(made_from "$2")" ]; then continue; fi
    echo "$id"; return
  done
}
# put <program> <the version being built> <file given, or nothing> <1: unlisted files too>: unpacks and tries it as the
# build user, before the long part, and adds it to $PUT. Without a file: the one its list has an address for; else words.
# When it can't be used: false, and why in $WHY.
PUT="" WHY=""
put() {
  local p=$1 stage=$2 file=$3 unlisted=$4 want url got name down=$2/.program.tar.gz protocol has
  name=$(name_of "$p"); want=$(listed "$stage" "$p" 3); url=$(listed "$stage" "$p" 5)
  # A line for an engine made from other files isn't this one's.
  if [ "$p" = engine ] && [ "$(listed "$stage" engine 4)" != "$(made_from "$stage")" ]; then want="" url=""; fi
  if [ -n "$url" ] && ! { [[ $want =~ ^[0-9a-f]{64}$ ]] && [[ $url =~ ^https:// ]]; }; then WHY="the line for $p in scripts/server-programs.tsv needs a sha256 and an https address"; return 1; fi
  if [ -z "$file" ]; then
    has=$(having "$p" "$stage")
    if [ -n "$has" ]; then
      if [ "$p" = engine ] || [ -z "$want" ] || [ "$want" = "$(cat "$OPT/releases/$has/$NGSPICE/SHA256" 2>/dev/null)" ]; then return 0; fi
      if [ -z "$url" ]; then say "note: this version names another build of $name than the one that goes along; it can be given with --$p (docs/server.md)"; return 0; fi
    fi
    if [ -z "$url" ]; then say "note: no build of $name for $SYSTEM is published for this version, so none is downloaded; a file can be given with --$p (docs/server.md)"; return 0; fi
    say "fetching $name from $url"
    if ! as qixi-build curl -fsSL --proto '=https' --max-time 1800 -o "$down" "$url"; then
      rm -f -- "${stage:?}/.program.tar.gz"
      say "note: $name couldn't be downloaded; going on without a new one"
      return 0
    fi
    file=$down
  fi
  got=$(sha256sum <"$file" | cut -c1-64)
  if [ "$got" = "$want" ]; then say "$name: the listed file (sha256 $got)"
  elif [ "$unlisted" = 1 ]; then say "note: $file isn't a file this version's list names. Its sha256: $got"
  elif [ -z "$want" ]; then WHY="this version names no build of $p for $SYSTEM, so $file can't be checked (its sha256 is $got). If you know where it is from, add --unlisted"; return 1
  else WHY="$file isn't the file this version names for $p: its sha256 is $got, not $want. For one you built yourself add --unlisted"; return 1; fi
  protocol=$(sed -n 's/^constexpr int ENGINE_PROTOCOL = \([0-9]*\);.*/\1/p' "$stage/$NATIVE/src/engine.hpp" 2>/dev/null) || true
  if ! as qixi-build bash -euc 'mkdir -p "$1"; tar --strip-components=1 --no-same-owner -C "$1" -xzf -; echo "$2" >"$1/SHA256"' \
    unpack "$stage/$(where_of "$p")" "$got" <"$file" >"$OPT/build.log" 2>&1; then
    tail -5 "$OPT/build.log" >&2
    WHY="$file couldn't be unpacked (the reason is above)"; return 1
  fi
  # An engine for another processor doesn't start, and Niulang leaves one that speaks another protocol unused
  # (packages/niulang-engine/src/index.ts, routedEngine). ngspice: its own check, a divider with every code model loaded.
  if ! as qixi-build bash -euc '
    if [ "$1" = ngspice ]; then exec timeout 60 bash "$4/scripts/ngspice-smoke.sh" "$2"; fi
    out=$(printf "%s\n" "{\"type\":\"request\",\"id\":\"1\",\"method\":\"info\",\"params\":{}}" "{\"type\":\"stop\"}" |
      timeout 30 "$2/niulang-occt-worker") || true
    printf "%s\n" "$out"
    case "$out" in *"\"protocol\":$3,"*) ;; *) exit 1 ;; esac' put "$p" "$stage/$(where_of "$p")" "$protocol" "$stage" </dev/null >"$OPT/build.log" 2>&1; then
    tail -5 "$OPT/build.log" >&2
    WHY="the $p in $file doesn't run on this machine ($(uname -m)) or is for another version of Qixi"; return 1
  fi
  rm -f -- "${stage:?}/.program.tar.gz"
  PUT="$PUT $p "
}
# KiCad's symbols and footprints for the version in $1, in $KICAD_NEW (root's) or, the same ones, in the version
# $KICAD_OF. The build user fetches and root keeps a copy that root made, never the build user's own files: those could
# be links, or still be open. The copy counts only when every file is the pinned one, asked of the source's own check
# ($OPT/releases/.fetch, kept aside in `build`). Without them the version goes on, in words.
KICAD=vendor/kicad-libraries KICAD_NEW="" KICAD_OF=""
pinned() { as qixi-build HOME="$BUILD/home" "$NODE" "$OPT/releases/.fetch/fetch.mjs" --pin "$OPT/releases/.fetch/pin.json" --check "$1" >>"$OPT/build.log" 2>&1 </dev/null; }
drop_kicad() { rm -rf -- "${OPT:?}/releases/.kicad" "${OPT:?}/releases/.fetch"; }
kicad_libraries() {
  local stage=$1 new=$OPT/releases/.kicad id has
  KICAD_NEW="" KICAD_OF=""
  [ -f "$OPT/releases/.fetch/fetch.mjs" ] || return 0 # a source from before them
  : >"$OPT/build.log"
  for id in $(at current) $(at previous); do
    has=$OPT/releases/$id
    if [ -d "$has/$KICAD/symbols" ] && [ "$(realpath -- "$has/$KICAD")" = "$(realpath -- "$has")/$KICAD" ] && pinned "$has/$KICAD"; then KICAD_OF=$id; return 0; fi
  done
  say "fetching KiCad's symbols and footprints (23 MB)…"
  : >"$OPT/build.log"
  mkdir "$new"
  if as qixi-build HOME="$BUILD/home" "$NODE" "$OPT/releases/.fetch/fetch.mjs" --pin "$OPT/releases/.fetch/pin.json" --out "$stage/$KICAD" >>"$OPT/build.log" 2>&1 </dev/null &&
    as qixi-build tar -C "$stage/$KICAD" -c . 2>>"$OPT/build.log" </dev/null | tar -x --no-same-owner --no-same-permissions -C "$new" 2>>"$OPT/build.log" &&
    [ -z "$(find "$new" \( ! -type f ! -type d -o -type f -links +1 \) -print -quit)" ] &&
    chmod -R u=rwX,go=rX "$new" && pinned "$new"; then KICAD_NEW=$new
  else
    tail -3 "$OPT/build.log" >&2
    rm -rf -- "${OPT:?}/releases/.kicad"
    say "note: KiCad's symbols and footprints couldn't be fetched (above); going on without them. The next update tries again"
  fi
  as qixi-build rm -rf -- "${stage:?}/${KICAD:?}" </dev/null || true
}
# ---- the Arduino tools (Q0113) ----

# Outside the versions: they change far more seldom, and `back` can go on with the newer ones. The build user fetches,
# root keeps a copy that root made. QIXI in that folder says which list it was made from and which parts are in it: uno, pico.
# They come last in an install or an update, when the new version runs: no lack of room or network here can undo that.
ARDUINO=$OPT/arduino ARDUINO_NEW=$OPT/.arduino-new NO_ARDUINO=$ETC/no-arduino
# The parts that are wanted: a server has both.
ARDUINO_PARTS="uno pico"
# "<list> <part>" for each part whose compiler doesn't start on this machine: not fetched again by itself.
ARDUINO_FAILS=$OPT/arduino-fails
pins() { grep -v '^#' "$1" | awk -F '\t' -v s="$SYSTEM" '$3 == s || $3 == "all"'; }
# The settings name other tools: those are somebody's own.
arduino_elsewhere() { [ -f "$ENV_FILE" ] && grep -E '^ARDUINO_(DIRECTORIES_DATA|PACKAGES)=' "$ENV_FILE" | grep -vxF 'ARDUINO_DIRECTORIES_DATA=/opt/qixi/arduino'; }
arduino_named() { grep -qE '^ARDUINO_(DIRECTORIES_DATA|PACKAGES)=' "$ENV_FILE"; }
# A folder that a person filled has no QIXI: with a Pico's compiler in it, no set without one takes its place.
arduino_has() {
  if [ "$1" = pico ] && [ ! -e "$ARDUINO/QIXI" ] && [ -d "$ARDUINO/packages/arduino/tools/arm-none-eabi-gcc" ]; then return 0; fi
  local h; h=$(cat "$ARDUINO/QIXI" 2>/dev/null) || true; [[ " $h " == *" $1 "* ]]
}
# Whether <list> will have something fetched.
arduino_due() {
  [ -f "$1" ] && [ ! -e "$NO_ARDUINO" ] && ! arduino_elsewhere >/dev/null || return 1
  local mark g; mark=$(pins "$1" | sha256sum | cut -c1-64)
  for g in uno pico; do { arduino_has "$mark" && arduino_has $g; } || arduino_fails "$mark" $g || return 0; done
  return 1
}
arduino_fails() { grep -qxF "$1 $2" "$ARDUINO_FAILS" 2>/dev/null; }
compiler_of() { if [ "$1" = uno ]; then echo avr-gcc; else echo arm-none-eabi-gcc; fi; }
# What a fetch or a build of examples leaves, also one that was cut off; and nothing of the build user runs on.
drop_arduino() {
  (end_build) || true
  rm -rf -- "${BUILD:?}/.arduino" "${BUILD:?}/.examples" "${OPT:?}/.arduino-new"
  [ ! -d "$ARDUINO" ] || rm -rf -- "${OPT:?}/.arduino-old"
}
# as the build user, with arduino-cli's folders in $1. Its timeout is one without any data, not of a whole download
# (arduino-cli 1.6.0, internal/cli/configuration/network.go, DownloaderConfig); 60 s unless said.
arduino_as() {
  local work=$1; shift
  as qixi-build HOME="$BUILD/home" ARDUINO_DIRECTORIES_DATA="$work/data" ARDUINO_DIRECTORIES_USER="$work/user" ARDUINO_DIRECTORIES_DOWNLOADS="$work/staging" \
    ARDUINO_UPDATER_ENABLE_NOTIFICATION=false ARDUINO_NETWORK_CONNECTION_TIMEOUT=300s timeout 14400 "$@"
}
# arduino_tools <list>: fetches the parts of the list that aren't there into $ARDUINO_NEW, with those that are. False when
# something is still missing; says why itself.
arduino_tools() {
  local list=$1 mark work=$BUILD/.arduino want="" got="" left="" file sum f g core dirs free need data again="Again: sudo qixi-server arduino"
  [ ! -e "$NO_ARDUINO" ] || return 0
  if arduino_elsewhere >/dev/null; then say "the Arduino tools: $ENV_FILE names your own, so none are fetched"; return 0; fi
  if ! pins "$list" | grep -q '^cli'; then say "note: there are no Arduino tools for $SYSTEM; going on without them"; return 1; fi
  mark=$(pins "$list" | sha256sum | cut -c1-64)
  for g in $ARDUINO_PARTS; do
    if arduino_has "$mark" && arduino_has $g; then continue; fi
    if arduino_fails "$mark" $g; then left="$left $g"; else want="$want $g"; fi
  done
  if [ -n "$left" ]; then say "note: the compiler for$left doesn't start on this machine ($OPT/arduino.log). $again"; fi
  # Another list's need both: the Pico's alone are no set, and a set without them doesn't take the place of one with them.
  if ! arduino_has "$mark" && { [[ $left == *uno* ]] || { [[ $left == *pico* ]] && arduino_has pico; }; }; then return 1; fi
  if [ -z "$want" ]; then [ -z "$left" ]; return; fi
  for f in "$OPT" "$BUILD"; do
    free=$(df -Pk "$f" | awk 'NR==2 {print $4}')
    need=2500000 data=0
    # What the next backup needs stays free.
    if [ "$(stat -c %d "$f")" = "$(stat -c %d "$BACKUPS" 2>/dev/null || stat -c %d "${BACKUPS%/*}" 2>/dev/null)" ]; then data=$(du -sk "$VAR/kb" "$VAR/config" "$VAR/kbs" "$VAR/settings" 2>/dev/null | awk '{s+=$1} END {print s+0}'); fi
    if [ "${free:-0}" -lt $((need + ${data:-0})) ]; then say "note: the Arduino tools need 2.5 GB free for a moment, beside $((${data:-0} / 1024)) MB for the next backup; $f has $((${free:-0} / 1024)) MB. Going on without new ones. $again"; return 1; fi
  done
  say "fetching the Arduino tools for$want from downloads.arduino.cc (about 200 MB for both, some minutes)…"
  IFS=$'\t' read -r _ _ _ file sum < <(pins "$list" | grep '^cli')
  : >"$OPT/arduino.log"
  if mkdir -p "$BUILD/home" && mkdir "$work" && own -h qixi-build:qixi-build "$work" && arduino_as "$work" bash -euc '
    cd "$1"
    mkdir data user staging
    curl -fsSL --proto =https --retry 3 --speed-limit 1 --speed-time 300 -o cli.tar.gz "https://downloads.arduino.cc/arduino-cli/$2"
    echo "$3  cli.tar.gz" | sha256sum -c -
    tar --no-same-owner -xzf cli.tar.gz arduino-cli
    ./arduino-cli core update-index
    ./arduino-cli lib update-index' fetch "$work" "$file" "$sum" >>"$OPT/arduino.log" 2>&1 </dev/null; then
    for g in $want; do
      if pins "$list" | grep "^$g" | arduino_as "$work" bash -euc '
        cd "$1"
        lines=$(cat)
        # Said before the long part, when Arduino has other files by now.
        while IFS=$(printf "\t") read -r _ _ _ file sum; do
          grep -hqF "SHA-256:$sum" data/package_index.json data/library_index.json || { echo "the lists of Arduino name another $file than Qixi does"; exit 1; }
        done <<<"$lines"
        while IFS=$(printf "\t") read -r _ what _; do
          case "$what" in
            "core "*) ./arduino-cli core install "${what#core }" --skip-post-install </dev/null ;;
            "lib "*) ./arduino-cli lib install --no-deps "${what#lib }" </dev/null ;;
          esac
        done <<<"$lines"
        # What was fetched, by our own sums.
        while IFS=$(printf "\t") read -r _ _ _ file sum; do
          for f in "staging/packages/$file" "staging/libraries/$file"; do [ ! -f "$f" ] || break; done
          echo "$sum  $f" | sha256sum -c - || { echo "$file is not the file that Qixi names"; exit 1; }
        done <<<"$lines"' add "$work" >>"$OPT/arduino.log" 2>&1; then got="$got $g"
      else tail -3 "$OPT/arduino.log" >&2; fi
    done
  else tail -3 "$OPT/arduino.log" >&2; fi
  # Without the Uno's there is nothing to put in place; a set without the Pico's never takes the place of one that has it.
  if [ -z "$got" ] || { ! arduino_has "$mark" && { [[ $got != *uno* ]] || { [[ $got != *pico* ]] && arduino_has pico; }; }; }; then
    say "note: the Arduino tools couldn't be fetched (above, and $OPT/arduino.log); going on with what is here. $again"
    return 1
  fi
  # Only what the list names: the cores bring programs for uploading too, which Qixi doesn't use.
  dirs=(arduino-cli libraries library_index.json)
  for g in $got; do
    core=$(pins "$list" | grep "^$g" | cut -f2 | sed -n 's/^core arduino:\([a-z0-9_]*\)@.*/\1/p')
    dirs+=("packages/arduino/hardware/$core" "packages/arduino/tools/$(compiler_of "$g")")
  done
  mkdir "$ARDUINO_NEW" || return 1
  if arduino_has "$mark"; then cp -al "$ARDUINO/." "$ARDUINO_NEW" 2>/dev/null || { rm -rf -- "${OPT:?}/.arduino-new"; cp -a "$ARDUINO" "$ARDUINO_NEW"; } || return 1; rm -f -- "${ARDUINO_NEW:?}/QIXI"; fi
  if ! { arduino_as "$work" bash -euc 'cd "$1"; mkdir -p user/libraries; rm -rf data/libraries; mv user/libraries arduino-cli data/; shift; exec tar -C data -c "$@"' pack "$work" "${dirs[@]}" 2>>"$OPT/arduino.log" </dev/null |
      tar -x --no-same-owner --no-same-permissions -C "$ARDUINO_NEW" 2>>"$OPT/arduino.log" &&
      [ -z "$(find "$ARDUINO_NEW" ! -type f ! -type d ! -type l -print -quit)" ] && links_stay "$ARDUINO_NEW" &&
      chmod -R u=rwX,go=rX "$ARDUINO_NEW"; }; then
    tail -3 "$OPT/arduino.log" >&2
    rm -rf -- "${OPT:?}/.arduino-new"
    say "note: the Arduino tools that came can't be used ($OPT/arduino.log); going on with what is here. $again"
    return 1
  fi
  for g in $got; do
    compiler_starts "$g" && continue
    echo "$mark $g" >>"$ARDUINO_FAILS"
    say "note: the compiler for $g doesn't start on this machine ($OPT/arduino.log)"
    got=${got/ $g/}
    core=$(pins "$list" | grep "^$g" | cut -f2 | sed -n 's/^core arduino:\([a-z0-9_]*\)@.*/\1/p')
    rm -rf -- "${ARDUINO_NEW:?}/packages/arduino/hardware/${core:?}" "${ARDUINO_NEW:?}/packages/arduino/tools/$(compiler_of "$g")"
  done
  if [ -z "$got" ] || { ! arduino_has "$mark" && { [[ $got != *uno* ]] || { [[ $got != *pico* ]] && arduino_has pico; }; }; }; then rm -rf -- "${OPT:?}/.arduino-new"; return 1; fi
  if arduino_has "$mark"; then for g in uno pico; do if arduino_has $g; then got="$got $g"; fi; done; fi
  if ! { echo "$mark$got" >"$ARDUINO_NEW/QIXI" && chmod 644 "$ARDUINO_NEW/QIXI"; }; then rm -rf -- "${OPT:?}/.arduino-new"; return 1; fi
  for g in $ARDUINO_PARTS; do
    [[ $got == *$g* ]] || { say "note: not all of the Arduino tools are there, only those for$got. $again"; return 1; }
  done
}
# A compiler has links to its own libraries; none may lead out of the folder.
links_stay() {
  local l to
  while IFS= read -r -d '' l; do
    to=$(realpath -m -- "$l")
    case "$to" in "$(realpath -- "$1")"/*) ;; *) echo "$l leads to $to" >>"${2:-$OPT/arduino.log}"; return 1 ;; esac
  done < <(find "$1" -type l -print0)
}
compiler_starts() {
  local c; c=$(compiler_of "$1")
  c=$(find "$ARDUINO_NEW/packages/arduino/tools/$c" -path "*/bin/$c" 2>/dev/null | sort | tail -1)
  [ -n "$c" ] && as qixi-build timeout 60 "$c" --version >>"$OPT/arduino.log" 2>&1 </dev/null
}
# The new ones in the place of the old, and named in the settings; Qixi is stopped. A folder that a person filled is kept
# beside it.
arduino_in_place() {
  local aside=""
  if [ -f "$ARDUINO_NEW/QIXI" ]; then
    if [ -d "$ARDUINO" ] && [ ! -e "$ARDUINO/QIXI" ]; then
      aside=$ARDUINO-by-hand-$(date -u +%Y%m%d-%H%M%S)
      mv -T -- "$ARDUINO" "$aside" || return 1
    fi
    rm -rf -- "${OPT:?}/.arduino-old"
    if [ -d "$ARDUINO" ]; then mv -T -- "$ARDUINO" "$OPT/.arduino-old" || return 1; fi
    if ! mv -T -- "$ARDUINO_NEW" "$ARDUINO"; then
      if [ -n "$aside" ]; then mv -T -- "$aside" "$ARDUINO"
      elif [ -d "$OPT/.arduino-old" ]; then mv -T -- "$OPT/.arduino-old" "$ARDUINO"; fi
      return 1
    fi
    [ -z "$aside" ] || say "the Arduino tools that were put there by hand are in $aside now; Qixi doesn't look there (docs/server.md, The Arduino tools, says how to get a library back)"
    rm -rf -- "${OPT:?}/.arduino-old"
  fi
  if [ -f "$ARDUINO/QIXI" ] && ! arduino_named; then
    printf '\n# The Arduino tools that qixi-server fetched (docs/server.md, The Arduino tools).\nARDUINO_DIRECTORIES_DATA=/opt/qixi/arduino\n' >>"$ENV_FILE" || return 1
  fi
}
# ---- what builds for an ESP32 (Q0500) ----

# Beside the Arduino tools and not in them: a server that never asks for it keeps what it has, and neither's list makes the
# other come again. QIXI in the folder: the list it was made from. WANT_ESP32: the owner asked for it.
ESP32=$OPT/esp32 ESP32_NEW=$OPT/.esp32-new WANT_ESP32=$ETC/esp32
ESP32_AGAIN="Again: sudo qixi-server arduino --esp32"
esp32_named() { grep -q '^QIXI_ESP32_TOOLS=' "$ENV_FILE"; }
# Whether <list> will have something fetched.
esp32_due() { [ -f "$1" ] && [ -e "$WANT_ESP32" ] && pins "$1" | grep -q '^tools/esp-x32/' && [ "$(cat "$ESP32/QIXI" 2>/dev/null)" != "$(pins "$1" | sha256sum | cut -c1-64)" ]; }
drop_esp32() { rm -rf -- "${BUILD:?}/.esp32" "${OPT:?}/.esp32-new"; [ ! -d "$ESP32" ] || rm -rf -- "${OPT:?}/.esp32-old"; }
# esp32_tools <the folder of the version that runs>: into $ESP32_NEW, if they are wanted and not there. False when they are
# still missing; says why itself.
esp32_tools() {
  local v=$1 list=$1/server-esp32.tsv work=$BUILD/.esp32 log=$OPT/esp32.log f free need data gcc
  [ -e "$WANT_ESP32" ] || return 0
  if [ ! -f "$list" ]; then say "note: this version knows nothing of the ESP32's tools"; return 1; fi
  if ! pins "$list" | grep -q '^tools/esp-x32/'; then say "note: there is no compiler for the ESP32 for $SYSTEM; going on without it"; return 1; fi
  esp32_due "$list" || return 0
  for f in "$OPT" "$BUILD"; do
    free=$(df -Pk "$f" | awk 'NR==2 {print $4}')
    need=2000000 data=0
    if [ "$(stat -c %d "$f")" = "$(stat -c %d "$BACKUPS" 2>/dev/null || stat -c %d "${BACKUPS%/*}" 2>/dev/null)" ]; then data=$(du -sk "$VAR/kb" "$VAR/config" "$VAR/kbs" "$VAR/settings" 2>/dev/null | awk '{s+=$1} END {print s+0}'); fi
    if [ "${free:-0}" -lt $((need + ${data:-0})) ]; then say "note: the ESP32's tools need 2 GB free for a moment, beside $((${data:-0} / 1024)) MB for the next backup; $f has $((${free:-0} / 1024)) MB. Going on without new ones. $ESP32_AGAIN"; return 1; fi
  done
  say "fetching what builds for an ESP32, from Espressif on github.com (406 MB, some minutes)…"
  : >"$log"
  # The build user fetches, checks and unpacks. Left out: the compiler's libraries for other chips and for picolibc, and the
  # Zigbee stack, which no build here uses.
  if ! { mkdir "$work" && own -h qixi-build:qixi-build "$work" && pins "$list" | as qixi-build HOME="$BUILD/home" timeout 14400 bash -euc '
    cd "$1"
    while IFS=$(printf "\t") read -r into address _ sum; do
      curl -fsSL --proto =https --proto-redir =https --retry 3 --speed-limit 1 --speed-time 300 --max-filesize 500000000 -o archive "$address" </dev/null
      echo "$sum  archive" | sha256sum -c - || { echo "${address##*/} is not the file that Qixi names"; exit 1; }
      mkdir -p "out/$into"
      case "$address" in
        *.zip) "$2" --input-type=module -e "$4" "$3" "out/$into" </dev/null ;;
        *) tar --no-same-owner -xzf archive -C "out/$into" --strip-components=1 --exclude="*/picolibc" --exclude="*esp32s[23]*" ;;
      esac
      rm archive
    done' fetch "$work" "$NODE" "$v/packages/server/src/zip.ts" '
      import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
      import { dirname, join } from "node:path";
      process.on("uncaughtException", (e) => { console.error(e.message); process.exit(1); });
      const [zip, out] = process.argv.slice(1);
      const { readZip } = await import(zip);
      for (const e of readZip(readFileSync("archive"), { entries: 20000, bytes: 1e9 })) {
        const parts = e.name.split("/").slice(1);
        if (e.link || e.name.startsWith("/") || parts.includes("..")) throw new Error(e.name + " is no plain file");
        if (!parts.at(-1) || parts.at(-1).startsWith("libzboss")) continue;
        const to = join(out, ...parts);
        mkdirSync(dirname(to), { recursive: true });
        writeFileSync(to, e.data);
      }' >>"$log" 2>&1; }; then
    tail -3 "$log" >&2
    say "note: what builds for an ESP32 couldn't be fetched (above, and $log); going on with what is here. $ESP32_AGAIN"
    return 1
  fi
  # Root's own copy, as with the Arduino tools.
  gcc=$(pins "$list" | cut -f1 | grep '^tools/esp-x32/')/bin/xtensa-esp-elf-gcc
  if ! { mkdir "$ESP32_NEW" && as qixi-build tar -C "$work/out" -c hardware tools 2>>"$log" </dev/null |
      tar -x --no-same-owner --no-same-permissions -C "$ESP32_NEW" 2>>"$log" &&
      [ -z "$(find "$ESP32_NEW" ! -type f ! -type d ! -type l -print -quit)" ] && links_stay "$ESP32_NEW" "$log" &&
      chmod -R u=rwX,go=rX "$ESP32_NEW" && as qixi-build timeout 60 "$ESP32_NEW/$gcc" --version >>"$log" 2>&1 </dev/null &&
      pins "$list" | sha256sum | cut -c1-64 >"$ESP32_NEW/QIXI" && chmod 644 "$ESP32_NEW/QIXI"; }; then
    tail -3 "$log" >&2
    rm -rf -- "${OPT:?}/.esp32-new"
    say "note: what came for the ESP32 can't be used on this machine ($log); going on with what is here. $ESP32_AGAIN"
    return 1
  fi
}
# Qixi is stopped.
esp32_in_place() {
  if [ -f "$ESP32_NEW/QIXI" ]; then
    rm -rf -- "${OPT:?}/.esp32-old"
    if [ -d "$ESP32" ]; then mv -T -- "$ESP32" "$OPT/.esp32-old" || return 1; fi
    if ! mv -T -- "$ESP32_NEW" "$ESP32"; then [ ! -d "$OPT/.esp32-old" ] || mv -T -- "$OPT/.esp32-old" "$ESP32"; return 1; fi
  fi
  if [ -f "$ESP32/QIXI" ] && ! esp32_named; then
    printf '\n# What builds for an ESP32, fetched by qixi-server (docs/server.md, The ESP32).\nQIXI_ESP32_TOOLS=/opt/qixi/esp32\n' >>"$ENV_FILE" || return 1
  fi
}
esp32_waits() { [ -f "$ESP32_NEW/QIXI" ] || { [ -f "$ESP32/QIXI" ] && ! esp32_named; }; }

# The examples that a version ships without a build (Arduino's Servo library would be in it, D0532) are built here, by
# Qixi's own code, into that version's folder: whoever adds one then has it built. <version's folder>
unbuilt() { local f; for f in "$1"/fixtures/examples/*/program.json; do if [ -f "$f" ] && ! grep -q '"build": {' "$f"; then basename "$(dirname "$f")"; fi; done; }
build_examples() {
  local v=$1 with=("ARDUINO_DIRECTORIES_DATA=$ARDUINO") out=$BUILD/.examples id f x ok rc=0
  [ -n "$(unbuilt "$v")" ] && grep -q -- --out "$v/fixtures/examples/build.ts" 2>/dev/null || return 0
  if arduino_elsewhere >/dev/null; then mapfile -t with < <(grep -E '^ARDUINO_[A-Z_]+=' "$ENV_FILE")
  elif [ ! -f "$ARDUINO/QIXI" ]; then return 0; fi
  for id in $(unbuilt "$v"); do
    x=$v/fixtures/examples/$id ok=0
    rm -rf -- "${BUILD:?}/.examples" "${x:?}/.built" "${x:?}/.program.json"
    # Root reads nothing of the build user's by name: it takes what comes through a pipe, and not much of it.
    if mkdir "$out" "$x/.built" && own -h qixi-build:qixi-build "$out" &&
      (cd "$v" && as qixi-build HOME="$BUILD/home" "${with[@]}" timeout 600 "$NODE" fixtures/examples/build.ts "$id" --out "$out") >"$OPT/examples.log" 2>&1 </dev/null; then
      ok=1
      for f in "$id.hex" "$id.elf"; do as qixi-build head -c 8000000 "$out/built/$f" >"$x/.built/$f" 2>>"$OPT/examples.log" </dev/null && [ -s "$x/.built/$f" ] || ok=0; done
      as qixi-build head -c 1000000 "$out/program.json" >"$x/.program.json" 2>>"$OPT/examples.log" </dev/null && grep -q '"build": {' "$x/.program.json" || ok=0
    fi
    if [ $ok = 1 ] && chmod 755 "$x/.built" && chmod 644 "$x/.built"/* "$x/.program.json" &&
      rm -rf -- "${x:?}/built" && mv -T -- "$x/.built" "$x/built" && mv -f -- "$x/.program.json" "$x/program.json"; then
      say "the example $id is built"
      continue
    fi
    rm -rf -- "${x:?}/.built" "${x:?}/.program.json"
    tail -3 "$OPT/examples.log" >&2 || true
    say "note: the example $id couldn't be built ($OPT/examples.log). Again: sudo qixi-server arduino"
    rc=1
  done
  return $rc
}
# arduino_now <the folder of the version that runs>: both of the above, always asked as a condition, so that nothing in it
# ends the script. 1: something is missing, said already; 2: Qixi doesn't answer since.
arduino_now() {
  local v=$1 rc=0
  [ -f "$v/server-arduino.tsv" ] || return 0 # a version from before them
  trap 'drop_arduino; drop_esp32' EXIT
  if [ ! -e "$ESP32" ] && [ -d "$OPT/.esp32-old" ]; then mv -T -- "$OPT/.esp32-old" "$ESP32" || true; fi
  # A run that died while it put new ones in place.
  if [ ! -e "$ARDUINO" ] && [ -d "$OPT/.arduino-old" ]; then mv -T -- "$OPT/.arduino-old" "$ARDUINO" || true; fi
  drop_arduino; drop_esp32
  arduino_tools "$v/server-arduino.tsv" || rc=1
  trap 'drop_arduino; drop_esp32' EXIT
  esp32_tools "$v" || rc=1
  if esp32_waits || [ -f "$ARDUINO_NEW/QIXI" ] || { [ -f "$ARDUINO/QIXI" ] && ! arduino_named; }; then
    say "Qixi restarts to use the tools that build programs; people using it are cut off for a moment"
    stop
    arduino_in_place || { rc=1; say "note: the Arduino tools couldn't be put in place. Again: sudo qixi-server arduino"; }
    esp32_in_place || { rc=1; say "note: what builds for an ESP32 couldn't be put in place. $ESP32_AGAIN"; }
    start
    trap 'drop_arduino; drop_esp32' EXIT
    answers || rc=2
  fi
  [ $rc = 2 ] || build_examples "$v" || rc=1
  drop_arduino; drop_esp32
  trap - EXIT
  return $rc
}

# What the version that runs uses, in words.
uses() {
  local v=""
  if [ -x "$OPT/current/$ENGINE/niulang-occt-worker" ]; then say "Niulang's engine: native"
  else say "Niulang's engine: WebAssembly (slower; docs/server.md, --engine)"; missing "Niulang's native engine" "$(program_fix engine)"; fi
  if [ -x "$OPT/current/$NGSPICE/bin/ngspice" ]; then
    v=$(as qixi "$OPT/current/$NGSPICE/bin/ngspice" --version 2>/dev/null </dev/null | grep -o 'ngspice-[0-9.]*' | head -1) || true
    say "simulations: Qixi's own ${v:-ngspice, but it gives no answer}"
    [ -n "$v" ] || unsure "whether Qixi's own ngspice works" "sudo runuser -u qixi -- $OPT/current/$NGSPICE/bin/ngspice --version"
  elif command -v ngspice >/dev/null; then
    v=$(as qixi ngspice --version 2>/dev/null </dev/null | grep -o 'ngspice-[0-9.]*' | head -1) || true
    [ -n "$v" ] || unsure "whether this system's ngspice works" "sudo runuser -u qixi -- ngspice --version"
    say "simulations: this system's ${v:-ngspice, but it gives no answer}; Qixi is tested with ngspice-$(listed "$OPT/current" ngspice 4) (docs/server.md, --ngspice)"
    # An Arduino's program runs in a simulation through ngspice's code model d_process; Ubuntu 22.04's ngspice-36 has none.
    local models; models=$(find -L "$R/usr/lib" "$R/usr/local/lib" -path '*/ngspice/digital.cm' -print -quit 2>/dev/null) || true
    if [ -n "$models" ] && ! grep -aq d_process "$models"; then
      say "note: a simulation with an Arduino's program in it doesn't run on this ngspice; the live run in the Code window does"
      missing "Qixi's own ngspice: with this system's no simulation runs that has an Arduino's program in it" "$(program_fix ngspice)"
    else missing "Qixi's own ngspice" "$(program_fix ngspice)"; fi
  else say "simulations: none, there is no ngspice on this machine (docs/server.md)"; missing "ngspice, so nothing can be simulated" "$(if published ngspice; then update_line; else printf 'sudo apt-get install ngspice && sudo systemctl restart qixi'; fi)"; fi
  # Said by Qixi itself when it starts, from inside its service: whether the sandbox works there (Q0095).
  local said=$CACHE; if walled; then said=$KB_CACHES/shared; fi # with walls the shared one says it, in its own cache
  v=$(as "$(reader "$said")" head -c 600 "$said/simulations/sandbox.txt" 2>/dev/null </dev/null | head -1 | tr -d '\000-\037') || true
  if ! command -v bwrap >/dev/null; then say "simulations are off: they need bubblewrap, which isn't installed (docs/server.md, Simulations)"; missing "bubblewrap, so nothing can be simulated" "$(sandbox_fix)"
  elif [[ $v == "SIMULATIONS ARE OFF"* ]]; then say "$v"; missing "a sandbox that works, so nothing can be simulated" "$(sandbox_fix)"
  elif [[ $v == "simulations run in a sandbox"* ]]; then say "$v"
  else say "${v:-whether simulations run in a sandbox: Qixi has not said yet}"; unsure "whether simulations run in their sandbox (Qixi says it after a start)" "sudo systemctl restart qixi && sleep 10 && sudo qixi-server status"; fi
  if ! as qixi python3 -c 'import numpy' >/dev/null 2>&1 </dev/null; then say "Python with numpy: none"; missing "Python with numpy, for scripts in simulation outputs" "sudo apt-get install python3-numpy"; fi
}
# What isn't there, each with the one line that adds it: collected while the rest is said, and said at the end.
# What couldn't be found out is told apart from it, with the line that says more.
MISSING=() UNSURE=()
missing() { MISSING+=("$1"$'\n'"$2"); }
unsure() { UNSURE+=("$1"$'\n'"$2"); }
all_missing() {
  local m
  if [ ${#MISSING[@]} != 0 ]; then
    say "missing (${#MISSING[@]}), each with the line that adds it:"
    for m in "${MISSING[@]}"; do say "  - ${m%%$'\n'*}"; say "      ${m#*$'\n'}"; done
  fi
  if [ ${#UNSURE[@]} != 0 ]; then
    say "not known (${#UNSURE[@]}), each with the line that says more:"
    for m in "${UNSURE[@]}"; do say "  - ${m%%$'\n'*}"; say "      ${m#*$'\n'}"; done
  fi
  if [ $((${#MISSING[@]} + ${#UNSURE[@]})) = 0 ]; then say "nothing is missing: programs, libraries, tools and examples are all there"; fi
}
# The folder the version that runs was made from, when it is still there.
source_of() { local f; f=$(sed -n 's/^from=//p' "$OPT/current/RELEASE" 2>/dev/null) || true; if [ -f "$f/scripts/server-setup.sh" ]; then printf '%s' "$f"; else printf '<folder with the source>'; fi; }
update_line() { local f; f=$(source_of); printf 'sudo %s/scripts/server-setup.sh update --from %s' "$f" "$f"; }
published() {
  [ -n "$(listed "$OPT/current" "$1" 5)" ] && { [ "$1" != engine ] || [ "$(listed "$OPT/current" engine 4)" = "$(made_from "$OPT/current")" ]; }
}
program_fix() {
  if published "$1"; then update_line
  else printf 'no build for %s is published for this version. With a file: %s --%s <file>' "$SYSTEM" "$(update_line)" "$1"; fi
}
sandbox_fix() {
  if ! command -v bwrap >/dev/null; then printf 'sudo apt-get install bubblewrap && sudo systemctl restart qixi'
  elif [ "$(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then
    printf "sudo sh -c 'install -m 644 /opt/qixi/current/scripts/server-bwrap.apparmor /etc/apparmor.d/qixi-bwrap && apparmor_parser -r /etc/apparmor.d/qixi-bwrap && systemctl restart qixi'"
  else printf 'docs/server.md, Simulations'; fi
}

# What Qixi finds of KiCad's libraries and the Arduino tools on this machine, asked of Qixi's own code with its settings.
found_here() {
  local out l id own="" line="sudo qixi-server arduino"
  # `qixi-server arduino` fetches nothing while the settings name a folder of somebody's own.
  if arduino_elsewhere >/dev/null; then own=" ($ENV_FILE names a folder of your own, where they aren't; this takes that line out and fetches Qixi's)" line="sudo sed -i -E '/^ARDUINO_(DIRECTORIES_DATA|PACKAGES)=/d' $ENV_FILE && sudo qixi-server arduino"; fi
  out=$(cd "$OPT/current" && as qixi HOME="$VAR/home" ENV_FILE="$ENV_FILE" "$NODE" --input-type=module -e '
    import { existsSync, readFileSync } from "node:fs";
    if (!existsSync("packages/server/src/kicad-libraries.ts")) process.exit(0);
    const said = Object.fromEntries(readFileSync(process.env.ENV_FILE, "utf8").split("\n").filter((l) => /^[A-Z]\w*=/.test(l)).map((l) => l.split(/=(.*)/s).slice(0, 2)));
    const env = { HOME: process.env.HOME, PATH: process.env.PATH, ...said };
    const { kicadLibraryFolder } = await import(process.cwd() + "/packages/server/src/kicad-libraries.ts");
    for (const kind of ["symbols", "footprints"]) {
      const f = kicadLibraryFolder(kind, env);
      console.log(`KiCad ${kind}: ${f ? f.dir : "none (docs/server.md, KiCad symbols and footprints)"}`);
    }
    const none = "none (docs/server.md, The Arduino tools)";
    const { findToolchain } = await import(process.cwd() + "/packages/server/src/code/build.ts");
    const t = await findToolchain(env);
    console.log(`Arduino tools: ${typeof t === "string" ? none : t.label}`);
    if (!existsSync("packages/server/src/code/build-pico.ts")) process.exit(0);
    const { findPicoToolchain } = await import(process.cwd() + "/packages/server/src/code/build-pico.ts");
    const p = await findPicoToolchain(env);
    console.log(`Pico tools: ${typeof p === "string" ? none : p.label}`);
    if (!existsSync("packages/server/src/code/build-esp32.ts")) process.exit(0);
    const { findEsp32Toolchain } = await import(process.cwd() + "/packages/server/src/code/build-esp32.ts");
    const e = await findEsp32Toolchain(env);
    console.log(`ESP32 tools: ${typeof e === "string" ? "none (docs/server.md, The ESP32)" : e.label}`);' 2>"$OPT/status.log" </dev/null) || { out="KiCad's libraries and the Arduino tools: Qixi's code couldn't be asked"; unsure "whether KiCad's libraries and the Arduino tools are there" "sudo cat $OPT/status.log"; }
  [ -z "$out" ] || while IFS= read -r l; do
    say "$l"
    case "$l" in
      "KiCad "*": none ("*) missing "${l%%:*}" "$(update_line)" ;;
      "Arduino tools: none ("*) missing "the Arduino tools, so no sketch can be built$own" "$line" ;;
      "Pico tools: none ("*) missing "what builds a program for a Pico$own" "$line" ;;
      "ESP32 tools: none ("*) [ ! -e "$WANT_ESP32" ] || missing "what builds a program for an ESP32" "sudo qixi-server arduino --esp32" ;;
    esac
  done <<<"$out"
  id=$(unbuilt "$OPT/current" | tr '\n' ' ')
  if [ -n "$id" ]; then say "examples without a build: $id"; missing "a build of the examples ${id% }${own:+ (the folder of your own has to have the Servo library)}" "sudo qixi-server arduino"
  elif [ -d "$OPT/current/fixtures/examples" ]; then say "examples: all of them come built"; fi
}

# git in the checkout $1, as the person it belongs to: a checkout's own settings can name programs that git runs.
git_in() {
  local dir=$1 owner; shift
  owner=$(stat -c %U "$dir/.git")
  as "$owner" git -c safe.directory="$dir" -C "$dir" "$@"
}
# Builds the source folder $1, with the engine and the ngspice in the files $2 and $3 if given ($4: unlisted ones too),
# into a new version; its id is in $ID.
ID=""
build() {
  local from=$1 engine=${2:-} ngspice=${3:-} unlisted=${4:-} commit="" stage taken engine_of ngspice_of d p
  if [ -n "$engine" ]; then [ -f "$engine" ] && gzip -t "$engine" 2>/dev/null || die "--engine $engine isn't a .tar.gz file"; fi
  if [ -n "$ngspice" ]; then [ -f "$ngspice" ] && gzip -t "$ngspice" 2>/dev/null || die "--ngspice $ngspice isn't a .tar.gz file"; fi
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
  drop_kicad
  # Of an Arduino fetch that was cut off: room this build may need.
  rm -rf -- "${BUILD:?}/.arduino" "${BUILD:?}/.examples" "${OPT:?}/.arduino-new" "${BUILD:?}/.esp32" "${OPT:?}/.esp32-new"
  trap 'drop_kicad; end_build' EXIT # interrupted from here on, nothing of the build runs on
  mkdir "$stage"
  if [ -n "$commit" ]; then git_in "$from" archive HEAD | tar -x -C "$stage"
  else tar -C "$from" --exclude=node_modules --exclude=dist -c . | tar -x --no-same-owner -C "$stage"; fi
  # A source folder's vendor can be a link to somewhere else, where nothing may be removed.
  for d in vendor "$KICAD"; do if [ -L "$stage/$d" ]; then rm -- "$stage/$d"; fi; done
  rm -rf -- "${stage:?}/${ENGINE:?}" "${stage:?}/vendor/ngspice"
  # Kept aside before any package's code runs: root runs this file every night (the backup), so it is the source's own
  # and never what the build left in its place.
  if [ ! -f "$stage/scripts/server-setup.sh" ] || [ -L "$stage/scripts/server-setup.sh" ]; then
    rm -rf -- "${BUILD:?}/${ID:?}"
    die "$from has no scripts/server-setup.sh; nothing else has changed"
  fi
  cp -- "$stage/scripts/server-setup.sh" "$OPT/releases/.command"
  # Root's too, for a server where each knowledge base is a Linux user of its own (Q0144).
  rm -f -- "$OPT/releases/.helper"
  if [ -f "$stage/scripts/qixi-helper.sh" ] && [ ! -L "$stage/scripts/qixi-helper.sh" ]; then cp -- "$stage/scripts/qixi-helper.sh" "$OPT/releases/.helper"; fi
  if [ -f "$stage/scripts/fetch-kicad-libraries.mjs" ] && [ ! -L "$stage/scripts/fetch-kicad-libraries.mjs" ] &&
    [ -f "$stage/scripts/kicad-libraries.json" ] && [ ! -L "$stage/scripts/kicad-libraries.json" ]; then
    mkdir "$OPT/releases/.fetch"
    # Readable to the build user, whatever the source's own modes are.
    install -m 644 -- "$stage/scripts/fetch-kicad-libraries.mjs" "$OPT/releases/.fetch/fetch.mjs"
    install -m 644 -- "$stage/scripts/kicad-libraries.json" "$OPT/releases/.fetch/pin.json"
  fi
  for d in arduino esp32; do
    rm -f -- "$OPT/releases/.$d.tsv"
    if [ -f "$stage/scripts/server-$d.tsv" ] && [ ! -L "$stage/scripts/server-$d.tsv" ]; then cp -- "$stage/scripts/server-$d.tsv" "$OPT/releases/.$d.tsv"; fi
  done
  own -R qixi-build:qixi-build "$stage"
  PUT=""
  for p in engine ngspice; do
    if ! put "$p" "$stage" "${!p}" "$unlisted"; then
      end_build
      drop_kicad
      rm -rf -- "${BUILD:?}/${ID:?}"
      die "$WHY; nothing else has changed"
    fi
  done
  kicad_libraries "$stage"
  engine_of=$(having engine "$stage") ngspice_of=$(having ngspice "$stage") # before any package's code runs
  say "building $ID (some minutes)…"
  # Not as root: packages' code runs here. Electron's program (the desktop app's) isn't fetched. The packages are copied:
  # pnpm's own way, links to its store, would hand the running version's files to the build user at the next update.
  if ! as qixi-build HOME="$BUILD/home" CI=1 ELECTRON_SKIP_BINARY_DOWNLOAD=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 bash -euc '
    cd "$1"
    pnpm install --frozen-lockfile --package-import-method=copy
    pnpm --filter @qixi/server-app build:pages
    node apps/qixi/src/build-node.ts --release --quiet' build "$stage" >"$OPT/build.log" 2>&1; then
    end_build
    drop_kicad
    tail -20 "$OPT/build.log" >&2
    rm -rf -- "${BUILD:?}/${ID:?}"
    die "the build failed ($OPT/build.log); nothing else has changed"
  fi
  # Out of the build user's reach first, then root's, and only then does root write into it: a package could have left a
  # link named RELEASE.
  end_build
  trap drop_kicad EXIT
  taken=$OPT/releases/.taking
  rm -rf -- "${OPT:?}/releases/.taking"
  mv -T "$stage" "$taken"
  [ -d "$taken" ] && [ ! -L "$taken" ] || die "the build left no folder; nothing else has changed"
  own -R root:root "$taken"
  # Again, now that it owns nothing here: what it started meanwhile (its own cron jobs) may hold a file open or have added one.
  end_build
  trap drop_kicad EXIT
  [ -n "$R" ] || [ -z "$(find "$taken" ! -user root -print -quit)" ] || die "the build user still changed files of $ID; nothing else has changed"
  chmod -R u=rwX,go=rX "$taken"
  rm -rf -- "${taken:?}/RELEASE" "${taken:?}/qixi-server" "${taken:?}/qixi-helper" "${taken:?}/server-arduino.tsv" "${taken:?}/server-esp32.tsv"
  # As the script itself: the source's own, not what a package left in its place.
  for d in arduino esp32; do
    if [ -f "$OPT/releases/.$d.tsv" ]; then mv -T -- "$OPT/releases/.$d.tsv" "$taken/server-$d.tsv"; chmod 644 "$taken/server-$d.tsv"; fi
  done
  mv -T -- "$OPT/releases/.command" "$taken/qixi-server"
  chmod 755 "$taken/qixi-server"
  if [ -f "$OPT/releases/.helper" ]; then mv -T -- "$OPT/releases/.helper" "$taken/qixi-helper"; chmod 755 "$taken/qixi-helper"; fi
  printf 'id=%s\nfrom=%s\nbuilt=%s\n' "$ID" "$from" "$(date -u +%FT%TZ)" >"$taken/RELEASE"
  # The engine of an earlier version, when this one's is made from the same files: compared again, as packages ran since.
  if [[ $PUT != *" engine "* ]]; then
    # Only into the version's own folder: a package could have left a link on the way there.
    if [ -n "$engine_of" ] && [ "$(realpath -- "$taken/$NATIVE" 2>/dev/null)" = "$(realpath -- "$taken")/$NATIVE" ] && rm -rf -- "${taken:?}/${ENGINE:?}" &&
      diff -rq --exclude=build-source "$OPT/releases/$engine_of/$NATIVE" "$taken/$NATIVE" >/dev/null; then cp -a "$OPT/releases/$engine_of/$ENGINE" "$taken/$ENGINE"
    elif [ -n "$(at current)" ] && [ -x "$OPT/current/$ENGINE/niulang-occt-worker" ]; then
      say "note: Niulang's native engine has changed in this version: give the new one with --engine. Until then it uses WebAssembly, which is slower"
    fi
  fi
  # Its ngspice too: any Qixi can use it. Nothing in vendor/ is the source's, so what a package left there goes.
  if [[ $PUT != *" ngspice "* ]]; then
    rm -rf -- "${taken:?}/vendor"
    if [ -n "$ngspice_of" ]; then
      mkdir -p "$taken/vendor/ngspice"
      cp -a "$OPT/releases/$ngspice_of/$NGSPICE" "$taken/$NGSPICE"
    fi
  fi
  # KiCad's libraries: these, whatever a package left there. The same ones as another version's take no second room.
  if [ -L "$taken/vendor" ]; then rm -- "$taken/vendor"; fi
  rm -rf -- "${taken:?}/${KICAD:?}"
  if [ -n "$KICAD_NEW" ]; then mkdir -p "$taken/vendor"; mv -T "$KICAD_NEW" "$taken/$KICAD"
  elif [ -n "$KICAD_OF" ]; then
    mkdir -p "$taken/vendor"
    cp -al "$OPT/releases/$KICAD_OF/$KICAD" "$taken/$KICAD" 2>/dev/null || { rm -rf -- "${taken:?}/${KICAD:?}"; cp -a "$OPT/releases/$KICAD_OF/$KICAD" "$taken/$KICAD"; }
  fi
  mv -T "$taken" "$OPT/releases/$ID"
  drop_kicad
  trap - EXIT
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

# It runs or is just starting: a backup starts it again.
wanted() {
  if [ -n "$R" ]; then [ ! -e "$R/off" ]; return; fi # what the test says
  case "$(systemctl show -p ActiveState --value qixi.service)" in active|activating|reloading) ;; *) return 1 ;; esac
}
running() {
  if [ -n "$R" ]; then [ -e "$R/running" ]; return; fi # what the test says
  systemctl is-active --quiet qixi.service
}
# Between the two, whatever ends the script (an error, Ctrl-C, a lost connection), Qixi runs again.
stop() { trap 'drop_unfinished; start' EXIT; halt; }
# Also when Qixi doesn't seem to run: it may be starting, or a knowledge base's process may be left of it, and none may be there while folders change hands.
halt() {
  sys systemctl stop qixi.service
  if walled || some_walls; then sys systemctl stop qixi-helper.socket 'qixi-helper@*.service' 'qixi-kb@*.service'; fi
  nobody_left
  hold_folders
  nobody_left # who held the folders meanwhile may have started some
  gather
}
# Until Qixi starts again: whoever starts it meanwhile (systemd, somebody at the terminal) waits in `spread` until the folders are as they should be.
hold_folders() { roots_own "$OPT/.folders"; exec 7>"$OPT/.folders"; flock -w 800 7 || die "the knowledge bases' folders are being given to their users just now: try again"; }
free_folders() { { flock -u 7; exec 7>&-; } 2>/dev/null || true; }
# paths_there <unit> [<id>]: for a rehearsal: systemd starts nothing of a unit that names a folder which isn't there, unless a "-" is before it.
paths_there() {
  local line p id=${2:-} all=()
  while read -r line; do
    line=${line#*=}
    if [ -z "$line" ]; then all=(); continue; fi # as systemd: an empty one forgets those before
    for p in $line; do all+=("$p"); done
  done < <(cat "$UNITS/$1" "$UNITS/$1.d"/*.conf 2>/dev/null | grep -E '^(ReadWritePaths|ReadOnlyPaths|InaccessiblePaths|BindPaths|BindReadOnlyPaths)=')
  for p in ${all[@]+"${all[@]}"}; do
    # /run/qixi/<id> and /run/qixi-views/<id> are made by the helper, just before.
    case "$p" in -*|/run/qixi/%i|/run/qixi-views/%i:/run) continue ;; esac
    [ -e "$R${p//%i/$id}" ] || die "$1 names ${p//%i/$id}, which isn't there: systemd wouldn't start it (226/NAMESPACE)"
  done
}
# reset-failed: after a version that kept crashing, systemd refuses to start the service again for minutes, the good
# version too. A start that fails isn't the end of the script: `answers` decides.
start() {
  trap drop_unfinished EXIT
  rm -f -- "$VAR/config/started.json" # what the front of the start before said
  sys systemctl reset-failed qixi.service || true
  free_folders
  if [ -n "$R" ]; then # systemd's part, before Qixi (write_walls)
    paths_there qixi.service; nobody_left; hold_folders; spread; free_folders
    local each; if walled; then for each in $(kb_ids); do paths_there qixi-kb@.service "$each"; done; fi
  fi
  sys systemctl start qixi.service || true
}
# Qixi answers: the public name gets the sign-in refusal, another name none of it.
answers() {
  if [ -n "$R" ]; then # what the test says of this version
    [ "$(cat "$R/broken" 2>/dev/null)" != "$(at current)" ] && { ! several || shared_opens || [ $? = 2 ]; }
    return
  fi
  local port host i
  port=$(setting QIXI_PORT); host=$(setting QIXI_PUBLIC_URL); host=${host#https://}; host=${host%/}
  code() { curl -s --noproxy '*' -o /dev/null -m 5 -w '%{http_code}' -H "Host: $1" "http://127.0.0.1:$port/api/whoami" || true; }
  # Up to three minutes: the first start of a version may bring the knowledge base to its format.
  for i in $(seq 1 90); do
    if [ "$(code "$host")" = 403 ] && [ "$(code "not-$host")" = 421 ]; then
      several || return 0
      # With several, that was the front alone: a version has to open a knowledge base too.
      if shared_opens; then return 0; elif [ $? = 1 ]; then return 1; fi
    fi
    systemctl is-failed --quiet qixi.service && return 1
    sleep 2
  done
  return 1
}

# ---- several knowledge bases (Q0112, Q0119) ----

# As Qixi reads it (packages/server/src/several.ts).
several() { case "$(setting QIXI_SEVERAL_KBS)" in ""|0) return 1 ;; esac; }
# This script looks after /var/lib/qixi/kbs. Elsewhere the service may not write, and a backup would leave out what is there without a word.
kbs_elsewhere() {
  local dir; dir=$(setting QIXI_KBS_DIR)
  case "${dir%/}" in ""|/var/lib/qixi/kbs) return 1 ;; esac
  echo "QIXI_KBS_DIR in /etc/qixi/server.env is $dir, and this script looks after knowledge bases in /var/lib/qixi/kbs only: move the folder there and take the line out" >&2
}
# What in the settings folder is the server's own: who may sign in, which knowledge bases there are. As apps/qixi/src/front/own-settings.ts has
# it (a test compares them). The rest is the shared one's, in config/kbs/shared once Qixi ran with several (Q0144).
FRONT_FILES=(access.json access-ids.json leaving.json accounts.json account-pictures asks.json notices.json sign-in-with.json knowledge-bases.json started.json own-keys-left carrying discord safety.json reports.json reports kbs)
is_fronts() { local f; for f in "${FRONT_FILES[@]}"; do case "$1" in "$f"|"$f".*) return 0 ;; esac; done; return 1; }
knows_apart() { [ -f "$OPT/releases/$1/apps/qixi/src/front/own-settings.ts" ]; }
# one_folder: the shared one's settings back among the server's, for a version that knows one folder only. Qixi is stopped. A process writes in
# that folder: a list of people that it made up there stays where it is.
one_folder() {
  local own=$VAR/config/kbs/shared n
  [ ! -L "$VAR/config/kbs" ] && [ ! -L "$own" ] || { echo "qixi-server: $own is a link: it has to be a folder" >&2; return 1; }
  [ -d "$own" ] || return 0
  while IFS= read -r -d '' n; do
    if is_fronts "$n" || [ -e "$VAR/config/$n" ] || [ -L "$VAR/config/$n" ]; then say "left in $own: $n"; continue; fi
    as qixi mv -n -- "$own/$n" "$VAR/config/$n" || return 1
  done < <(cd / && as qixi find "$own" -mindepth 1 -maxdepth 1 -printf '%f\0')
  as qixi rmdir -- "$own" 2>/dev/null || true
}

# for_newer <version>: before going back to it. A version from before Q0420 takes what people said once and their reports for Global's settings, one from
# before Q0400 whose account is being deleted, and moves
# them into Global's folder, where its process could change them. So they go under a name that every version leaves with the server's own; a version that knows
# them has them back at its start (packages/server/src/safety/kept.ts). Qixi is stopped.
FOR_NEWER=access.json.for-a-newer-version
for_newer() {
  local f to=$VAR/config/$FOR_NEWER own=$OPT/releases/$1/apps/qixi/src/front/own-settings.ts
  [ -f "$own" ] || return 0 # it moves nothing
  for f in safety.json reports.json reports leaving.json; do
    [ -e "$VAR/config/$f" ] || continue
    if grep -qF "\"$f\"" "$own"; then continue; fi
    as qixi mkdir -p -m 700 -- "$to" || return 1
    # Left there from an earlier time: what is newer counts, and nothing is thrown away.
    [ ! -e "$to/$f" ] || as qixi mv -T -- "$to/$f" "$to/$f.before-$(date -u +%Y%m%d%H%M%S)-$RANDOM" || return 1
    as qixi mv -T -- "$VAR/config/$f" "$to/$f" || return 1
  done
}

# ---- a Linux user for each knowledge base (Q0144) ----
# While Qixi runs, each one's folders are its own user's: kb or kbs/<id>, settings/<id>, homes/<id>, carry/<id>. This script knows them as they were
# before, all of them Qixi's user's and the settings in config/kbs/<id>: `gather` makes them so whenever it stops Qixi, and `spread` gives them out again
# at each start (qixi.service runs it as root, before Qixi). So a backup, a restore and an older version have the layout they always had.

walled() { [ "$(setting QIXI_KB_USERS)" = 1 ]; }
WALL_FILES=("$UNITS/qixi.service.d/users.conf" "$UNITS/qixi-kb@.service" "$UNITS/qixi-helper.socket" "$UNITS/qixi-helper@.service" "$UNITS/qixi-kbs.slice" "$ETC/walls.nft")
# Some file of them is there: also after a change that was cut off.
some_walls() { local f; for f in "${WALL_FILES[@]}"; do if [ -e "$f" ]; then return 0; fi; done; return 1; }
files_whole() { local f; for f in "${WALL_FILES[@]}"; do [ -s "$f" ] || return 1; done; }
# All of it is there and only the line in server.env isn't (a change cut off just before it, or somebody took it out): the walls count, and the line comes back.
forgot_only() { [ -z "$(setting QIXI_KB_USERS)" ] && files_whole; }
# Only `back`, an update that failed and `kbs apart` take walls down. Whoever else meets them half there leaves them.
no_half() {
  if ! walled && some_walls && ! forgot_only; then die "the walls between knowledge bases are half there, so nothing has changed. To have them: sudo qixi-server kbs apart. To be without: sudo qixi-server kbs apart off"; fi
}
has_nft() { if [ -n "$R" ]; then [ ! -e "$R/no-nft" ]; else command -v nft >/dev/null; fi; } # what the test says
# nobody_left: no process of a knowledge base's user runs, in its unit or anywhere else on the machine. One that got out of its unit (as a user whose
# programs systemd keeps running, "linger", or however) goes on when the unit ends, and could swap a folder for a link while root changes owners in it.
nobody_left() {
  local id u uids="" i left=""
  if [ -n "$R" ]; then
    for id in $(kb_users); do sys loginctl disable-linger "$(user_of "$id")"; done
    [ ! -e "$R/left" ] || die "processes of the knowledge bases' users don't end ($(cat "$R/left")): nothing is changed while they run" # what the test says
    return 0 # a bare one, while the script ends over a failure, would be that failure
  fi
  for id in $(kb_users); do
    u=$(user_of "$id"); i=$(id -u "$u") || continue
    if [ -e "/var/lib/systemd/linger/$u" ]; then
      echo "qixi-server: $u had itself kept running outside its unit, which no part of Qixi does: look at $id" >&2
      loginctl disable-linger "$u" || true; rm -f -- "/var/lib/systemd/linger/$u"
    fi
    if [ -e "/sys/fs/cgroup/user.slice/user-$i.slice" ]; then systemctl stop "user@$i.service" "user-$i.slice" || true; fi
    uids+=${uids:+,}$i
  done
  [ -n "$uids" ] || return 0
  for i in $(seq 1 50); do
    # By their real user and by the one they act as; one that has ended and waits for its parent is none.
    left=$(ps -o pid=,stat= -u "$uids" -U "$uids" | awk '$2 !~ /^Z/ {print $1}') || true
    [ -n "$left" ] || return 0
    pkill -KILL -u "$uids" || true; pkill -KILL -U "$uids" || true
    sleep 0.2
  done
  die "processes of the knowledge bases' users don't end ($(tr '\n' ' ' <<<"$left")): nothing is changed while they run"
}
knows_users() { [ -f "$OPT/releases/$1/qixi-helper" ]; }
user_of() { echo "qixi-kb-$1"; }
# The user a knowledge base's folder belongs to, to read as nobody else; Qixi's own when it is anybody's else.
reader() {
  local u=qixi
  [ -n "$R" ] || u=$(stat -c %U -- "$1" 2>/dev/null) || u=qixi
  case "$u" in qixi-kb-*) echo "$u" ;; *) echo qixi ;; esac
}
kb_ids() { local d id; echo shared; for d in "$VAR"/kbs/*/; do id=$(basename "$d"); if has_id "$id" && [ ! -L "$VAR/kbs/$id" ]; then echo "$id"; fi; done; }
folder_of() { if [ "$1" = shared ]; then echo "$VAR/kb"; else echo "$VAR/kbs/$1"; fi; }
# out_of_the_way <path>: something is there already, which nobody expects: kept, never written over.
out_of_the_way() {
  local to; [ -e "$1" ] || [ -L "$1" ] || return 0
  to=$VAR/replaced-$(date -u +%Y%m%d-%H%M%S)-settings
  mkdir -p -m 700 "$to" && mv -- "$1" "$to/$(basename "$(dirname "$1")")-$(basename "$1")-$RANDOM" && say "what was in $1 is in $to"
}
gather() {
  local d id
  [ -d "$VAR/settings" ] || return 0
  [ ! -L "$VAR/config/kbs" ] || { echo "qixi-server: $VAR/config/kbs is a link: it has to be a folder" >&2; return 1; }
  mkdir -p -m 700 "$VAR/config/kbs"
  for d in "$VAR"/settings/*/; do
    id=$(basename "$d"); [ "$id" = shared ] || has_id "$id" || continue
    [ ! -L "$VAR/settings/$id" ] || continue
    out_of_the_way "$VAR/config/kbs/$id" && mv -T -- "$VAR/settings/$id" "$VAR/config/kbs/$id" || return 1
  done
  # -h: what a link leads to isn't touched. Nobody but root runs here now.
  for d in kb kbs config; do [ ! -d "$VAR/$d" ] || own -hR qixi:qixi "$VAR/$d"; done
  [ ! -d "$VAR/kbs" ] || chmod 700 "$VAR/kbs"
}
spread() {
  if ! walled && forgot_only; then
    echo "qixi-server: QIXI_KB_USERS=1 wasn't in /etc/qixi/server.env and the walls between knowledge bases are there: the line is back" >&2
    printf 'QIXI_KB_USERS=1\n' >>"$ENV_FILE"
  fi
  if ! walled; then
    # Without the setting Qixi couldn't write into its folders. Said here, in its log, and not found out by people.
    if some_walls; then die "each knowledge base has a user of its own here, and /etc/qixi/server.env says otherwise (QIXI_KB_USERS), so Qixi doesn't start. To have them: sudo qixi-server kbs apart. To be without: sudo qixi-server kbs apart off"; fi
    return 0
  fi
  local d n id u all top=(settings homes carry kbs)
  # When Qixi itself crashed, systemd starts it again and theirs may still run, or not want to end. Whoever can write in a folder while root changes
  # owners in it could put a link in the way.
  sys systemctl stop 'qixi-helper@*.service' 'qixi-kb@*.service' || die "a knowledge base's process doesn't end"
  nobody_left
  [ ! -L "$VAR/config" ] && [ ! -L "$VAR/config/kbs" ] || die "$VAR/config and the kbs in it have to be folders, not links"
  for d in "${top[@]/#/$VAR/}" "$KB_CACHES" "$RUN"; do mkdir -p "$d"; own root:root "$d"; chmod 711 "$d"; done
  for d in "$VAR"/config/kbs/*/; do
    id=$(basename "$d"); [ "$id" = shared ] || has_id "$id" || continue
    [ ! -L "$VAR/config/kbs/$id" ] || continue
    out_of_the_way "$VAR/settings/$id" && mv -T -- "$VAR/config/kbs/$id" "$VAR/settings/$id" || die "the settings of $id couldn't be given to its user"
  done
  # What isn't the server's own is the shared one's: after a backup was put back, and on a server that had one knowledge base.
  mkdir -p -m 700 "$VAR/settings/shared"
  while IFS= read -r -d '' n; do
    if is_fronts "$n"; then continue; fi
    out_of_the_way "$VAR/settings/shared/$n" && mv -- "$VAR/config/$n" "$VAR/settings/shared/$n" || die "Global's settings couldn't be given to its user"
  done < <(find "$VAR/config" -mindepth 1 -maxdepth 1 -printf '%f\0')
  # At each start, so that a machine that got more memory, or a changed setting, needs a restart and no more.
  shares >"$RUN/shares.env.new"; chmod 644 "$RUN/shares.env.new"; mv -f -- "$RUN/shares.env.new" "$RUN/shares.env"
  sys systemctl set-property --runtime qixi-kbs.slice "MemoryMax=$(sed -n 's/^QIXI_KBS_MEMORY_MB=//p' "$RUN/shares.env")M" ||
    echo "qixi-server: what the knowledge bases may take together couldn't be set: it is 80 % of the memory (qixi-kbs.slice)" >&2
  all=$(kb_ids)
  : >"$RUN/found.new"; own root:qixi "$RUN/found.new"; chmod 640 "$RUN/found.new"
  for id in $all; do
    u=$(user_of "$id")
    # Its user, then what is in its folders, while each is root's and closed; the folder itself last (chown -R ends with it). And chown -R goes from folder
    # to folder without looking a path up again, so a link put in the way leads it nowhere.
    n=$(echo "user $id" | "$OPT/current/qixi-helper" ${R:+--rehearse "$R"}) || true
    if [ "$n" != ok ]; then echo "qixi-server: $id won't open: ${n#no }" >&2; continue; fi
    for d in "$(folder_of "$id")" "$VAR/settings/$id" "$VAR/homes/$id" "$KB_CACHES/$id"; do
      if [ -L "$d" ] || [ ! -d "$d" ]; then continue; fi
      own -h root:root "$d"; chmod 700 "$d"
      own -hR "$u:$u" "$d" || echo "qixi-server: $id may not open: not everything in $d could be given to its user" >&2
    done
    # The folders that aren't there yet. One that can't be made ready doesn't open; the others do.
    n=$(echo "make $id" | "$OPT/current/qixi-helper" ${R:+--rehearse "$R"}) || true
    if [ "$n" != ok ]; then echo "qixi-server: $id won't open: ${n#no }" >&2; continue; fi
    find "${VAR:?}/carry/$id" -mindepth 1 -delete || true # left when the server was cut off
    found_line "$id" >>"$RUN/found.new"
  done
  mv -f -- "$RUN/found.new" "$RUN/found"
  # Users of ones that are gone for good.
  while read -r id; do
    if [ "$id" = shared ] || ! has_id "$id" || grep -qxF "$id" <<<"$all"; then continue; fi
    rm -rf --one-file-system -- "${VAR:?}/homes/$id"
    n=$(echo "remove $id" | "$OPT/current/qixi-helper" ${R:+--rehearse "$R"}) || true
    [ "$n" = ok ] || echo "qixi-server: the user of $id, which is gone, stays: ${n#no }" >&2
  done < <(kb_users)
}
kb_users() { if [ -n "$R" ]; then cat "$R/users" 2>/dev/null || true; else getent passwd | cut -d: -f1; fi | sed -n 's/^qixi-kb-//p'; }
# found_line <id>: for the front, which can't look into it (apps/qixi/src/front/kbs.ts, `found`): its size, the format of its data, whether it has keys.
found_line() {
  local d bytes format; d=$(folder_of "$1")
  # What it takes on the disk, not how long its files say they are: a file can be 8 TB long and take nothing.
  bytes=$(du -sc -B1 -- "$d" "$VAR/settings/$1" 2>/dev/null | awk 'END {print $1 + 0}') || true
  format=$(as "$(reader "$d")" timeout 10 head -c 1000000 "$d/_kb/kb.json" 2>/dev/null </dev/null | number kbSchemaVersion) || true
  echo "$1 ${bytes:-0} ${format:--} $(if [ -e "$VAR/settings/$1/ai-own-keys.json" ]; then echo keys; else echo -; fi)"
}

# What Qixi and each knowledge base's process may do on this machine: the same for both.
protections() { sed -n '/^ProtectHome=/,/^SystemCallArchitectures=/p' "$UNITS/qixi.service"; }
# whole_file <path>: whole or as it was, also on a full disk.
whole_file() { if cat >"$1.new" && mv -f -- "$1.new" "$1"; then return 0; fi; rm -f -- "$1.new"; return 1; }
write_walls() {
  local drop=$UNITS/qixi.service.d node same; same=$(protections)
  # Without them its processes could do more than they do now.
  [ "$(grep -c = <<<"$same")" -gt 10 ] || { echo "qixi-server: $UNITS/qixi.service doesn't say what Qixi may do on this machine" >&2; return 1; }
  node=$(sed -n 's/^ExecStart=\([^ ]*\) .*/\1/p' "$UNITS/qixi.service")
  [ -n "$node" ] || { echo "qixi-server: $UNITS/qixi.service doesn't say which Node.js runs Qixi" >&2; return 1; }
  mkdir -p "$drop" || return 1
  # IPAddressAllow knows addresses and no ports, and whatever listens at every address of the machine answers at 127.0.0.53 too, and at its public one.
  # What a machine says to itself goes over lo, whichever address it takes.
  whole_file "$ETC/walls.nft" <<'END' || return 1
# Qixi (Q0144): a knowledge base's process reaches nothing on this machine but the name server. Each adds its user when it starts (qixi-kb@.service).
add table inet qixi_walls
add set inet qixi_walls users { type uid; }
add chain inet qixi_walls out { type filter hook output priority 0; policy accept; }
flush chain inet qixi_walls out
add rule inet qixi_walls out meta skuid @users oif "lo" ip daddr 127.0.0.53 udp dport 53 accept
add rule inet qixi_walls out meta skuid @users oif "lo" ip daddr 127.0.0.53 tcp dport 53 accept
add rule inet qixi_walls out meta skuid @users oif "lo" reject
END
  # "users" comes after "several-kbs", whose folders it takes back.
  whole_file "$drop/users.new" <<END || return 1
[Unit]
Wants=qixi-helper.socket
After=qixi-helper.socket

[Service]
# Each knowledge base is a user of its own (Q0144): root gives them their folders, and what Qixi itself writes is the list of people.
# In the machine's own view of the disk: in this unit's each of the paths below is a mount, and moving between two is copying.
ExecStartPre=+/usr/bin/nsenter --mount=/proc/1/ns/mnt /opt/qixi/current/qixi-server spread
TimeoutStartSec=900
# "-": the first start is what makes it, and systemd looks for all of them before that.
ReadWritePaths=
ReadWritePaths=/var/lib/qixi/config /var/lib/qixi/home -/var/lib/qixi/carry /var/cache/qixi
ProtectProc=invisible
# After server.env, whose own numbers are in it (shares).
EnvironmentFile=-/run/qixi/shares.env
END
  # All of them together. Its number is set at each start (spread); this one is for when that fails.
  whole_file "$UNITS/qixi-kbs.slice" <<END || return 1
[Unit]
Description=Qixi's knowledge bases, together

[Slice]
MemoryMax=80%
END
  whole_file "$UNITS/qixi-kb@.service" <<END || return 1
[Unit]
Description=Qixi's knowledge base %i
# It ends with Qixi, which alone starts it (qixi-helper), and never runs without: a start asked for while Qixi stops fails.
PartOf=qixi.service
Requisite=qixi.service
After=qixi.service
RequiresMountsFor=/opt/qixi /var/lib/qixi
CollectMode=inactive-or-failed

[Service]
Type=exec
User=qixi-kb-%i
Group=qixi-kb-%i
WorkingDirectory=/opt/qixi/current
EnvironmentFile=/etc/qixi/server.env
EnvironmentFile=-/run/qixi/shares.env
# Beside each one's own limit below: together they leave room for the front, the system and ssh. When they want more, the kernel ends the largest process
# among them, and no other. The front starts one that ended when somebody opens it again.
Slice=qixi-kbs.slice
# As root. Without the rule it doesn't start.
ExecStartPre=+/bin/sh -ec 'nft -f /etc/qixi/walls.nft; nft add element inet qixi_walls users "{ \$\$(id -u qixi-kb-%i) }"'
ExecStopPost=-+/bin/sh -c 'nft delete element inet qixi_walls users "{ \$\$(id -u qixi-kb-%i) }"'
# After the file's, which would win over Environment=.
ExecStart=/usr/bin/env QIXI_KB_ID=%i QIXI_KB_SOCKETS=/run/qixi/%i ZHINU_CONFIG_DIR=/var/lib/qixi/settings/%i ZHINU_CACHE_DIR=/var/cache/qixi-kb/%i XDG_CACHE_HOME=/var/cache/qixi-kb/%i HOME=/var/lib/qixi/homes/%i $node apps/qixi/src/main.ts
# 143: ended by the stop signal, after saving. Qixi starts it again when somebody asks for it.
SuccessExitStatus=143
Restart=no
TimeoutStopSec=60
OOMPolicy=continue
UMask=0077
# One can't take the machine from the others. All are chosen, not measured. How much it writes in all, nothing here limits (docs/server.md).
MemoryMax=60%
TasksMax=1024
CPUWeight=50
LimitFSIZE=8G
ProtectSystem=strict
ReadWritePaths=/var/lib/qixi/kb -/var/lib/qixi/kbs/%i /var/lib/qixi/settings/%i /var/lib/qixi/homes/%i /var/lib/qixi/carry/%i /var/cache/qixi-kb/%i
InaccessiblePaths=-/var/lib/qixi/config -/var/backups/qixi
# Of /run only the folder where it meets the front, and where names are asked for. Else it could speak with every service that listens there: over
# /run/dbus it had systemd run programs for its user outside of this unit, without these walls and limits; snapd, journald and others are there too.
# An empty folder of its own in that place (the helper makes it), and not TemporaryFileSystem=: with ProtectProc= systemd 249 (Ubuntu 22.04) leaves that one out for /run,
# without a word (tried).
BindReadOnlyPaths=/run/qixi-views/%i:/run
BindPaths=/run/qixi/%i
BindReadOnlyPaths=-/run/systemd/resolve/stub-resolv.conf -/run/systemd/resolve/resolv.conf -/run/resolvconf/resolv.conf -/run/NetworkManager/resolv.conf
ProtectProc=invisible
$same
# The internet, for people's own AI keys, and names (systemd-resolved is at 127.0.0.53). Not this machine's ports, not the network it is in, and not
# the address where providers hand out a machine's secrets (169.254.169.254, in link-local). A model on this machine for the shared one, or a name
# server in the local network: "sudo systemctl edit qixi-kb@.service" with IPAddressAllow=<its address> (docs/server.md). walls.nft has the ports.
IPAddressDeny=localhost link-local multicast 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 fc00::/7
IPAddressAllow=127.0.0.53
END
  whole_file "$UNITS/qixi-helper.socket" <<END || return 1
[Unit]
Description=Where Qixi asks for a knowledge base's process

[Socket]
ListenStream=/run/qixi-helper.sock
SocketUser=root
SocketGroup=qixi
SocketMode=0660
Accept=yes
MaxConnections=16

[Install]
WantedBy=sockets.target
END
  whole_file "$UNITS/qixi-helper@.service" <<END || return 1
[Unit]
Description=Makes, starts, stops or removes a knowledge base's process for Qixi
CollectMode=inactive-or-failed

[Service]
ExecStart=/opt/qixi/current/qixi-helper
StandardInput=socket
StandardOutput=socket
StandardError=journal
TimeoutStopSec=5
RuntimeMaxSec=120
NoNewPrivileges=yes
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
PrivateNetwork=yes
ProtectKernelModules=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
END
  # Last: with this one the front no longer writes into the knowledge bases itself.
  mv -f -- "$drop/users.new" "$drop/users.conf" || return 1
  sys systemctl daemon-reload && sys systemctl enable --now qixi-helper.socket
}
no_walls() { # Qixi is stopped, and its folders gathered: every process is Qixi's user again
  sys systemctl disable --now qixi-helper.socket || true
  rm -f -- "${WALL_FILES[@]}"
  sys nft delete table inet qixi_walls 2>/dev/null || true
  sys systemctl daemon-reload
  # Empty now. What is left in them isn't Qixi's to throw away.
  rmdir -- "$VAR/settings" 2>/dev/null || true
  # Last: until then it says that something is left to do. "0" stays: somebody wants none.
  sed -i '/^QIXI_KB_USERS=1$/d' "$ENV_FILE"
}
# walls_up: for a server with several knowledge bases that runs a version that can, unless its settings say QIXI_KB_USERS=0. Qixi runs, before and after.
walls_up() {
  if ! several || ! knows_users "$(at current)" || [ -n "$(setting QIXI_KB_USERS)" ]; then
    return 0
  fi
  if ! has_nft; then
    say "the knowledge bases aren't users of their own yet, so all run as Qixi's user, as before: nftables is missing, which closes this machine's ports to them. sudo apt-get install nftables && sudo qixi-server kbs apart" >&2
    return 1
  fi
  say "each knowledge base becomes a user of this machine: Qixi stops for a moment"
  stop
  # Whatever ends this before the setting is there: as it was.
  trap 'no_walls; start' EXIT
  # The setting last: only a server with all of it says that it has it.
  if write_walls && printf 'QIXI_KB_USERS=1\n' >>"$ENV_FILE" && start && answers; then say "each knowledge base's process is a Linux user of its own now, and can't read the others' folders"; return 0; fi
  stop; no_walls; start
  answers || die "Qixi doesn't answer. Its log: sudo journalctl -u qixi -n 50"
  say "the knowledge bases couldn't be made users of their own, so all run as Qixi's user, as before. The log: sudo journalctl -u qixi -u 'qixi-kb@*' -n 100. Again: sudo qixi-server kbs apart" >&2
  return 1
}

# all_walls: they are up, with every file of theirs; not when the machine went off halfway.
all_walls() {
  walls_whole && answers
}
walls_whole() {
  walled && files_whole || return 1
  [ -n "$R" ] || systemctl is-enabled --quiet qixi-helper.socket
}
# The firewall's rule is there, with the user of each one that runs: another program may have emptied the firewall since.
rule_there() {
  if [ -n "$R" ]; then [ ! -e "$R/no-rule" ]; return; fi # what the test says
  local u i users
  nft list chain inet qixi_walls out 2>/dev/null | grep -q 'skuid @users.*reject' || [ -z "$(kb_units)" ] || return 1
  users=$(nft -n list set inet qixi_walls users 2>/dev/null) || true
  for u in $(kb_units); do i=$(id -u "$(user_of "$u")") && grep -qw "$i" <<<"$users" || return 1; done
}
# What all knowledge bases' processes may take together, in MB, and how many live runs each one may have, by this machine's memory. Chosen: a fifth of the
# memory stays for the front (135 MB measured), the system, ssh and the proxy, 1 GB at least, but never more than half; one live run (up to 582 MB with its
# process, measured with an ESP32-CAM) for each 6 GB, and a core stays free. QIXI_KBS_MEMORY_MB and ZHINU_LIVE_RUNS in server.env win.
memory_mb() { if [ -n "$R" ]; then cat "$R/memory-mb" 2>/dev/null || echo 8000; else awk '/^MemTotal/ {print int($2 / 1024)}' /proc/meminfo; fi; }
cores() { if [ -n "$R" ]; then echo 4; else nproc; fi; }
whole() { [[ $1 =~ ^[1-9][0-9]{0,5}$ ]]; } # as the front reads it
shares() {
  local m keep all runs; m=$(memory_mb)
  keep=$((m / 5)); if [ $keep -lt 1024 ]; then keep=1024; fi; if [ $keep -gt $((m / 2)) ]; then keep=$((m / 2)); fi
  all=$(setting QIXI_KBS_MEMORY_MB)
  if ! whole "$all"; then
    [ -z "$all" ] || echo "qixi-server: QIXI_KBS_MEMORY_MB is a whole number of MB, not \"$all\": the usual share is taken" >&2
    all=$((m - keep))
  fi
  runs=$(setting ZHINU_LIVE_RUNS)
  if ! whole "$runs"; then
    runs=$((all / 6000)); if [ $runs -ge "$(cores)" ]; then runs=$(($(cores) - 1)); fi; if [ $runs -lt 1 ]; then runs=1; fi
  fi
  printf 'QIXI_KBS_MEMORY_MB=%s\nZHINU_LIVE_RUNS=%s\n' "$all" "$runs"
}
say_shares() {
  local s all runs; s=$(shares); all=$(sed -n 's/^QIXI_KBS_MEMORY_MB=//p' <<<"$s"); runs=$(sed -n 's/^ZHINU_LIVE_RUNS=//p' <<<"$s")
  say "memory: all knowledge bases together at most $all of $(memory_mb) MB, live runs in each at most $runs (docs/server.md, Several knowledge bases)"
}
kb_units() { systemctl list-units --no-legend --plain --state=active 'qixi-kb@*.service' | sed -n 's/^qixi-kb@\([^.]*\)\.service.*/\1/p'; }
# In one line whether the knowledge bases are kept apart, or why not.
say_walls() {
  if ! several; then say "walls between knowledge bases: none, there is one knowledge base here, and it runs as Qixi's own user (docs/server.md, Several knowledge bases)"
  elif walled && walls_whole; then
    if ! has_nft; then say "NOT GOOD: walls between knowledge bases: nftables is gone, so none of them starts: sudo apt-get install nftables && sudo systemctl restart qixi"
    elif ! rule_there; then say "NOT GOOD: walls between knowledge bases: the firewall's rule that closes this machine's ports to them is gone (did something empty the firewall?): sudo systemctl restart qixi"
    else say "walls between knowledge bases: up, each one is a Linux user of its own"; fi
    say_shares
  elif walled || some_walls; then
    say "NOT GOOD: walls between knowledge bases: half there. To have them: sudo qixi-server kbs apart. To be without: sudo qixi-server kbs apart off"
  elif ! knows_users "$(at current)"; then say "walls between knowledge bases: none, this version of Qixi doesn't know them: all run as one user"
  elif [ -n "$(setting QIXI_KB_USERS)" ]; then say "walls between knowledge bases: none, they are switched off (QIXI_KB_USERS in /etc/qixi/server.env): all run as one user. To have them: sudo qixi-server kbs apart"
  elif ! has_nft; then say "walls between knowledge bases: none, nftables is missing: all run as one user. sudo apt-get install nftables && sudo qixi-server kbs apart"
  else say "walls between knowledge bases: none, all run as one user. To have them: sudo qixi-server kbs apart"; fi
}
# try_walls: walls_up in a shell of its own, where an error that nobody looked at ends it: after `||` or `if`, bash goes on over it. In WALLS how it went.
WALLS=0
try_walls() { set +e; (set -e; walls_up); WALLS=$?; set -e; }

# There are others than the shared one on the disk, or were.
others() { [ -f "$VAR/config/knowledge-bases.json" ]; }
has_id() { [[ $1 =~ ^[a-z0-9]{10}$ ]]; }
# What the front wrote when it had opened the shared one after its start: 0 it opens, 1 it doesn't, 2 not known yet.
shared_opens() {
  local said; said=$(as qixi timeout 10 head -c 2000 "$VAR/config/started.json" 2>/dev/null) || return 2
  grep -qF "\"release\":\"$(at current)\"" <<<"$said" || return 2
  grep -qF '"shared":true' <<<"$said"
}
# others_formats [<folder>]: a line for each: its address and the format of its data; one nobody has opened has none.
others_formats() {
  local d id
  for d in "${1:-$VAR}"/kbs/*/; do
    id=$(basename "$d"); has_id "$id" || continue
    echo "$id $(as "$(reader "$d")" timeout 10 head -c 1000000 "$d/_kb/kb.json" 2>/dev/null | number kbSchemaVersion || true)"
  done
}
# others_fit <release> [<folder>]: that version can read all of them, and the list of who is in which.
others_fit() {
  local src=$OPT/releases/$1 in=${2:-$VAR} knows most
  [ -f "$src/packages/server/src/several.ts" ] || return 1
  knows=$(sed -n 's/^export const KB_SCHEMA_VERSION = \([0-9]*\);.*/\1/p' "$src/packages/kb/src/types.ts" 2>/dev/null) || true
  most=$(others_formats "$in" | awk '$2 > m {m = $2} END {print m + 0}')
  [ -z "$knows" ] || [ "$most" -le "$knows" ] || return 1
  knows=$(sed -n 's/^export const KBS_SCHEMA_VERSION = \([0-9]*\);.*/\1/p' "$src/apps/qixi/src/front/kbs.ts" 2>/dev/null) || true
  most=$(as qixi timeout 10 head -c 10000000 "$in/config/knowledge-bases.json" 2>/dev/null | number schemaVersion) || true
  [ -z "$knows" ] || [ "${most:-0}" -le "$knows" ]
}

# ---- data ----

# This run's own copy, when it ends before the copy is a backup: it holds every key.
drop_unfinished() { local f; if [ -n "$LISTS" ]; then rm -rf -- "${LISTS:?}"; LISTS=""; fi; for f in "$PACKED" "$OTHERS"; do if [ -n "$f" ]; then rm -f -- "$f.part" "$f.sha256.part"; fi; done; }
number() { sed -n "s/.*\"$1\": *\([0-9]*\).*/\1/p" | head -1; }
# The formats of the data on disk: a version may not read what a newer one wrote. Read as Qixi's user, who can put
# anything there, a link or a pipe that never ends too.
formats() { # [<folder>]
  local in=${1:-$VAR}
  data() { as "$(reader "$(dirname "$(dirname "$1")")")" timeout 10 head -c 1000000 "$1" 2>/dev/null || true; }
  echo "kb $(data "$in/kb/_kb/kb.json" | number kbSchemaVersion) people $(data "$in/config/access.json" | number schemaVersion)"
}
formats_in() { # the same of a backup
  echo "kb $(tar -xzOf "$1" kb/_kb/kb.json 2>/dev/null | number kbSchemaVersion) people $(tar -xzOf "$1" config/access.json 2>/dev/null | number schemaVersion)"
}
# reachable: folders so deep that no path leads to what is in them (tar packs them, and then can't unpack anything whole) are put aside. Only a program
# that wants it makes them: Qixi couldn't open what is in there.
reachable() {
  local d deep to; deep=$(mktemp) || return 1
  for d in kb kbs config; do
    if [ -d "$VAR/$d" ]; then find "$VAR/$d" -xdev -regextype posix-extended -regex '.{2000,}' -prune -print0 >>"$deep" || { rm -f -- "$deep"; return 1; }; fi
  done
  if [ -s "$deep" ]; then
    to=$VAR/replaced-$(date -u +%Y%m%d-%H%M%S)-too-deep
    mkdir -p -m 700 "$to" && xargs -0 mv --backup=numbered -t "$to" -- <"$deep" || { rm -f -- "$deep"; return 1; }
    say "folders that nothing can reach were in $(tr '\n\0' '?\n' <"$deep" | cut -c"$((${#VAR} + 2))-$((${#VAR} + 40))" | sort -u | head -3 | tr '\n' ' '): they are in $to" >&2
  fi
  rm -f -- "$deep"
}
# pack <name>: the data into $PACKED.part; Qixi is stopped by the caller, so every file is whole. `seal` makes it a backup.
# The other knowledge bases go into a file of their own, in a folder that is root's alone: an owner downloads backups in
# Settings, and nobody is told there what others have, how much it is, or that it is there.
PACKED="" OTHERS=""
# shared_apart: which files are the shared one's own settings, for tar: as they lie there, as the backup names them, and the same names among the server's.
LISTS=""
shared_apart() {
  local n own=$VAR/config/kbs/shared
  [ -n "$LISTS" ] || LISTS=$(mktemp -d)
  : >"$LISTS/pack"; : >"$LISTS/compare"; : >"$LISTS/leave"
  if [ ! -d "$own" ] || [ -L "$own" ] || [ -L "$VAR/config/kbs" ]; then return 0; fi
  while IFS= read -r -d '' n; do
    # Nothing in there gets the name of one of the server's own files, and nothing has a line break in its name.
    if is_fronts "$n" || [ "$n" = server.json ] || [[ $n == *$'\n'* ]]; then continue; fi
    printf './%s\0' "$n" >>"$LISTS/pack"; printf 'config/%s\0' "$n" >>"$LISTS/compare"; printf 'config/%s\n' "$n" >>"$LISTS/leave"
  done < <(find "$own" -mindepth 1 -maxdepth 1 -printf '%f\0')
}
pack() {
  share_backups; drop_parts; PACK_WHY="writing it failed"
  if kbs_elsewhere; then PACK_WHY="the other knowledge bases are in a folder that this script doesn't look after"; return 1; fi
  local need free d
  need=$(for d in kb config kbs; do [ ! -d "$VAR/$d" ] || du -sk "$VAR/$d"; done | awk '{s+=$1} END {print s}')
  free=$(df -Pk "$BACKUPS" | awk 'NR==2 {print $4}')
  [ "$free" -gt "$need" ] || { PACK_WHY="there was no room on the disk"; echo "qixi-server: no room for a backup: the data is $((need / 1024)) MB, $((free / 1024)) MB is free" >&2; return 1; }
  reachable || { PACK_WHY="a folder that is too deep couldn't be put aside"; return 1; }
  PACKED=$BACKUPS/$1.tar.gz
  # server.json is the running server's own token: a new one at each start. Only that one (--anchored), not a project's
  # own config/server.json.
  # The shared one's own settings go in beside the server's, as they were before they were apart: so every version can read every backup.
  local list=(); shared_apart
  if [ -s "$LISTS/pack" ]; then list=(--no-wildcards "--exclude-from=$LISTS/leave" --transform='s,^\./,config/,S' -C "$VAR/config/kbs/shared" --null -T "$LISTS/pack"); fi
  if ! (umask 077; tar -C "$VAR" --anchored --exclude=config/server.json --exclude=config/started.json --exclude=config/kbs --exclude=config/knowledge-bases.json --exclude=config/carrying -S -czf "$PACKED.part" kb config ${list[@]+"${list[@]}"}) || ! as_written "$PACKED.part"; then
    drop_unfinished
    return 1
  fi
  OTHERS=""
  others || return 0
  OTHERS=$BACKUPS/others/$1.tar.gz
  local what=(config/knowledge-bases.json)
  for d in kbs config/kbs; do [ ! -d "$VAR/$d" ] || what+=("$d"); done
  # What can be calculated again, and the copies from before a format changed, stay out.
  if ! (umask 077; tar -C "$VAR" --anchored --no-wildcards-match-slash --exclude=config/kbs/shared --exclude='config/kbs/*/cache' --exclude='config/kbs/*/server.json' --exclude='config/kbs/*/before-format-*' -S -czf "$OTHERS.part" "${what[@]}") || ! as_written "$OTHERS.part"; then
    drop_unfinished
    return 1
  fi
}
# unpack <file> [<the others' file>]: a backup's data in the place of the present, which is moved aside. Without the second,
# the other knowledge bases and who is in them stay as they are.
ONE="" ASIDE="" # ONE: the other knowledge bases go aside too; ASIDE: where to
unpack() {
  if kbs_elsewhere; then return 1; fi
  local d aside next=$VAR/.restoring; aside=$VAR/replaced-$(date -u +%Y%m%d-%H%M%S)
  rm -rf -- "${VAR:?}/.restoring"
  mkdir -m 700 "$next"; own qixi:qixi "$next"
  # As Qixi's user: what is in a backup was written by it. The two folders and nothing else, and neither of them a link
  # (which would put Qixi's data somewhere else on the machine). Root's before it is looked at, so what was looked at stays.
  if ! as qixi tar -C "$next" -xzf - <"$1" || ! right_folders "$next"; then
    rm -rf -- "${VAR:?}/.restoring"
    echo "qixi-server: $1 isn't a whole backup of Qixi" >&2
    return 1
  fi
  if [ -n "${2:-}" ]; then
    if [ "$(folders "$next")" != "dconfig dkb " ] || ! as qixi tar -C "$next" -xzf - <"$2" || ! others_fit "$(at current)" "$next"; then
      rm -rf -- "${VAR:?}/.restoring"
      echo "qixi-server: $2 can't be read by this Qixi: it isn't whole, or a newer one made it" >&2
      return 1
    fi
  fi
  # What was unpacked, not what the archive showed on the way: it can hold a file twice.
  if ! fits "$1" "$(formats "$next")" || ! own root:root "$next" || ! right_folders "$next"; then rm -rf -- "${VAR:?}/.restoring"; return 1; fi
  DESIGNS=0
  if [ "$(folders "$next")" = "dkb " ]; then DESIGNS=1; cp -a -- "$VAR/config" "$next/config" || return 1; say "this backup holds designs only: people, sign-in data and keys stay as they are on this server. Designs can hold programs that run in simulations: put back only a file that nobody else could change"; fi
  # As at install, whatever the archive says.
  chmod 700 "$next/kb" "$next/config"
  [ ! -d "$next/kbs" ] || chmod 700 "$next/kbs"
  while [ -e "$aside" ]; do aside=$aside-again; done # two in one second
  mkdir -m 700 "$aside" || return 1
  trap - EXIT # half changed over, Qixi stays stopped: it would start with an empty knowledge base
  move_over() {
    if [ -n "$1$ONE" ] && [ -d "$VAR/kbs" ]; then mv -- "$VAR/kbs" "$aside/" || return 1; fi
    mv -- "$VAR/kb" "$VAR/config" "$aside/" && mv -- "$next/kb" "$next/config" "$VAR/" || return 1
    if [ -d "$next/kbs" ]; then mv -- "$next/kbs" "$VAR/" || return 1; fi
    if [ -z "$1$ONE" ] && [ $DESIGNS = 0 ]; then
      # Who is in the others and their settings: not in this backup, so they go on.
      for d in knowledge-bases.json kbs; do [ ! -e "$aside/config/$d" ] || mv -- "$aside/config/$d" "$VAR/config/" || return 1; done
    fi
    # The shared one's settings are in the backup, among the server's: those from before go aside with the rest.
    if [ $DESIGNS = 0 ] && [ -d "$VAR/config/kbs/shared" ]; then mkdir -p "$aside/config/kbs" && mv -- "$VAR/config/kbs/shared" "$aside/config/kbs/" || return 1; fi
    rmdir "$next"
  }
  move_over "${2:-}" ||
    die "couldn't change the data over: what was here is in $aside, the backup's data in $next. Qixi is stopped"
  ASIDE=$aside
  if [ $DESIGNS = 0 ]; then days_again; fi # before the next line: where this fails or is cut off, Qixi stays stopped, for its first look would delete
  trap 'drop_unfinished; start' EXIT
  say "the data that was here is in $aside (delete it when you no longer need it)"
}
# days_again: who had asked for their account to be deleted when that backup was made may have kept it since (Q0400). So everybody who
# still waited gets all their days again, before Qixi starts. As Qixi's user, whose file it is. packages/server/src/access/leaving.ts has the format.
days_again() {
  local f=$VAR/config/leaving.json n
  if ! as qixi test -e "$f"; then return 0; fi
  [ -n "$NODE" ] || find_node installed
  n=$(as qixi timeout 60 "$NODE" -e '
    const fs = require("node:fs"), f = process.argv[1], all = JSON.parse(fs.readFileSync(f, "utf8")), now = Date.now();
    if (all.schemaVersion !== 1) throw new Error("another format");
    const waits = all.leaving.filter((l) => !l.gone);
    for (const l of waits) {
      Object.assign(l, { until: new Date(now + 7 * 86400000).toISOString(), seen: new Date(now).toISOString() });
      delete l.wait;
    }
    fs.writeFileSync(f + ".new", JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(f + ".new", f);
    console.log(waits.length);' "$f" 2>/dev/null </dev/null) || n=-
  if [ "$n" = - ]; then
    mv -- "$f" "$ASIDE/leaving.json-of-the-backup" || die "$f can't be read or changed: it says whose account is deleted, maybe of somebody who kept theirs since. Look at it, or remove it. Qixi is stopped"
    say "who had asked for their account to be deleted at that time couldn't be read: nobody's is deleted, and they have to ask again. What said so is in $ASIDE/leaving.json-of-the-backup"
  elif [ "$n" != 0 ]; then
    say "$n account(s) waited to be deleted when that backup was made. Maybe somebody kept theirs since: each has 7 days from now again, and the page they get when they sign in says until when they can keep it"
  fi
}
people_again() { say "the people and devices are those of that time too: someone you removed since can sign in again. Look: sudo qixi-server people list"; }

# ---- backups an owner sees and downloads (Q0065) ----

# In days, and in seconds: a nightly backup missed twice; and how soon after one asked for in Settings the next is made.
# packages/server/src/backups/folder.ts has the same two.
OLD=2 ASKED_EVERY=300
PACK_WHY=""
# 1: what `unpack` put back held designs only.
DESIGNS=0
# Root's, and Qixi's user may look at them and change none: it has the same data already, and nobody else is in its group.
share_backups() {
  mkdir -p "$BACKUPS" "$BACKUPS/others"
  own root:qixi "$BACKUPS"; chmod 750 "$BACKUPS"
  own root:root "$BACKUPS/others"; chmod 700 "$BACKUPS/others"
  local f
  for f in "$BACKUPS"/*.tar.gz "$BACKUPS"/*.tar.gz.sha256 "$BACKUPS"/*.tar.gz.damaged "$BACKUPS/last.json"; do
    if [ -f "$f" ] && [ ! -L "$f" ]; then own root:qixi "$f"; chmod 640 "$f"; fi
  done
}
# as_written <file>: it can be read to its end, and every file in it is what is on the disk. Qixi is stopped.
# hollow <folder…>: its files say that they are longer than what is on the disk, by more than 4 GB in all. Chosen: Qixi makes none.
hollow() {
  local long real
  long=$(du -sbc -- "$@" 2>/dev/null | awk 'END {printf "%.0f", $1}') || true
  real=$(du -sc -B1 -- "$@" 2>/dev/null | awk 'END {printf "%.0f", $1}') || true
  [ $((${long:-0} - ${real:-0})) -gt $((4 * 1024 * 1024 * 1024)) ]
}
as_written() {
  PACK_WHY="what was written isn't the same as the data"
  gzip -t "$1" || return 1
  local id d skip=()
  # tar compares a file's holes too, all 8 TB of them if somebody made such a file, while Qixi waits.
  for id in $(kb_ids); do
    if [ "$id" = shared ]; then d=kb; else d=kbs/$id; fi
    if hollow "$VAR/$d" "$VAR/config/kbs/$id"; then
      skip+=("--exclude=$d" "--exclude=config/kbs/$id")
      say "$d has files that are mostly holes: they are in the backup, but it wasn't compared with them" >&2
    fi
  done
  # The shared one's settings lie elsewhere than the backup says (pack), so they are compared there.
  if [ "$(dirname "$1")" != "$BACKUPS" ] || [ ! -s "$LISTS/pack" ]; then tar -C "$VAR" --anchored --no-wildcards ${skip[@]+"${skip[@]}"} -dzf "$1" >&2; return; fi
  tar -C "$VAR" --anchored --no-wildcards ${skip[@]+"${skip[@]}"} "--exclude-from=$LISTS/leave" -dzf "$1" >&2 && { [[ " ${skip[*]:-} " != *" --exclude=kb "* ]] || return 0; } &&
    tar -C "$VAR/config/kbs/shared" --transform='s,^config/,,S' -dzf "$1" --null -T "$LISTS/compare" >&2
}
# seal: the copy in $PACKED.part becomes the backup $PACKED. It reads back the same from the disk, not from memory; its
# checksum is on the disk; only then does it get its name, so nobody fetches one that wasn't checked.
seal() { if [ -n "$OTHERS" ]; then seal_one "$OTHERS" || return 1; fi; seal_one "$PACKED"; }
seal_one() {
  local sum
  PACK_WHY="it didn't read back from the disk as it was written"
  sum=$(sha256sum <"$1.part") || return 1
  sync -- "$1.part" && dd if="$1.part" iflag=nocache count=0 status=none || true
  [ "$(sha256sum <"$1.part")" = "$sum" ] || return 1
  PACK_WHY="its checksum couldn't be written: is the disk full?"
  write_sum "$1" "$sum" || return 1
  PACK_WHY="it couldn't be given its name"
  mv -- "$1.part" "$1"
}
write_sum() { # write_sum <backup> <what sha256sum said>: whole or not at all, also when the power goes
  rm -f -- "$1.sha256.part"
  if (umask 077; printf '%s  %s\n' "${2%% *}" "$(basename "$1")" >"$1.sha256.part") 2>/dev/null && sync -- "$1.sha256.part" && mv -f -- "$1.sha256.part" "$1.sha256"; then return; fi
  rm -f -- "$1.sha256.part"
  return 1
}
# has_sum <backup>: there is a checksum beside it, and it is one. An empty or cut one says nothing about the backup.
has_sum() { [ -f "$1.sha256" ] && [ "$(wc -l <"$1.sha256")" = 1 ] && grep -qxE '[0-9a-f]{64}  [^/]+' "$1.sha256"; }
sum_fits() { (cd "$(dirname "$1")" && [ "$(sha256sum <"$(basename "$1")")" = "$(cut -c1-64 "$(basename "$1").sha256")  -" ]); }
# Copies that never became backups, left when the power went: they hold every key, and nobody misses them.
unfinished() { find "$BACKUPS" "$BACKUPS/others" -maxdepth 1 -type f \( -name '*.tar.gz.part' -o -name '*.sha256.part' \) "$@" 2>/dev/null || true; }
drop_parts() { unfinished -delete; }
damaged() { # damaged <file>: it doesn't count as a backup any more
  mv -f -- "$1" "$1.damaged"; rm -f -- "${1:?}.sha256"
  say "damaged: $1 (now $(basename "$1").damaged)" >&2
}
# The older ones again: a disk can lose what it has written. One whose checksum is broken gets a new one, if it can be
# read to its end (gzip has a checksum of its own).
look_again() {
  local f b
  for f in "$BACKUPS"/*.tar.gz.sha256 "$BACKUPS"/others/*.tar.gz.sha256; do
    b=${f%.sha256}
    [ -f "$f" ] && [ -f "$b" ] || continue
    if has_sum "$b"; then sum_fits "$b" || damaged "$b"
    elif gzip -t "$b" 2>/dev/null; then write_sum "$b" "$(sha256sum <"$b")" || say "the checksum of $b couldn't be written" >&2
    else damaged "$b"; fi
  done
}
# ended <nightly|asked|qixi|before> <why it failed, or nothing>: how the last try went, for the page and for status.
ended() {
  local f
  for f in "$BACKUPS"/*.sha256 "$BACKUPS"/others/*.sha256; do [ ! -f "$f" ] || [ -f "${f%.sha256}" ] || rm -f -- "${f:?}"; done
  drop_backups '*.damaged' 2
  printf '{"schemaVersion": 1, "at": "%s", "kind": "%s", "ok": %s, "why": "%s"}\n' "$(date -u +%FT%TZ)" "$1" "$([ -n "$2" ] && echo false || echo true)" "$2" >"$BACKUPS/last.json.new"
  mv -f -- "$BACKUPS/last.json.new" "$BACKUPS/last.json"
  share_backups
}
# finished <kind>: the backup in $PACKED is made; the older ones are looked at, and how it went is written down.
finished() { look_again; ended "$1" ""; }
# Whether an owner asked too soon after the last time. Qixi says so on its page; this holds whatever Qixi does.
too_soon() {
  local at; at=$(stat -c %Y "$BACKUPS/.asked" 2>/dev/null) || at=0
  at=$(($(date +%s) - at))
  # A time still to come was written while the clock was wrong: it says nothing.
  if [ $at -ge 0 ] && [ $at -lt $ASKED_EVERY ]; then return 0; fi
  mkdir -p "$BACKUPS"; touch "$BACKUPS/.asked"
  return 1
}
# Qixi asks for a backup by writing a file in its home folder. systemd sees that it changed, and starts this script with
# no word from Qixi: root doesn't read the file.
# At each start of the machine, what an interrupted backup left is removed.
UNITS_CHANGED=0
unit() { # unit <name>: written when it isn't there or says something else
  local text; text=$(cat)
  if [ "$(cat "$UNITS/$1" 2>/dev/null)" = "$text" ]; then return; fi
  UNITS_CHANGED=1
  printf '%s\n' "$text" >"$UNITS/$1"
}
enabled() { [ -n "$R" ] || systemctl is-enabled --quiet "$1"; }
write_ask_units() {
  UNITS_CHANGED=0
  unit qixi-backup-asked.service <<END || return 1
[Unit]
Description=Backup of Qixi's data that an owner asked for
RequiresMountsFor=/opt/qixi /var/lib/qixi /var/backups/qixi

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/qixi-server backup --asked
ProtectHome=yes
PrivateTmp=yes
END
  unit qixi-backup-asked.path <<END || return 1
[Unit]
Description=An owner of Qixi asks for a backup

[Path]
PathChanged=/var/lib/qixi/home/ask-backup

[Install]
WantedBy=multi-user.target
END
  unit qixi-backup-tidy.service <<END || return 1
[Unit]
Description=Unfinished backups of Qixi, left when the machine stopped, are removed
RequiresMountsFor=/opt/qixi /var/backups/qixi

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/qixi-server tidy
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
END
  if [ $UNITS_CHANGED = 0 ] && enabled qixi-backup-asked.path && enabled qixi-backup-tidy.service; then return; fi
  sys systemctl daemon-reload && sys systemctl enable --now qixi-backup-asked.path && sys systemctl enable qixi-backup-tidy.service
}
# It must not stop the backup or the update it is part of.
ask_units() { write_ask_units || say "\"Make one now\" in Settings can't be set up on this machine (the next backup tries again); backups are made all the same" >&2; }
# The two folders of a whole backup and nothing else, or the one of a "designs only" download; none of them a link.
# With the other knowledge bases, theirs too.
right_folders() {
  case "$(folders "$1")" in
    "dkb ") ;;
    "dconfig dkb "|"dconfig dkb dkbs ") [ ! -L "$1/config/kbs" ] && [ ! -L "$1/config/knowledge-bases.json" ] ;;
    *) return 1 ;;
  esac
}
folders() { find "$1" -mindepth 1 -maxdepth 1 -printf '%y%f\0' | tr '\n\0' '?\n' | sort | tr '\n' ' '; }
# fits <a backup's name> <its formats, as `formats` says them>: this version can read its data. A newer one's designs
# would open wrongly or not at all, and with a newer list of people nobody could sign in.
fits() {
  local kb people knows
  kb=$(sed -n 's/^kb \([0-9]*\) people.*/\1/p' <<<"$2"); people=$(sed -n 's/.* people \([0-9]*\)$/\1/p' <<<"$2")
  knows=$(sed -n 's/^export const KB_SCHEMA_VERSION = \([0-9]*\);.*/\1/p' "$OPT/current/packages/kb/src/types.ts" 2>/dev/null) || true
  if [ -n "$knows" ] && [ "${kb:-0}" -gt "$knows" ]; then
    echo "qixi-server: $1 was made by a newer Qixi (its designs are in format $kb, this Qixi knows up to $knows): update this one first" >&2; return 1
  fi
  knows=$(sed -n 's/^export const ACCESS_SCHEMA_VERSION = \([0-9]*\);.*/\1/p' "$OPT/current/packages/server/src/access/store.ts" 2>/dev/null) || true
  if [ -n "$knows" ] && [ "${people:-0}" -gt "$knows" ]; then
    echo "qixi-server: $1 was made by a newer Qixi (its list of people is in format $people, this Qixi knows up to $knows): update this one first" >&2; return 1
  fi
}
backups_status() {
  local good at
  good=$(find "$BACKUPS" -maxdepth 1 -name '*.tar.gz' -printf '%T@ %f\n' | sort -rn | while read -r at f; do if has_sum "$BACKUPS/$f"; then echo "$at $f"; break; fi; done) || true
  if [ -z "$good" ]; then say "NO GOOD BACKUP: none was checked yet. Make one: sudo qixi-server backup"
  else
    at=${good%%.*}
    say "last good backup: ${good#* }, $(date -d "@$at" '+%F %H:%M')"
    [ $(($(date +%s) - at)) -le $((OLD * 86400)) ] || say "THE LAST GOOD BACKUP IS MORE THAN $OLD DAYS OLD: sudo journalctl -u qixi-backup -n 50"
  fi
  if others && [ -n "$good" ] && ! has_sum "$BACKUPS/others/${good#* }"; then say "THAT BACKUP HAS NO GOOD COPY OF THE OTHER KNOWLEDGE BASES (more than Global): make one: sudo qixi-server backup"; fi
  unfinished -printf '%f, %k KB\n' | while read -r f; do say "UNFINISHED: $f, with every key in it. A backup is being made now, or one was interrupted: the next one removes it"; done
  if grep -q '"ok": false' "$BACKUPS/last.json" 2>/dev/null; then say "THE LAST TRY FAILED: $(sed -n 's/.*"at": "\([^"]*\)".*"why": "\([^"]*\)".*/\1, \2/p' "$BACKUPS/last.json")"; fi
}

newest() { # newest <pattern> [skip]: backups of that name, newest first, without the first <skip>
  find "$BACKUPS" -maxdepth 1 -name "$1" -printf '%f\n' | sort -r | tail -n "+$((${2:-0} + 1))"
}
drop_backups() { # drop_backups <pattern> <keep>: all but the newest <keep> of that name
  local f
  for f in $(newest "$1" "$2"); do rm -f -- "${BACKUPS:?}/${f:?}"; done
  # The others' part goes with its backup.
  for f in "$BACKUPS"/others/*.tar.gz*; do
    [ -f "$f" ] || continue
    local b; b=$(basename "${f%%.tar.gz*}").tar.gz
    [ -f "$BACKUPS/$b" ] || [ -f "$BACKUPS/$b.damaged" ] || rm -f -- "${f:?}"
  done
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
# Arduino programs running live at once. Each fills up to one core while it plays.
#QIXI_LIMIT_LIVE_RUNS=1
# The largest thing they can send at a time, in MB.
#QIXI_LIMIT_UPLOAD_MB=16
# Open connections: one for a page, one more for each of its windows on another cell.
#QIXI_LIMIT_CONNECTIONS=32
# MB they can write in a day. Not set: no limit of their own. Yours to choose: it depends on your disk and your people.
#QIXI_LIMIT_DAY_MB=
# MB of the disk that stay free. Not set: the size of the knowledge base (room for its next backup) and one upload.
#QIXI_LIMIT_FREE_MB=

# Several knowledge bases: sudo qixi-server kbs on (docs/server.md).
# MB one of them may take on the disk, the shared one aside. Not set: no limit. Owners of this server aren't held to it.
#QIXI_LIMIT_KB_MB=
END
  chmod 644 "$ENV_FILE"
}

write_units() {
  mkdir -p "$UNITS" "$(dirname "$COMMAND")"
  cat >"$UNITS/qixi.service" <<END
[Unit]
Description=Qixi (Zhinü and Niulang)
After=network.target
# On another disk (docs/server.md): not before it is there.
RequiresMountsFor=/opt/qixi /var/lib/qixi /var/cache/qixi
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
ProtectKernelTunables=yes
ProtectKernelLogs=yes
ProtectHostname=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallArchitectures=native
# Left out on purpose: MemoryDenyWriteExecute (Node compiles as it runs) and RestrictNamespaces (bubblewrap, which contains
# simulations and the Python of their outputs, makes them). The Protect… ones cover parts of /proc: then no sandbox can have
# a /proc of its own under Ubuntu 24.04, and none of Qixi's asks for one (Q0095).

[Install]
WantedBy=multi-user.target
END
  cat >"$UNITS/qixi-backup.service" <<END
[Unit]
Description=Backup of Qixi's data
RequiresMountsFor=/opt/qixi /var/lib/qixi /var/backups/qixi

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
  local url="" from=$HERE port=5173 at=03:30 engine="" ngspice="" unlisted=0 arduino=1 esp32=0
  while [ $# -gt 0 ]; do
    if [ "$1" = --unlisted ]; then unlisted=1; shift; continue; fi
    if [ "$1" = --no-arduino ]; then arduino=0; shift; continue; fi
    if [ "$1" = --esp32 ]; then esp32=1; shift; continue; fi
    [ $# -ge 2 ] || die "$1 needs a value"
    case "$1" in
      --url) url=$2 ;;
      --from) from=$2 ;;
      --port) port=$2 ;;
      --backup-at) at=$2 ;;
      --engine) engine=$2 ;;
      --ngspice) ngspice=$2 ;;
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
  command -v bwrap >/dev/null || say "note: without bubblewrap no simulation runs (docs/server.md, Simulations)"
  lock
  [ ! -L "$OPT/current" ] || die "Qixi is installed already: use update --from <folder>"
  for u in "qixi /var/lib/qixi/home" "qixi-build /var/cache/qixi-build/home"; do
    if [ -n "$R" ] || ! id "${u% *}" >/dev/null 2>&1; then
      sys useradd --system --user-group --home-dir "${u#* }" --no-create-home --shell /usr/sbin/nologin "${u% *}"
    fi
  done
  [ $arduino = 1 ] || no_arduino
  [ $esp32 = 0 ] || want_esp32
  build "$from" "$engine" "$ngspice" "$unlisted"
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
  ask_units; share_backups
  start
  answers || die "Qixi doesn't answer. Its log: sudo journalctl -u qixi -n 50"
  arduino_last
  if [ -n "$R" ]; then say "rehearsed: everything is under $R and nothing was started (what a real install would run is in $R/commands.log). A real one goes on like this:"
  else say "Qixi runs on 127.0.0.1:$(setting QIXI_PORT) and starts with the machine."; fi
  uses
  found_here
  all_missing
  case "$url" in
    *.ts.net|*.ts.net/) say "Next: 1. sudo tailscale serve --bg $port (HTTPS Certificates has to be on in Tailscale's admin console, it is off at first)" ;;
    *) say "Next: 1. the proxy that makes it $(setting QIXI_PUBLIC_URL) (docs/server.md)" ;;
  esac
  say "      2. sudo qixi-server status  opens that address once: the certificate comes at the first request, which can take a minute"
  say "      3. sudo qixi-server invite <your name> --as owner  prints a link that signs one browser in, once"
}

cmd_update() {
  local from="" engine="" ngspice="" unlisted=0 arduino=1 esp32=0
  while [ $# -gt 0 ]; do
    if [ "$1" = --unlisted ]; then unlisted=1; shift; continue; fi
    if [ "$1" = --no-arduino ]; then arduino=0; shift; continue; fi
    if [ "$1" = --esp32 ]; then esp32=1; shift; continue; fi
    [ -n "${2:-}" ] || die "$1 needs a value"
    case "$1" in
      --from) from=$2 ;;
      --engine) engine=$2 ;;
      --ngspice) ngspice=$2 ;;
      *) die "update doesn't know $1" ;;
    esac
    shift 2
  done
  [ -n "$from" ] || die "update --from <folder> [--engine <file>] [--ngspice <file>] [--no-arduino] [--esp32]: the new version's source, and the programs beside it"
  need_root; installed; find_node installed update; lock; no_half
  [ $arduino = 1 ] || no_arduino
  [ $esp32 = 0 ] || want_esp32
  if arduino_due "$from/scripts/server-arduino.tsv" || esp32_due "$from/scripts/server-esp32.tsv"; then say "Qixi stops twice in this update: for the new version, and some minutes later for the tools that build programs. People using it are cut off for a moment each time"; fi
  build "$from" "$engine" "$ngspice" "$unlisted"
  local new=$ID old before
  old=$(at current)
  stop
  before=$(formats)
  local theirs; theirs=$(others_formats)
  # Checked while Qixi is stopped: going back may need it a minute from now.
  if ! pack "before-$new" || ! seal; then
    drop_unfinished; ended before "$PACK_WHY" || true
    start
    rm -rf -- "${OPT:?}/releases/${new:?}"
    die "no backup, so no update: the version from before runs on"
  fi
  local was; was=$(at previous)
  point previous "$old"
  point current "$new"
  if walled; then write_walls || say "the new version's units of the knowledge bases couldn't be written: the ones from before stay" >&2; fi
  start
  if answers; then
    try_walls
    tidy_versions
    # The data from before each of the two versions kept: what `back --with-data` needs.
    drop_backups 'before-*.tar.gz' 2
    ask_units; finished before || true
    arduino_last
    uses
    found_here
    all_missing
    say_walls
    say "Qixi $new runs. If something is wrong with it: sudo qixi-server back"
    return
  fi
  say "the new version doesn't answer: going back to $old" >&2
  stop
  point current "$old"
  if [ -n "$was" ]; then point previous "$was"; else rm -f -- "${OPT:?}/previous"; fi
  # The others only when the new version changed the format of one: else they go on with what was done meanwhile.
  local put=""
  if [ -n "$OTHERS" ] && [ -n "$(comm -23 <(printf '%s\n' "$theirs") <(others_formats))" ]; then put=$OTHERS; fi
  if [ "$(formats)" != "$before" ] || [ -n "$put" ]; then
    unpack "$PACKED" "$put" || { trap - EXIT; die "the data from before the update couldn't be put back, so Qixi is stopped. It is in $PACKED: sudo qixi-server restore $PACKED"; }
  fi
  if { walled || some_walls; } && ! knows_users "$old"; then no_walls; fi
  for_newer "$old" || say "what people said OK to, whom they blocked, what they reported and whose account is being deleted couldn't be put aside: $old moves it into $VAR/config/kbs/shared" >&2
  knows_apart "$old" || one_folder || say "Global's settings (AI keys, preferences) are still in $VAR/config/kbs/shared, where $old doesn't look" >&2
  start
  answers || die "and $old doesn't answer either. Its log: sudo journalctl -u qixi -n 50"
  die "the update to $new didn't work; $old runs again with the data it had. The log: sudo journalctl -u qixi -n 100"
}

no_arduino() { mkdir -p "$ETC"; : >"$NO_ARDUINO"; rm -rf -- "${OPT:?}/.arduino-new" "${BUILD:?}/.arduino"; say "the Arduino tools are left out, from now on too (sudo qixi-server arduino gets them)"; }
want_esp32() { mkdir -p "$ETC"; : >"$WANT_ESP32"; }
# At the end of an install or an update: whatever happens to the Arduino tools, that is done.
arduino_last() {
  local rc=0 was; arduino_now "$OPT/releases/$(at current)" || rc=$?
  [ $rc = 2 ] || return 0
  was=$(at previous)
  if [ -n "$was" ]; then die "the update to $(at current) had worked, and the data from before it is backed up. But Qixi doesn't answer since it was restarted for the Arduino tools. Its log: sudo journalctl -u qixi -n 50. The version from before: sudo qixi-server back"; fi
  die "the install had worked, but Qixi doesn't answer since it was restarted for the Arduino tools. Its log: sudo journalctl -u qixi -n 50"
}
# The same by itself: after a download that failed, or --no-arduino.
cmd_arduino() {
  case "$*" in ""|--esp32|--no-esp32) ;; *) die "arduino [--esp32 | --no-esp32]" ;; esac
  need_root; installed; find_node installed; lock
  local v rc=0; v=$OPT/releases/$(at current)
  [ -f "$v/server-arduino.tsv" ] || die "this version knows nothing of the Arduino tools: update Qixi first"
  case "${1:-}" in
    --no-esp32) no_esp32; return ;;
    --esp32) [ -f "$v/server-esp32.tsv" ] || die "this version knows nothing of the ESP32's tools: update Qixi first, in its source folder and with that version's own script: sudo ./scripts/server-setup.sh update --from \"\$PWD\""; want_esp32 ;;
    *) rm -f -- "$NO_ARDUINO" "$ARDUINO_FAILS" ;;
  esac
  mkdir -p "$BUILD/home"; own -h qixi-build:qixi-build "$BUILD/home"
  arduino_now "$v" || rc=$?
  [ $rc != 2 ] || die "Qixi doesn't answer. Its log: sudo journalctl -u qixi -n 50"
  found_here
  [ $rc = 0 ] || die "not all of it is there (above)"
}

# Taken away again, from now on too.
no_esp32() {
  rm -f -- "$WANT_ESP32"
  if [ -d "$ESP32" ] || esp32_named; then
    say "Qixi restarts without them; people using it are cut off for a moment"
    stop
    sed -i -e '/^# What builds for an ESP32, fetched by qixi-server/d' -e '/^QIXI_ESP32_TOOLS=/d' "$ENV_FILE"
    rm -rf -- "${OPT:?}/esp32" "${OPT:?}/.esp32-old"
    start
    answers || die "Qixi doesn't answer. Its log: sudo journalctl -u qixi -n 50"
  fi
  say "no program for an ESP32 can be built here now; those that are built still run (sudo qixi-server arduino --esp32 gets the tools again)"
}

# arduino-for-tests uno: the parts named, by the same list and the same checks, into <dir>/opt/qixi/arduino of a rehearsal,
# without a Qixi there. For GitHub's test machines (linux-tests.yml).
cmd_arduino_for_tests() {
  [ -n "$R" ] || die "arduino-for-tests is for a rehearsal: --rehearse <dir>, first"
  case "$*" in uno|"uno pico") ARDUINO_PARTS=$* ;; *) die "arduino-for-tests uno [pico]" ;; esac
  mkdir -p "$OPT" "$BUILD/home"
  trap drop_arduino EXIT
  drop_arduino
  trap drop_arduino EXIT
  arduino_tools "$HERE/scripts/server-arduino.tsv" || die "not all of it is there (above)"
  [ ! -f "$ARDUINO_NEW/QIXI" ] || { rm -rf -- "${ARDUINO:?}"; mv -T -- "$ARDUINO_NEW" "$ARDUINO"; }
  say "$ARDUINO has the Arduino tools for $ARDUINO_PARTS"
}

cmd_back() {
  local data=0 now to file
  case "${1:-}" in "") ;; --with-data) data=1 ;; *) die "back [--with-data]" ;; esac
  need_root; installed; lock
  now=$(at current); to=$(at previous)
  [ -n "$to" ] && [ -d "$OPT/releases/$to" ] || die "there is no version before this one"
  file=$BACKUPS/before-$now.tar.gz
  local put=""
  if several && [ ! -f "$OPT/releases/$to/packages/server/src/several.ts" ]; then
    die "version $to knows one knowledge base only: nobody would reach the others with it, and it would let everybody who is here into Global. So this server doesn't go back to it"
  fi
  if others && ! others_fit "$to"; then
    if [ $data = 0 ]; then die "version $now changed the format of a knowledge base, which $to can't read. Going back needs the data from before the update too, without what was done since: sudo qixi-server back --with-data (the present data is kept aside)"; fi
    put=$BACKUPS/others/before-$now.tar.gz
    [ -f "$put" ] || die "the other knowledge bases' data from before this version isn't there ($put)"
  fi
  if [ $data = 1 ] && [ ! -f "$file" ]; then die "the data from before this version isn't there ($file)"; fi
  if [ $data = 0 ] && [ -f "$file" ] && [ "$(formats)" != "$(formats_in "$file")" ]; then
    die "version $now changed the format of the data, which $to may not read. Going back needs the data from before the update too, without what was done since: sudo qixi-server back --with-data (the present data is kept aside)"
  fi
  stop
  if [ $data = 1 ] && ! unpack "$file" "$put"; then start; die "nothing has changed"; fi
  if { walled || some_walls; } && ! knows_users "$to"; then no_walls; say "version $to knows no users for each knowledge base: all processes are Qixi's own user with it, as before"; fi
  if ! knows_apart "$to" && ! one_folder; then start; die "Global's settings couldn't be put back where $to looks for them, so $now runs on"; fi
  if ! for_newer "$to"; then start; die "what people said OK to, whom they blocked, what they reported and whose account is being deleted couldn't be put aside for a newer version, so $now runs on"; fi
  point current "$to"
  point previous "$now"
  start
  answers || die "$to doesn't answer. Its log: sudo journalctl -u qixi -n 50"
  say "Qixi $to runs again"
  if [ -d "$OPT/releases/$now/packages/rooms-core" ] && [ ! -d "$OPT/releases/$to/packages/rooms-core" ]; then
    say "rooms in which an AI was called, also General, aren't shown by $to: nothing in them is lost, and $now shows them again"
  fi
  if several; then say_walls; fi
  if [ $data = 1 ]; then people_again; fi
}

cmd_backup() {
  local kind=qixi was=0
  case "${1:-}" in "") ;; --nightly) kind=nightly ;; --asked) kind=asked ;; *) die "backup takes no arguments" ;; esac
  need_root; installed; lock
  if [ $kind = asked ] && too_soon; then say "one was asked for a moment ago: not made again"; [ -n "$R" ] || sleep 5; return; fi
  ask_units
  if wanted; then was=1; stop; else halt; fi
  pack "$kind-$(date -u +%Y%m%d-%H%M%S)" || { ended $kind "$PACK_WHY" || true; die "the backup wasn't made: $PACK_WHY"; }
  if [ $was = 1 ]; then start; fi
  seal || { drop_unfinished; ended $kind "$PACK_WHY" || true; die "the backup wasn't made: $PACK_WHY"; }
  finished $kind
  drop_backups 'nightly-*.tar.gz' "$KEEP"
  drop_backups 'asked-*.tar.gz' 2
  say "backup made: $PACKED ($(du -h "$PACKED" | cut -f1))"
}

cmd_restore() {
  [ -f "${1:-}" ] || die "restore <backup file> [--only <id>]; they are in $BACKUPS"
  local file put=""; file=$(readlink -f "$1")
  need_root; installed; lock; no_half
  case "${2:-}" in
    "") ;;
    --only) restore_one "$file" "${3:-}"; return ;;
    *) die "restore <backup file> [--only <id>]" ;;
  esac
  gzip -t "$file" || die "$file is damaged"
  if has_sum "$file"; then sum_fits "$file" || die "$file is damaged: it isn't what was written"; fi
  fits "$file" "$(formats_in "$file")" || die "nothing has changed"
  # The two parts of one backup are beside each other. A copy from elsewhere has only the shared one.
  if [ "$file" = "$(readlink -f "$BACKUPS")/$(basename "$file")" ] && [ -f "$BACKUPS/others/$(basename "$file")" ]; then
    put=$BACKUPS/others/$(basename "$file")
    has_sum "$put" && sum_fits "$put" || die "the other knowledge bases' part of it is damaged ($put). Global alone: sudo qixi-server restore $file --only shared"
    say "this puts back every knowledge base of that time, people's own ones too. One alone: --only <id>, from its address (…/k/<id>/)"
  elif others; then say "this backup holds the shared knowledge base, people and settings: the other knowledge bases stay as they are"; fi
  stop
  if ! unpack "$file" "$put"; then start; die "nothing has changed"; fi
  start
  answers || die "Qixi doesn't answer with that data. Its log: sudo journalctl -u qixi -n 50"
  say "the data of $(basename "$file") is back"
  if [ $DESIGNS = 0 ]; then people_again; fi
}

# restore_one <file> <id>: that knowledge base alone; everybody else's, people and sign-in data stay.
restore_one() {
  local file=$1 id=$2 aside next=$VAR/.restoring what d
  if kbs_elsewhere; then die "nothing has changed"; fi
  aside=$VAR/replaced-$(date -u +%Y%m%d-%H%M%S)
  if [ "$id" = shared ]; then what=(kb)
  else
    has_id "$id" || die "--only takes shared, or the ten letters and digits of the address: …/k/<id>/"
    [ -d "$VAR/kbs/$id" ] || die "there is no knowledge base $id here: sudo qixi-server kbs"
    # A server's backup has the others in a file of its own beside it.
    if [ "$file" = "$(readlink -f "$BACKUPS")/$(basename "$file")" ]; then file=$BACKUPS/others/$(basename "$file"); fi
    [ -f "$file" ] || die "that backup has only the shared knowledge base"
    [ ! -L "$VAR/config/kbs" ] || die "$VAR/config/kbs is a link: it has to be a folder"
    what=("kbs/$id")
    # A copy from before a format changed has no settings with it, and one that nobody had opened has none.
    if [ -n "$(tar -tzf "$file" 2>/dev/null | grep -xF "config/kbs/$id/")" ]; then what+=("config/kbs/$id"); fi
  fi
  gzip -t "$file" || die "$file is damaged"
  if has_sum "$file"; then sum_fits "$file" || die "$file is damaged: it isn't what was written"; fi
  stop
  rm -rf -- "${VAR:?}/.restoring"; mkdir -m 700 "$next"; own qixi:qixi "$next"
  if ! as qixi tar -C "$next" -xzf - "${what[@]}" <"$file"; then rm -rf -- "${VAR:?}/.restoring"; start; die "$file doesn't have it, or there is no room for it: nothing has changed"; fi
  for d in kb kbs "kbs/$id" config config/kbs "config/kbs/$id"; do
    if [ -L "$next/$d" ]; then rm -rf -- "${VAR:?}/.restoring"; start; die "$file isn't a whole backup of Qixi: nothing has changed"; fi
  done
  for d in "${what[@]}"; do
    if [ ! -d "$next/$d" ]; then rm -rf -- "${VAR:?}/.restoring"; start; die "$file isn't a whole backup of Qixi: nothing has changed"; fi
  done
  if [ "$id" = shared ]; then
    fits "$file" "$(formats "$next")" || { rm -rf -- "${VAR:?}/.restoring"; start; die "nothing has changed"; }
  elif ! others_fit "$(at current)" "$next"; then rm -rf -- "${VAR:?}/.restoring"; start; die "a newer Qixi made it: update this one first. Nothing has changed"; fi
  while [ -e "$aside" ]; do aside=$aside-again; done
  mkdir -m 700 "$aside"
  trap - EXIT # half changed over, Qixi stays stopped
  for d in "${what[@]}"; do
    [ -d "$next/$d" ] || die "$next/$d isn't there. What was here is in $aside. Qixi is stopped"
    chmod 700 "$next/$d"
    mkdir -p "$(dirname "$aside/$d")"
    { [ ! -e "$VAR/$d" ] || mv -- "$VAR/$d" "$aside/$d"; } && mv -- "$next/$d" "$VAR/$d" || die "couldn't change the data over: what was here is in $aside, the backup's data in $next. Qixi is stopped"
  done
  rm -rf -- "${VAR:?}/.restoring"
  start
  answers || die "Qixi doesn't answer with that data. Its log: sudo journalctl -u qixi -n 50"
  say "$id is as it was in $(basename "$file"); who is in it hasn't changed. What was there is in $aside (delete it when you no longer need it)"
}

# kbs: several knowledge bases on this server (Q0119).
cmd_kbs() {
  if [ -f "$ENV_FILE" ] && [ -r "$ENV_FILE" ] && kbs_elsewhere; then die "nothing has changed"; fi
  case "${1:-}" in
    "")
      need_root; installed; find_node installed
      if walled && running; then
        QIXI_KB_USERS=1 QIXI_KBS_FOUND=$(for id in $(kb_ids); do found_line "$id"; done) front_says list
      else front_says list; fi
      ;;
    on) kbs_on ;;
    off) kbs_off "${2:-}" ;;
    apart)
      need_root; installed; lock
      several || die "that is for a server with several knowledge bases: sudo qixi-server kbs on"
      knows_users "$(at current)" || die "this version of Qixi can't: update it first"
      case "${2:-}" in
        # Before anything is touched: without it they couldn't come up.
        "") has_nft || die "$NEEDS_NFT" ;;
        off)
          sed -i '/^QIXI_KB_USERS=/d' "$ENV_FILE"; printf 'QIXI_KB_USERS=0\n' >>"$ENV_FILE"
          stop; if some_walls; then no_walls; fi; start
          answers || die "Qixi doesn't answer. Its log: sudo journalctl -u qixi -n 50"
          say_walls; return ;;
        *) die "kbs apart [off]" ;;
      esac
      if all_walls; then say "each knowledge base's process is a Linux user of its own already"; return; fi
      sed -i '/^QIXI_KB_USERS=/d' "$ENV_FILE"
      try_walls
      [ $WALLS = 0 ] || exit 1
      ;;
    delete)
      has_id "${2:-}" && [ "${3:-}" = --forever ] || die "kbs delete <id> --forever: its folder is removed from the disk (backups have it as long as they are kept). Only one that its people deleted, or that has nobody left"
      need_root; installed; find_node installed; lock
      others || die "there is only the shared knowledge base here"
      front_says check "$2" || die "nothing has changed"
      stop
      front_says delete "$2" || { start; die "it wasn't removed"; }
      start
      answers || die "Qixi doesn't answer. Its log: sudo journalctl -u qixi -n 50"
      ;;
    *) die "kbs [on | off [<backup>] | apart [off] | delete <id> --forever]" ;;
  esac
}
front_says() { (cd "$OPT/current" && as qixi HOME="$VAR/home" ZHINU_KB="$VAR/kb" ZHINU_CONFIG_DIR="$VAR/config" QIXI_SEVERAL_KBS="$(setting QIXI_SEVERAL_KBS)" QIXI_KB_USERS="${QIXI_KB_USERS:-}" QIXI_KBS_FOUND="${QIXI_KBS_FOUND:-}" "$NODE" apps/qixi/src/front/terminal.ts "$@"); }
NEEDS_NFT="nftables is missing, which closes this machine's ports to the knowledge bases: sudo apt-get install nftables. Nothing has changed"
kbs_on() {
  need_root; installed; lock
  if several; then say "several knowledge bases are on already"; say_walls; return; fi
  [ -f "$OPT/current/apps/qixi/src/front/terminal.ts" ] || die "this version of Qixi has one knowledge base only: update it first"
  local want=0; if knows_users "$(at current)" && [ "$(setting QIXI_KB_USERS)" != 0 ]; then want=1; fi
  if [ $want = 1 ] && ! has_nft; then die "$NEEDS_NFT"; fi
  say "good to know first: all knowledge bases have one web address, so this doesn't hold against somebody who gets a script into a page of one, nor against whoever runs the machine (docs/server.md, Several knowledge bases)"
  local drop=$UNITS/qixi.service.d
  mkdir -p "$VAR/kbs"; chmod 700 "$VAR/kbs"; own qixi:qixi "$VAR/kbs"
  mkdir -p "$drop"
  printf '[Service]\n# The knowledge bases beside the shared one (Q0119).\nReadWritePaths=/var/lib/qixi/kbs\n' >"$drop/several-kbs.conf"
  sed -i '/^QIXI_SEVERAL_KBS=/d' "$ENV_FILE"
  printf 'QIXI_SEVERAL_KBS=1\n' >>"$ENV_FILE"
  sys systemctl daemon-reload
  stop; start
  if ! answers; then
    stop
    # Nobody made another one yet, unless they were on before.
    if ! others; then one_again; fi
    start
    die "Qixi didn't answer with several knowledge bases$(others || echo ", so it is as it was"). The log: sudo journalctl -u qixi -n 100"
  fi
  try_walls
  if [ $want = 1 ] && [ $WALLS != 0 ]; then
    if others; then say "NOT GOOD: somebody made a knowledge base already, so several stay on, and without walls"; say_walls; exit 1; fi
    stop; one_again; start
    answers || die "Qixi doesn't answer. Its log: sudo journalctl -u qixi -n 50"
    die "the walls between knowledge bases didn't come up (above), so there is one knowledge base, as before"
  fi
  say "each person can now have a knowledge base of their own and make ones with others: Your account, Your knowledge bases. What was here is \"Global\", at the same address as before"
  say_walls
}
# one_again: a server with one knowledge base. Qixi is stopped, has no walls, and there are no others (any more).
one_again() {
  one_folder || die "Global's settings couldn't be put back where a server with one knowledge base has them. Qixi is stopped"
  sed -i '/^QIXI_SEVERAL_KBS=/d' "$ENV_FILE"
  rm -f -- "$UNITS/qixi.service.d/several-kbs.conf"
  # With one, nobody deletes their account themselves (Q0400): who had asked would be shown a day that never comes.
  if as qixi test -e "$VAR/config/leaving.json"; then
    as qixi mv -f -- "$VAR/config/leaving.json" "$VAR/config/leaving.json-not-done" || die "$VAR/config/leaving.json couldn't be put aside. Qixi is stopped"
    say "who had asked for their account to be deleted keeps it: with one knowledge base you remove people yourself. Who they are is in $VAR/config/leaving.json-not-done"
  fi
  rmdir -- "$VAR/kbs" "$VAR/config/kbs" 2>/dev/null || true
  sys systemctl daemon-reload
}
# kbs_off [<backup>]: back to one. Where there are others, only with the data of a backup from before there were any: who came to one of them only is in
# today's list of people, and with one knowledge base everybody in the list is in it.
kbs_off() {
  need_root; installed; lock
  if ! several; then say "there is one knowledge base here already"; return; fi
  if kbs_elsewhere; then die "nothing has changed"; fi
  local file="" id
  if [ -n "${1:-}" ]; then
    [ -f "$1" ] || die "there is no $1: they are in $BACKUPS"
    file=$(readlink -f "$1")
    [ "$file" = "$(readlink -f "$BACKUPS")/$(basename "$file")" ] || die "a backup in $BACKUPS: there it shows whether it is from before there were several"
    [ ! -e "$BACKUPS/others/$(basename "$file")" ] || die "$(basename "$file") is from when there were several knowledge bases already: it takes one from before"
    gzip -t "$file" && has_sum "$file" && sum_fits "$file" || die "$file is damaged: nothing has changed"
    [[ $(formats_in "$file") =~ people\ [0-9]+$ ]] || die "$file has no list of people: nothing has changed"
    fits "$file" "$(formats_in "$file")" || die "nothing has changed"
  elif others; then
    die "there are knowledge bases beside Global, or were. One again takes a backup from before them, with everything of then: sudo qixi-server kbs off <file in $BACKUPS>. What was made since, in Global too, is put aside in /var/lib/qixi/replaced-<date>, and nobody reaches it from Qixi"
  fi
  stop
  if [ -n "$file" ]; then
    ONE=1
    if ! unpack "$file" ""; then start; die "nothing has changed"; fi
    for id in $(kb_users); do
      [ "$id" != shared ] || continue
      for d in homes carry; do if [ -d "$VAR/$d/$id" ]; then mkdir -p "$ASIDE/$d"; mv -- "$VAR/$d/$id" "$ASIDE/$d/"; fi; done
      echo "remove $id" | "$OPT/current/qixi-helper" ${R:+--rehearse "$R"} >/dev/null || true
    done
  fi
  if walled || some_walls; then no_walls; fi
  one_again; start
  answers || die "Qixi doesn't answer. Its log: sudo journalctl -u qixi -n 50"
  say "there is one knowledge base here again"
  if [ -n "$file" ]; then say "all is as in $(basename "$file"). What was made since, everybody's own knowledge bases too, is in $ASIDE and nowhere in Qixi"; people_again; fi
}

people() {
  need_root; installed; find_node installed
  cd "$OPT/current"
  as qixi HOME="$VAR/home" ZHINU_CONFIG_DIR="$VAR/config" ZHINU_CACHE_DIR="$CACHE" QIXI_PUBLIC_URL="$(setting QIXI_PUBLIC_URL)" QIXI_SEVERAL_KBS="$(setting QIXI_SEVERAL_KBS)" "$NODE" packages/cli/src/main.ts people "$@" --actor "${SUDO_USER:-root}"
}

cmd_invite() {
  [ $# -gt 0 ] || die "invite <name> [--as owner|editor|viewer]"
  need_root; installed
  people invite "$@" --url "$(setting QIXI_PUBLIC_URL)"
}

# Asks the public address as a browser would. The first request makes the proxy fetch its certificate (38 s with
# Tailscale on a real server, 2026-12-24), and a browser shows nothing meanwhile: better here, where it can be said.
address() {
  local url out code body rc=0
  url=$(setting QIXI_PUBLIC_URL); url=${url%/}
  say "asking $url (the first time this can take a minute, while the proxy fetches its certificate)…"
  body=$(mktemp)
  out=$(curl -s -o "$body" -m 120 -w '%{http_code} %{time_total}' "$url/api/whoami") || rc=$?
  code=${out%% *}
  # Qixi's own answer to someone who isn't signed in (packages/server/src/access/gate.ts), and the one to a proxy that
  # says the request came over http.
  if [ "$code" = 403 ] && grep -q '"signIn":true' "$body"; then say "the address answers, after ${out#* } s"
  elif [ "$code" = 403 ] && grep -q 'over https' "$body"; then
    say "Qixi gets the request, but the proxy says that it came over http, so nobody can sign in: it has to pass on X-Forwarded-Proto: https"
  elif [ $rc = 0 ]; then say "something else answers at that address (HTTP $code): does the proxy pass it on to 127.0.0.1:$(setting QIXI_PORT)?"
  else
    case $rc in
      6) out="its name isn't known here: is Tailscale connected (tailscale status), or the name's DNS set?" ;;
      7) out="nothing takes the connection: does the proxy run (tailscale serve status)?" ;;
      28) out="no answer in two minutes" ;;
      35|60) out="no certificate yet: with Tailscale, are HTTPS Certificates turned on in its admin console?" ;;
      *) out="curl's error $rc" ;;
    esac
    say "the address doesn't answer from this machine: $out (docs/server.md, The address)"
  fi
  rm -f -- "$body"
}

cmd_status() {
  need_root; installed; find_node installed
  local before last
  before=$(at previous)
  say "version $(at current)${before:+, before it $before}"
  say "address $(setting QIXI_PUBLIC_URL), port $(setting QIXI_PORT) on this machine only"
  uses
  found_here
  all_missing
  say_walls
  if running; then say "running"; address; else say "not running: sudo journalctl -u qixi -n 50"; fi
  mkdir -p -m 700 "$BACKUPS"
  last=$(find "$BACKUPS" -maxdepth 1 -name '*.tar.gz' -printf '%T@ %f\n' | sort -rn | sed -n '1s/^[^ ]* //p')
  say "newest backup: ${last:-none yet}"
  backups_status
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
  kbs) cmd_kbs "$@" ;;
  arduino) cmd_arduino "$@" ;;
  arduino-for-tests) cmd_arduino_for_tests "$@" ;; # for linux-tests.yml
  status) cmd_status ;;
  spread) need_root; [ -L "$OPT/current" ] && [ -f "$ENV_FILE" ] || exit 0; nobody_left; hold_folders; spread ;; # at each start of qixi.service, before Qixi; without the lock, which who starts it may hold
  tidy) need_root; installed; lock; drop_parts ;; # at each start of the machine (qixi-backup-tidy.service)
  made-from) made_from "$HERE" ;; # for scripts/server-programs.tsv
  *) usage; exit 2 ;;
esac
